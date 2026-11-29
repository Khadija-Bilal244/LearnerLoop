/* eslint-disable @typescript-eslint/no-explicit-any -- request bodies are untyped in the demo router */
/**
 * In-browser demo API, enabled with VITE_USE_MOCK=true (`npm run dev:mock`).
 *
 * Everything here is SYNTHETIC. Mastery values come from a toy update rule, not a
 * trained DKT model; engagement predictions are random; class and participant data is
 * generated. The UI shows a persistent banner whenever this adapter is active.
 *
 * It doubles as a reference implementation of the API contract in README.md.
 */
import {
  AxiosError,
  AxiosHeaders,
  type AxiosAdapter,
  type AxiosInstance,
  type AxiosResponse,
  type InternalAxiosRequestConfig,
} from 'axios';
import { STUDY_POOLS } from '@/types';
import type {
  AnswerFeedback,
  AuditEntry,
  BankCoverage,
  ClassInsights,
  Condition,
  ConsentRecord,
  DecisionLogEntry,
  Difficulty,
  EngagementLevel,
  EngagementPrediction,
  Enrollment,
  ExperimentSession,
  LearnOverview,
  LearningActivity,
  MasterySnapshot,
  ModelCard,
  ParticipantRow,
  PlatformConfig,
  PracticeScope,
  Question,
  Role,
  SessionState,
  SessionSummary,
  StudyBankCoverage,
  StudyContent,
  StudyProtocol,
  TutorMessage,
  User,
  WindowQuality,
} from '@/types';
import { buildDemoBank, demoTree, fixedSequence } from './content';
import { masteryBand, summarizeEngagement } from '@/lib/metrics';
import { demoEstimates, selectNext } from '@/lib/engine';

const DB_KEY = 'learnerloop-demo-db-v5';
const DEMO_PASSWORD = 'demo1234';
const STUDY_TOPICS = ['t1'];
const PRIOR = 0.35;

// ---------- seeded RNG ----------
function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const id = (p: string) => `${p}_${Math.random().toString(36).slice(2, 10)}`;
const now = () => new Date().toISOString();

// ---------- state ----------
interface Interaction {
  skillId: string;
  questionId: string;
  correct: boolean;
  at: string;
  sessionId: string;
  context: 'practice' | 'study';
}
interface SessionInternal {
  state: SessionState;
  startMastery: Record<string, number>;
  served: string[];
  lastAnswer?: { skillId: string; difficulty: Difficulty; correct: boolean };
  /** Consecutive wrong answers on lastAnswer.skillId. */
  wrongStreak: number;
  tutorUsed: number;
  tutor: TutorMessage[];
  windows: EngagementPrediction[];
  answered: number;
  correct: number;
  endedAt?: string;
}
interface StudentState {
  participantId: string;
  enrollment: Enrollment | null;
  condition: Condition | null;
  pretestPct?: number;
  posttestPct?: number;
  history: Interaction[];
  sessions: SessionInternal[];
  practiceWebcam: boolean;
}
interface DB {
  users: (User & { password: string })[];
  currentUserId: string | null;
  students: Record<string, StudentState>;
  questions: Question[];
  tree: typeof demoTree;
  config: PlatformConfig;
  protocol: StudyProtocol;
  audit: AuditEntry[];
  decisions: DecisionLogEntry[];
  models: ModelCard[];
  synthetic: ParticipantRow[];
  overrides: Record<string, Condition>;
}

function mkUser(uid: string, name: string, email: string, role: Role, participantId?: string) {
  return {
    id: uid,
    name,
    email,
    role,
    participantId,
    active: true,
    createdAt: '2026-09-01T09:00:00.000Z',
    password: DEMO_PASSWORD,
  };
}
function newStudent(pid: string): StudentState {
  return {
    participantId: pid,
    enrollment: null,
    condition: null,
    history: [],
    sessions: [],
    practiceWebcam: false,
  };
}
function newEnrollment(pid: string, p: StudyProtocol): Enrollment {
  return {
    studyId: p.studyId,
    studyTitle: p.title,
    studyTopicIds: p.topicIds,
    participantId: pid,
    stage: 'consent',
    consent: null,
  };
}
function audit(
  actor: string,
  actorRole: Role,
  action: string,
  target: string,
  category: AuditEntry['category'],
  level: AuditEntry['level'],
  detail?: string,
): AuditEntry {
  return { id: id('a'), at: now(), actor, actorRole, action, target, category, level, detail };
}

function freshDb(): DB {
  const protocol: StudyProtocol = {
    studyId: 'study-2026-a',
    title: 'Adaptive vs fixed practice: fractions, decimals and percentages',
    topicIds: STUDY_TOPICS,
    inviteCode: 'LOOP-2026',
    enrollmentOpen: true,
    version: 'protocol-1.0',
    lockedAt: null,
    assignment: 'stratified_random',
    primaryOutcomes: ['Learning gain (pp)', 'High-engagement window proportion (%)'],
    highEngagementLevels: ['high', 'very_high'],
    confidenceThreshold: 0.55,
    // The study's own copy of its topic's skills and prerequisites, independent of the curriculum.
    skills: demoTree.skills
      .filter((k) => STUDY_TOPICS.includes(k.topicId))
      .map((k) => ({
        skillId: k.id,
        name: k.name,
        assistmentsId: k.assistmentsId,
        prerequisites: k.prerequisites.filter((p) =>
          STUDY_TOPICS.includes(demoTree.skills.find((x) => x.id === p)!.topicId),
        ),
      })),
  };
  const users: DB['users'] = [
    mkUser('u_learner', 'Ayesha Khan', 'student@demo.test', 'student', 'P-1001'),
    mkUser('u_study', 'Bilal Ahmed', 'study@demo.test', 'student', 'P-1002'),
    mkUser('u_teacher', 'Ms. Sana Riaz', 'teacher@demo.test', 'teacher'),
    mkUser('u_research', 'Dr. Imran Ali', 'researcher@demo.test', 'researcher'),
    mkUser('u_admin', 'Platform Admin', 'admin@demo.test', 'admin'),
  ];
  const learner = newStudent('P-1001');
  const studier = newStudent('P-1002');
  studier.enrollment = newEnrollment('P-1002', protocol);
  const tree = structuredClone(demoTree);
  // A few earlier practice sessions so the learner's home isn't empty.
  const rand = mulberry32(5);
  const seeded: [string, string, string[]][] = [
    ['t1', 'Fractions, decimals and percentages', ['sk47', 'sk50', 'sk280']],
    ['t2', 'Integers and number sense', ['sk51', 'sk277']],
    ['t4', 'Algebra and patterns', ['sk311', 'sk92']],
    ['t6', 'Data analysis and probability', ['sk10', 'sk12']],
  ];
  seeded.forEach(([topicId, label, skills], k) => {
    const sid = `ses_seed${k}`;
    const startedAt = new Date(Date.now() - (4 - k) * 864e5).toISOString();
    const before = toyEstimates(learner.history, tree);
    let correct = 0;
    for (let i = 0; i < 9; i++) {
      const ok = rand() < 0.6 + k * 0.06;
      if (ok) correct += 1;
      learner.history.push({
        skillId: skills[i % skills.length],
        questionId: 'seed',
        correct: ok,
        at: new Date(Date.parse(startedAt) + i * 6e4).toISOString(),
        sessionId: sid,
        context: 'practice',
      });
    }
    learner.sessions.push({
      state: {
        sessionId: sid,
        mode: 'practice',
        scope: { topicId, label },
        startedAt,
        durationLimitSec: 0,
        activityLimit: 10,
        activitiesCompleted: 9,
        current: null,
        mastery: null,
        dktStatus: 'ok',
        completed: true,
        completedReason: 'ended_by_student',
        settings: {
          inferenceIntervalSec: 10,
          framesPerWindow: 4,
          masteryLowBelow: 0.5,
          masteryHighAbove: 0.75,
          showMastery: true,
          tutorEnabled: true,
          webcamConsented: false,
        },
      },
      startMastery: before,
      served: [],
      tutorUsed: 0,
      tutor: [],
      windows: [],
      answered: 9,
      correct,
      wrongStreak: 0,
      endedAt: new Date(Date.parse(startedAt) + 9 * 6e4).toISOString(),
    });
  });
  return {
    users,
    currentUserId: null,
    students: { u_learner: learner, u_study: studier },
    questions: buildDemoBank(STUDY_TOPICS),
    tree,
    config: {
      version: 'cfg-1.0.0',
      lockedAt: null,
      mastery: { lowBelow: 0.5, highAbove: 0.75 },
      session: { durationMin: 25, activityLimit: 14 },
      engagement: {
        inferenceIntervalSec: 10,
        framesPerWindow: 4,
        confidenceThreshold: 0.55,
        highLevels: ['high', 'very_high'],
        retainRawVideo: false,
      },
      tutor: { enabled: true, requestsPerSession: 20, provider: 'configured-server-side' },
      student: { showMastery: true },
      practice: { questionsPerSession: 10 },
      engine: { recentErrorStepDown: true },
      content: { minItemsPerDifficulty: 3 },
    },
    protocol,
    audit: [
      audit('Platform Admin', 'admin', 'config.created', 'cfg-1.0.0', 'config', 'info'),
      audit(
        'Dr. Imran Ali',
        'researcher',
        'content.seeded',
        '6 topics, 28 skills (demo bank)',
        'content',
        'info',
      ),
      audit(
        'Dr. Imran Ali',
        'researcher',
        'study.created',
        protocol.title,
        'experiment',
        'info',
        `topics=${protocol.topicIds.join(',')}`,
      ),
    ],
    decisions: [],
    models: demoModels(),
    synthetic: syntheticParticipants(),
    overrides: {},
  };
}

