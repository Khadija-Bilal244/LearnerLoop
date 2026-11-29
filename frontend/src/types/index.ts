// Shared domain types. These mirror the Express API contract documented in README.md.

export type Role = 'student' | 'teacher' | 'researcher' | 'admin';

export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
  /** Pseudonymous research identifier (students only). */
  participantId?: string;
  active: boolean;
  createdAt: string;
  lastLoginAt?: string;
}

export type Condition = 'adaptive' | 'non_adaptive';

export type StudyStage =
  'consent' | 'pretest' | 'assignment' | 'learning' | 'posttest' | 'complete' | 'withdrawn';

export interface ConsentRecord {
  protocolVersion: string;
  study: boolean;
  webcam: boolean;
  rawVideoRetention: boolean;
  consentedAt?: string;
  webcamWithdrawnAt?: string;
  withdrawnAt?: string;
}

export interface AssessmentResult {
  scorePct: number;
  correct: number;
  total: number;
  submittedAt: string;
}

/** The student's view of their own study enrolment. Condition is intentionally not exposed. */
export interface Enrollment {
  studyId: string;
  studyTitle: string;
  /** Topics this study covers. Normal-mode practice on them is paused until the post-test. */
  studyTopicIds: string[];
  participantId: string;
  stage: StudyStage;
  consent: ConsentRecord | null;
  pretestSubmittedAt?: string;
  posttestSubmittedAt?: string;
  activeSessionId?: string;
  sessionCompletedAt?: string;
}

// ---------- Content ----------

export interface Course {
  id: string;
  title: string;
  description: string;
  status: PublishStatus;
}

export interface Topic {
  id: string;
  courseId: string;
  title: string;
  description?: string;
  order: number;
}

export interface Skill {
  id: string;
  topicId: string;
  name: string;
  description?: string;
  /** Skill ids that should be mastered first. */
  prerequisites: string[];
  /** Numeric skill id in the ASSISTments 2009–2010 Skill Builder dataset (DKT input index mapping). */
  assistmentsId?: number;
  /** Original ASSISTments skill name. */
  assistmentsSkillId?: string;
}

export type PublishStatus = 'draft' | 'published' | 'archived';
export type QuestionType = 'mcq' | 'numeric';
/**
 * Two separate banks with separate owners:
 * - `practice`: everyday practice for all six topics (teachers, Content tab).
 * - Study bank: `study_practice` for the study topic, plus `pretest` and `posttest`
 *   (researchers, Study content tab). Study sessions read only the study bank.
 */
export type QuestionPool = 'practice' | 'study_practice' | 'pretest' | 'posttest';
export type StudyPool = 'study_practice' | 'pretest' | 'posttest';
export const STUDY_POOLS: StudyPool[] = ['study_practice', 'pretest', 'posttest'];
export const POOL_LABEL: Record<QuestionPool, string> = {
  practice: 'Practice',
  study_practice: 'Study practice',
  pretest: 'Pre-test',
  posttest: 'Post-test',
};
export type Difficulty = 1 | 2 | 3;

export interface AnswerOption {
  id: string;
  text: string;
}

export interface Question {
  id: string;
  courseId: string;
  topicId: string;
  skillId: string;
  type: QuestionType;
  text: string;
  options?: AnswerOption[];
  /** Present only for researcher/admin views. Never sent to students before answering. */
  correctAnswer?: string;
  /** Numeric tolerance (absolute). */
  tolerance?: number;
  explanation?: string;
  difficulty: Difficulty;
  supportingSkillIds?: string[];
  expectedSeconds?: number;
  version: number;
  status: PublishStatus;
  pool: QuestionPool;
  isDemo: boolean;
  updatedAt: string;
}

export interface ContentTree {
  courses: Course[];
  topics: Topic[];
  skills: Skill[];
}

// ---------- Assessments ----------

export type AssessmentKind = 'pretest' | 'posttest';

export interface Assessment {
  id: string;
  kind: AssessmentKind;
  title: string;
  instructions: string;
  timeLimitSec?: number;
  questions: Question[];
}

export interface AssessmentAnswer {
  questionId: string;
  answer: string;
  answeredAt: string;
}

// ---------- DKT + adaptive engine ----------

export interface MasteryEstimate {
  skillId: string;
  skillName: string;
  /** Probability of a correct next response, 0–1. */
  probability: number;
}

export interface MasterySnapshot {
  modelVersion: string;
  /** Skills with at least one answer. Others carry only the model's prior. */
  attemptedSkillIds?: string[];
  computedAt: string;
  estimates: MasteryEstimate[];
}

export type MasteryBand = 'low' | 'medium' | 'high';

export interface AdaptiveDecision {
  rule: string;
  configVersion: string;
  reason: string;
  masteryBand: MasteryBand;
  recentIncorrect: number;
  decidedAt: string;
}

