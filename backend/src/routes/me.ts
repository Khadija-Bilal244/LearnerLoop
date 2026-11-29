/** Student account: settings, study enrolment, consent, withdrawal, progress (UC-03, UC-04, UC-11, UC-12). */
import { Router } from 'express';
import { z } from 'zod';
import {
  AssessmentResultModel,
  EngagementWindowModel,
  EnrollmentModel,
  MasterySnapshotModel,
  SessionModel,
  TopicModel,
  UserModel,
} from '../models/index.js';
import { ah, newId, nowIso } from '../lib/util.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { currentUser, requireRole } from '../middleware/auth.js';
import { audit } from '../services/audit.js';
import { getConfig, getStudy, getTree } from '../services/platform.js';
import {
  finish,
  isActive,
  latestEnrollment,
  masteryFor,
  summaryOf,
  toEnrollment,
} from '../services/learning.js';
import { summarizeEngagement } from '../services/engagement.js';
import type { AssessmentResult, StudentProgress } from '../types/contract.js';

export const meRouter = Router();
meRouter.use(requireRole('student'));

const actor = (pid?: string) => ({ name: pid ?? 'student', role: 'student' as const });

async function requireEnrollment(userId: string) {
  const e = await latestEnrollment(userId);
  if (!e) throw notFound("You haven't joined a study.");
  return e;
}

// ------------------------------------------------------------ settings
meRouter.get(
  '/settings',
  ah(async (req, res) => {
    res.json({ practiceWebcam: !!currentUser(req).practiceWebcam });
  }),
);

meRouter.patch(
  '/settings',
  ah(async (req, res) => {
    const body = z.object({ practiceWebcam: z.boolean().optional() }).parse(req.body);
    const u = currentUser(req);
    const value = body.practiceWebcam ?? !!u.practiceWebcam;
    await UserModel.updateOne({ id: u.id }, { $set: { practiceWebcam: value } });
    res.json({ practiceWebcam: value });
  }),
);

// ------------------------------------------------------------ enrolment
meRouter.get(
  '/enrollment',
  ah(async (req, res) => {
    const e = await requireEnrollment(currentUser(req).id);
    res.json(toEnrollment(e.toObject()));
  }),
);

meRouter.post(
  '/enrollment',
  ah(async (req, res) => {
    const u = currentUser(req);
    const { inviteCode } = z.object({ inviteCode: z.string().trim().max(40) }).parse(req.body);
    const study = await getStudy();
    const prev = await latestEnrollment(u.id);
    if (isActive(prev)) throw conflict("You're already taking part in a study.");
    if (await EnrollmentModel.exists({ userId: u.id, studyId: study.studyId }))
      throw conflict("You've already taken part in this study.");
    if (inviteCode.toUpperCase() !== study.inviteCode)
      throw badRequest("That study code isn't valid.", { inviteCode: "That study code isn't valid." });
    if (!study.enrollmentOpen)
      throw conflict('This study is not accepting new participants right now.', 'ENROLLMENT_CLOSED');
    const e = await EnrollmentModel.create({
      id: newId('en'),
      userId: u.id,
      studyId: study.studyId,
      studyTitle: study.title,
      studyTopicIds: study.topicIds,
      participantId: u.participantId,
      stage: 'consent',
      consent: null,
      createdAt: nowIso(),
    });
    await audit(actor(u.participantId), 'study.enrolled', study.studyId, 'experiment');
    res.status(201).json(toEnrollment(e.toObject()));
  }),
);

// ------------------------------------------------------------ consent
meRouter.get(
  '/consent/protocol',
  ah(async (_req, res) => {
    const study = await getStudy();
    const cfg = await getConfig();
    const topics = await TopicModel.find({ id: { $in: study.topicIds } }).lean();
    const topicText =
      topics
        .map((t) => t.title)
        .join(' and ')
        .toLowerCase() || 'the study topic';
    res.json({
      version: study.version,
      title: `Participant information: ${study.title}`,
      contact: study.contact || 'learnerloop-study@nu.edu.pk',
      sections: [
        {
          heading: 'What this study is about',
          body: `We are comparing two ways of sequencing maths practice on ${topicText} to see how each relates to learning and to engagement. You will be placed in one of two versions at random. Both teach the same skills.`,
        },
        {
          heading: 'What you will do',
          body: `Answer a short pre-test, complete one practice session (about ${cfg.session.durationMin} minutes), then a short post-test. An AI tutor is available during practice. While you take part, practice on the study topics is paused in your normal LearnerLoop account; everything else stays available.`,
        },
        {
          heading: 'Webcam engagement estimation (required for this study)',
          body: 'Taking part requires your webcam. During the study practice session, your browser sends a few still frames every few seconds to a model that estimates visible engagement cues. Video is not recorded or stored. Only the estimate, its confidence and a quality flag are saved. These estimates are imperfect, cannot read your thoughts, and are never used for grades. If you would rather not use your webcam, please do not join the study; everyday practice stays available, and there the webcam is optional.',
        },
        {
          heading: 'Your data',
          body: 'Study records use a pseudonymous participant ID and are kept separate from your everyday practice. Only the study team can access them. Exports are de-identified.',
        },
        {
          heading: 'Withdrawing',
          body: 'You can withdraw from the study at any time from your privacy settings, without any penalty; withdrawing also stops the webcam. Your normal LearnerLoop account is unaffected.',
        },
      ],
    });
  }),
);

