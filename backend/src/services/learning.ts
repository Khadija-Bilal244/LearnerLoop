/**
 * Learning sessions: everyday practice and the study session (report Sections 5.5, 5.6, UC-05, UC-13).
 */
import {
  AttemptModel,
  DecisionModel,
  EngagementWindowModel,
  EnrollmentModel,
  MasterySnapshotModel,
  QuestionModel,
  SessionModel,
} from '../models/index.js';
import { conflict, notFound } from '../lib/errors.js';
import { newId, nowIso } from '../lib/util.js';
import type {
  ContentTree,
  Enrollment,
  LearningActivity,
  MasterySnapshot,
  PlatformConfig,
  PracticeScope,
  Question,
  SessionMode,
  SessionSettings,
  SessionState,
  SessionSummary,
  Skill,
} from '../types/contract.js';
import type { AuthUser } from '../middleware/auth.js';
import { fixedSequence, selectNext } from './engine.js';
import { estimateMastery, toSnapshot, type HistoryItem, type MasteryResult } from './mastery.js';
import { publicQuestion, toQuestion } from './grading.js';
import { getConfig, getStudy, getTree } from './platform.js';
import { summarizeEngagement } from './engagement.js';

export type SessionDoc = Awaited<ReturnType<typeof loadSessionDoc>>;

export async function loadSessionDoc(userId: string, sessionId: string) {
  const s = await SessionModel.findOne({ sessionId, userId });
  if (!s) throw notFound('Session not found.');
  return s;
}

// ------------------------------------------------------------ enrolment helpers
export async function latestEnrollment(userId: string) {
  return EnrollmentModel.findOne({ userId }).sort({ createdAt: -1 });
}

export function isActive(e: { stage: string } | null | undefined) {
  return !!e && !['complete', 'withdrawn'].includes(e.stage);
}

export function toEnrollment(e: Record<string, unknown>): Enrollment {
  // The participant's own view never includes the condition (blinding).
  return {
    studyId: e.studyId as string,
    studyTitle: e.studyTitle as string,
    studyTopicIds: (e.studyTopicIds as string[]) ?? [],
    participantId: e.participantId as string,
    stage: e.stage as Enrollment['stage'],
    consent: (e.consent as Enrollment['consent']) ?? null,
    pretestSubmittedAt: (e.pretestSubmittedAt as string) ?? undefined,
    posttestSubmittedAt: (e.posttestSubmittedAt as string) ?? undefined,
    activeSessionId: (e.activeSessionId as string) ?? undefined,
    sessionCompletedAt: (e.sessionCompletedAt as string) ?? undefined,
  };
}

export async function lockedTopicsFor(userId: string): Promise<string[]> {
  const e = await latestEnrollment(userId);
  return isActive(e) ? (e!.studyTopicIds ?? []) : [];
}

// ------------------------------------------------------------ mastery
export async function historyOf(
  userId: string,
): Promise<(HistoryItem & { at: string; sessionId: string; context: string })[]> {
  const rows = await AttemptModel.find(
    { userId },
    { skillId: 1, correct: 1, at: 1, sessionId: 1, context: 1 },
  )
    .sort({ at: 1 })
    .lean();
  return rows.map((r) => ({
    skillId: r.skillId,
    correct: !!r.correct,
    at: r.at,
    sessionId: r.sessionId,
    context: r.context,
  }));
}

export async function masteryFor(userId: string, skills: Skill[]) {
  const history = await historyOf(userId);
  const result = await estimateMastery(history, skills);
  return { history, result, snapshot: toSnapshot(result, skills, history) };
}

// ------------------------------------------------------------ settings and state
export function settingsFor(
  mode: SessionMode,
  cfg: PlatformConfig,
  webcamConsented: boolean,
): SessionSettings {
  return {
    inferenceIntervalSec: cfg.engagement.inferenceIntervalSec,
    framesPerWindow: cfg.engagement.framesPerWindow,
    masteryLowBelow: cfg.mastery.lowBelow,
    masteryHighAbove: cfg.mastery.highAbove,
    showMastery: mode === 'practice' ? true : cfg.student.showMastery,
    tutorEnabled: cfg.tutor.enabled,
    webcamConsented,
  };
}

export async function webcamAllowed(user: AuthUser, mode: SessionMode) {
  if (mode === 'practice') return !!user.practiceWebcam;
  const e = await latestEnrollment(user.id);
  return !!(isActive(e) && e!.consent?.webcam);
}

