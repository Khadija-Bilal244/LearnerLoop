import { describe, expect, it } from 'vitest';
import {
  chooseItem,
  fixedSequence,
  masteryBand,
  selectNext,
  type EngineInput,
} from '../src/services/engine.js';
import { assignCondition, stratumOf } from '../src/services/assignment.js';
import { displayAnswer, isCorrect, publicQuestion } from '../src/services/grading.js';
import { leaksAnswer } from '../src/services/tutor.js';
import { applyValidityRule, summarizeEngagement } from '../src/services/engagement.js';
import { heuristicEstimates } from '../src/services/mastery.js';
import { toCsv } from '../src/lib/util.js';
import type { Question } from '../src/types/contract.js';

const q = (id: string, skillId: string, difficulty: 1 | 2 | 3, extra: Partial<Question> = {}): Question => ({
  id,
  courseId: 'c1',
  topicId: 't1',
  skillId,
  type: 'numeric',
  text: 'x',
  correctAnswer: '1',
  difficulty,
  version: 1,
  status: 'published',
  pool: 'practice',
  isDemo: false,
  updatedAt: '',
  ...extra,
});

const items = ['a', 'b', 'c'].flatMap((s) =>
  [1, 2, 3].flatMap((d) => [q(`${s}${d}x`, s, d as 1 | 2 | 3), q(`${s}${d}y`, s, d as 1 | 2 | 3)]),
);
const base = (over: Partial<EngineInput> = {}): EngineInput => ({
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
  it('maps probability to bands at the thresholds', () => {
    expect(masteryBand(0.49)).toBe('low');
    expect(masteryBand(0.5)).toBe('medium');
    expect(masteryBand(0.75)).toBe('medium');
    expect(masteryBand(0.76)).toBe('high');
  });

  it('R3: medium mastery keeps difficulty 2 on the weakest unlocked skill', () => {
    const d = selectNext(base({ estimates: { a: 0.7, b: 0.6, c: 0.65 } }))!;
    expect(d.rule).toBe('R3_continue_practice');
    expect(d.targetSkillId).toBe('b');
    expect(d.question.difficulty).toBe(2);
  });

  it('R2: low mastery selects an easier item when prerequisites are fine', () => {
    const d = selectNext(base({ estimates: { a: 0.3, b: 0.9, c: 0.9 } }))!;
    expect(d.rule).toBe('R2_easier_item');
    expect(d.targetSkillId).toBe('a');
    expect(d.question.difficulty).toBe(1);
  });

  it('R1: low mastery with a weak prerequisite reviews the prerequisite first', () => {
    const d = selectNext(
      base({ skills: ['b'], reviewableSkills: ['a'], estimates: { a: 0.3, b: 0.3, c: 0.9 } }),
    )!;
    expect(d.rule).toBe('R1_prereq_review');
    expect(d.kind).toBe('prerequisite_review');
    expect(d.targetSkillId).toBe('a');
  });

  it('R4: high mastery raises difficulty and marks a challenge', () => {
    const d = selectNext(base({ estimates: { a: 0.9, b: 0.9, c: 0.9 } }))!;
    expect(d.rule).toBe('R4_increase_difficulty');
    expect(d.kind).toBe('challenge');
    expect(d.question.difficulty).toBe(3);
  });

  it('R0: after a wrong answer stays on the skill one level easier', () => {
    const d = selectNext(
      base({ lastAnswer: { skillId: 'c', difficulty: 3, correct: false }, wrongStreak: 1 }),
    )!;
    expect(d.rule).toBe('R0_recent_error_step_down');
    expect(d.targetSkillId).toBe('c');
    expect(d.question.difficulty).toBe(2);
  });

  it('cool-down: after three wrong answers in a row moves to another skill', () => {
    const d = selectNext(
      base({
        estimates: { a: 0.6, b: 0.6, c: 0.4 },
        lastAnswer: { skillId: 'c', difficulty: 1, correct: false },
        wrongStreak: 3,
      }),
    )!;
    expect(d.targetSkillId).not.toBe('c');
    expect(d.reason).toMatch(/3 wrong answers/);
  });

  it('never repeats items in study mode and returns null when exhausted', () => {
    const served = items.filter((i) => i.skillId === 'a').map((i) => i.id);
    expect(chooseItem(items, served, 'a', 2, false)).toBeNull();
    expect(chooseItem(items, served, 'a', 2, true)).not.toBeNull();
    expect(selectNext(base({ skills: ['a'], served }))).toBeNull();
  });

  it('is deterministic for the same input', () => {
    expect(selectNext(base())).toEqual(selectNext(base()));
  });

  it('fixed sequence goes easiest-first across skills in order', () => {
    expect(fixedSequence(['b', 'a'], items)).toEqual(['b1x', 'a1x', 'b2x', 'a2x', 'b3x', 'a3x']);
  });
});

