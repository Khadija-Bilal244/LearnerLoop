/**
 * MongoDB collections (report Section 4.9). Every document carries a string `id` used by the API;
 * Mongo's own `_id` is never sent to clients.
 */
import mongoose, { Schema } from 'mongoose';

const opts = { versionKey: false as const, minimize: false };
const str = { type: String, required: true };

// ---------------------------------------------------------------- users
const userSchema = new Schema(
  {
    id: { ...str, unique: true },
    name: str,
    email: { ...str, unique: true, lowercase: true, trim: true },
    passwordHash: str,
    role: { type: String, enum: ['student', 'teacher', 'researcher', 'admin'], required: true },
    participantId: { type: String, unique: true, sparse: true },
    active: { type: Boolean, default: true },
    practiceWebcam: { type: Boolean, default: false },
    /** Incremented to invalidate existing sessions (role change, deactivation). */
    tokenVersion: { type: Number, default: 0 },
    createdAt: str,
    lastLoginAt: String,
  },
  opts,
);
export const UserModel = mongoose.model('User', userSchema, 'users');

// ---------------------------------------------------------------- curriculum
export const CourseModel = mongoose.model(
  'Course',
  new Schema(
    {
      id: { ...str, unique: true },
      title: str,
      description: { type: String, default: '' },
      status: { type: String, default: 'published' },
    },
    opts,
  ),
  'courses',
);
export const TopicModel = mongoose.model(
  'Topic',
  new Schema(
    {
      id: { ...str, unique: true },
      courseId: str,
      title: str,
      description: String,
      order: { type: Number, default: 0 },
    },
    opts,
  ),
  'topics',
);
export const SkillModel = mongoose.model(
  'Skill',
  new Schema(
    {
      id: { ...str, unique: true },
      topicId: { ...str, index: true },
      name: str,
      description: String,
      prerequisites: { type: [String], default: [] },
      assistmentsId: Number,
      assistmentsSkillId: String,
    },
    opts,
  ),
  'skills',
);

const questionSchema = new Schema(
  {
    id: { ...str, unique: true },
    courseId: str,
    topicId: str,
    skillId: { ...str, index: true },
    type: { type: String, enum: ['mcq', 'numeric'], required: true },
    text: str,
    options: { type: [{ id: String, text: String, _id: false }], default: undefined },
    correctAnswer: str,
    tolerance: Number,
    explanation: { type: String, default: '' },
    difficulty: { type: Number, enum: [1, 2, 3], required: true },
    supportingSkillIds: { type: [String], default: undefined },
    expectedSeconds: Number,
    version: { type: Number, default: 1 },
    status: { type: String, enum: ['draft', 'published', 'archived'], default: 'published' },
    pool: {
      type: String,
      enum: ['practice', 'study_practice', 'pretest', 'posttest'],
      required: true,
      index: true,
    },
    isDemo: { type: Boolean, default: false },
    createdBy: String,
    updatedAt: str,
  },
  opts,
);
export const QuestionModel = mongoose.model('Question', questionSchema, 'questions');

// ---------------------------------------------------------------- study
const studySchema = new Schema(
  {
    studyId: { ...str, unique: true },
    title: str,
    topicIds: [String],
    skills: [{ skillId: String, name: String, assistmentsId: Number, prerequisites: [String], _id: false }],
    inviteCode: { ...str, uppercase: true },
    enrollmentOpen: { type: Boolean, default: false },
    version: str,
    lockedAt: { type: String, default: null },
    lockedConfigVersion: String,
    assignment: { type: String, enum: ['stratified_random', 'simple_random'], default: 'stratified_random' },
    primaryOutcomes: [String],
    highEngagementLevels: [String],
    confidenceThreshold: Number,
    /** Seed for reproducible assignment tie-breaks. */
    assignmentSeed: { type: Number, default: 2026 },
    contact: { type: String, default: '' },
    createdAt: str,
  },
  opts,
);
export const StudyModel = mongoose.model('Study', studySchema, 'studies');