export type ActivityKind = 'practice' | 'prerequisite_review' | 'challenge';

export interface LearningActivity {
  activityId: string;
  kind: ActivityKind;
  skillId: string;
  skillName: string;
  question: Question;
  position: number;
}

export type DktStatus = 'ok' | 'model_unavailable' | 'error';

export type SessionMode = 'practice' | 'study';

export interface PracticeScope {
  topicId?: string;
  skillId?: string;
  label: string;
}

export interface SessionState {
  sessionId: string;
  mode: SessionMode;
  scope?: PracticeScope;
  startedAt: string;
  durationLimitSec: number;
  activityLimit: number;
  activitiesCompleted: number;
  current: LearningActivity | null;
  mastery: MasterySnapshot | null;
  dktStatus: DktStatus;
  completed: boolean;
  completedReason?: 'activity_limit' | 'time_limit' | 'sequence_end' | 'ended_by_student';
  /** Client-relevant, protocol-fixed settings. Identical across conditions. */
  settings: SessionSettings;
}

export interface SessionSettings {
  inferenceIntervalSec: number;
  framesPerWindow: number;
  masteryLowBelow: number;
  masteryHighAbove: number;
  showMastery: boolean;
  tutorEnabled: boolean;
  webcamConsented: boolean;
}

export interface AnswerFeedback {
  correct: boolean;
  correctAnswer: string;
  explanation: string;
  mastery: MasterySnapshot | null;
  dktStatus: DktStatus;
  sessionComplete: boolean;
}

// ---------- Tutor ----------

export type TutorIntent = 'explain' | 'example' | 'hint' | 'clarify' | 'alternative' | 'practice';

export interface TutorMessage {
  id: string;
  role: 'student' | 'tutor';
  content: string;
  intent?: TutorIntent;
  createdAt: string;
}

export interface TutorQuota {
  used: number;
  limit: number;
}

// ---------- Engagement ----------

export type EngagementLevel = 'very_low' | 'low' | 'high' | 'very_high';
export type WindowQuality = 'valid' | 'no_face' | 'poor_quality' | 'low_confidence' | 'interrupted';

export interface EngagementPrediction {
  windowId: string;
  timestamp: string;
  quality: WindowQuality;
  level?: EngagementLevel;
  confidence?: number;
  probabilities?: Record<EngagementLevel, number>;
  modelVersion: string;
}

export interface EngagementSummary {
  totalWindows: number;
  validWindows: number;
  excluded: Record<Exclude<WindowQuality, 'valid'>, number>;
  /** null = missing (no valid windows), never 0 by default. */
  highEngagementPct: number | null;
  meanOrdinal: number | null;
  modelVersion: string;
}

export interface SkillChange {
  skillId: string;
  skillName: string;
  before: number | null;
  after: number;
}

export interface SessionSummary {
  sessionId: string;
  mode: SessionMode;
  scopeLabel: string;
  startedAt: string;
  endedAt: string;
  answered: number;
  correct: number;
  skills: SkillChange[];
  engagement: EngagementSummary | null;
}

export interface TopicProgress {
  topicId: string;
  title: string;
  description?: string;
  skillCount: number;
  /** Mean estimate over the topic's skills; null before any answers. */
  meanMastery: number | null;
  secureCount: number;
  answered: number;
  /** Paused while the student is enrolled in a study on this topic. */
  locked: boolean;
}

export interface Recommendation {
  skillId: string;
  skillName: string;
  topicId: string;
  reason: string;
}

export interface LearnOverview {
  mastery: MasterySnapshot | null;
  topics: TopicProgress[];
  recommendation: Recommendation | null;
  recentSessions: SessionSummary[];
  /** Skills with at least one answer; others show the model's prior only. */
  practicedSkillIds: string[];
  totals: { answered: number; correct: number; sessions: number };
  activeSessionId?: string;
  activeSessionScope?: PracticeScope;
}

export interface StudentProgress {
  mastery: MasterySnapshot | null;
  masteryHistory: { at: string; mean: number }[];
  interactions: { total: number; correct: number };
  engagement: EngagementSummary | null;
  pretest?: AssessmentResult;
  posttest?: AssessmentResult;
  sessions: SessionSummary[];
}

// ---------- Research ----------

export interface ParticipantRow {
  participantId: string;
  condition: Condition | null;
  stage: StudyStage;
  consentStudy: boolean;
  consentWebcam: boolean;
  pretestPct: number | null;
  posttestPct: number | null;
  validWindows: number;
  totalWindows: number;
  highEngagementPct: number | null;
  meanOrdinal: number | null;
  assignedAt?: string;
  lastActivityAt?: string;
  flags: string[];
}

