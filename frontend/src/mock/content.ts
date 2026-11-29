// Curriculum and question bank used by the in-browser demo API.
// Skill IDs and original names are from the ASSISTments Skill Builder 2009–2010 dataset.
import type { ContentTree, Question } from '@/types';
import { fixedOrder } from '@/lib/engine';
import bankRows from './question_bank.json';

type SkillDef = {
  aid: number;
  topic: string;
  name: string;
  original: string;
  prereq: number[];
};

const SKILLS: SkillDef[] = [
  // Topic 1 — Fractions, decimals and percentages
  {
    aid: 47,
    topic: 't1',
    name: 'Converting fractions, decimals and percents',
    original: 'Conversion of Fraction Decimals Percents',
    prereq: [],
  },
  {
    aid: 50,
    topic: 't1',
    name: 'Ordering fractions',
    original: 'Ordering Fractions',
    prereq: [47],
  },
  {
    aid: 280,
    topic: 't1',
    name: 'Adding and subtracting fractions',
    original: 'Addition and Subtraction Fractions',
    prereq: [47],
  },
  {
    aid: 67,
    topic: 't1',
    name: 'Multiplying fractions',
    original: 'Multiplication Fractions',
    prereq: [47],
  },
  {
    aid: 49,
    topic: 't1',
    name: 'Ordering decimals',
    original: 'Ordering Positive Decimals',
    prereq: [],
  },
  { aid: 70, topic: 't1', name: 'Percent of a number', original: 'Percent Of', prereq: [47, 67] },
  { aid: 77, topic: 't1', name: 'Finding percents', original: 'Finding Percents', prereq: [70] },
  // Topic 2 — Integers and number sense
  { aid: 51, topic: 't2', name: 'Ordering integers', original: 'Ordering Integers', prereq: [] },
  {
    aid: 277,
    topic: 't2',
    name: 'Adding and subtracting integers',
    original: 'Addition and Subtraction Integers',
    prereq: [51],
  },
  {
    aid: 279,
    topic: 't2',
    name: 'Multiplying and dividing integers',
    original: 'Multiplication and Division Integers',
    prereq: [277],
  },
  { aid: 85, topic: 't2', name: 'Absolute value', original: 'Absolute Value', prereq: [51] },
  // Topic 3 — Ratios and proportional reasoning
  { aid: 81, topic: 't3', name: 'Unit rate', original: 'Unit Rate', prereq: [] },
  { aid: 79, topic: 't3', name: 'Proportions', original: 'Proportion', prereq: [81, 67] },
  {
    aid: 46,
    topic: 't3',
    name: 'Similar figures',
    original: 'Calculations with Similar Figures',
    prereq: [79],
  },
  // Topic 4 — Algebra and patterns
  {
    aid: 311,
    topic: 't4',
    name: 'Equations (up to two steps)',
    original: 'Equation Solving Two or Fewer Steps',
    prereq: [277],
  },
  {
    aid: 312,
    topic: 't4',
    name: 'Equations (more than two steps)',
    original: 'Equation Solving More Than Two Steps',
    prereq: [311],
  },
  { aid: 86, topic: 't4', name: 'Exponents', original: 'Exponents', prereq: [279] },
  { aid: 92, topic: 't4', name: 'Patterns', original: 'Pattern Finding', prereq: [] },
  // Topic 5 — Geometry and measurement
  {
    aid: 25,
    topic: 't5',
    name: 'Complementary and supplementary angles',
    original: 'Complementary and Supplementary Angles',
    prereq: [],
  },
  { aid: 297, topic: 't5', name: 'Area of a trapezoid', original: 'Area Trapezoid', prereq: [] },
  { aid: 40, topic: 't5', name: 'Circumference', original: 'Circumference', prereq: [] },
  { aid: 39, topic: 't5', name: 'Area of a circle', original: 'Area Circle', prereq: [86, 40] },
  {
    aid: 27,
    topic: 't5',
    name: 'Pythagorean theorem',
    original: 'Pythagorean Theorem',
    prereq: [86],
  },
  // Topic 6 — Data analysis and probability
  { aid: 10, topic: 't6', name: 'Reading tables', original: 'Table', prereq: [] },
  { aid: 12, topic: 't6', name: 'Mean', original: 'Mean', prereq: [10] },
  { aid: 13, topic: 't6', name: 'Median', original: 'Median', prereq: [10, 49] },
  { aid: 1, topic: 't6', name: 'Box and whisker plots', original: 'Box and Whisker', prereq: [13] },
  {
    aid: 18,
    topic: 't6',
    name: 'Probability of a single event',
    original: 'Probability of a Single Event',
    prereq: [47],
  },
];

