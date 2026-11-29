import { buildDemoBank, demoTree, fixedSequence } from '@/mock/content';

describe('question bank in the demo database', () => {
  const bank = buildDemoBank(['t1']);
  const t1 = demoTree.skills.filter((s) => s.topicId === 't1');

  it('has 6 topics and 28 skills with unique ASSISTments ids', () => {
    expect(demoTree.topics).toHaveLength(6);
    expect(demoTree.skills).toHaveLength(28);
    expect(new Set(demoTree.skills.map((s) => s.assistmentsId)).size).toBe(28);
    expect(t1).toHaveLength(7);
  });

  it('only references existing prerequisites', () => {
    const ids = new Set(demoTree.skills.map((s) => s.id));
    demoTree.skills.forEach((s) => s.prerequisites.forEach((p) => expect(ids.has(p)).toBe(true)));
  });

  it('gives every skill 10 / 8 / 6 practice items (easy / medium / hard)', () => {
    const plan: Record<number, number> = { 1: 10, 2: 8, 3: 6 };
    for (const s of demoTree.skills)
      for (const d of [1, 2, 3])
        expect(
          bank.filter((q) => q.skillId === s.id && q.pool === 'practice' && q.difficulty === d),
          s.name,
        ).toHaveLength(plan[d]);
    expect(bank.filter((q) => q.pool === 'practice')).toHaveLength(672);
  });

  it('builds a separate study practice bank for the study topic only', () => {
    for (const s of demoTree.skills)
      for (const d of [1, 2, 3])
        expect(
          bank.filter(
            (q) => q.skillId === s.id && q.pool === 'study_practice' && q.difficulty === d,
          ),
          s.name,
        ).toHaveLength(
          s.topicId === 't1' ? ({ 1: 5, 2: 4, 3: 3 } as Record<number, number>)[d] : 0,
        );
    expect(bank.filter((q) => q.pool === 'study_practice')).toHaveLength(84);
  });

  it('has parallel 21-item pre/post-tests: one item per study skill at each difficulty', () => {
    for (const s of demoTree.skills)
      for (const pool of ['pretest', 'posttest'])
        for (const d of [1, 2, 3])
          expect(
            bank.filter((q) => q.skillId === s.id && q.pool === pool && q.difficulty === d),
            `${s.name} ${pool} d${d}`,
          ).toHaveLength(s.topicId === 't1' ? 1 : 0);
    expect(bank.filter((q) => q.pool === 'pretest')).toHaveLength(21);
    expect(bank.filter((q) => q.pool === 'posttest')).toHaveLength(21);
  });

  it('shares no questions between the study bank and everyday practice', () => {
    const key = (q: (typeof bank)[number]) =>
      `${q.text}|${(q.options ?? [])
        .map((o) => o.text)
        .sort()
        .join(',')}`;
    const practice = new Set(bank.filter((q) => q.pool === 'practice').map(key));
    const tests = bank.filter((q) => q.pool !== 'practice');
    expect(tests.filter((q) => practice.has(key(q)))).toHaveLength(0);
  });

  it('produces well-formed questions', () => {
    expect(new Set(bank.map((q) => q.id)).size).toBe(bank.length);
    for (const q of bank) {
      if (q.type === 'mcq') {
        expect(q.options!.length, q.text).toBe(4);
        expect(new Set(q.options!.map((o) => o.text)).size, q.text).toBe(q.options!.length);
        expect(
          q.options!.some((o) => o.id === q.correctAnswer),
          q.text,
        ).toBe(true);
      } else {
        expect(Number.isFinite(Number(q.correctAnswer)), q.text).toBe(true);
      }
      expect(q.text).not.toMatch(/undefined|NaN|Infinity/);
      expect(q.explanation).not.toMatch(/undefined|NaN|Infinity/);
    }
  });

  it('builds the fixed sequence from study-topic skills, easiest first', () => {
    const seq = fixedSequence(bank, ['t1']);
    expect(seq).toHaveLength(21);
    const qs = seq.map((id) => bank.find((q) => q.id === id)!);
    expect(qs.every((q) => q.topicId === 't1' && q.pool === 'study_practice')).toBe(true);
    expect(qs.slice(0, 7).every((q) => q.difficulty === 1)).toBe(true);
    expect(qs.slice(14).every((q) => q.difficulty === 3)).toBe(true);
  });
});