export async function toState(
  s: NonNullable<SessionDoc>,
  user: AuthUser,
  cfg?: PlatformConfig,
): Promise<SessionState> {
  const config = cfg ?? (await getConfig());
  return {
    sessionId: s.sessionId,
    mode: s.mode as SessionMode,
    scope: s.scope?.label
      ? ({
          topicId: s.scope.topicId ?? undefined,
          skillId: s.scope.skillId ?? undefined,
          label: s.scope.label,
        } as PracticeScope)
      : undefined,
    startedAt: s.startedAt,
    durationLimitSec: s.durationLimitSec ?? 0,
    activityLimit: s.activityLimit ?? 0,
    activitiesCompleted: s.activitiesCompleted ?? 0,
    current: (s.current as LearningActivity) ?? null,
    mastery: (s.mastery as MasterySnapshot) ?? null,
    dktStatus: (s.dktStatus as SessionState['dktStatus']) ?? 'ok',
    completed: !!s.completed,
    completedReason: (s.completedReason as SessionState['completedReason']) ?? undefined,
    settings: settingsFor(s.mode as SessionMode, config, await webcamAllowed(user, s.mode as SessionMode)),
  };
}

// ------------------------------------------------------------ selection
async function bankFor(mode: SessionMode, topicIds?: string[]): Promise<Question[]> {
  const pool = mode === 'study' ? 'study_practice' : 'practice';
  const filter: Record<string, unknown> = { pool, status: 'published' };
  if (topicIds) filter.topicId = { $in: topicIds };
  return (await QuestionModel.find(filter).lean()).map(toQuestion);
}

/** Chooses the next activity (engine or fixed sequence), logs the decision and stores it on the session. */
export async function advance(
  s: NonNullable<SessionDoc>,
  user: AuthUser,
  tree: ContentTree,
  cfg: PlatformConfig,
  mastery: MasteryResult,
) {
  const position = (s.activitiesCompleted ?? 0) + 1;
  const skillName = (id: string) => tree.skills.find((k) => k.id === id)?.name ?? id;
  const make = (q: Question, kind: LearningActivity['kind']): LearningActivity => ({
    activityId: newId('act'),
    kind,
    skillId: q.skillId,
    skillName: skillName(q.skillId),
    question: publicQuestion(q),
    position,
  });

  if (s.mode === 'study' && s.condition === 'non_adaptive') {
    const nextId = (s.sequence ?? []).find((id) => !s.served.includes(id));
    const qd = nextId ? await QuestionModel.findOne({ id: nextId }).lean() : null;
    if (!qd) return null;
    const q = toQuestion(qd);
    s.served.push(q.id);
    return make(q, 'practice');
  }

  let skills: string[];
  let prerequisites: Record<string, string[]>;
  let reviewable: string[] = [];
  let items: Question[];
  const locked = await lockedTopicsFor(user.id);
  if (s.mode === 'study') {
    const study = await getStudy();
    skills = study.skills.map((k) => k.skillId);
    prerequisites = Object.fromEntries(study.skills.map((k) => [k.skillId, k.prerequisites]));
    items = await bankFor('study', study.topicIds);
  } else {
    const allowed = tree.skills.filter((k) => !locked.includes(k.topicId));
    skills = s.scope?.skillId
      ? [s.scope.skillId]
      : s.scope?.topicId
        ? allowed.filter((k) => k.topicId === s.scope!.topicId).map((k) => k.id)
        : allowed.map((k) => k.id);
    prerequisites = Object.fromEntries(tree.skills.map((k) => [k.id, k.prerequisites]));
    reviewable = allowed.map((k) => k.id);
    items = await bankFor('practice', [...new Set(allowed.map((k) => k.topicId))]);
  }

  const decision = selectNext({
    skills,
    prerequisites,
    reviewableSkills: reviewable,
    estimates: mastery.estimates,
    items,
    served: s.served,
    allowRepeat: s.mode === 'practice',
    lastAnswer: s.lastAnswer?.skillId
      ? {
          skillId: s.lastAnswer.skillId,
          difficulty: s.lastAnswer.difficulty as 1 | 2 | 3,
          correct: !!s.lastAnswer.correct,
        }
      : null,
    wrongStreak: s.wrongStreak ?? 0,
    lowBelow: cfg.mastery.lowBelow,
    highAbove: cfg.mastery.highAbove,
    stepDown: cfg.engine.recentErrorStepDown,
    skillName,
  });
  if (!decision) return null;
  s.served.push(decision.question.id);
  await DecisionModel.create({
    id: newId('d'),
    sessionId: s.sessionId,
    userId: user.id,
    participantId: user.participantId ?? '',
    at: nowIso(),
    skillId: decision.targetSkillId,
    skillName: skillName(decision.targetSkillId),
    questionId: decision.question.id,
    rule: decision.rule,
    reason: decision.reason,
    masteryBand: decision.band,
    probability: decision.probability,
    recentIncorrect: s.wrongStreak ?? 0,
    configVersion: cfg.version,
    context: s.mode,
    condition: s.condition ?? undefined,
  });
  return make(decision.question, decision.kind);
}

