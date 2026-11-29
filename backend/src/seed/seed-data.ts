/**
 * Seed content: the six-topic curriculum (28 ASSISTments 2009-2010 skills), the 798-item question
 * bank, the study protocol, the first configuration version and the model registry.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import bcrypt from 'bcryptjs';
import {
  CounterModel,
  CourseModel,
  ModelCardModel,
  PlatformConfigModel,
  QuestionModel,
  SkillModel,
  StudyModel,
  TopicModel,
  UserModel,
} from '../models/index.js';
import { DEFAULT_CONFIG } from '../services/platform.js';
import { newId, nowIso } from '../lib/util.js';
import type { Role } from '../types/contract.js';

const here = dirname(fileURLToPath(import.meta.url));

type SkillDef = [aid: number, topic: string, name: string, original: string, prereq: number[]];

const SKILLS: SkillDef[] = [
  [47, 't1', 'Converting fractions, decimals and percents', 'Conversion of Fraction Decimals Percents', []],
  [50, 't1', 'Ordering fractions', 'Ordering Fractions', [47]],
  [280, 't1', 'Adding and subtracting fractions', 'Addition and Subtraction Fractions', [47]],
  [67, 't1', 'Multiplying fractions', 'Multiplication Fractions', [47]],
  [49, 't1', 'Ordering decimals', 'Ordering Positive Decimals', []],
  [70, 't1', 'Percent of a number', 'Percent Of', [47, 67]],
  [77, 't1', 'Finding percents', 'Finding Percents', [70]],
  [51, 't2', 'Ordering integers', 'Ordering Integers', []],
  [277, 't2', 'Adding and subtracting integers', 'Addition and Subtraction Integers', [51]],
  [279, 't2', 'Multiplying and dividing integers', 'Multiplication and Division Integers', [277]],
  [85, 't2', 'Absolute value', 'Absolute Value', [51]],
  [81, 't3', 'Unit rate', 'Unit Rate', []],
  [79, 't3', 'Proportions', 'Proportion', [81, 67]],
  [46, 't3', 'Similar figures', 'Calculations with Similar Figures', [79]],
  [311, 't4', 'Equations (up to two steps)', 'Equation Solving Two or Fewer Steps', [277]],
  [312, 't4', 'Equations (more than two steps)', 'Equation Solving More Than Two Steps', [311]],
  [86, 't4', 'Exponents', 'Exponents', [279]],
  [92, 't4', 'Patterns', 'Pattern Finding', []],
  [25, 't5', 'Complementary and supplementary angles', 'Complementary and Supplementary Angles', []],
  [297, 't5', 'Area of a trapezoid', 'Area Trapezoid', []],
  [40, 't5', 'Circumference', 'Circumference', []],
  [39, 't5', 'Area of a circle', 'Area Circle', [86, 40]],
  [27, 't5', 'Pythagorean theorem', 'Pythagorean Theorem', [86]],
  [10, 't6', 'Reading tables', 'Table', []],
  [12, 't6', 'Mean', 'Mean', [10]],
  [13, 't6', 'Median', 'Median', [10, 49]],
  [1, 't6', 'Box and whisker plots', 'Box and Whisker', [13]],
  [18, 't6', 'Probability of a single event', 'Probability of a Single Event', [47]],
];

const TOPICS = [
  [
    't1',
    'Fractions, decimals and percentages',
    'Convert between forms, compare, operate on fractions and work with percents.',
  ],
  [
    't2',
    'Integers and number sense',
    'Order integers, add, subtract, multiply and divide them, and use absolute value.',
  ],
  ['t3', 'Ratios and proportional reasoning', 'Unit rates, proportions and scaling with similar figures.'],
  ['t4', 'Algebra and patterns', 'Solve equations step by step, use exponents and find patterns.'],
  ['t5', 'Geometry and measurement', 'Angles, areas, circumference and the Pythagorean theorem.'],
  [
    't6',
    'Data analysis and probability',
    'Read tables, find mean and median, interpret box plots and simple probability.',
  ],
] as const;

export const STUDY_TOPICS = ['t1'];
const sk = (aid: number) => `sk${aid}`;

export interface SeedOptions {
  /** Also create the demo staff and student accounts (password demo1234). Development only. */
  demoUsers?: boolean;
  /** Create or update this admin account. */
  admin?: { email: string; password: string; name?: string };
  log?: (msg: string) => void;
}