meRouter.post(
  '/consent',
  ah(async (req, res) => {
    const u = currentUser(req);
    const body = z
      .object({
        study: z.boolean(),
        webcam: z.boolean().optional(),
        rawVideoRetention: z.boolean().optional(),
        protocolVersion: z.string().optional(),
      })
      .parse(req.body);
    const e = await requireEnrollment(u.id);
    if (e.stage !== 'consent') throw conflict('Consent has already been recorded.');
    if (!body.study) throw badRequest('Study consent is required to take part.');
    // The webcam is part of the study protocol: every participant contributes engagement windows.
    if (!body.webcam)
      throw badRequest(
        'Webcam consent is required to take part in this study.',
        { webcam: 'Tick the webcam statement to take part.' },
        'WEBCAM_REQUIRED',
      );
    const study = await getStudy();
    e.set('consent', {
      protocolVersion: study.version,
      study: true,
      webcam: true,
      // Raw video is never retained by this platform, whatever the request says.
      rawVideoRetention: false,
      consentedAt: nowIso(),
    });
    e.stage = 'pretest';
    await e.save();
    await audit(
      actor(u.participantId),
      'consent.given',
      u.participantId ?? '',
      'experiment',
      'info',
      `webcam=${!!body.webcam}`,
    );
    res.json(toEnrollment(e.toObject()));
  }),
);

meRouter.patch(
  '/consent/webcam',
  ah(async (req, res) => {
    const u = currentUser(req);
    const { webcam } = z.object({ webcam: z.boolean() }).parse(req.body);
    const e = await requireEnrollment(u.id);
    if (!e.consent) throw badRequest('Give study consent first.');
    if (!isActive(e)) throw conflict('Your part in this study has ended.');
    if (!webcam)
      throw conflict(
        'The webcam is required in this study. To stop it, withdraw from the study instead.',
        'WEBCAM_REQUIRED',
      );
    e.set('consent.webcam', webcam);
    e.set('consent.webcamWithdrawnAt', webcam ? undefined : nowIso());
    await e.save();
    await audit(
      actor(u.participantId),
      webcam ? 'consent.webcam_granted' : 'consent.webcam_withdrawn',
      u.participantId ?? '',
      'experiment',
    );
    res.json(toEnrollment(e.toObject()));
  }),
);

meRouter.post(
  '/withdraw',
  ah(async (req, res) => {
    const u = currentUser(req);
    const { reason } = z.object({ reason: z.string().trim().max(500).optional() }).parse(req.body ?? {});
    const e = await requireEnrollment(u.id);
    if (e.stage === 'withdrawn') return res.json(toEnrollment(e.toObject()));
    if (e.stage === 'complete') throw conflict('You have already completed this study.');
    e.stage = 'withdrawn';
    e.activeSessionId = undefined;
    e.withdrawReason = reason;
    if (e.consent) {
      e.set('consent.withdrawnAt', nowIso());
      e.set('consent.webcam', false);
    }
    await e.save();
    const open = await SessionModel.find({ userId: u.id, mode: 'study', completed: false });
    for (const s of open) {
      await finish(s, 'ended_by_student');
      await s.save();
    }
    await audit(
      actor(u.participantId),
      'study.withdrawn',
      u.participantId ?? '',
      'experiment',
      'warn',
      reason,
    );
    res.json(toEnrollment(e.toObject()));
  }),
);

// ------------------------------------------------------------ progress
meRouter.get(
  '/progress',
  ah(async (req, res) => {
    const u = currentUser(req);
    const [tree, cfg] = await Promise.all([getTree(), getConfig()]);
    const m = await masteryFor(u.id, tree.skills);
    const snaps = await MasterySnapshotModel.find({ userId: u.id }, { estimates: 1, computedAt: 1 })
      .sort({ computedAt: 1 })
      .lean();
    const step = Math.max(1, Math.ceil(snaps.length / 30));
    const masteryHistory: StudentProgress['masteryHistory'] = [];
    for (let i = step - 1; i < snaps.length; i += step) {
      const est = snaps[i].estimates ?? [];
      masteryHistory.push({
        at: snaps[i].computedAt,
        mean: est.length ? est.reduce((a, e) => a + (e.probability ?? 0), 0) / est.length : 0,
      });
    }
    if (
      snaps.length &&
      masteryHistory[masteryHistory.length - 1]?.at !== snaps[snaps.length - 1].computedAt
    ) {
      const est = snaps[snaps.length - 1].estimates ?? [];
      masteryHistory.push({
        at: snaps[snaps.length - 1].computedAt,
        mean: est.reduce((a, e) => a + (e.probability ?? 0), 0) / Math.max(1, est.length),
      });
    }
    const windows = await EngagementWindowModel.find(
      { userId: u.id, context: 'study' },
      { quality: 1, level: 1, modelVersion: 1 },
    ).lean();
    const results = await AssessmentResultModel.find({ userId: u.id }).sort({ submittedAt: -1 }).lean();
    const result = (kind: string): AssessmentResult | undefined => {
      const r = results.find((x) => x.kind === kind);
      return r
        ? {
            scorePct: r.scorePct ?? 0,
            correct: r.correct ?? 0,
            total: r.total ?? 0,
            submittedAt: r.submittedAt,
          }
        : undefined;
    };
    const sessions = await SessionModel.find({ userId: u.id, answered: { $gt: 0 } })
      .sort({ startedAt: -1 })
      .limit(12)
      .lean();
    const body: StudentProgress = {
      mastery: m.history.length ? m.snapshot : null,
      masteryHistory,
      interactions: { total: m.history.length, correct: m.history.filter((h) => h.correct).length },
      engagement: windows.length
        ? summarizeEngagement(
            windows.map((w) => ({ quality: w.quality as never, level: (w.level ?? undefined) as never })),
            cfg.engagement.highLevels,
            windows[windows.length - 1].modelVersion,
          )
        : null,
      pretest: result('pretest'),
      posttest: result('posttest'),
      sessions: await Promise.all(sessions.map((s) => summaryOf(s as never, tree, cfg))),
    };
    res.json(body);
  }),
);