const consentSchema = new Schema(
  {
    protocolVersion: String,
    study: Boolean,
    webcam: Boolean,
    rawVideoRetention: Boolean,
    consentedAt: String,
    webcamWithdrawnAt: String,
    withdrawnAt: String,
  },
  { _id: false },
);
const enrollmentSchema = new Schema(
  {
    id: { ...str, unique: true },
    userId: { ...str, index: true },
    studyId: { ...str, index: true },
    studyTitle: str,
    studyTopicIds: [String],
    participantId: str,
    stage: {
      type: String,
      enum: ['consent', 'pretest', 'assignment', 'learning', 'posttest', 'complete', 'withdrawn'],
      required: true,
    },
    consent: { type: consentSchema, default: null },
    condition: { type: String, enum: ['adaptive', 'non_adaptive', null], default: null },
    assignedAt: String,
    assignmentMethod: String,
    assignmentStratum: String,
    pretestSubmittedAt: String,
    posttestSubmittedAt: String,
    pretestPct: Number,
    posttestPct: Number,
    activeSessionId: String,
    sessionCompletedAt: String,
    withdrawReason: String,
    createdAt: str,
  },
  opts,
);
enrollmentSchema.index({ userId: 1, studyId: 1 }, { unique: true });
export const EnrollmentModel = mongoose.model('Enrollment', enrollmentSchema, 'enrollments');

export const AssessmentResultModel = mongoose.model(
  'AssessmentResult',
  new Schema(
    {
      id: { ...str, unique: true },
      userId: str,
      participantId: str,
      studyId: str,
      kind: { type: String, enum: ['pretest', 'posttest'], required: true },
      answers: [
        {
          questionId: String,
          skillId: String,
          answer: String,
          correct: Boolean,
          answeredAt: String,
          _id: false,
        },
      ],
      correct: Number,
      total: Number,
      scorePct: Number,
      submittedAt: str,
    },
    opts,
  ),
  'assessment_results',
);

export const ConditionChangeModel = mongoose.model(
  'ConditionChange',
  new Schema(
    {
      id: { ...str, unique: true },
      studyId: str,
      participantId: str,
      from: String,
      to: str,
      reason: str,
      changedBy: str,
      at: str,
    },
    opts,
  ),
  'condition_changes',
);

// ---------------------------------------------------------------- sessions and records
const sessionSchema = new Schema(
  {
    sessionId: { ...str, unique: true },
    userId: { ...str, index: true },
    participantId: str,
    mode: { type: String, enum: ['practice', 'study'], required: true },
    scope: { topicId: String, skillId: String, label: String },
    studyId: String,
    condition: { type: String, default: null },
    startedAt: str,
    endedAt: String,
    durationLimitSec: { type: Number, default: 0 },
    activityLimit: Number,
    activitiesCompleted: { type: Number, default: 0 },
    current: { type: Schema.Types.Mixed, default: null },
    completed: { type: Boolean, default: false },
    completedReason: String,
    dktStatus: { type: String, default: 'ok' },
    mastery: { type: Schema.Types.Mixed, default: null },
    served: { type: [String], default: [] },
    lastAnswer: { activityId: String, skillId: String, difficulty: Number, correct: Boolean },
    wrongStreak: { type: Number, default: 0 },
    tutorUsed: { type: Number, default: 0 },
    answered: { type: Number, default: 0 },
    correct: { type: Number, default: 0 },
    startMastery: { type: Schema.Types.Mixed, default: {} },
    /** Fixed item order for the non-adaptive condition, frozen when the session starts. */
    sequence: { type: [String], default: undefined },
    configVersion: str,
  },
  opts,
);
export const SessionModel = mongoose.model('Session', sessionSchema, 'sessions');

export const AttemptModel = mongoose.model(
  'Attempt',
  new Schema(
    {
      id: { ...str, unique: true },
      userId: { ...str, index: true },
      participantId: str,
      sessionId: { ...str, index: true },
      activityId: String,
      questionId: str,
      skillId: str,
      difficulty: Number,
      pool: String,
      context: { type: String, enum: ['practice', 'study'], required: true },
      answer: String,
      correct: Boolean,
      responseMs: Number,
      at: { ...str, index: true },
    },
    opts,
  ),
  'attempts',
);

export const MasterySnapshotModel = mongoose.model(
  'MasterySnapshot',
  new Schema(
    {
      userId: { ...str, index: true },
      sessionId: String,
      attemptId: String,
      modelVersion: str,
      dktStatus: String,
      estimates: [{ skillId: String, probability: Number, _id: false }],
      attemptedSkillIds: [String],
      computedAt: { ...str, index: true },
    },
    opts,
  ),
  'mastery_snapshots',
);