function syntheticParticipants(): ParticipantRow[] {
  const rand = mulberry32(42);
  const gauss = () => Math.sqrt(-2 * Math.log(rand() || 1e-9)) * Math.cos(2 * Math.PI * rand());
  const step = 100 / 14;
  const snap = (x: number) => Math.min(100, Math.max(0, Math.round(x / step) * step));
  const rows: ParticipantRow[] = [];
  for (let i = 0; i < 36; i++) {
    const condition: Condition = i % 2 ? 'adaptive' : 'non_adaptive';
    const pre = snap(45 + gauss() * 15);
    const r = rand();
    const stage =
      r < 0.08 ? 'withdrawn' : r < 0.18 ? 'learning' : r < 0.24 ? 'posttest' : 'complete';
    const post = stage === 'complete' ? snap(pre + 18 + gauss() * 14) : null;
    const webcam = true; // the webcam is part of the study protocol
    const total = stage === 'withdrawn' ? Math.floor(rand() * 40) : 120 + Math.floor(rand() * 40);
    const valid = webcam ? Math.floor(total * (0.7 + rand() * 0.25)) : 0;
    const high = webcam && valid > 0 ? Math.min(100, Math.max(0, 55 + gauss() * 15)) : null;
    const flags: string[] = [];
    if (webcam && valid / Math.max(1, total) < 0.75) flags.push('Low valid-window rate');
    if (stage === 'learning') flags.push('Incomplete session');
    rows.push({
      participantId: `P-${2001 + i}`,
      condition,
      stage,
      consentStudy: true,
      consentWebcam: webcam,
      pretestPct: pre,
      posttestPct: post,
      validWindows: valid,
      totalWindows: webcam ? total : 0,
      highEngagementPct: high,
      meanOrdinal: high == null ? null : 1.6 + (high / 100) * 2,
      assignedAt: new Date(Date.UTC(2026, 9, 1 + (i % 14), 9 + (i % 6))).toISOString(),
      lastActivityAt: new Date(Date.UTC(2026, 9, 2 + (i % 14), 10)).toISOString(),
      flags,
    });
  }
  return rows;
}

function demoModels(): ModelCard[] {
  return [
    {
      id: 'm_dkt_demo',
      kind: 'dkt',
      name: 'DKT (LSTM)',
      version: 'dkt-demo-0.0',
      status: 'active',
      isDemo: true,
      dataset:
        'ASSISTments Skill Builder 2009–2010, 28 selected skills (not yet trained in this environment)',
      split: 'Student-level 70/15/15, seed 42 (planned)',
      metrics: { AUC: 0, Accuracy: 0, 'Log loss': 0 },
      limitations: [
        'Demo placeholder: no trained artifact is loaded. Mastery values in demo mode come from a toy update rule.',
        'Train with the command below and register the resulting version.',
      ],
      trainCommand:
        'python -m dkt.train --config configs/dkt.yaml --skills configs/skills_28.yaml --seed 42',
    },
    {
      id: 'm_eng_demo',
      kind: 'engagement',
      name: 'DAiSEE engagement classifier',
      version: 'eng-demo-0.0',
      status: 'active',
      isDemo: true,
      dataset: 'DAiSEE (engagement label, 4 ordinal levels)',
      split: 'Official DAiSEE train/validation/test',
      evaluationN: 1784,
      metrics: { 'Macro-F1': 0.31, 'Balanced accuracy': 0.34, Accuracy: 0.52 },
      classLabels: ['Very low', 'Low', 'High', 'Very high'],
      confusionMatrix: [
        [2, 1, 1, 0],
        [9, 23, 42, 10],
        [15, 92, 551, 224],
        [6, 61, 400, 347],
      ],
      perClass: [
        { label: 'Very low', precision: 0.06, recall: 0.5, f1: 0.11, support: 4 },
        { label: 'Low', precision: 0.13, recall: 0.27, f1: 0.18, support: 84 },
        { label: 'High', precision: 0.56, recall: 0.62, f1: 0.59, support: 882 },
        { label: 'Very high', precision: 0.6, recall: 0.43, f1: 0.5, support: 814 },
      ],
      classMapping: { '0': 'very_low', '1': 'low', '2': 'high', '3': 'very_high' },
      limitations: [
        'Illustrative numbers for UI layout only — replace with the real evaluation report.',
        'DAiSEE is heavily imbalanced toward high engagement; report macro-F1 and balanced accuracy.',
        'Predictions estimate observable cues, not internal mental state.',
      ],
      trainCommand: 'python -m engagement.train --config configs/daisee.yaml',
    },
  ];
}

let db: DB = load();
function load(): DB {
  try {
    const raw = localStorage.getItem(DB_KEY);
    if (raw) return JSON.parse(raw) as DB;
  } catch {
    /* ignore */
  }
  return freshDb();
}
function save() {
  try {
    localStorage.setItem(DB_KEY, JSON.stringify(db));
  } catch {
    /* ignore */
  }
}
export function resetDemoData() {
  db = freshDb();
  save();
}

// ---------- helpers ----------
class HttpError {
  constructor(
    public status: number,
    public message: string,
    public code = `HTTP_${status}`,
  ) {}
}
const strip = (u: User & { password?: string }): User => {
  const { password: _pw, ...rest } = u;
  void _pw;
  return rest;
};
function me() {
  const u = db.users.find((x) => x.id === db.currentUserId);
  if (!u || !u.active) throw new HttpError(401, 'Sign in to continue.');
  return u;
}
function requireRole(...roles: Role[]) {
  const u = me();
  if (!roles.includes(u.role)) throw new HttpError(403, 'You do not have access to this.');
  return u;
}
function student() {
  const u = requireRole('student');
  if (!db.students[u.id]) db.students[u.id] = newStudent(u.participantId!);
  return db.students[u.id];
}
const activeEnrollment = (st: StudentState) =>
  st.enrollment && !['complete', 'withdrawn'].includes(st.enrollment.stage) ? st.enrollment : null;
const lockedTopics = (st: StudentState) => activeEnrollment(st)?.studyTopicIds ?? [];
function requireEnrollment(st: StudentState) {
  if (!st.enrollment) throw new HttpError(404, 'You are not enrolled in a study.');
  return st.enrollment;
}
const publicQ = (q: Question): Question => {
  const { correctAnswer: _a, explanation: _e, tolerance: _t, ...rest } = q;
  void _a;
  void _e;
  void _t;
  return rest as Question;
};
function isCorrect(q: Question, answer: string) {
  if (q.type === 'mcq') return answer === q.correctAnswer;
  const a = parseFloat(answer);
  const c = parseFloat(q.correctAnswer ?? '');
  return Number.isFinite(a) && Math.abs(a - c) <= (q.tolerance ?? 0.001);
}
const displayAnswer = (q: Question) =>
  q.type === 'mcq'
    ? (q.options?.find((o) => o.id === q.correctAnswer)?.text ?? '')
    : (q.correctAnswer ?? '');
const skillById = (sid: string) => db.tree.skills.find((s) => s.id === sid);
const skillName = (sid: string) => skillById(sid)?.name ?? sid;
const topicTitle = (tid: string) => db.tree.topics.find((t) => t.id === tid)?.title ?? tid;

/** Demonstration estimator (NOT DKT); see lib/engine.ts. A function declaration, because the
 * demo database is seeded at module load, before later const bindings are initialised. */
function toyEstimates(history: Interaction[], tree: typeof demoTree = db.tree) {
  return demoEstimates(history, tree.skills);
}
function snapshot(history: Interaction[]): MasterySnapshot {
  const est = toyEstimates(history);
  return {
    modelVersion: 'demo-toy-update (not DKT)',
    computedAt: now(),
    attemptedSkillIds: [...new Set(history.map((h) => h.skillId))],
    estimates: db.tree.skills.map((s) => ({
      skillId: s.id,
      skillName: s.name,
      probability: est[s.id],
    })),
  };
}

function scopeSkills(st: StudentState, s: SessionInternal): string[] {
  const locked = lockedTopics(st);
  if (s.state.mode === 'study')
    return db.tree.skills
      .filter((k) => (st.enrollment?.studyTopicIds ?? []).includes(k.topicId))
      .map((k) => k.id);
  const sc = s.state.scope;
  if (sc?.skillId) return [sc.skillId];
  if (sc?.topicId) return db.tree.skills.filter((k) => k.topicId === sc.topicId).map((k) => k.id);
  return db.tree.skills.filter((k) => !locked.includes(k.topicId)).map((k) => k.id);
}

