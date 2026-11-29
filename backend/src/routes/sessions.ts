/**
 * Learning sessions (UC-05, UC-07, UC-08, UC-09, UC-13): the study session, everyday practice,
 * answers, next activity, tutor and engagement windows.
 */
import { Router } from 'express';
import multer from 'multer';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import {
  AttemptModel,
  EngagementEventModel,
  EngagementWindowModel,
  MasterySnapshotModel,
  QuestionModel,
  SessionModel,
  TutorMessageModel,
} from '../models/index.js';
import { ah, newId, nowIso } from '../lib/util.js';
import { badRequest, conflict, forbidden, HttpError, notFound } from '../lib/errors.js';
import { currentUser, requireRole } from '../middleware/auth.js';
import { env } from '../config/env.js';
import { getConfig, getTree } from '../services/platform.js';
import {
  advance,
  checkLimits,
  createSession,
  finish,
  latestEnrollment,
  loadSessionDoc,
  lockedTopicsFor,
  masteryFor,
  summaryOf,
  toState,
  webcamAllowed,
} from '../services/learning.js';
import { displayAnswer, isCorrect, toQuestion } from '../services/grading.js';
import { tutorReply } from '../services/tutor.js';
import { classifyWindow } from '../services/engagement.js';
import type {
  AnswerFeedback,
  EngagementPrediction,
  PracticeScope,
  SessionMode,
  TutorMessage,
} from '../types/contract.js';

export const sessionsRouter = Router();
sessionsRouter.use(requireRole('student'));

// ------------------------------------------------------------ study session
sessionsRouter.post(
  '/sessions',
  ah(async (req, res) => {
    const u = currentUser(req);
    const e = await latestEnrollment(u.id);
    if (!e || e.stage !== 'learning') throw conflict('The study session is not available at this stage.');
    if (!e.consent?.webcam)
      throw conflict('Webcam consent is required before the study session can start.', 'WEBCAM_REQUIRED');
    let s = await SessionModel.findOne({ userId: u.id, mode: 'study', studyId: e.studyId, completed: false });
    const cfg = await getConfig();
    if (!s) {
      if (!e.condition) throw conflict('Your study place has not been assigned yet. Try again in a moment.');
      s = (await createSession(u, 'study', { condition: e.condition, studyId: e.studyId })).s;
      e.activeSessionId = s.sessionId;
      await e.save();
      if (!s.current) {
        await finish(s, 'sequence_end');
        await s.save();
      }
    } else {
      checkLimits(s);
      if (s.completed) {
        await finish(s);
        await s.save();
      }
    }
    res.json(await toState(s, u, cfg));
  }),
);

// ------------------------------------------------------------ everyday practice
sessionsRouter.post(
  '/practice',
  ah(async (req, res) => {
    const u = currentUser(req);
    const body = z
      .object({ topicId: z.string().max(60).optional(), skillId: z.string().max(60).optional() })
      .parse(req.body ?? {});
    const tree = await getTree();
    const locked = await lockedTopicsFor(u.id);
    let scope: PracticeScope = { label: 'Mixed practice' };
    if (body.skillId) {
      const sk = tree.skills.find((k) => k.id === body.skillId);
      if (!sk) throw notFound('Skill not found.');
      if (locked.includes(sk.topicId))
        throw conflict('This topic is paused while you take part in a study on it.', 'TOPIC_PAUSED');
      scope = { skillId: sk.id, topicId: sk.topicId, label: sk.name };
    } else if (body.topicId) {
      const t = tree.topics.find((x) => x.id === body.topicId);
      if (!t) throw notFound('Topic not found.');
      if (locked.includes(t.id))
        throw conflict('This topic is paused while you take part in a study on it.', 'TOPIC_PAUSED');
      scope = { topicId: t.id, label: t.title };
    }
    const open = await SessionModel.find({ userId: u.id, mode: 'practice', completed: false });
    const same = open.find(
      (s) =>
        s.scope?.label === scope.label &&
        (s.scope?.skillId ?? undefined) === scope.skillId &&
        (s.scope?.topicId ?? undefined) === scope.topicId &&
        s.current,
    );
    if (same) return res.json(await toState(same, u));
    for (const s of open) {
      await finish(s, 'ended_by_student');
      await s.save();
    }
    const { s, cfg } = await createSession(u, 'practice', { scope });
    if (!s.current) {
      await SessionModel.deleteOne({ sessionId: s.sessionId });
      throw conflict('There are no questions available for this selection yet.', 'NO_QUESTIONS');
    }
    res.status(201).json(await toState(s, u, cfg));
  }),
);

