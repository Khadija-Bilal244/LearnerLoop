/**
 * Research workspace (UC-10, UC-14 to UC-17): study-tagged data only. Everyday practice never
 * appears here, and exports are de-identified (participant ids, no names or emails).
 */
import { Router } from 'express';
import { z } from 'zod';
import {
  AssessmentResultModel,
  AttemptModel,
  ConditionChangeModel,
  DecisionModel,
  EngagementEventModel,
  EngagementWindowModel,
  EnrollmentModel,
  PlatformConfigModel,
  SessionModel,
  StudyModel,
} from '../models/index.js';
import { ah, newId, nowIso, toCsv } from '../lib/util.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { actorOf, requireRole } from '../middleware/auth.js';
import { audit } from '../services/audit.js';
import { getConfig, getStudy, publicProtocol } from '../services/platform.js';
import { summarizeEngagement } from '../services/engagement.js';
import type {
  Condition,
  DecisionLogEntry,
  EngagementLevel,
  ExperimentSession,
  ParticipantRow,
  StudyStage,
} from '../types/contract.js';

export const researchRouter = Router();
researchRouter.use(requireRole('researcher', 'admin'));

/** Builds the participant table for the active study from stored records. */
export async function participantRows(): Promise<ParticipantRow[]> {
  const study = await getStudy();
  const cfg = await getConfig();
  const enrollments = await EnrollmentModel.find({ studyId: study.studyId }).sort({ createdAt: 1 }).lean();
  if (!enrollments.length) return [];
  const pids = enrollments.map((e) => e.participantId);
  const userIds = enrollments.map((e) => e.userId);
  const [windows, studyAttempts, priorPractice, changes, studySkillIds] = await Promise.all([
    EngagementWindowModel.find(
      { userId: { $in: userIds }, context: 'study' },
      { userId: 1, quality: 1, level: 1 },
    ).lean(),
    AttemptModel.find({ userId: { $in: userIds }, context: 'study' }, { userId: 1, at: 1 }).lean(),
    AttemptModel.find(
      { userId: { $in: userIds }, context: 'practice' },
      { userId: 1, skillId: 1, at: 1 },
    ).lean(),
    ConditionChangeModel.find(
      { studyId: study.studyId, participantId: { $in: pids } },
      { participantId: 1 },
    ).lean(),
    Promise.resolve(new Set(study.skills.map((k) => k.skillId))),
  ]);
  const high = (
    study.highEngagementLevels.length ? study.highEngagementLevels : cfg.engagement.highLevels
  ) as EngagementLevel[];
  return enrollments.map((e) => {
    const w = windows.filter((x) => x.userId === e.userId);
    const sum = summarizeEngagement(
      w.map((x) => ({ quality: x.quality as never, level: (x.level ?? undefined) as never })),
      high,
    );
    const prior = priorPractice.filter(
      (a) => a.userId === e.userId && studySkillIds.has(a.skillId) && a.at < (e.assignedAt ?? e.createdAt),
    ).length;
    const acts = [
      ...studyAttempts.filter((a) => a.userId === e.userId).map((a) => a.at),
      e.posttestSubmittedAt,
      e.pretestSubmittedAt,
      e.consent?.consentedAt,
    ].filter(Boolean) as string[];
    const flags: string[] = [];
    if (prior) flags.push(`${prior} prior practice answers on study skills`);
    if (e.consent?.webcam && sum.totalWindows >= 5 && sum.validWindows / sum.totalWindows < 0.5)
      flags.push('Low valid-window rate');
    if (changes.some((c) => c.participantId === e.participantId))
      flags.push('Condition changed by researcher');
    if (e.stage === 'withdrawn') flags.push('Withdrawn');
    if (e.consent?.webcamWithdrawnAt) flags.push('Webcam consent withdrawn');
    return {
      participantId: e.participantId,
      condition: (e.condition as Condition) ?? null,
      stage: e.stage as StudyStage,
      consentStudy: !!e.consent?.study,
      consentWebcam: !!e.consent?.webcam,
      pretestPct: e.pretestPct ?? null,
      posttestPct: e.posttestPct ?? null,
      validWindows: sum.validWindows,
      totalWindows: sum.totalWindows,
      highEngagementPct: sum.highEngagementPct,
      meanOrdinal: sum.meanOrdinal,
      assignedAt: e.assignedAt ?? undefined,
      lastActivityAt: acts.sort().at(-1),
      flags,
    };
  });
}

researchRouter.get(
  '/summary',
  ah(async (_req, res) => {
    const study = await getStudy();
    res.json({ protocol: publicProtocol(study), participants: await participantRows() });
  }),
);

