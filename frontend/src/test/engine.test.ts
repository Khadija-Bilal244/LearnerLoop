import {
  chooseItem,
  demoEstimates,
  fixedOrder,
  masteryBand,
  selectNext,
  type EngineInput,
} from '@/lib/engine';
import type { Difficulty, Question } from '@/types';

const q = (id: string, skillId: string, difficulty: Difficulty): Question => ({
  id,
  courseId: 'c1',
  topicId: 't1',
  skillId,
  type: 'numeric',
  text: id,
  correctAnswer: '1',
  difficulty,
  version: 1,
  status: 'published',
  pool: 'study_practice',
  isDemo: false,
  updatedAt: '',
});
const items = ['a', 'b', 'c'].flatMap((s) =>
  ([1, 2, 3] as Difficulty[]).flatMap((d) => [q(`${s}${d}x`, s, d), q(`${s}${d}y`, s, d)]),
);
const input = (over: Partial<EngineInput> = {}): EngineInput => ({
  skills: ['a', 'b', 'c'],
  prerequisites: { b: ['a'], c: ['b'] },
  reviewableSkills: [],
  estimates: { a: 0.6, b: 0.6, c: 0.6 },
  items,
  served: [],
  allowRepeat: false,
  lastAnswer: null,
  wrongStreak: 0,
  lowBelow: 0.5,
  highAbove: 0.75,
  stepDown: true,
  skillName: (s) => s,
  ...over,
});

describe('adaptive engine', () => {
  it('uses the configured band thresholds', () => {
    expect(masteryBand(0.49)).toBe('low');
    expect(masteryBand(0.5)).toBe('medium');
    expect(masteryBand(0.76)).toBe('high');
  });

  it('applies R2, R3 and R4 by band on the weakest eligible skill', () => {
    expect(selectNext(input({ estimates: { a: 0.3, b: 0.9, c: 0.9 } }))!).toMatchObject({
      rule: 'R2_easier_item',
      targetSkillId: 'a',
    });
    expect(selectNext(input({ estimates: { a: 0.7, b: 0.6, c: 0.65 } }))!.rule).toBe(
      'R3_continue_practice',
    );
    const hard = selectNext(input({ estimates: { a: 0.9, b: 0.9, c: 0.9 } }))!;
    expect(hard.rule).toBe('R4_increase_difficulty');
    expect(hard.question.difficulty).toBe(3);
  });

  it('reviews a weak prerequisite first (R1)', () => {
    const d = selectNext(
      input({ skills: ['b'], reviewableSkills: ['a'], estimates: { a: 0.3, b: 0.3, c: 0.9 } }),
    )!;
    expect(d.rule).toBe('R1_prereq_review');
    expect(d.targetSkillId).toBe('a');
  });

  it('steps down after a wrong answer (R0) and cools down after three in a row', () => {
    const r0 = selectNext(
      input({ lastAnswer: { skillId: 'c', difficulty: 3, correct: false }, wrongStreak: 1 }),
    )!;
    expect(r0.rule).toBe('R0_recent_error_step_down');
    expect(r0.question.difficulty).toBe(2);
    const cool = selectNext(
      input({
        estimates: { a: 0.6, b: 0.6, c: 0.4 },
        lastAnswer: { skillId: 'c', difficulty: 1, correct: false },
        wrongStreak: 3,
      }),
    )!;
    expect(cool.targetSkillId).not.toBe('c');
  });

  it('never repeats a study item and serves the nearest unseen difficulty', () => {
    const served = ['a1x', 'a1y'];
    expect(chooseItem(items, served, 'a', 1, false)!.difficulty).toBe(2);
    const all = items.filter((i) => i.skillId === 'a').map((i) => i.id);
    expect(chooseItem(items, all, 'a', 1, false)).toBeNull();
    expect(chooseItem(items, all, 'a', 1, true)).not.toBeNull();
  });

  it('is deterministic', () => {
    expect(selectNext(input())).toEqual(selectNext(input()));
  });

  it('builds the fixed order easiest first, independent of estimates', () => {
    expect(fixedOrder(['b', 'a'], items)).toEqual(['b1x', 'a1x', 'b2x', 'a2x', 'b3x', 'a3x']);
  });

  it('moves the demonstration estimate in the right direction and keeps it bounded', () => {
    const skills = [{ id: 'a', prerequisites: [] }];
    const up = demoEstimates(Array(40).fill({ skillId: 'a', correct: true }), skills).a;
    const down = demoEstimates(Array(40).fill({ skillId: 'a', correct: false }), skills).a;
    expect(up).toBeLessThanOrEqual(0.98);
    expect(down).toBeGreaterThanOrEqual(0.02);
    expect(up).toBeGreaterThan(0.35);
    expect(down).toBeLessThan(0.35);
  });
});