export const skillId = (aid: number) => `sk${aid}`;

export const demoTree: ContentTree = {
  courses: [
    {
      id: 'c1',
      title: 'LearnerLoop Mathematics',
      description: 'Six topics aligned to ASSISTments Skill Builder 2009–2010 skills.',
      status: 'published',
    },
  ],
  topics: [
    {
      id: 't1',
      courseId: 'c1',
      order: 1,
      title: 'Fractions, decimals and percentages',
      description: 'Convert between forms, compare, operate on fractions and work with percents.',
    },
    {
      id: 't2',
      courseId: 'c1',
      order: 2,
      title: 'Integers and number sense',
      description:
        'Order integers, add, subtract, multiply and divide them, and use absolute value.',
    },
    {
      id: 't3',
      courseId: 'c1',
      order: 3,
      title: 'Ratios and proportional reasoning',
      description: 'Unit rates, proportions and scaling with similar figures.',
    },
    {
      id: 't4',
      courseId: 'c1',
      order: 4,
      title: 'Algebra and patterns',
      description: 'Solve equations step by step, use exponents and find patterns.',
    },
    {
      id: 't5',
      courseId: 'c1',
      order: 5,
      title: 'Geometry and measurement',
      description: 'Angles, areas, circumference and the Pythagorean theorem.',
    },
    {
      id: 't6',
      courseId: 'c1',
      order: 6,
      title: 'Data analysis and probability',
      description: 'Read tables, find mean and median, interpret box plots and simple probability.',
    },
  ],
  skills: SKILLS.map((s) => ({
    id: skillId(s.aid),
    topicId: s.topic,
    name: s.name,
    assistmentsId: s.aid,
    assistmentsSkillId: s.original,
    prerequisites: s.prereq.map(skillId),
  })),
};

// ---------- question bank ----------
// The 798-item bank (report Table 5.3), generated from templates with exact arithmetic and
// re-solved by an independent checker. Pools: practice 10/8/6 per skill and difficulty;
// study_practice 5/4/3 and one pre-test and one post-test item per difficulty for each study skill.
type BankRow = Omit<Question, 'isDemo' | 'updatedAt'> & {
  assistmentsId: number;
  skillName: string;
};
const BANK_DATE = '2026-10-19T00:00:00.000Z';

/** Questions for the demo database: everyday practice for all skills, the study bank for study topics. */
export function buildDemoBank(studyTopicIds: string[]): Question[] {
  return (bankRows as unknown as BankRow[])
    .filter((r) => r.pool === 'practice' || studyTopicIds.includes(r.topicId))
    .map(({ assistmentsId: _a, skillName: _n, ...q }) => {
      void _a;
      void _n;
      return { ...q, isDemo: false, updatedAt: BANK_DATE } as Question;
    });
}

/** Fixed sequence for the non-adaptive study condition: study-bank items, skills in order, easy → hard. */
export function fixedSequence(bank: Question[], studyTopicIds: string[]): string[] {
  const order = demoTree.skills.filter((s) => studyTopicIds.includes(s.topicId)).map((s) => s.id);
  return fixedOrder(
    order,
    bank.filter((q) => q.pool === 'study_practice' && q.status === 'published'),
  );
}

export const TOPIC_COUNT = demoTree.topics.length;