researchRouter.patch(
  '/study',
  ah(async (req, res) => {
    const body = z.object({ enrollmentOpen: z.boolean().optional() }).parse(req.body);
    const study = await getStudy();
    if (typeof body.enrollmentOpen === 'boolean') {
      await StudyModel.updateOne(
        { studyId: study.studyId },
        { $set: { enrollmentOpen: body.enrollmentOpen } },
      );
      await audit(
        actorOf(req),
        body.enrollmentOpen ? 'study.enrollment_opened' : 'study.enrollment_closed',
        study.studyId,
        'experiment',
      );
    }
    res.json(publicProtocol(await getStudy()));
  }),
);

researchRouter.post(
  '/participants/:pid/condition',
  ah(async (req, res) => {
    const body = z
      .object({
        to: z.enum(['adaptive', 'non_adaptive']),
        reason: z.string().trim().max(500),
        from: z.string().nullable().optional(),
      })
      .parse(req.body);
    if (body.reason.length < 10)
      throw badRequest('Give a reason of at least 10 characters. It is recorded in the audit log.', {
        reason: 'At least 10 characters.',
      });
    const study = await getStudy();
    const e = await EnrollmentModel.findOne({ studyId: study.studyId, participantId: req.params.pid });
    if (!e) throw notFound('Participant not found.');
    if (['complete', 'withdrawn'].includes(e.stage))
      throw conflict("This participant's part in the study has ended; the condition can no longer change.");
    if (await SessionModel.exists({ userId: e.userId, mode: 'study', studyId: study.studyId }))
      throw conflict(
        'The participant has already started the study session; the condition can no longer change.',
      );
    const from = (e.condition as Condition) ?? null;
    e.condition = body.to;
    if (e.stage !== 'consent' && e.stage !== 'pretest') {
      e.assignmentMethod = 'researcher_override';
      e.assignedAt = e.assignedAt ?? nowIso();
    }
    await e.save();
    const a = actorOf(req);
    await ConditionChangeModel.create({
      id: newId('cc'),
      studyId: study.studyId,
      participantId: e.participantId,
      from,
      to: body.to,
      reason: body.reason,
      changedBy: a.name,
      at: nowIso(),
    });
    await audit(
      a,
      'experiment.condition_changed',
      e.participantId,
      'experiment',
      'warn',
      `${from ?? 'unassigned'} -> ${body.to}. Reason: ${body.reason}`,
    );
    const row = (await participantRows()).find((r) => r.participantId === e.participantId)!;
    res.json(row);
  }),
);

researchRouter.post(
  '/protocol/lock',
  ah(async (req, res) => {
    const study = await getStudy();
    if (study.lockedAt) throw conflict('The protocol is already locked.');
    const cfg = await getConfig();
    const at = nowIso();
    await StudyModel.updateOne(
      { studyId: study.studyId },
      { $set: { lockedAt: at, lockedConfigVersion: cfg.version } },
    );
    await PlatformConfigModel.updateOne({ version: cfg.version }, { $set: { lockedAt: at } });
    await audit(
      actorOf(req),
      'protocol.locked',
      study.version,
      'experiment',
      'info',
      `config=${cfg.version}`,
    );
    res.json(publicProtocol(await getStudy()));
  }),
);

researchRouter.get(
  '/sessions',
  ah(async (_req, res) => {
    const study = await getStudy();
    const sessions = await SessionModel.find({ mode: 'study', studyId: study.studyId })
      .sort({ startedAt: -1 })
      .lean();
    const ids = sessions.map((s) => s.sessionId);
    const [enrollments, events] = await Promise.all([
      EnrollmentModel.find({ studyId: study.studyId }, { userId: 1, consent: 1 }).lean(),
      EngagementEventModel.find({ sessionId: { $in: ids } }, { sessionId: 1, type: 1 }).lean(),
    ]);
    const out: ExperimentSession[] = sessions.map((s) => {
      const e = enrollments.find((x) => x.userId === s.userId);
      const ev = events.filter((x) => x.sessionId === s.sessionId).map((x) => x.type);
      return {
        sessionId: s.sessionId,
        participantId: s.participantId,
        condition: s.condition as Condition,
        startedAt: s.startedAt,
        endedAt: s.endedAt ?? undefined,
        activitiesCompleted: s.activitiesCompleted ?? 0,
        activityLimit: s.activityLimit ?? 0,
        status: s.completed
          ? s.completedReason === 'ended_by_student'
            ? 'abandoned'
            : 'completed'
          : 'active',
        webcam: !e?.consent?.webcam
          ? 'declined'
          : ev.includes('unavailable')
            ? 'unavailable'
            : ev.includes('interrupted')
              ? 'interrupted'
              : 'active',
        tutorRequests: s.tutorUsed ?? 0,
      };
    });
    res.json(out);
  }),
);