export function checkLimits(s: NonNullable<SessionDoc>) {
  if (s.completed) return;
  if ((s.activitiesCompleted ?? 0) >= (s.activityLimit ?? Infinity)) {
    s.completed = true;
    s.completedReason = 'activity_limit';
  } else if (s.durationLimitSec && (Date.now() - Date.parse(s.startedAt)) / 1000 >= s.durationLimitSec) {
    s.completed = true;
    s.completedReason = 'time_limit';
  }
}

/** Closes a session; a finished study session moves the participant on to the post-test. */
export async function finish(s: NonNullable<SessionDoc>, reason?: SessionState['completedReason']) {
  if (!s.endedAt) s.endedAt = nowIso();
  s.completed = true;
  if (!s.completedReason && reason) s.completedReason = reason;
  s.current = null;
  if (s.mode === 'study') {
    await EnrollmentModel.updateOne(
      { userId: s.userId, studyId: s.studyId, stage: 'learning' },
      { $set: { stage: 'posttest', sessionCompletedAt: nowIso() }, $unset: { activeSessionId: 1 } },
    );
  }
}

export async function createSession(
  user: AuthUser,
  mode: SessionMode,
  opts: { scope?: PracticeScope; condition?: string | null; studyId?: string },
) {
  const [cfg, tree] = await Promise.all([getConfig(), getTree()]);
  const m = await masteryFor(user.id, tree.skills);
  const s = new SessionModel({
    sessionId: newId('ses'),
    userId: user.id,
    participantId: user.participantId ?? '',
    mode,
    scope: opts.scope,
    studyId: opts.studyId,
    condition: opts.condition ?? null,
    startedAt: nowIso(),
    durationLimitSec: mode === 'study' ? cfg.session.durationMin * 60 : 0,
    activityLimit: mode === 'study' ? cfg.session.activityLimit : cfg.practice.questionsPerSession,
    activitiesCompleted: 0,
    mastery: m.snapshot,
    dktStatus: m.result.status,
    served: [],
    startMastery: m.result.estimates,
    configVersion: cfg.version,
  });
  if (mode === 'study' && opts.condition === 'non_adaptive') {
    const study = await getStudy();
    const items = await bankFor('study', study.topicIds);
    s.sequence = fixedSequence(
      study.skills.map((k) => k.skillId),
      items,
    );
  }
  s.current = await advance(s, user, tree, cfg, m.result);
  await s.save();
  return { s, cfg };
}

// ------------------------------------------------------------ summaries
export async function summaryOf(
  s: NonNullable<SessionDoc> | Record<string, unknown>,
  tree: ContentTree,
  cfg: PlatformConfig,
): Promise<SessionSummary> {
  const doc = s as Record<string, unknown> & { sessionId: string; userId: string };
  const [attempts, windows, enrollment] = await Promise.all([
    AttemptModel.find({ sessionId: doc.sessionId }, { skillId: 1 }).lean(),
    EngagementWindowModel.find(
      { sessionId: doc.sessionId },
      { quality: 1, level: 1, modelVersion: 1 },
    ).lean(),
    doc.mode === 'study'
      ? EnrollmentModel.findOne({ userId: doc.userId, studyId: doc.studyId }).lean()
      : null,
  ]);
  const last = await MasterySnapshotModel.findOne({ userId: doc.userId, sessionId: doc.sessionId })
    .sort({ computedAt: -1 })
    .lean();
  const after: Record<string, number> = Object.fromEntries(
    (last?.estimates ?? []).map((e) => [e.skillId!, e.probability!]),
  );
  const before = (doc.startMastery as Record<string, number>) ?? {};
  const touched = [...new Set(attempts.map((a) => a.skillId))];
  const scope = doc.scope as { label?: string } | undefined;
  return {
    sessionId: doc.sessionId,
    mode: doc.mode as SessionMode,
    scopeLabel:
      doc.mode === 'study' ? (enrollment?.studyTitle ?? 'Study session') : (scope?.label ?? 'Mixed practice'),
    startedAt: doc.startedAt as string,
    endedAt: (doc.endedAt as string) ?? nowIso(),
    answered: (doc.answered as number) ?? 0,
    correct: (doc.correct as number) ?? 0,
    skills: touched.map((sid) => ({
      skillId: sid,
      skillName: tree.skills.find((k) => k.id === sid)?.name ?? sid,
      before: before[sid] ?? null,
      after: after[sid] ?? before[sid] ?? 0.35,
    })),
    engagement: windows.length
      ? summarizeEngagement(
          windows.map((w) => ({ quality: w.quality as never, level: (w.level ?? undefined) as never })),
          cfg.engagement.highLevels,
          windows[windows.length - 1].modelVersion,
        )
      : null,
  };
}

export async function ensureSessionOpen(s: NonNullable<SessionDoc>) {
  if (s.completed) throw conflict('This session has ended.');
}