// ------------------------------------------------------------ session state
sessionsRouter.get(
  '/sessions/:id',
  ah(async (req, res) => {
    const u = currentUser(req);
    const s = await loadSessionDoc(u.id, req.params.id);
    if (!s.completed) {
      checkLimits(s);
      if (s.completed) {
        await finish(s);
        await s.save();
      }
    }
    res.json(await toState(s, u));
  }),
);

const answerSchema = z.object({
  activityId: z.string().max(60),
  questionId: z.string().max(80),
  answer: z.string().max(200),
  responseTimeMs: z
    .number()
    .nonnegative()
    .max(24 * 3600 * 1000)
    .optional(),
});

sessionsRouter.post(
  '/sessions/:id/answers',
  ah(async (req, res) => {
    const u = currentUser(req);
    const body = answerSchema.parse(req.body);
    const s = await loadSessionDoc(u.id, req.params.id);
    if (s.completed) throw conflict('This session has ended.', 'SESSION_ENDED');
    const current = s.current as { activityId: string; question: { id: string } } | null;
    if (!current || current.question.id !== body.questionId || current.activityId !== body.activityId)
      throw conflict('This question is no longer active.', 'STALE_ACTIVITY');
    if (s.lastAnswer?.activityId === body.activityId)
      throw conflict('This question has already been answered.', 'ALREADY_ANSWERED');
    const qd = await QuestionModel.findOne({ id: body.questionId }).lean();
    if (!qd) throw notFound('Question not found.');
    const q = toQuestion(qd);
    const correct = isCorrect(q, body.answer);
    const at = nowIso();
    const attemptId = newId('at');
    await AttemptModel.create({
      id: attemptId,
      userId: u.id,
      participantId: u.participantId ?? '',
      sessionId: s.sessionId,
      activityId: body.activityId,
      questionId: q.id,
      skillId: q.skillId,
      difficulty: q.difficulty,
      pool: q.pool,
      context: s.mode,
      answer: body.answer,
      correct,
      responseMs: body.responseTimeMs,
      at,
    });
    s.wrongStreak = correct ? 0 : s.lastAnswer?.skillId === q.skillId ? (s.wrongStreak ?? 0) + 1 : 1;
    s.lastAnswer = { activityId: body.activityId, skillId: q.skillId, difficulty: q.difficulty, correct };
    s.answered = (s.answered ?? 0) + 1;
    if (correct) s.correct = (s.correct ?? 0) + 1;
    s.activitiesCompleted = (s.activitiesCompleted ?? 0) + 1;

    const tree = await getTree();
    const m = await masteryFor(u.id, tree.skills);
    s.mastery = m.snapshot;
    s.dktStatus = m.result.status;
    await MasterySnapshotModel.create({
      userId: u.id,
      sessionId: s.sessionId,
      attemptId,
      modelVersion: m.result.modelVersion,
      dktStatus: m.result.status,
      estimates: Object.entries(m.result.estimates).map(([skillId, probability]) => ({
        skillId,
        probability,
      })),
      attemptedSkillIds: m.snapshot.attemptedSkillIds,
      computedAt: m.snapshot.computedAt,
    });
    checkLimits(s);
    await s.save();
    const fb: AnswerFeedback = {
      correct,
      correctAnswer: displayAnswer(q),
      explanation: q.explanation ?? '',
      mastery: m.snapshot,
      dktStatus: m.result.status,
      sessionComplete: !!s.completed,
    };
    res.json(fb);
  }),
);

sessionsRouter.post(
  '/sessions/:id/next',
  ah(async (req, res) => {
    const u = currentUser(req);
    const s = await loadSessionDoc(u.id, req.params.id);
    const cfg = await getConfig();
    checkLimits(s);
    const current = s.current as { activityId: string } | null;
    const answered = !current || s.lastAnswer?.activityId === current.activityId;
    if (!s.completed && answered) {
      const tree = await getTree();
      const m = await masteryFor(u.id, tree.skills);
      s.current = await advance(s, u, tree, cfg, m.result);
      s.mastery = m.snapshot;
      s.dktStatus = m.result.status;
      if (!s.current) {
        s.completed = true;
        s.completedReason = 'sequence_end';
      }
    }
    if (s.completed) await finish(s);
    s.markModified('current');
    await s.save();
    res.json(await toState(s, u, cfg));
  }),
);