researchRouter.get(
  '/decisions',
  ah(async (req, res) => {
    const pid = typeof req.query.participantId === 'string' ? req.query.participantId : undefined;
    const filter: Record<string, unknown> = { context: 'study' };
    if (pid) filter.participantId = pid;
    const rows = await DecisionModel.find(filter).sort({ at: -1 }).limit(1000).lean();
    const out: DecisionLogEntry[] = rows.map((d) => ({
      id: d.id,
      sessionId: d.sessionId,
      participantId: d.participantId,
      at: d.at,
      skillName: d.skillName ?? d.skillId ?? '',
      questionId: d.questionId ?? '',
      rule: d.rule,
      reason: d.reason,
      masteryBand: (d.masteryBand ?? 'medium') as DecisionLogEntry['masteryBand'],
      probability: d.probability ?? 0,
      configVersion: d.configVersion ?? '',
      context: 'study',
    }));
    res.json(out);
  }),
);

// ------------------------------------------------------------ export
async function exportRows(dataset: string): Promise<Record<string, unknown>[]> {
  const study = await getStudy();
  const enrollments = await EnrollmentModel.find({ studyId: study.studyId }).lean();
  const cond = Object.fromEntries(enrollments.map((e) => [e.participantId, e.condition ?? '']));
  const pids = enrollments.map((e) => e.participantId);
  switch (dataset) {
    case 'participants':
      return (await participantRows()).map((r) => {
        const e = enrollments.find((x) => x.participantId === r.participantId);
        return {
          participant_id: r.participantId,
          condition: r.condition,
          assignment_method: e?.assignmentMethod ?? '',
          stratum: e?.assignmentStratum ?? '',
          stage: r.stage,
          consent_study: r.consentStudy,
          consent_webcam: r.consentWebcam,
          pretest_pct: r.pretestPct,
          posttest_pct: r.posttestPct,
          valid_windows: r.validWindows,
          total_windows: r.totalWindows,
          high_engagement_pct: r.highEngagementPct,
          mean_ordinal: r.meanOrdinal,
          assigned_at: r.assignedAt ?? '',
          flags: r.flags.join('; '),
        };
      });
    case 'interactions':
      return (
        await AttemptModel.find({ context: 'study', participantId: { $in: pids } })
          .sort({ at: 1 })
          .lean()
      ).map((a) => ({
        participant_id: a.participantId,
        condition: cond[a.participantId] ?? '',
        session_id: a.sessionId,
        question_id: a.questionId,
        skill_id: a.skillId,
        difficulty: a.difficulty,
        correct: a.correct,
        response_ms: a.responseMs ?? '',
        at: a.at,
      }));
    case 'engagement_windows':
      return (
        await EngagementWindowModel.find({ context: 'study', participantId: { $in: pids } })
          .sort({ timestamp: 1 })
          .lean()
      ).map((w) => ({
        participant_id: w.participantId,
        condition: cond[w.participantId] ?? '',
        session_id: w.sessionId,
        window_id: w.windowId,
        timestamp: w.timestamp,
        quality: w.quality,
        level: w.level ?? '',
        confidence: w.confidence ?? '',
        model_version: w.modelVersion,
      }));
    case 'decisions':
      return (
        await DecisionModel.find({ context: 'study', participantId: { $in: pids } })
          .sort({ at: 1 })
          .lean()
      ).map((d) => ({
        participant_id: d.participantId,
        condition: d.condition ?? cond[d.participantId] ?? '',
        session_id: d.sessionId,
        at: d.at,
        skill_id: d.skillId ?? '',
        question_id: d.questionId ?? '',
        rule: d.rule,
        reason: d.reason,
        mastery_band: d.masteryBand ?? '',
        probability: d.probability ?? '',
        config_version: d.configVersion ?? '',
      }));
    case 'assessments':
      return (
        await AssessmentResultModel.find({ studyId: study.studyId }).sort({ submittedAt: 1 }).lean()
      ).flatMap((r) =>
        (r.answers ?? []).map((a) => ({
          participant_id: r.participantId,
          condition: cond[r.participantId] ?? '',
          kind: r.kind,
          question_id: a.questionId,
          skill_id: a.skillId,
          correct: a.correct,
          submitted_at: r.submittedAt,
          score_pct: r.scorePct,
        })),
      );
    default:
      throw badRequest('Unknown dataset.');
  }
}

researchRouter.post(
  '/export',
  ah(async (req, res) => {
    const body = z
      .object({
        dataset: z.enum(['participants', 'interactions', 'engagement_windows', 'decisions', 'assessments']),
        format: z.enum(['csv', 'json']).default('csv'),
      })
      .parse(req.body);
    const rows = await exportRows(body.dataset);
    await audit(
      actorOf(req),
      'research.exported',
      body.dataset,
      'experiment',
      'info',
      `format=${body.format}, rows=${rows.length}, context=study`,
    );
    const stamp = new Date().toISOString().slice(0, 10);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="learnerloop_${body.dataset}_${stamp}.${body.format}"`,
    );
    res.setHeader('Cache-Control', 'no-store');
    if (body.format === 'json') return res.type('application/json').send(JSON.stringify(rows, null, 2));
    res.type('text/csv').send(toCsv(rows));
  }),
);