/** Items of the bank a session reads: study sessions the study bank, practice the practice bank. */
function sessionItems(s: SessionInternal): Question[] {
  const bank = s.state.mode === 'study' ? 'study_practice' : 'practice';
  return db.questions.filter((q) => q.pool === bank && q.status === 'published');
}

function pickNext(st: StudentState, s: SessionInternal): LearningActivity | null {
  const position = s.state.activitiesCompleted + 1;
  const make = (q: Question, kind: LearningActivity['kind']): LearningActivity => {
    s.served.push(q.id);
    return {
      activityId: id('act'),
      kind,
      skillId: q.skillId,
      skillName: skillName(q.skillId),
      question: publicQ(q),
      position,
    };
  };

  if (s.state.mode === 'study' && st.condition === 'non_adaptive') {
    const seq = fixedSequence(db.questions, st.enrollment?.studyTopicIds ?? []);
    const nextId = seq.find((qid) => !s.served.includes(qid));
    const q = db.questions.find((x) => x.id === nextId);
    return q ? make(q, 'practice') : null;
  }

  const locked = lockedTopics(st);
  const { lowBelow, highAbove } = db.config.mastery;
  // Study sessions use the study's own prerequisite map; everyday practice uses the curriculum.
  const prerequisites: Record<string, string[]> =
    s.state.mode === 'study'
      ? Object.fromEntries(db.protocol.skills.map((k) => [k.skillId, k.prerequisites]))
      : Object.fromEntries(db.tree.skills.map((k) => [k.id, k.prerequisites]));
  const decision = selectNext({
    skills: scopeSkills(st, s),
    prerequisites,
    reviewableSkills:
      s.state.mode === 'practice'
        ? db.tree.skills.filter((k) => !locked.includes(k.topicId)).map((k) => k.id)
        : [],
    estimates: toyEstimates(st.history),
    items: sessionItems(s),
    served: s.served,
    allowRepeat: s.state.mode === 'practice',
    lastAnswer: s.lastAnswer ?? null,
    wrongStreak: s.wrongStreak,
    lowBelow,
    highAbove,
    stepDown: db.config.engine.recentErrorStepDown,
    skillName,
  });
  if (!decision) return null;
  db.decisions.unshift({
    id: id('d'),
    sessionId: s.state.sessionId,
    participantId: st.participantId,
    at: now(),
    skillName: skillName(decision.targetSkillId),
    questionId: decision.question.id,
    rule: decision.rule,
    reason: decision.reason,
    masteryBand: decision.band,
    probability: decision.probability,
    configVersion: db.config.version,
    context: s.state.mode,
  });
  db.decisions = db.decisions.slice(0, 500);
  return make(decision.question, decision.kind);
}

function settingsFor(st: StudentState, mode: 'practice' | 'study') {
  return {
    inferenceIntervalSec: db.config.engagement.inferenceIntervalSec,
    framesPerWindow: db.config.engagement.framesPerWindow,
    masteryLowBelow: db.config.mastery.lowBelow,
    masteryHighAbove: db.config.mastery.highAbove,
    showMastery: mode === 'practice' ? true : db.config.student.showMastery,
    tutorEnabled: db.config.tutor.enabled,
    webcamConsented: mode === 'practice' ? st.practiceWebcam : !!st.enrollment?.consent?.webcam,
  };
}

function newSession(
  st: StudentState,
  mode: 'practice' | 'study',
  scope?: PracticeScope,
): SessionInternal {
  const s: SessionInternal = {
    state: {
      sessionId: id('ses'),
      mode,
      scope,
      startedAt: now(),
      durationLimitSec: mode === 'study' ? db.config.session.durationMin * 60 : 0,
      activityLimit:
        mode === 'study' ? db.config.session.activityLimit : db.config.practice.questionsPerSession,
      activitiesCompleted: 0,
      current: null,
      mastery: snapshot(st.history),
      dktStatus: 'ok',
      completed: false,
      settings: settingsFor(st, mode),
    },
    startMastery: toyEstimates(st.history),
    served: [],
    tutorUsed: 0,
    tutor: [],
    windows: [],
    answered: 0,
    correct: 0,
    wrongStreak: 0,
  };
  st.sessions.push(s);
  s.state.current = pickNext(st, s);
  return s;
}

function checkLimits(s: SessionInternal) {
  if (s.state.completed) return;
  if (s.state.activitiesCompleted >= s.state.activityLimit) {
    s.state.completed = true;
    s.state.completedReason = 'activity_limit';
  } else if (
    s.state.durationLimitSec &&
    (Date.now() - new Date(s.state.startedAt).getTime()) / 1000 >= s.state.durationLimitSec
  ) {
    s.state.completed = true;
    s.state.completedReason = 'time_limit';
  }
}

function finish(st: StudentState, s: SessionInternal, reason?: SessionState['completedReason']) {
  if (!s.endedAt) s.endedAt = now();
  s.state.completed = true;
  s.state.completedReason ??= reason;
  s.state.current = null;
  if (s.state.mode === 'study' && st.enrollment?.stage === 'learning') {
    st.enrollment = {
      ...st.enrollment,
      stage: 'posttest',
      sessionCompletedAt: now(),
      activeSessionId: undefined,
    };
  }
}

function summaryOf(st: StudentState, s: SessionInternal): SessionSummary {
  const after = toyEstimates(st.history);
  const touched = [
    ...new Set(st.history.filter((h) => h.sessionId === s.state.sessionId).map((h) => h.skillId)),
  ];
  return {
    sessionId: s.state.sessionId,
    mode: s.state.mode,
    scopeLabel:
      s.state.mode === 'study'
        ? (st.enrollment?.studyTitle ?? 'Study session')
        : (s.state.scope?.label ?? 'Mixed practice'),
    startedAt: s.state.startedAt,
    endedAt: s.endedAt ?? now(),
    answered: s.answered,
    correct: s.correct,
    skills: touched.map((sid) => ({
      skillId: sid,
      skillName: skillName(sid),
      before: s.startMastery[sid] ?? null,
      after: after[sid],
    })),
    engagement: s.windows.length
      ? summarizeEngagement(s.windows, db.config.engagement.highLevels, 'eng-demo-0.0')
      : null,
  };
}

function tutorReply(intent: string, q: Question | undefined, mastery: number): string {
  const topic = q ? `“${q.text}”` : 'this skill';
  const lowM = mastery < db.config.mastery.lowBelow;
  switch (intent) {
    case 'hint':
      return `Here's a nudge for ${topic}: work out what the question is really asking, then do one step at a time. ${lowM ? 'Try writing each step on paper before you answer.' : 'Check whether rewriting the numbers in another form makes it easier.'}`;
    case 'example':
      return 'Worked example with different numbers: Solve 3x + 4 = 19.\n1. Subtract 4 from both sides → 3x = 15\n2. Divide both sides by 3 → x = 5\n3. Check: 3 × 5 + 4 = 19 ✓\nNow try the same steps on your question.';
    case 'clarify':
      return 'Compare your working with the explanation one step at a time. The most common slips are doing operations in the wrong order, or changing only one part of a fraction or equation.';
    case 'alternative':
      return 'Another way to see it: draw it. A bar split into equal parts for fractions, a number line for integers, or a quick sketch for geometry often shows the answer more clearly than symbols.';
    case 'practice':
      return 'Practice prompt: Simplify 12/16, then explain in one sentence why your answer is equal to 12/16. Send me your answer and reasoning.';
    default:
      return lowM
        ? `Let's start from the idea behind ${topic}. Break it into the smallest step you're sure about, then build up. Tell me which step feels unclear.`
        : 'The key idea: whatever you do to one side (or one part), do to the other so the value stays the same. For a stretch, think about why that rule always works.';
  }
}

// ---------- routes ----------
type Handler = (ctx: {
  body: any;
  params: Record<string, string>;
  query: Record<string, any>;
}) => unknown;
const routes: [string, RegExp, string[], Handler][] = [];
function route(method: string, path: string, handler: Handler) {
  const keys: string[] = [];
  const re = new RegExp('^' + path.replace(/:(\w+)/g, (_, k) => (keys.push(k), '([^/]+)')) + '$');
  routes.push([method, re, keys, handler]);
}

// auth
route('get', '/auth/me', () => strip(me()));
route('post', '/auth/login', ({ body }) => {
  const u = db.users.find((x) => x.email.toLowerCase() === String(body.email).toLowerCase());
  if (!u || u.password !== body.password)
    throw new HttpError(401, 'Email or password is incorrect.', 'INVALID_CREDENTIALS');
  if (!u.active)
    throw new HttpError(
      403,
      'This account is deactivated. Contact your teacher or the study team.',
    );
  db.currentUserId = u.id;
  u.lastLoginAt = now();
  db.audit.unshift(audit(u.name, u.role, 'auth.login', u.email, 'auth', 'info'));
  return strip(u);
});
route('post', '/auth/register', ({ body }) => {
  if (db.users.some((x) => x.email.toLowerCase() === String(body.email).toLowerCase()))
    throw new HttpError(409, 'An account with this email already exists.', 'EMAIL_TAKEN');
  const code = String(body.inviteCode ?? '').trim();
  if (code && (code.toUpperCase() !== db.protocol.inviteCode || !db.protocol.enrollmentOpen))
    throw Object.assign(new HttpError(400, 'Some fields need attention.'), {
      fields: { inviteCode: 'This study code is not valid or the study is closed.' },
    });
  const pid = `P-${1000 + db.users.length + 1}`;
  const u = {
    ...mkUser(id('u'), body.name, body.email, 'student' as Role, pid),
    password: body.password,
    createdAt: now(),
  };
  db.users.push(u);
  const st = newStudent(pid);
  if (code) st.enrollment = newEnrollment(pid, db.protocol);
  db.students[u.id] = st;
  db.currentUserId = u.id;
  return strip(u);
});
route('post', '/auth/logout', () => {
  db.currentUserId = null;
  return {};
});