sessionsRouter.post(
  '/sessions/:id/end',
  ah(async (req, res) => {
    const u = currentUser(req);
    const s = await loadSessionDoc(u.id, req.params.id);
    if (s.mode === 'study') throw conflict('Study sessions end when the time or activity limit is reached.');
    await finish(s, 'ended_by_student');
    await s.save();
    const [tree, cfg] = await Promise.all([getTree(), getConfig()]);
    res.json(await summaryOf(s.toObject(), tree, cfg));
  }),
);

sessionsRouter.get(
  '/sessions/:id/summary',
  ah(async (req, res) => {
    const u = currentUser(req);
    const s = await loadSessionDoc(u.id, req.params.id);
    const [tree, cfg] = await Promise.all([getTree(), getConfig()]);
    res.json(await summaryOf(s.toObject(), tree, cfg));
  }),
);

// ------------------------------------------------------------ tutor
const toMessage = (m: Record<string, unknown>): TutorMessage => ({
  id: m.id as string,
  role: m.role as TutorMessage['role'],
  content: m.content as string,
  intent: (m.intent as TutorMessage['intent']) ?? undefined,
  createdAt: m.createdAt as string,
});

sessionsRouter.get(
  '/sessions/:id/tutor',
  ah(async (req, res) => {
    const u = currentUser(req);
    const s = await loadSessionDoc(u.id, req.params.id);
    const cfg = await getConfig();
    const msgs = await TutorMessageModel.find({ sessionId: s.sessionId, userId: u.id })
      .sort({ createdAt: 1 })
      .lean();
    res.json({
      messages: msgs.map(toMessage),
      quota: { used: s.tutorUsed ?? 0, limit: cfg.tutor.requestsPerSession },
    });
  }),
);

const tutorLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: env.NODE_ENV === 'test' ? 1000 : 12,
  keyGenerator: (req) => req.user?.id ?? req.ip ?? 'anon',
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: (_req, res) =>
    res
      .status(429)
      .json({ message: 'You are asking very quickly. Wait a moment and try again.', code: 'RATE_LIMITED' }),
});

sessionsRouter.post(
  '/sessions/:id/tutor',
  tutorLimiter,
  ah(async (req, res) => {
    const u = currentUser(req);
    const body = z
      .object({
        intent: z.enum(['explain', 'example', 'hint', 'clarify', 'alternative', 'practice']),
        message: z.string().trim().min(1).max(1000),
        questionId: z.string().max(80).optional(),
      })
      .parse(req.body);
    const s = await loadSessionDoc(u.id, req.params.id);
    const cfg = await getConfig();
    if (!cfg.tutor.enabled)
      throw new HttpError(503, 'The tutor is switched off right now.', 'TUTOR_DISABLED');
    if (s.completed) throw conflict('This session has ended.', 'SESSION_ENDED');
    // Atomically take one request from the quota.
    const taken = await SessionModel.findOneAndUpdate(
      { sessionId: s.sessionId, tutorUsed: { $lt: cfg.tutor.requestsPerSession } },
      { $inc: { tutorUsed: 1 } },
      { new: true },
    );
    if (!taken) throw new HttpError(429, 'You have used all tutor requests for this session.', 'TUTOR_QUOTA');

    // Only the active question may be discussed; the tutor never sees other items.
    const current = s.current as { question?: { id: string } } | null;
    const qid =
      body.questionId && current?.question?.id === body.questionId ? body.questionId : current?.question?.id;
    const qd = qid ? await QuestionModel.findOne({ id: qid }).lean() : null;
    const q = qd ? toQuestion(qd) : undefined;
    const tree = await getTree();
    const est =
      (s.mastery as { estimates?: { skillId: string; probability: number }[] } | null)?.estimates ?? [];
    const mastery = q ? (est.find((e) => e.skillId === q.skillId)?.probability ?? 0.35) : 0.35;
    const history = await TutorMessageModel.find({ sessionId: s.sessionId }).sort({ createdAt: 1 }).lean();
    const lastAnswer =
      q &&
      s.lastAnswer?.activityId &&
      (s.current as { activityId?: string })?.activityId === s.lastAnswer.activityId
        ? (await AttemptModel.findOne({ sessionId: s.sessionId, activityId: s.lastAnswer.activityId }).lean())
            ?.answer
        : undefined;

    const createdAt = nowIso();
    await TutorMessageModel.create({
      id: newId('m'),
      sessionId: s.sessionId,
      userId: u.id,
      role: 'student',
      content: body.message,
      intent: body.intent,
      questionId: q?.id,
      createdAt,
    });
    const out = await tutorReply({
      intent: body.intent,
      message: body.message,
      question: q,
      skillName: q ? tree.skills.find((k) => k.id === q.skillId)?.name : undefined,
      mastery,
      lowBelow: cfg.mastery.lowBelow,
      lastAnswer: lastAnswer ?? undefined,
      history: history.map((h) => ({ role: h.role as 'student' | 'tutor', content: h.content })),
    });
    const reply = await TutorMessageModel.create({
      id: newId('m'),
      sessionId: s.sessionId,
      userId: u.id,
      role: 'tutor',
      content: out.content,
      intent: body.intent,
      questionId: q?.id,
      filtered: out.filtered,
      source: out.source,
      createdAt: new Date(Date.parse(createdAt) + 1).toISOString(),
    });
    res.json({
      reply: toMessage(reply.toObject()),
      quota: { used: taken.tutorUsed ?? 0, limit: cfg.tutor.requestsPerSession },
    });
  }),
);