export const DecisionModel = mongoose.model(
  'AdaptiveDecision',
  new Schema(
    {
      id: { ...str, unique: true },
      sessionId: { ...str, index: true },
      userId: str,
      participantId: { ...str, index: true },
      at: str,
      skillId: String,
      skillName: String,
      questionId: String,
      rule: str,
      reason: str,
      masteryBand: String,
      probability: Number,
      recentIncorrect: Number,
      configVersion: String,
      context: { type: String, enum: ['practice', 'study'] },
      condition: String,
    },
    opts,
  ),
  'adaptive_decisions',
);

export const EngagementWindowModel = mongoose.model(
  'EngagementWindow',
  new Schema(
    {
      windowId: { ...str, unique: true },
      sessionId: { ...str, index: true },
      userId: str,
      participantId: str,
      context: String,
      timestamp: str,
      capturedAt: String,
      quality: {
        type: String,
        enum: ['valid', 'no_face', 'poor_quality', 'low_confidence', 'interrupted'],
        required: true,
      },
      level: String,
      confidence: Number,
      probabilities: Schema.Types.Mixed,
      modelVersion: str,
    },
    opts,
  ),
  'engagement_windows',
);

export const EngagementEventModel = mongoose.model(
  'EngagementEvent',
  new Schema({ sessionId: { ...str, index: true }, userId: str, type: str, at: str }, opts),
  'engagement_events',
);

export const TutorMessageModel = mongoose.model(
  'TutorMessage',
  new Schema(
    {
      id: { ...str, unique: true },
      sessionId: { ...str, index: true },
      userId: str,
      role: { type: String, enum: ['student', 'tutor'], required: true },
      content: str,
      intent: String,
      questionId: String,
      /** True when the provider's reply was replaced because it revealed the answer. */
      filtered: { type: Boolean, default: false },
      /** Which provider produced the reply, e.g. gemini:gemini-3.5-flash-lite or scripted. */
      source: String,
      createdAt: str,
    },
    opts,
  ),
  'tutor_messages',
);

// ---------------------------------------------------------------- platform
export const ModelCardModel = mongoose.model(
  'ModelCard',
  new Schema(
    {
      id: { ...str, unique: true },
      kind: { type: String, enum: ['dkt', 'engagement'], required: true },
      name: str,
      version: str,
      status: { type: String, enum: ['active', 'staged', 'retired', 'unavailable'], required: true },
      isDemo: { type: Boolean, default: false },
      trainedAt: String,
      dataset: String,
      split: String,
      evaluationN: Number,
      metrics: { type: Schema.Types.Mixed, default: {} },
      classLabels: [String],
      confusionMatrix: [[Number]],
      perClass: [
        { label: String, precision: Number, recall: Number, f1: Number, support: Number, _id: false },
      ],
      classMapping: Schema.Types.Mixed,
      limitations: [String],
      trainCommand: String,
    },
    opts,
  ),
  'models',
);

export const PlatformConfigModel = mongoose.model(
  'PlatformConfig',
  new Schema(
    {
      version: { ...str, unique: true },
      lockedAt: { type: String, default: null },
      mastery: { lowBelow: Number, highAbove: Number },
      session: { durationMin: Number, activityLimit: Number },
      engagement: {
        inferenceIntervalSec: Number,
        framesPerWindow: Number,
        confidenceThreshold: Number,
        highLevels: [String],
        retainRawVideo: Boolean,
      },
      tutor: { enabled: Boolean, requestsPerSession: Number, provider: String },
      student: { showMastery: Boolean },
      practice: { questionsPerSession: Number },
      engine: { recentErrorStepDown: Boolean },
      content: { minItemsPerDifficulty: Number },
      reason: String,
      createdBy: String,
      createdAt: { ...str, index: true },
    },
    opts,
  ),
  'platform_configs',
);

export const AuditModel = mongoose.model(
  'AuditEntry',
  new Schema(
    {
      id: { ...str, unique: true },
      at: { ...str, index: true },
      actor: str,
      actorRole: str,
      action: str,
      target: str,
      detail: String,
      level: { type: String, enum: ['info', 'warn', 'error'], default: 'info' },
      category: { type: String, enum: ['experiment', 'content', 'auth', 'config', 'system'], required: true },
    },
    opts,
  ),
  'audit_logs',
);

/** Monotonic counters (e.g. pseudonymous participant numbers). */
export const CounterModel = mongoose.model(
  'Counter',
  new Schema({ key: { ...str, unique: true }, value: { type: Number, default: 0 } }, opts),
  'counters',
);