describe('assignment', () => {
  it('assigns strata by pre-test score', () => {
    expect(stratumOf(39.9)).toBe('low');
    expect(stratumOf(40)).toBe('mid');
    expect(stratumOf(69.9)).toBe('mid');
    expect(stratumOf(70)).toBe('high');
  });
  it('fills the smaller arm within a stratum and is reproducible on ties', () => {
    const o = { method: 'stratified_random' as const, seed: 2026, participantId: 'P-1', pretestPct: 50 };
    expect(assignCondition({ ...o, counts: { adaptive: 2, non_adaptive: 1 } }).condition).toBe(
      'non_adaptive',
    );
    expect(assignCondition({ ...o, counts: { adaptive: 0, non_adaptive: 1 } }).condition).toBe('adaptive');
    const t1 = assignCondition({ ...o, counts: { adaptive: 1, non_adaptive: 1 } });
    expect(assignCondition({ ...o, counts: { adaptive: 1, non_adaptive: 1 } })).toEqual(t1);
  });
  it('keeps arms balanced over a sequence', () => {
    const counts = { adaptive: 0, non_adaptive: 0 };
    for (let i = 0; i < 40; i++) {
      const c = assignCondition({
        method: 'stratified_random',
        seed: 7,
        participantId: `P-${i}`,
        pretestPct: 50,
        counts,
      }).condition;
      counts[c] += 1;
    }
    expect(Math.abs(counts.adaptive - counts.non_adaptive)).toBeLessThanOrEqual(1);
  });
});

describe('grading', () => {
  it('grades numeric answers within tolerance', () => {
    const n = q('n', 'a', 1, { correctAnswer: '0.25', tolerance: 0.001 });
    expect(isCorrect(n, '0.25')).toBe(true);
    expect(isCorrect(n, ' .2505 ')).toBe(true);
    expect(isCorrect(n, '0.26')).toBe(false);
    expect(isCorrect(n, '')).toBe(false);
    expect(isCorrect(n, 'abc')).toBe(false);
  });
  it('grades MCQ by option id and displays the option text', () => {
    const m = q('m', 'a', 1, {
      type: 'mcq',
      options: [
        { id: 'a', text: '1/2' },
        { id: 'b', text: '3/4' },
      ],
      correctAnswer: 'b',
    });
    expect(isCorrect(m, 'b')).toBe(true);
    expect(isCorrect(m, '3/4')).toBe(false);
    expect(displayAnswer(m)).toBe('3/4');
  });
  it('never exposes the answer, tolerance or explanation to students', () => {
    const p = publicQuestion(q('n', 'a', 1, { explanation: 'secret', tolerance: 0.1 }));
    expect(p).not.toHaveProperty('correctAnswer');
    expect(p).not.toHaveProperty('explanation');
    expect(p).not.toHaveProperty('tolerance');
  });
});

describe('tutor leakage filter', () => {
  const n = q('n', 'a', 1, { correctAnswer: '0.6' });
  it('flags replies that state the answer', () => {
    expect(leaksAnswer('So the answer is 0.6.', n)).toBe(true);
    expect(leaksAnswer('3/5 = 0.6', n)).toBe(true);
  });
  it('allows replies that do not', () => {
    expect(leaksAnswer('Divide the top by the bottom. What do you get?', n)).toBe(false);
    expect(leaksAnswer('For example 0.65 is bigger than 0.5', n)).toBe(false);
  });
  it('treats short answers conservatively', () => {
    const s = q('s', 'a', 1, { correctAnswer: '7' });
    expect(leaksAnswer('Try 17 apples first.', s)).toBe(false);
    expect(leaksAnswer('x = 7', s)).toBe(true);
  });
});

describe('engagement', () => {
  it('applies the validity rule', () => {
    expect(applyValidityRule({ faceDetected: false }, 0.55).quality).toBe('no_face');
    expect(applyValidityRule({ faceDetected: true, quality: 'poor' }, 0.55).quality).toBe('poor_quality');
    expect(
      applyValidityRule(
        { faceDetected: true, probabilities: { very_low: 0.2, low: 0.3, high: 0.4, very_high: 0.1 } },
        0.55,
      ).quality,
    ).toBe('low_confidence');
    const v = applyValidityRule(
      { faceDetected: true, probabilities: { very_low: 0.05, low: 0.05, high: 0.8, very_high: 0.1 } },
      0.55,
    );
    expect(v).toMatchObject({ quality: 'valid', level: 'high' });
  });
  it('returns null outcomes with no valid windows', () => {
    const s = summarizeEngagement([{ quality: 'no_face' }, { quality: 'interrupted' }]);
    expect(s.highEngagementPct).toBeNull();
    expect(s.excluded).toMatchObject({ no_face: 1, interrupted: 1 });
  });
  it('computes high share and mean ordinal over valid windows only', () => {
    const s = summarizeEngagement([
      { quality: 'valid', level: 'high' },
      { quality: 'valid', level: 'low' },
      { quality: 'low_confidence', level: 'very_high' },
    ]);
    expect(s.validWindows).toBe(2);
    expect(s.highEngagementPct).toBe(50);
    expect(s.meanOrdinal).toBe(2.5);
  });
});

describe('heuristic fallback and CSV', () => {
  it('moves estimates in the right direction and stays bounded', () => {
    const skills = [{ id: 'a', topicId: 't', name: 'a', prerequisites: [] }];
    const up = heuristicEstimates(Array(30).fill({ skillId: 'a', correct: true }), skills).a;
    const down = heuristicEstimates(Array(30).fill({ skillId: 'a', correct: false }), skills).a;
    expect(up).toBeLessThanOrEqual(0.98);
    expect(down).toBeGreaterThanOrEqual(0.02);
    expect(up).toBeGreaterThan(0.35);
    expect(down).toBeLessThan(0.35);
  });
  it('quotes cells and neutralises formulas', () => {
    const csv = toCsv([{ a: '=SUM(A1)', b: 'x"y', c: -3 }]);
    expect(csv).toContain(`"'=SUM(A1)"`);
    expect(csv).toContain('"x""y"');
    expect(csv).toContain('"-3"');
  });
});