export interface StudyProtocol {
  studyId: string;
  title: string;
  /** The study's own skill map for its topics (copied from the curriculum when the study was set up). */
  skills: StudySkill[];
  /** Topics the study runs on. */
  topicIds: string[];
  inviteCode: string;
  enrollmentOpen: boolean;
  version: string;
  lockedAt: string | null;
  assignment: 'stratified_random' | 'simple_random';
  primaryOutcomes: string[];
  highEngagementLevels: EngagementLevel[];
  confidenceThreshold: number;
}

/**
 * The study's own copy of its topic's skills. Prerequisites here are what the adaptive engine
 * uses in study sessions; they are independent of the teacher's curriculum.
 */
export interface StudySkill {
  skillId: string;
  name: string;
  assistmentsId?: number;
  prerequisites: string[];
}

export interface StudyBankCoverage {
  skillId: string;
  studyPractice: Record<Difficulty, number>;
  pretest: number;
  posttest: number;
}

export interface StudyContent {
  studyId: string;
  title: string;
  topicId: string;
  topicTitle: string;
  locked: boolean;
  skills: StudySkill[];
  coverage: StudyBankCoverage[];
}

export interface ConditionChange {
  participantId: string;
  from: Condition | null;
  to: Condition;
  reason: string;
}

export interface ExperimentSession {
  sessionId: string;
  participantId: string;
  condition: Condition;
  startedAt: string;
  endedAt?: string;
  activitiesCompleted: number;
  activityLimit: number;
  status: 'active' | 'completed' | 'abandoned';
  webcam: 'active' | 'declined' | 'unavailable' | 'interrupted';
  tutorRequests: number;
}

export interface DecisionLogEntry {
  id: string;
  sessionId: string;
  participantId: string;
  at: string;
  skillName: string;
  questionId: string;
  rule: string;
  reason: string;
  masteryBand: MasteryBand;
  probability: number;
  configVersion: string;
  context: 'practice' | 'study';
}

export type ModelKind = 'dkt' | 'engagement';

export interface ModelCard {
  id: string;
  kind: ModelKind;
  name: string;
  version: string;
  status: 'active' | 'staged' | 'retired' | 'unavailable';
  isDemo: boolean;
  trainedAt?: string;
  dataset: string;
  split: string;
  evaluationN?: number;
  metrics: Record<string, number>;
  classLabels?: string[];
  confusionMatrix?: number[][];
  perClass?: { label: string; precision: number; recall: number; f1: number; support: number }[];
  classMapping?: Record<string, string>;
  limitations: string[];
  trainCommand?: string;
}

export interface AuditEntry {
  id: string;
  at: string;
  actor: string;
  actorRole: Role;
  action: string;
  target: string;
  detail?: string;
  level: 'info' | 'warn' | 'error';
  category: 'experiment' | 'content' | 'auth' | 'config' | 'system';
}

export type ExportDataset =
  'participants' | 'interactions' | 'engagement_windows' | 'decisions' | 'assessments';

// ---------- Admin ----------

export interface PlatformConfig {
  version: string;
  lockedAt: string | null;
  mastery: { lowBelow: number; highAbove: number };
  session: { durationMin: number; activityLimit: number };
  engagement: {
    inferenceIntervalSec: number;
    framesPerWindow: number;
    confidenceThreshold: number;
    highLevels: EngagementLevel[];
    retainRawVideo: boolean;
  };
  tutor: { enabled: boolean; requestsPerSession: number; provider: string };
  student: { showMastery: boolean };
  practice: { questionsPerSession: number };
  engine: {
    /** After a wrong answer, stay on that skill one difficulty lower. */
    recentErrorStepDown: boolean;
  };
  content: { minItemsPerDifficulty: number };
}

// ---------- Teacher view ----------

export interface SkillInsight {
  skillId: string;
  skillName: string;
  topicId: string;
  learners: number;
  meanMastery: number | null;
  /** Share of learners with a low estimate (0–1). */
  lowShare: number | null;
  attempts: number;
  accuracy: number | null;
}

export interface LearnerRow {
  participantId: string;
  sessions: number;
  answered: number;
  accuracy: number | null;
  meanMastery: number | null;
  weakestSkills: string[];
  lastActiveAt?: string;
  inStudy: boolean;
}

export interface ClassInsights {
  learners: number;
  activeThisWeek: number;
  answersThisWeek: number;
  skills: SkillInsight[];
  learnerRows: LearnerRow[];
}

export interface BankCoverage {
  skillId: string;
  practice: Record<Difficulty, number>;
  pretest: number;
  posttest: number;
}

export interface ServiceHealth {
  name: string;
  status: 'up' | 'degraded' | 'down';
  latencyMs: number | null;
  version: string;
  checkedAt: string;
  detail?: string;
}

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}