// ------------------------------------------------------------ engagement
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { files: 12, fileSize: 2 * 1024 * 1024, fields: 4 },
  fileFilter: (_req, file, cb) => cb(null, /^image\/(jpeg|png|webp)$/.test(file.mimetype)),
});

async function engagementSession(
  userId: string,
  sessionId: string,
  user: Parameters<typeof webcamAllowed>[0],
) {
  const s = await loadSessionDoc(userId, sessionId);
  if (s.completed) throw conflict('This session has ended.', 'SESSION_ENDED');
  if (!(await webcamAllowed(user, s.mode as SessionMode)))
    throw forbidden('Webcam estimation is not switched on for this session.');
  return s;
}

sessionsRouter.post(
  '/sessions/:id/engagement/windows',
  upload.array('frames', 12),
  ah(async (req, res) => {
    const u = currentUser(req);
    const s = await engagementSession(u.id, req.params.id, u);
    const frames = (req.files as Express.Multer.File[] | undefined) ?? [];
    if (!frames.length) throw badRequest('No frames were received.');
    const cfg = await getConfig();
    const verdict = await classifyWindow(frames, cfg.engagement.confidenceThreshold);
    // Frames are discarded here: only the label below is stored.
    const capturedAt =
      typeof req.body?.capturedAt === 'string' ? String(req.body.capturedAt).slice(0, 40) : undefined;
    const pred: EngagementPrediction = { windowId: newId('w'), timestamp: nowIso(), ...verdict };
    await EngagementWindowModel.create({
      ...pred,
      sessionId: s.sessionId,
      userId: u.id,
      participantId: u.participantId ?? '',
      context: s.mode,
      capturedAt,
    });
    res.json(pred);
  }),
);

sessionsRouter.post(
  '/sessions/:id/engagement/events',
  ah(async (req, res) => {
    const u = currentUser(req);
    const body = z
      .object({
        type: z.enum(['interrupted', 'declined', 'unavailable', 'resumed', 'paused']),
        at: z.string().max(40).optional(),
      })
      .parse(req.body);
    const s = await loadSessionDoc(u.id, req.params.id);
    const at = nowIso();
    await EngagementEventModel.create({ sessionId: s.sessionId, userId: u.id, type: body.type, at });
    if (body.type === 'interrupted' && !s.completed && (await webcamAllowed(u, s.mode as SessionMode))) {
      await EngagementWindowModel.create({
        windowId: newId('w'),
        sessionId: s.sessionId,
        userId: u.id,
        participantId: u.participantId ?? '',
        context: s.mode,
        timestamp: at,
        quality: 'interrupted',
        modelVersion: 'n/a',
      });
    }
    res.json({});
  }),
);