export async function seedDatabase(opts: SeedOptions = {}) {
  const log = opts.log ?? (() => {});
  await Promise.all([
    UserModel.init(),
    CourseModel.init(),
    TopicModel.init(),
    SkillModel.init(),
    QuestionModel.init(),
    StudyModel.init(),
    PlatformConfigModel.init(),
    ModelCardModel.init(),
    CounterModel.init(),
  ]);

  // Curriculum: insert what is missing, never overwrite teacher edits.
  await CourseModel.updateOne(
    { id: 'c1' },
    {
      $setOnInsert: {
        id: 'c1',
        title: 'LearnerLoop Mathematics',
        description: 'Six topics aligned to ASSISTments Skill Builder 2009-2010 skills.',
        status: 'published',
      },
    },
    { upsert: true },
  );
  for (const [i, [id, title, description]] of TOPICS.entries())
    await TopicModel.updateOne(
      { id },
      { $setOnInsert: { id, courseId: 'c1', title, description, order: i + 1 } },
      { upsert: true },
    );
  for (const [aid, topic, name, original, pre] of SKILLS)
    await SkillModel.updateOne(
      { id: sk(aid) },
      {
        $setOnInsert: {
          id: sk(aid),
          topicId: topic,
          name,
          assistmentsId: aid,
          assistmentsSkillId: original,
          prerequisites: pre.map(sk),
        },
      },
      { upsert: true },
    );
  log(`curriculum: 1 course, ${TOPICS.length} topics, ${SKILLS.length} skills`);

  // Question bank (798 items): insert missing items only.
  const bank = JSON.parse(readFileSync(join(here, 'question_bank.json'), 'utf8')) as Record<
    string,
    unknown
  >[];
  const existing = new Set((await QuestionModel.find({}, { id: 1 }).lean()).map((q) => q.id));
  const fresh = bank
    .filter((q) => !existing.has(q.id as string))
    .map((q) => {
      const { assistmentsId: _a, skillName: _n, ...rest } = q;
      void _a;
      void _n;
      return { ...rest, updatedAt: nowIso(), createdBy: 'seed' };
    });
  for (let i = 0; i < fresh.length; i += 200)
    await QuestionModel.insertMany(fresh.slice(i, i + 200), { ordered: false });
  log(`questions: ${fresh.length} inserted, ${bank.length - fresh.length} already present`);

  // Study protocol (one active study).
  if (!(await StudyModel.exists({}))) {
    const studySkills = SKILLS.filter(([, t]) => STUDY_TOPICS.includes(t)).map(([aid, , name, , pre]) => ({
      skillId: sk(aid),
      name,
      assistmentsId: aid,
      prerequisites: pre
        .filter(
          (p) =>
            SKILLS.find((s) => s[0] === p)?.[1] && STUDY_TOPICS.includes(SKILLS.find((s) => s[0] === p)![1]),
        )
        .map(sk),
    }));
    await StudyModel.create({
      studyId: 'study-2026-a',
      title: 'Adaptive vs fixed practice: fractions, decimals and percentages',
      topicIds: STUDY_TOPICS,
      skills: studySkills,
      inviteCode: 'LOOP-2026',
      enrollmentOpen: true,
      version: 'protocol-1.0',
      lockedAt: null,
      assignment: 'stratified_random',
      primaryOutcomes: ['Learning gain (pp)', 'High-engagement window proportion (%)'],
      highEngagementLevels: ['high', 'very_high'],
      confidenceThreshold: DEFAULT_CONFIG.engagement.confidenceThreshold,
      assignmentSeed: 2026,
      contact: 'learnerloop-study@nu.edu.pk',
      createdAt: nowIso(),
    });
    log('study: study-2026-a created (invite code LOOP-2026)');
  }

  if (!(await PlatformConfigModel.exists({}))) {
    await PlatformConfigModel.create({
      ...DEFAULT_CONFIG,
      version: 'cfg-1.0.0',
      lockedAt: null,
      reason: 'Initial configuration',
      createdBy: 'seed',
      createdAt: nowIso(),
    });
    log('config: cfg-1.0.0 created');
  }

  // Model registry. Honest placeholders until trained artifacts are registered.
  await ModelCardModel.updateOne(
    { id: 'm_dkt_1' },
    {
      $setOnInsert: {
        id: 'm_dkt_1',
        kind: 'dkt',
        name: 'DKT (LSTM)',
        version: 'dkt-1.0.0',
        status: 'unavailable',
        isDemo: false,
        dataset: 'ASSISTments Skill Builder 2009-2010, 28 selected skills',
        split: 'Student-level 70/15/15, seed 42',
        metrics: {},
        limitations: [
          'Not trained in this deployment yet. Until the DKT service is connected, mastery comes from a labelled heuristic fallback ("heuristic-fallback (not DKT)").',
          'Train with the command below, start the DKT service, set DKT_URL and register the test report with npm run register-model.',
        ],
        trainCommand:
          'cd assistments_dkt && python -m src.preprocess_assistments && python train.py && python evaluate.py',
      },
    },
    { upsert: true },
  );
  await ModelCardModel.updateOne(
    { id: 'm_eng_1' },
    {
      $setOnInsert: {
        id: 'm_eng_1',
        kind: 'engagement',
        name: 'DAiSEE engagement classifier',
        version: 'eng-1.0.0',
        status: 'unavailable',
        isDemo: false,
        dataset: 'DAiSEE (engagement label, 4 ordinal levels)',
        split: 'Official DAiSEE train/validation/test',
        metrics: {},
        classLabels: ['Very low', 'Low', 'High', 'Very high'],
        classMapping: { '0': 'very_low', '1': 'low', '2': 'high', '3': 'very_high' },
        limitations: [
          'Not trained in this deployment yet. Webcam windows return "unavailable" until the engagement service is connected (ENGAGEMENT_URL).',
          'DAiSEE is heavily imbalanced toward high engagement; report macro-F1 and balanced accuracy.',
          'Predictions estimate observable cues, not internal mental state.',
        ],
        trainCommand:
          'cd daisee_engagement && python -m src.preprocess_daisee && python -m src.extract_frames && bash scripts/run_strong.sh',
      },
    },
    { upsert: true },
  );

  const upsertUser = async (
    email: string,
    name: string,
    role: Role,
    password: string,
    overwritePassword: boolean,
  ) => {
    const found = await UserModel.findOne({ email: email.toLowerCase() });
    if (found) {
      if (overwritePassword) {
        found.passwordHash = await bcrypt.hash(password, 10);
        found.role = role;
        found.active = true;
        found.tokenVersion = (found.tokenVersion ?? 0) + 1;
        await found.save();
      }
      return found;
    }
    let participantId: string | undefined;
    if (role === 'student') {
      const c = await CounterModel.findOneAndUpdate(
        { key: 'participant' },
        { $inc: { value: 1 } },
        { upsert: true, new: true },
      ).lean();
      participantId = `P-${1000 + (c?.value ?? 1)}`;
    }
    return UserModel.create({
      id: newId('u'),
      name,
      email: email.toLowerCase(),
      passwordHash: await bcrypt.hash(password, 10),
      role,
      participantId,
      active: true,
      createdAt: nowIso(),
    });
  };

  if (opts.admin) {
    await upsertUser(
      opts.admin.email,
      opts.admin.name ?? 'Platform Admin',
      'admin',
      opts.admin.password,
      true,
    );
    log(`admin: ${opts.admin.email}`);
  }
  if (opts.demoUsers) {
    const demo: [string, string, Role][] = [
      ['student@demo.test', 'Ayesha Khan', 'student'],
      ['study@demo.test', 'Bilal Ahmed', 'student'],
      ['teacher@demo.test', 'Ms. Sana Riaz', 'teacher'],
      ['researcher@demo.test', 'Dr. Imran Ali', 'researcher'],
      ['admin@demo.test', 'Platform Admin', 'admin'],
    ];
    for (const [email, name, role] of demo) await upsertUser(email, name, role, 'demo1234', false);
    log('demo accounts: student, study, teacher, researcher, admin @demo.test (password demo1234)');
  }
}