// student: settings + enrolment
route('get', '/me/settings', () => ({ practiceWebcam: student().practiceWebcam }));
route('patch', '/me/settings', ({ body }) => {
  const st = student();
  if (typeof body.practiceWebcam === 'boolean') st.practiceWebcam = body.practiceWebcam;
  return { practiceWebcam: st.practiceWebcam };
});
route('get', '/me/enrollment', () => requireEnrollment(student()));
route('post', '/me/enrollment', ({ body }) => {
  const st = student();
  if (activeEnrollment(st)) throw new HttpError(409, "You're already taking part in a study.");
  if (st.enrollment?.studyId === db.protocol.studyId)
    throw new HttpError(409, "You've already taken part in this study.");
  if (
    String(body.inviteCode ?? '')
      .trim()
      .toUpperCase() !== db.protocol.inviteCode
  )
    throw Object.assign(new HttpError(400, "That study code isn't valid."), {
      fields: { inviteCode: "That study code isn't valid." },
    });
  if (!db.protocol.enrollmentOpen)
    throw new HttpError(409, 'This study is not accepting new participants right now.');
  st.enrollment = newEnrollment(st.participantId, db.protocol);
  db.audit.unshift(
    audit(st.participantId, 'student', 'study.enrolled', db.protocol.studyId, 'experiment', 'info'),
  );
  return st.enrollment;
});
route('get', '/me/consent/protocol', () => ({
  version: db.protocol.version,
  title: `Participant information: ${db.protocol.title}`,
  contact: 'learnerloop-study@nu.edu.pk',
  sections: [
    {
      heading: 'What this study is about',
      body: `We are comparing two ways of sequencing maths practice on ${db.protocol.topicIds.map(topicTitle).join(' and ').toLowerCase()} to see how each relates to learning and to engagement. You will be placed in one of two versions at random. Both teach the same skills.`,
    },
    {
      heading: 'What you will do',
      body: 'Answer a short pre-test, complete one practice session (about 25 minutes), then a short post-test. An AI tutor is available during practice. While you take part, practice on the study topics is paused in your normal LearnerLoop account; everything else stays available.',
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
}));
route('post', '/me/consent', ({ body }) => {
  const st = student();
  const e = requireEnrollment(st);
  if (e.stage !== 'consent') throw new HttpError(409, 'Consent has already been recorded.');
  if (!body.study) throw new HttpError(400, 'Study consent is required to take part.');
  if (!body.webcam)
    throw new HttpError(400, 'Webcam consent is required to take part in this study.', 'WEBCAM_REQUIRED');
  const c: ConsentRecord = {
    protocolVersion: db.protocol.version,
    study: true,
    webcam: true,
    rawVideoRetention: !!body.rawVideoRetention,
    consentedAt: now(),
  };
  st.enrollment = { ...e, consent: c, stage: 'pretest' };
  db.audit.unshift(
    audit(
      st.participantId,
      'student',
      'consent.given',
      st.participantId,
      'experiment',
      'info',
      `webcam=${c.webcam}`,
    ),
  );
  return st.enrollment;
});
route('patch', '/me/consent/webcam', ({ body }) => {
  const st = student();
  const e = requireEnrollment(st);
  if (!e.consent) throw new HttpError(400, 'Give study consent first.');
  if (!body.webcam)
    throw new HttpError(
      409,
      'The webcam is required in this study. To stop it, withdraw from the study instead.',
      'WEBCAM_REQUIRED',
    );
  st.enrollment = {
    ...e,
    consent: {
      ...e.consent,
      webcam: !!body.webcam,
      webcamWithdrawnAt: body.webcam ? undefined : now(),
    },
  };
  db.audit.unshift(
    audit(
      st.participantId,
      'student',
      body.webcam ? 'consent.webcam_granted' : 'consent.webcam_withdrawn',
      st.participantId,
      'experiment',
      'info',
    ),
  );
  return st.enrollment;
});
route('post', '/me/withdraw', ({ body }) => {
  const st = student();
  const e = requireEnrollment(st);
  st.enrollment = {
    ...e,
    stage: 'withdrawn',
    activeSessionId: undefined,
    consent: e.consent ? { ...e.consent, withdrawnAt: now(), webcam: false } : null,
  };
  st.sessions
    .filter((s) => s.state.mode === 'study' && !s.state.completed)
    .forEach((s) => finish(st, s, 'ended_by_student'));
  db.audit.unshift(
    audit(
      st.participantId,
      'student',
      'study.withdrawn',
      st.participantId,
      'experiment',
      'warn',
      body.reason,
    ),
  );
  return st.enrollment;
});

// study assessments
route('get', '/assessments/:kind', ({ params }) => {
  const st = student();
  const e = requireEnrollment(st);
  const kind = params.kind as 'pretest' | 'posttest';
  if (e.stage !== kind)
    throw new HttpError(
      409,
      `The ${kind === 'pretest' ? 'pre-test' : 'post-test'} isn't available at this stage.`,
    );
  return {
    id: `as_${kind}`,
    kind,
    title: kind === 'pretest' ? 'Pre-test' : 'Post-test',
    instructions:
      'Answer each question on your own. No tutor or hints are available. You can move between questions and change answers until you submit.',
    timeLimitSec: 25 * 60,
    questions: db.questions
      .filter(
        (q) => q.pool === kind && q.status === 'published' && e.studyTopicIds.includes(q.topicId),
      )
      .map(publicQ),
  };
});
route('post', '/assessments/:kind/submit', ({ params, body }) => {
  const st = student();
  const e = requireEnrollment(st);
  const kind = params.kind as 'pretest' | 'posttest';
  if (e.stage !== kind) throw new HttpError(409, 'Already submitted.');
  const qs = db.questions.filter((q) => q.pool === kind && e.studyTopicIds.includes(q.topicId));
  const correct = qs.filter((q) => {
    const a = (body.answers as { questionId: string; answer: string }[]).find(
      (x) => x.questionId === q.id,
    );
    return a && isCorrect(q, a.answer);
  }).length;
  const pct = qs.length ? (correct / qs.length) * 100 : 0;
  if (kind === 'pretest') {
    st.pretestPct = pct;
    st.condition =
      db.overrides[st.participantId] ?? (Math.random() < 0.5 ? 'adaptive' : 'non_adaptive');
    st.enrollment = { ...e, stage: 'learning', pretestSubmittedAt: now() };
    db.audit.unshift(
      audit(
        'system',
        'admin',
        'experiment.assigned',
        st.participantId,
        'experiment',
        'info',
        `condition=${st.condition}, method=${db.protocol.assignment}`,
      ),
    );
  } else {
    st.posttestPct = pct;
    st.enrollment = { ...e, stage: 'complete', posttestSubmittedAt: now() };
    db.audit.unshift(
      audit(st.participantId, 'student', 'study.completed', st.participantId, 'experiment', 'info'),
    );
  }
  return st.enrollment;
});

// sessions (study + practice)
route('post', '/sessions', () => {
  const st = student();
  const e = requireEnrollment(st);
  if (e.stage !== 'learning')
    throw new HttpError(409, 'The study session is not available at this stage.');
  let s = st.sessions.find((x) => x.state.mode === 'study' && !x.state.completed);
  if (!s) {
    s = newSession(st, 'study');
    st.enrollment = { ...e, activeSessionId: s.state.sessionId };
  }
  checkLimits(s);
  s.state.settings = settingsFor(st, 'study');
  return s.state;
});
route('post', '/practice', ({ body }) => {
  const st = student();
  const locked = lockedTopics(st);
  let scope: PracticeScope = { label: 'Mixed practice' };
  if (body.skillId) {
    const sk = skillById(body.skillId);
    if (!sk) throw new HttpError(404, 'Skill not found.');
    if (locked.includes(sk.topicId))
      throw new HttpError(409, 'This topic is paused while you take part in a study on it.');
    scope = { skillId: sk.id, topicId: sk.topicId, label: sk.name };
  } else if (body.topicId) {
    if (locked.includes(body.topicId))
      throw new HttpError(409, 'This topic is paused while you take part in a study on it.');
    scope = { topicId: body.topicId, label: topicTitle(body.topicId) };
  }
  // Resume an unfinished practice session with the same scope; finish any other.
  const open = st.sessions.find((x) => x.state.mode === 'practice' && !x.state.completed);
  if (open && open.state.scope?.label === scope.label && open.state.current) {
    open.state.settings = settingsFor(st, 'practice');
    return open.state;
  }
  if (open) finish(st, open, 'ended_by_student');
  const s = newSession(st, 'practice', scope);
  if (!s.state.current)
    throw new HttpError(409, 'There are no questions available for this selection yet.');
  return s.state;
});
function sessionFor(sid: string) {
  const st = student();
  const s = st.sessions.find((x) => x.state.sessionId === sid);
  if (!s) throw new HttpError(404, 'Session not found.');
  s.state.settings = settingsFor(st, s.state.mode);
  return { st, s };
}
route('get', '/sessions/:id', ({ params }) => sessionFor(params.id).s.state);
route('post', '/sessions/:id/answers', ({ params, body }) => {
  const { st, s } = sessionFor(params.id);
  if (s.state.completed) throw new HttpError(409, 'This session has ended.');
  const q = db.questions.find((x) => x.id === body.questionId);
  if (!q || s.state.current?.question.id !== q.id)
    throw new HttpError(409, 'This question is no longer active.');
  const correct = isCorrect(q, String(body.answer));
  st.history.push({
    skillId: q.skillId,
    questionId: q.id,
    correct,
    at: now(),
    sessionId: s.state.sessionId,
    context: s.state.mode,
  });
  s.wrongStreak = correct ? 0 : s.lastAnswer?.skillId === q.skillId ? s.wrongStreak + 1 : 1;
  s.lastAnswer = { skillId: q.skillId, difficulty: q.difficulty, correct };
  s.answered += 1;
  if (correct) s.correct += 1;
  s.state.activitiesCompleted += 1;
  s.state.mastery = snapshot(st.history);
  checkLimits(s);
  const fb: AnswerFeedback = {
    correct,
    correctAnswer: displayAnswer(q),
    explanation: q.explanation ?? '',
    mastery: s.state.mastery,
    dktStatus: 'ok',
    sessionComplete: s.state.completed,
  };
  return fb;
});
route('post', '/sessions/:id/next', ({ params }) => {
  const { st, s } = sessionFor(params.id);
  checkLimits(s);
  if (!s.state.completed) {
    s.state.current = pickNext(st, s);
    if (!s.state.current) {
      s.state.completed = true;
      s.state.completedReason = 'sequence_end';
    }
  }
  if (s.state.completed) finish(st, s);
  return s.state;
});
route('post', '/sessions/:id/end', ({ params }) => {
  const { st, s } = sessionFor(params.id);
  if (s.state.mode === 'study')
    throw new HttpError(409, 'Study sessions end when the time or activity limit is reached.');
  finish(st, s, 'ended_by_student');
  return summaryOf(st, s);
});
route('get', '/sessions/:id/summary', ({ params }) => {
  const { st, s } = sessionFor(params.id);
  return summaryOf(st, s);
});
route('get', '/sessions/:id/tutor', ({ params }) => {
  const { s } = sessionFor(params.id);
  return {
    messages: s.tutor,
    quota: { used: s.tutorUsed, limit: db.config.tutor.requestsPerSession },
  };
});
route('post', '/sessions/:id/tutor', ({ params, body }) => {
  const { st, s } = sessionFor(params.id);
  if (!db.config.tutor.enabled) throw new HttpError(503, 'The tutor is switched off right now.');
  if (s.tutorUsed >= db.config.tutor.requestsPerSession)
    throw new HttpError(429, 'You have used all tutor requests for this session.');
  s.tutorUsed += 1;
  const q = db.questions.find((x) => x.id === body.questionId);
  const mastery = q ? toyEstimates(st.history)[q.skillId] : 0.4;
  s.tutor.push({
    id: id('m'),
    role: 'student',
    content: body.message,
    intent: body.intent,
    createdAt: now(),
  });
  const reply: TutorMessage = {
    id: id('m'),
    role: 'tutor',
    content: tutorReply(body.intent, q, mastery),
    intent: body.intent,
    createdAt: now(),
  };
  s.tutor.push(reply);
  return { reply, quota: { used: s.tutorUsed, limit: db.config.tutor.requestsPerSession } };
});
route('post', '/sessions/:id/engagement/windows', ({ params }) => {
  const { s } = sessionFor(params.id);
  const r = Math.random();
  const quality: WindowQuality =
    r < 0.06 ? 'no_face' : r < 0.1 ? 'poor_quality' : r < 0.16 ? 'low_confidence' : 'valid';
  const levels: EngagementLevel[] = ['very_low', 'low', 'high', 'very_high'];
  const raw = [
    Math.random() * 0.1,
    Math.random() * 0.25,
    0.3 + Math.random() * 0.4,
    Math.random() * 0.5,
  ];
  const sum = raw.reduce((a, b) => a + b, 0);
  const probs = raw.map((x) => x / sum);
  const top = probs.indexOf(Math.max(...probs));
  const pred: EngagementPrediction = {
    windowId: id('w'),
    timestamp: now(),
    quality,
    level: quality === 'valid' || quality === 'low_confidence' ? levels[top] : undefined,
    confidence:
      quality === 'valid'
        ? Math.max(probs[top], db.config.engagement.confidenceThreshold)
        : quality === 'low_confidence'
          ? 0.4
          : undefined,
    probabilities:
      quality === 'valid'
        ? (Object.fromEntries(levels.map((l, i) => [l, probs[i]])) as Record<
            EngagementLevel,
            number
          >)
        : undefined,
    modelVersion: 'eng-demo-0.0',
  };
  s.windows.push(pred);
  return pred;
});
route('post', '/sessions/:id/engagement/events', ({ params, body }) => {
  const { s } = sessionFor(params.id);
  if (body.type === 'interrupted')
    s.windows.push({
      windowId: id('w'),
      timestamp: now(),
      quality: 'interrupted',
      modelVersion: 'eng-demo-0.0',
    });
  return {};
});

// normal mode: overview + progress
route('get', '/learn/overview', (): LearnOverview => {
  const st = student();
  const locked = lockedTopics(st);
  const est = toyEstimates(st.history);
  const practiced = new Set(st.history.map((h) => h.skillId));
  const { lowBelow, highAbove } = db.config.mastery;
  const topics = [...db.tree.topics]
    .sort((a, b) => a.order - b.order)
    .map((t) => {
      const skills = db.tree.skills.filter((s) => s.topicId === t.id);
      const seen = skills.filter((s) => practiced.has(s.id));
      return {
        topicId: t.id,
        title: t.title,
        description: t.description,
        skillCount: skills.length,
        meanMastery: seen.length ? skills.reduce((a, s) => a + est[s.id], 0) / skills.length : null,
        secureCount: skills.filter((s) => est[s.id] > highAbove).length,
        answered: st.history.filter((h) => skills.some((s) => s.id === h.skillId)).length,
        locked: locked.includes(t.id),
      };
    });
  // Recommend: weakest skill whose prerequisites are at least developing, outside locked topics.
  const cands = db.tree.skills
    .filter((s) => !locked.includes(s.topicId) && est[s.id] <= highAbove)
    .filter((s) =>
      s.prerequisites.every((p) => est[p] >= lowBelow || (!practiced.has(p) && est[p] >= PRIOR)),
    )
    .sort(
      (a, b) =>
        (practiced.has(b.id) ? 1 : 0) - (practiced.has(a.id) ? 1 : 0) || est[a.id] - est[b.id],
    );
  const rec = cands[0];
  const sessions = st.sessions
    .filter((s) => s.state.mode === 'practice' && s.answered > 0)
    .slice(-5)
    .reverse()
    .map((s) => summaryOf(st, s));
  const open = st.sessions.find(
    (s) => s.state.mode === 'practice' && !s.state.completed && s.state.current,
  );
  return {
    mastery: st.history.length ? snapshot(st.history) : null,
    topics,
    recommendation: rec
      ? {
          skillId: rec.id,
          skillName: rec.name,
          topicId: rec.topicId,
          reason: practiced.has(rec.id)
            ? `Your estimate here is ${est[rec.id].toFixed(2)}, the lowest of the skills you're ready for.`
            : `You haven't practised this yet, and you're ready for it.`,
        }
      : null,
    recentSessions: sessions,
    practicedSkillIds: [...practiced],
    totals: {
      answered: st.history.length,
      correct: st.history.filter((h) => h.correct).length,
      sessions: st.sessions.filter((s) => s.answered > 0).length,
    },
    activeSessionId: open?.state.sessionId,
    activeSessionScope: open?.state.scope,
  };
});
route('get', '/me/progress', () => {
  const st = student();
  const history = st.history;
  const hist: { at: string; mean: number }[] = [];
  const step = Math.max(1, Math.floor(history.length / 30));
  for (let i = step; i <= history.length; i += step) {
    const est = toyEstimates(history.slice(0, i));
    hist.push({
      at: history[i - 1].at,
      mean: Object.values(est).reduce((a, b) => a + b, 0) / db.tree.skills.length,
    });
  }
  const studyWindows = st.sessions
    .filter((s) => s.state.mode === 'study')
    .flatMap((s) => s.windows);
  return {
    mastery: history.length ? snapshot(history) : null,
    masteryHistory: hist,
    interactions: { total: history.length, correct: history.filter((h) => h.correct).length },
    engagement: studyWindows.length
      ? summarizeEngagement(studyWindows, db.config.engagement.highLevels, 'eng-demo-0.0')
      : null,
    pretest:
      st.pretestPct != null
        ? {
            scorePct: st.pretestPct,
            correct: 0,
            total: 0,
            submittedAt: st.enrollment?.pretestSubmittedAt ?? now(),
          }
        : undefined,
    posttest:
      st.posttestPct != null
        ? {
            scorePct: st.posttestPct,
            correct: 0,
            total: 0,
            submittedAt: st.enrollment?.posttestSubmittedAt ?? now(),
          }
        : undefined,
    sessions: st.sessions
      .filter((s) => s.answered > 0)
      .slice(-12)
      .reverse()
      .map((s) => summaryOf(st, s)),
  };
});

// research (study-tagged data only)
function liveParticipantRows(): ParticipantRow[] {
  return Object.values(db.students)
    .filter((st) => st.enrollment?.studyId === db.protocol.studyId)
    .map((st) => {
      const windows = st.sessions.filter((s) => s.state.mode === 'study').flatMap((s) => s.windows);
      const sum = summarizeEngagement(windows, db.config.engagement.highLevels);
      const e = st.enrollment!;
      const priorPractice = st.history.filter(
        (h) =>
          h.context === 'practice' && e.studyTopicIds.includes(skillById(h.skillId)?.topicId ?? ''),
      ).length;
      return {
        participantId: st.participantId,
        condition: db.overrides[st.participantId] ?? st.condition,
        stage: e.stage,
        consentStudy: !!e.consent?.study,
        consentWebcam: !!e.consent?.webcam,
        pretestPct: st.pretestPct ?? null,
        posttestPct: st.posttestPct ?? null,
        validWindows: sum.validWindows,
        totalWindows: sum.totalWindows,
        highEngagementPct: sum.highEngagementPct,
        meanOrdinal: sum.meanOrdinal,
        lastActivityAt: st.history.at(-1)?.at,
        flags: [
          'Live demo account',
          ...(priorPractice ? [`${priorPractice} prior practice answers on study topics`] : []),
        ],
      };
    });
}
route('get', '/research/summary', () => {
  requireRole('researcher', 'admin');
  const rows = [...liveParticipantRows(), ...db.synthetic].map((r) => ({
    ...r,
    condition: db.overrides[r.participantId] ?? r.condition,
  }));
  return { protocol: db.protocol, participants: rows };
});
route('patch', '/research/study', ({ body }) => {
  const u = requireRole('researcher', 'admin');
  if (typeof body.enrollmentOpen === 'boolean') db.protocol.enrollmentOpen = body.enrollmentOpen;
  db.audit.unshift(
    audit(
      u.name,
      u.role,
      body.enrollmentOpen ? 'study.enrollment_opened' : 'study.enrollment_closed',
      db.protocol.studyId,
      'experiment',
      'info',
    ),
  );
  return db.protocol;
});
route('post', '/research/participants/:pid/condition', ({ params, body }) => {
  const u = requireRole('researcher', 'admin');
  if (!body.reason || String(body.reason).trim().length < 10)
    throw new HttpError(
      400,
      'Give a reason of at least 10 characters. It is recorded in the audit log.',
    );
  const row = [...liveParticipantRows(), ...db.synthetic].find(
    (r) => r.participantId === params.pid,
  );
  if (!row) throw new HttpError(404, 'Participant not found.');
  const from = db.overrides[params.pid] ?? row.condition;
  db.overrides[params.pid] = body.to;
  db.audit.unshift(
    audit(
      u.name,
      u.role,
      'experiment.condition_changed',
      params.pid,
      'experiment',
      'warn',
      `${from ?? 'unassigned'} → ${body.to}. Reason: ${body.reason}`,
    ),
  );
  return { ...row, condition: body.to };
});
route('post', '/research/protocol/lock', () => {
  const u = requireRole('researcher', 'admin');
  if (db.protocol.lockedAt) throw new HttpError(409, 'The protocol is already locked.');
  db.protocol.lockedAt = now();
  db.config.lockedAt = db.protocol.lockedAt;
  db.audit.unshift(
    audit(
      u.name,
      u.role,
      'protocol.locked',
      db.protocol.version,
      'experiment',
      'info',
      `config=${db.config.version}`,
    ),
  );
  return db.protocol;
});
route('get', '/research/sessions', (): ExperimentSession[] => {
  requireRole('researcher', 'admin');
  const live = Object.values(db.students).flatMap((st) =>
    st.sessions
      .filter((s) => s.state.mode === 'study')
      .map((s): ExperimentSession => ({
        sessionId: s.state.sessionId,
        participantId: st.participantId,
        condition: (db.overrides[st.participantId] ?? st.condition)!,
        startedAt: s.state.startedAt,
        endedAt: s.endedAt,
        activitiesCompleted: s.state.activitiesCompleted,
        activityLimit: s.state.activityLimit,
        status: s.state.completed
          ? s.state.completedReason === 'ended_by_student'
            ? 'abandoned'
            : 'completed'
          : 'active',
        webcam: st.enrollment?.consent?.webcam ? 'active' : 'declined',
        tutorRequests: s.tutorUsed,
      })),
  );
  const rand = mulberry32(7);
  const synth = db.synthetic
    .filter((p) => p.stage !== 'consent' && p.stage !== 'pretest')
    .map((p, i): ExperimentSession => ({
      sessionId: `ses_s${i}`,
      participantId: p.participantId,
      condition: (db.overrides[p.participantId] ?? p.condition)!,
      startedAt: p.assignedAt!,
      endedAt: p.stage === 'learning' || p.stage === 'withdrawn' ? undefined : p.lastActivityAt,
      activitiesCompleted:
        p.stage === 'learning' || p.stage === 'withdrawn' ? Math.floor(rand() * 9) : 14,
      activityLimit: 14,
      status:
        p.stage === 'learning' ? 'active' : p.stage === 'withdrawn' ? 'abandoned' : 'completed',
      webcam: !p.consentWebcam
        ? 'declined'
        : p.flags.includes('Low valid-window rate')
          ? 'interrupted'
          : 'active',
      tutorRequests: Math.floor(rand() * 12),
    }));
  return [...live, ...synth];
});
route('get', '/research/decisions', ({ query }) => {
  requireRole('researcher', 'admin');
  let list = db.decisions.filter((d) => d.context === 'study');
  if (!list.length) {
    const rand = mulberry32(3);
    const rules = [
      'R0_recent_error_step_down',
      'R1_prereq_review',
      'R2_easier_item',
      'R3_continue_practice',
      'R4_increase_difficulty',
    ];
    const t1 = db.tree.skills.filter((s) => s.topicId === 't1');
    list = Array.from({ length: 40 }, (_, i) => {
      const p = rand();
      const band = masteryBand(p);
      const sk = t1[i % t1.length];
      return {
        id: `d_s${i}`,
        sessionId: `ses_s${i % 9}`,
        participantId: `P-${2002 + (i % 9) * 2}`,
        at: new Date(Date.UTC(2026, 9, 3 + (i % 10), 10, i)).toISOString(),
        skillName: sk.name,
        questionId: `q${sk.assistmentsId}-practice-1-0`,
        rule:
          i % 5 === 0
            ? rules[0]
            : band === 'low'
              ? rules[1 + (i % 2)]
              : band === 'medium'
                ? rules[3]
                : rules[4],
        reason:
          i % 5 === 0
            ? `Last answer on ${sk.name} was wrong; staying on it one level easier.`
            : `Mastery of ${sk.name} is ${p.toFixed(2)} (${band}).`,
        masteryBand: band,
        probability: p,
        configVersion: db.config.version,
        context: 'study' as const,
      };
    });
  }
  return query.participantId ? list.filter((d) => d.participantId === query.participantId) : list;
});
route('get', '/models', () => {
  requireRole('researcher', 'admin');
  return db.models;
});
route('patch', '/models/:id', ({ params, body }) => {
  const u = requireRole('admin');
  const m = db.models.find((x) => x.id === params.id);
  if (!m) throw new HttpError(404, 'Model not found.');
  if (db.protocol.lockedAt && m.status === 'active' && body.status !== 'active')
    throw new HttpError(
      409,
      'The protocol is locked. Changing the active model must be logged as a deviation by the research lead.',
    );
  m.status = body.status;
  db.audit.unshift(
    audit(
      u.name,
      u.role,
      'model.status_changed',
      `${m.name} ${m.version}`,
      'config',
      'warn',
      `→ ${body.status}`,
    ),
  );
  return m;
});
route('post', '/research/export', ({ body }) => {
  const u = requireRole('researcher', 'admin');
  const rows: Record<string, unknown>[] =
    body.dataset === 'participants'
      ? [...liveParticipantRows(), ...db.synthetic].map((r) => ({
          participant_id: r.participantId,
          condition: r.condition,
          stage: r.stage,
          pretest_pct: r.pretestPct,
          posttest_pct: r.posttestPct,
          webcam_consent: r.consentWebcam,
          valid_windows: r.validWindows,
          total_windows: r.totalWindows,
          high_engagement_pct: r.highEngagementPct,
        }))
      : body.dataset === 'decisions'
        ? db.decisions.filter((d) => d.context === 'study').map((d) => ({ ...d }))
        : body.dataset === 'interactions'
          ? Object.values(db.students).flatMap((st) =>
              st.history
                .filter((h) => h.context === 'study')
                .map((h) => ({ participant_id: st.participantId, ...h })),
            )
          : [{ note: 'Demo export: no rows for this dataset in demo mode.' }];
  db.audit.unshift(
    audit(
      u.name,
      u.role,
      'research.exported',
      body.dataset,
      'experiment',
      'info',
      `format=${body.format}, rows=${rows.length}, context=study`,
    ),
  );
  if (body.format === 'json')
    return new Blob([JSON.stringify(rows, null, 2)], { type: 'application/json' });
  const cols = Object.keys(rows[0] ?? { note: '' });
  const csv = [
    cols.join(','),
    ...rows.map((r) => cols.map((c) => JSON.stringify(r[c] ?? '')).join(',')),
  ].join('\n');
  return new Blob([csv], { type: 'text/csv' });
});
route('get', '/audit', ({ query }) => {
  requireRole('researcher', 'admin');
  return db.audit.filter(
    (a) =>
      (!query.category || a.category === query.category) &&
      (!query.level || a.level === query.level),
  );
});

// teacher view (practice data from everyone)
route('get', '/teach/insights', (): ClassInsights => {
  requireRole('teacher', 'researcher', 'admin');
  const rand = mulberry32(99);
  const weekAgo = Date.now() - 7 * 864e5;
  type L = {
    pid: string;
    est: Record<string, number>;
    attempts: Record<string, [number, number]>;
    sessions: number;
    last: string;
    inStudy: boolean;
  };
  const learners: L[] = [];
  // synthetic class: 30 learners, topic-level ability with noise
  for (let i = 0; i < 30; i++) {
    const ability = 0.25 + rand() * 0.6;
    const est: Record<string, number> = {};
    const attempts: Record<string, [number, number]> = {};
    for (const s of db.tree.skills) {
      const topicPenalty =
        { t1: 0, t2: 0.02, t3: -0.08, t4: -0.05, t5: -0.12, t6: 0.04 }[s.topicId as 't1'] ?? 0;
      const tried = rand() < 0.75;
      if (!tried) continue;
      est[s.id] = Math.max(0.05, Math.min(0.97, ability + topicPenalty + (rand() - 0.5) * 0.35));
      const n = 2 + Math.floor(rand() * 10);
      attempts[s.id] = [n, Math.round(n * est[s.id])];
    }
    learners.push({
      pid: `P-${3001 + i}`,
      est,
      attempts,
      sessions: 1 + Math.floor(rand() * 12),
      last: new Date(Date.now() - rand() * 14 * 864e5).toISOString(),
      inStudy: false,
    });
  }
  for (const st of Object.values(db.students)) {
    const practice = st.history.filter((h) => h.context === 'practice');
    if (!practice.length) continue;
    const all = toyEstimates(st.history);
    const est: Record<string, number> = {};
    const attempts: Record<string, [number, number]> = {};
    for (const h of practice) {
      est[h.skillId] = all[h.skillId];
      const a = (attempts[h.skillId] ??= [0, 0]);
      a[0] += 1;
      if (h.correct) a[1] += 1;
    }
    learners.push({
      pid: st.participantId,
      est,
      attempts,
      sessions: st.sessions.filter((s) => s.state.mode === 'practice' && s.answered > 0).length,
      last: practice.at(-1)!.at,
      inStudy: !!activeEnrollment(st),
    });
  }
  const low = db.config.mastery.lowBelow;
  const skills = db.tree.skills.map((s) => {
    const ls = learners.filter((l) => l.est[s.id] != null);
    const att = ls.reduce((a, l) => a + l.attempts[s.id][0], 0);
    const cor = ls.reduce((a, l) => a + l.attempts[s.id][1], 0);
    return {
      skillId: s.id,
      skillName: s.name,
      topicId: s.topicId,
      learners: ls.length,
      meanMastery: ls.length ? ls.reduce((a, l) => a + l.est[s.id], 0) / ls.length : null,
      lowShare: ls.length ? ls.filter((l) => l.est[s.id] < low).length / ls.length : null,
      attempts: att,
      accuracy: att ? cor / att : null,
    };
  });
  const learnerRows = learners
    .map((l) => {
      const ks = Object.keys(l.est);
      const att = ks.reduce((a, k) => a + l.attempts[k][0], 0);
      const cor = ks.reduce((a, k) => a + l.attempts[k][1], 0);
      return {
        participantId: l.pid,
        sessions: l.sessions,
        answered: att,
        accuracy: att ? cor / att : null,
        meanMastery: ks.length ? ks.reduce((a, k) => a + l.est[k], 0) / ks.length : null,
        weakestSkills: [...ks]
          .sort((a, b) => l.est[a] - l.est[b])
          .slice(0, 2)
          .map(skillName),
        lastActiveAt: l.last,
        inStudy: l.inStudy,
      };
    })
    .sort((a, b) => (a.meanMastery ?? 1) - (b.meanMastery ?? 1));
  return {
    learners: learners.length,
    activeThisWeek: learners.filter((l) => new Date(l.last).getTime() > weekAgo).length,
    answersThisWeek: Math.round(learnerRows.reduce((a, r) => a + r.answered, 0) * 0.4),
    skills,
    learnerRows,
  };
});

// content
route('get', '/content/tree', () => {
  me();
  return db.tree;
});
route('get', '/content/coverage', (): BankCoverage[] => {
  requireRole('teacher');
  return db.tree.skills.map((s) => {
    const qs = db.questions.filter((q) => q.skillId === s.id && q.status === 'published');
    const by = (d: number) => qs.filter((q) => q.pool === 'practice' && q.difficulty === d).length;
    // The teacher's view never includes the study bank.
    return { skillId: s.id, practice: { 1: by(1), 2: by(2), 3: by(3) }, pretest: 0, posttest: 0 };
  });
});
route('post', '/content/courses', ({ body }) => {
  requireRole('teacher');
  const c = { ...body, id: id('c') };
  db.tree.courses.push(c);
  return c;
});
route('post', '/content/topics', ({ body }) => {
  requireRole('teacher');
  const t = { ...body, id: id('t') };
  db.tree.topics.push(t);
  return t;
});
route('post', '/content/skills', ({ body }) => {
  requireRole('teacher');
  const s = { prerequisites: [], ...body, id: id('s') };
  db.tree.skills.push(s);
  return s;
});
route('patch', '/content/skills/:id', ({ params, body }) => {
  const u = requireRole('teacher');
  const s = db.tree.skills.find((x) => x.id === params.id);
  if (!s) throw new HttpError(404, 'Skill not found.');
  if (body.prerequisites?.includes(s.id))
    throw new HttpError(400, 'A skill cannot be its own prerequisite.');
  Object.assign(s, body);
  db.audit.unshift(audit(u.name, u.role, 'content.skill_updated', s.name, 'content', 'info'));
  return s;
});
route('get', '/content/questions', ({ query }) => {
  requireRole('teacher');
  const page = Number(query.page ?? 1);
  const pageSize = Number(query.pageSize ?? 10);
  const s = String(query.search ?? '').toLowerCase();
  const items = db.questions.filter(
    (q) =>
      q.pool === 'practice' &&
      (!query.skillId || q.skillId === query.skillId) &&
      (!query.topicId || q.topicId === query.topicId) &&
      (!query.pool || q.pool === query.pool) &&
      (!query.status || q.status === query.status) &&
      (!s || q.text.toLowerCase().includes(s)),
  );
  return {
    items: items.slice((page - 1) * pageSize, page * pageSize),
    total: items.length,
    page,
    pageSize,
  };
});
function placeQuestion(body: Partial<Question>) {
  const skill = db.tree.skills.find((x) => x.id === body.skillId);
  if (!skill) throw new HttpError(400, 'Choose a valid skill.');
  const topic = db.tree.topics.find((t) => t.id === skill.topicId)!;
  return { topicId: topic.id, courseId: topic.courseId };
}
route('post', '/content/questions', ({ body }) => {
  const u = requireRole('teacher');
  if (body.pool && body.pool !== 'practice')
    throw new HttpError(403, 'The study bank is managed by the study team in Study content.');
  const qn: Question = {
    ...body,
    ...placeQuestion(body),
    id: id('q'),
    version: 1,
    updatedAt: now(),
  };
  db.questions.push(qn);
  db.audit.unshift(audit(u.name, u.role, 'content.question_created', qn.id, 'content', 'info'));
  return qn;
});
route('patch', '/content/questions/:id', ({ params, body }) => {
  const u = requireRole('teacher');
  const q = db.questions.find((x) => x.id === params.id);
  if (!q || q.pool !== 'practice') throw new HttpError(404, 'Question not found.');
  if (body.pool && body.pool !== 'practice')
    throw new HttpError(403, 'Practice items cannot be moved into the study bank.');
  Object.assign(q, body, placeQuestion({ ...q, ...body }), {
    version: q.version + 1,
    updatedAt: now(),
  });
  db.audit.unshift(
    audit(u.name, u.role, 'content.question_updated', `${q.id} v${q.version}`, 'content', 'info'),
  );
  return q;
});

// study content (researcher only): the study's own topic, separate from the teacher's curriculum
const studyTopic = () => db.protocol.topicIds[0];
const studySkillIds = () => db.protocol.skills.map((k) => k.skillId);
function studyCoverage(): StudyBankCoverage[] {
  return db.protocol.skills.map((k) => {
    const qs = db.questions.filter((q) => q.skillId === k.skillId && q.status === 'published');
    const by = (d: number) =>
      qs.filter((q) => q.pool === 'study_practice' && q.difficulty === d).length;
    return {
      skillId: k.skillId,
      studyPractice: { 1: by(1), 2: by(2), 3: by(3) },
      pretest: qs.filter((q) => q.pool === 'pretest').length,
      posttest: qs.filter((q) => q.pool === 'posttest').length,
    };
  });
}
function assertStudyEditable() {
  if (db.protocol.lockedAt)
    throw new HttpError(409, 'Study content is frozen while the protocol is locked.');
}
route('get', '/study/content', (): StudyContent => {
  requireRole('researcher');
  return {
    studyId: db.protocol.studyId,
    title: db.protocol.title,
    topicId: studyTopic(),
    topicTitle: topicTitle(studyTopic()),
    locked: !!db.protocol.lockedAt,
    skills: db.protocol.skills,
    coverage: studyCoverage(),
  };
});
route('patch', '/study/skills/:id', ({ params, body }) => {
  const u = requireRole('researcher');
  assertStudyEditable();
  const k = db.protocol.skills.find((x) => x.skillId === params.id);
  if (!k) throw new HttpError(404, 'This skill is not part of the study.');
  const pre: string[] = body.prerequisites ?? [];
  if (pre.includes(k.skillId)) throw new HttpError(400, 'A skill cannot be its own prerequisite.');
  if (pre.some((p) => !studySkillIds().includes(p)))
    throw new HttpError(400, "Prerequisites must be skills in the study's topic.");
  k.prerequisites = pre;
  db.audit.unshift(
    audit(
      u.name,
      u.role,
      'study.skill_map_updated',
      k.name,
      'experiment',
      'info',
      `prerequisites=${pre.length}`,
    ),
  );
  return k;
});
route('get', '/study/questions', ({ query }) => {
  requireRole('researcher');
  const page = Number(query.page ?? 1);
  const pageSize = Number(query.pageSize ?? 10);
  const items = db.questions.filter(
    (q) =>
      (STUDY_POOLS as string[]).includes(q.pool) &&
      (!query.pool || q.pool === query.pool) &&
      (!query.skillId || q.skillId === query.skillId),
  );
  return {
    items: items.slice((page - 1) * pageSize, page * pageSize),
    total: items.length,
    page,
    pageSize,
  };
});
function checkStudyItem(body: Partial<Question>) {
  if (!body.pool || !(STUDY_POOLS as string[]).includes(body.pool))
    throw new HttpError(400, 'Choose study practice, pre-test or post-test.');
  if (!body.skillId || !studySkillIds().includes(body.skillId))
    throw new HttpError(400, "Choose a skill from the study's topic.");
}
route('post', '/study/questions', ({ body }) => {
  const u = requireRole('researcher');
  assertStudyEditable();
  checkStudyItem(body);
  const qn: Question = {
    ...body,
    ...placeQuestion(body),
    id: id('sq'),
    version: 1,
    updatedAt: now(),
  };
  db.questions.push(qn);
  db.audit.unshift(
    audit(u.name, u.role, 'study.question_created', `${qn.id} (${qn.pool})`, 'experiment', 'info'),
  );
  return qn;
});
route('patch', '/study/questions/:id', ({ params, body }) => {
  const u = requireRole('researcher');
  assertStudyEditable();
  const q = db.questions.find((x) => x.id === params.id);
  if (!q || !(STUDY_POOLS as string[]).includes(q.pool))
    throw new HttpError(404, 'Study question not found.');
  checkStudyItem({ ...q, ...body });
  Object.assign(q, body, placeQuestion({ ...q, ...body }), {
    version: q.version + 1,
    updatedAt: now(),
  });
  db.audit.unshift(
    audit(
      u.name,
      u.role,
      'study.question_updated',
      `${q.id} v${q.version} (${q.pool})`,
      'experiment',
      'info',
    ),
  );
  return q;
});

// admin
route('get', '/admin/users', () => {
  requireRole('admin');
  return db.users.map(strip);
});
route('patch', '/admin/users/:id', ({ params, body }) => {
  const a = requireRole('admin');
  const u = db.users.find((x) => x.id === params.id);
  if (!u) throw new HttpError(404, 'User not found.');
  if (u.id === a.id && ((body.role && body.role !== 'admin') || body.active === false))
    throw new HttpError(400, 'You cannot remove your own admin access.');
  Object.assign(u, body);
  if (u.role === 'student' && !u.participantId) u.participantId = `P-${1000 + db.users.length}`;
  db.audit.unshift(
    audit(a.name, a.role, 'admin.user_updated', u.email, 'auth', 'warn', JSON.stringify(body)),
  );
  return strip(u);
});
route('get', '/admin/config', () => {
  requireRole('teacher', 'admin', 'researcher');
  return db.config;
});
route('put', '/admin/config', ({ body }) => {
  const a = requireRole('admin');
  if (db.config.lockedAt && (!body.reason || body.reason.trim().length < 10))
    throw new HttpError(
      400,
      'The protocol is locked. Describe this deviation (at least 10 characters).',
    );
  if (body.config.mastery.lowBelow >= body.config.mastery.highAbove)
    throw new HttpError(400, 'The low threshold must be below the high threshold.');
  const [maj, min, patch] = db.config.version.replace('cfg-', '').split('.').map(Number);
  db.config = {
    ...body.config,
    version: `cfg-${maj}.${min}.${patch + 1}`,
    lockedAt: db.config.lockedAt,
  };
  db.config.engagement.retainRawVideo = false;
  db.audit.unshift(
    audit(
      a.name,
      a.role,
      db.config.lockedAt ? 'config.deviation' : 'config.updated',
      db.config.version,
      'config',
      db.config.lockedAt ? 'warn' : 'info',
      body.reason,
    ),
  );
  return db.config;
});
route('get', '/admin/health', () => {
  requireRole('admin');
  const j = () => Math.round(20 + Math.random() * 60);
  return [
    { name: 'API (Express)', status: 'up', latencyMs: j(), version: '1.0.0', checkedAt: now() },
    { name: 'MongoDB', status: 'up', latencyMs: j() / 4, version: '7.0', checkedAt: now() },
    {
      name: 'DKT service (FastAPI)',
      status: 'degraded',
      latencyMs: j() * 3,
      version: 'dkt-demo-0.0',
      checkedAt: now(),
      detail: 'No trained artifact loaded. Run training and register a model version.',
    },
    {
      name: 'Engagement service (FastAPI)',
      status: 'up',
      latencyMs: j() * 4,
      version: 'eng-demo-0.0',
      checkedAt: now(),
    },
    {
      name: 'Tutor provider',
      status: 'up',
      latencyMs: j() * 10,
      version: 'server-configured',
      checkedAt: now(),
    },
  ];
});

// ---------- adapter ----------
export function installMockAdapter(instance: AxiosInstance) {
  const adapter: AxiosAdapter = async (config: InternalAxiosRequestConfig) => {
    await new Promise((r) => setTimeout(r, 120 + Math.random() * 220));
    const method = (config.method ?? 'get').toLowerCase();
    const url = (config.url ?? '').split('?')[0];
    let body: unknown = config.data;
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body);
      } catch {
        /* leave as is */
      }
    }
    const query = { ...(config.params ?? {}) };
    const respond = (status: number, data: unknown): AxiosResponse => ({
      data,
      status,
      statusText: String(status),
      headers: new AxiosHeaders(),
      config,
    });
    for (const [m, re, keys, handler] of routes) {
      if (m !== method) continue;
      const match = url.match(re);
      if (!match) continue;
      const params = Object.fromEntries(keys.map((k, i) => [k, decodeURIComponent(match[i + 1])]));
      try {
        const data = handler({ body: body ?? {}, params, query });
        save();
        // Clone so callers never hold references into the demo database.
        return respond(200, data instanceof Blob ? data : structuredClone(data));
      } catch (e) {
        if (e instanceof HttpError) {
          const res = respond(e.status, {
            message: e.message,
            code: e.code,
            fields: (e as HttpError & { fields?: unknown }).fields,
          });
          throw new AxiosError(e.message, String(e.status), config, null, res);
        }
        throw e;
      }
    }
    const res = respond(404, {
      message: `Demo API has no route for ${method.toUpperCase()} ${url}`,
    });
    throw new AxiosError('Not found', '404', config, null, res);
  };
  instance.defaults.adapter = adapter;
}
