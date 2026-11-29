/**
 * Simulation experiments for the adaptive engine (report Chapter 9).
 *
 * Simulated learners answer the real study practice bank under three sequencing policies:
 *   fixed      the easiest-first sequence of the non-adaptive condition
 *   adaptive   the rule-based engine fed by the demonstration estimator (the prototype as built)
 *   warm       the same engine, with the demonstration estimator warm-started from the learner's
 *              21 pre-test answers (a candidate improvement)
 *   oracle     the same engine fed by each learner's true success probability (an upper bound
 *              that shows what a perfect knowledge-tracing model would allow)
 *
 * The learner model is an assumption (a Rasch-type response model with a small, equal gain per
 * attempt), so these runs test how the engine behaves, not whether students learn more.
 *
 * Run: npx vite-node scripts/simulate.ts  [output.json]
 */
import { writeFileSync } from 'node:fs';
import { demoTree, buildDemoBank, fixedSequence } from '@/mock/content';
import { demoEstimates, fixedOrder, selectNext, type RuleId } from '@/lib/engine';
import { pearson, welchTTest, describe as desc } from '@/lib/stats';
import type { Difficulty, Question } from '@/types';

// ---------------------------------------------------------------- set-up
const STUDY = ['t1'];
const bank = buildDemoBank(STUDY);
const studyItems = bank.filter((q) => q.pool === 'study_practice');
const skills = demoTree.skills.filter((s) => STUDY.includes(s.topicId));
const skillIds = skills.map((s) => s.id);
const studyPrereqs: Record<string, string[]> = Object.fromEntries(
  skills.map((s) => [s.id, s.prerequisites.filter((p) => skillIds.includes(p))]),
);
const nameOf = (id: string) => skills.find((s) => s.id === id)?.name ?? id;

const SESSION = 14; // study session activity limit (Table 5.6)
const N = 1000; // simulated learners
const B: Record<Difficulty, number> = { 1: -1, 2: 0, 3: 1 }; // item difficulty on the logit scale
const SLOPE = 1.5;
const GAIN = 0.1; // increase of a skill's ability after each attempt on it (same for every policy)
/** Fixed skill offsets: later skills of the topic are a little harder. */
const OFFSET: Record<string, number> = {
  sk47: 0.3,
  sk49: 0.3,
  sk50: 0,
  sk280: -0.1,
  sk67: -0.1,
  sk70: -0.3,
  sk77: -0.5,
};

function rng(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function normal(r: () => number) {
  const u = Math.max(1e-12, r());
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r());
}
const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));
const pCorrect = (theta: number, d: Difficulty) => sigmoid(SLOPE * (theta - B[d]));

interface Learner {
  id: number;
  ability: number;
  theta: Record<string, number>;
  seed: number;
}
function makeLearners(n: number, seed: number): Learner[] {
  const r = rng(seed);
  return Array.from({ length: n }, (_, i) => {
    const ability = normal(r);
    const theta: Record<string, number> = {};
    for (const s of skillIds) theta[s] = ability + OFFSET[s] + 0.5 * normal(r);
    // A skill is harder to know when its prerequisites are weak.
    for (const s of skillIds)
      for (const p of studyPrereqs[s]) if (theta[p] < 0) theta[s] -= 0.25;
    return { id: i, ability, theta, seed: Math.floor(r() * 2 ** 31) };
  });
}

type Policy = 'fixed' | 'adaptive' | 'warm' | 'oracle';
interface Step {
  skillId: string;
  served: Difficulty;
  requested: Difficulty | null;
  p: number;
  correct: boolean;
  rule: RuleId | 'fixed';
}
interface Run {
  policy: Policy;
  learner: number;
  ability: number;
  steps: Step[];
  ended: 'limit' | 'bank_exhausted';
  /** Final demonstration estimate vs true medium-difficulty success, for attempted skills. */
  est: { skillId: string; estimate: number; truth: number }[];
  weakest: string[];
}

function runSession(
  learner: Learner,
  policy: Policy,
  items: Question[],
  length = SESSION,
): Run {
  const theta = { ...learner.theta };
  const weakest = [...skillIds].sort((a, b) => theta[a] - theta[b]).slice(0, 3);
  const r = rng(learner.seed);
  const served: string[] = [];
  const history: { skillId: string; correct: boolean }[] = [];
  // Warm start: the pre-test (one item per skill at each difficulty) answered before the session.
  const prior: { skillId: string; correct: boolean }[] =
    policy === 'warm'
      ? skillIds.flatMap((s) =>
          ([1, 2, 3] as Difficulty[]).map((d) => ({ skillId: s, correct: r() < pCorrect(theta[s], d) })),
        )
      : [];
  const steps: Step[] = [];
  let last: { skillId: string; difficulty: Difficulty; correct: boolean } | null = null;
  let streak = 0;
  const seq = policy === 'fixed' ? fixedOrder(skillIds, items) : [];
  let ended: Run['ended'] = 'limit';
  for (let k = 0; k < length; k++) {
    let q: Question | undefined;
    let requested: Difficulty | null = null;
    let rule: Step['rule'] = 'fixed';
    if (policy === 'fixed') {
      const id = seq.find((x) => !served.includes(x));
      q = items.find((x) => x.id === id);
    } else {
      const estimates =
        policy === 'oracle'
          ? Object.fromEntries(skillIds.map((s) => [s, pCorrect(theta[s], 2)]))
          : demoEstimates([...prior, ...history], skills);
      const d = selectNext({
        skills: skillIds,
        prerequisites: studyPrereqs,
        reviewableSkills: [],
        estimates,
        items,
        served,
        allowRepeat: false,
        lastAnswer: last,
        wrongStreak: streak,
        lowBelow: 0.5,
        highAbove: 0.75,
        stepDown: true,
        skillName: nameOf,
      });
      if (d) {
        q = d.question;
        requested = d.requestedDifficulty;
        rule = d.rule;
      }
    }
    if (!q) {
      ended = 'bank_exhausted';
      break;
    }
    served.push(q.id);
    const p = pCorrect(theta[q.skillId], q.difficulty);
    const correct = r() < p;
    steps.push({ skillId: q.skillId, served: q.difficulty, requested, p, correct, rule });
    history.push({ skillId: q.skillId, correct });
    streak = correct ? 0 : last?.skillId === q.skillId ? streak + 1 : 1;
    last = { skillId: q.skillId, difficulty: q.difficulty, correct };
    theta[q.skillId] += GAIN;
  }
  const finalEst = demoEstimates(history, skills);
  const attempted = [...new Set(history.map((h) => h.skillId))];
  return {
    policy,
    learner: learner.id,
    ability: learner.ability,
    steps,
    ended,
    est: attempted.map((s) => ({
      skillId: s,
      estimate: finalEst[s],
      truth: pCorrect(theta[s], 2),
    })),
    weakest,
  };
}

// ---------------------------------------------------------------- metrics
const ZONE: [number, number] = [0.4, 0.85];
function metrics(runs: Run[]) {
  const per = runs.map((r) => {
    const n = r.steps.length || 1;
    const ps = r.steps.map((s) => s.p);
    return {
      ability: r.ability,
      meanP: ps.reduce((a, b) => a + b, 0) / n,
      inZone: r.steps.filter((s) => s.p >= ZONE[0] && s.p <= ZONE[1]).length / n,
      tooHard: r.steps.filter((s) => s.p < ZONE[0]).length / n,
      tooEasy: r.steps.filter((s) => s.p > ZONE[1]).length / n,
      accuracy: r.steps.filter((s) => s.correct).length / n,
      onWeakest: r.steps.filter((s) => r.weakest.includes(s.skillId)).length / n,
      fallback:
        r.steps.filter((s) => s.requested != null && s.requested !== s.served).length / n,
      skillsCovered: new Set(r.steps.map((s) => s.skillId)).size,
      length: r.steps.length,
      exhausted: r.ended === 'bank_exhausted' ? 1 : 0,
    };
  });
  const keys = Object.keys(per[0]) as (keyof (typeof per)[number])[];
  const mean = (k: keyof (typeof per)[number]) =>
    per.reduce((a, b) => a + (b[k] as number), 0) / per.length;
  return { per, summary: Object.fromEntries(keys.map((k) => [k, mean(k)])) };
}

const tercile = (a: number) => (a < -0.4307 ? 'low' : a > 0.4307 ? 'high' : 'middle');

// ---------------------------------------------------------------- experiment 1: policies
const learners = makeLearners(N, 2026);
const policies: Policy[] = ['fixed', 'adaptive', 'warm', 'oracle'];
const runs: Record<Policy, Run[]> = {
  fixed: learners.map((l) => runSession(l, 'fixed', studyItems)),
  adaptive: learners.map((l) => runSession(l, 'adaptive', studyItems)),
  warm: learners.map((l) => runSession(l, 'warm', studyItems)),
  oracle: learners.map((l) => runSession(l, 'oracle', studyItems)),
};
const exp1: Record<string, unknown> = {};
for (const pol of policies) {
  const m = metrics(runs[pol]);
  const byGroup = Object.fromEntries(
    ['low', 'middle', 'high'].map((g) => {
      const sub = runs[pol].filter((r) => tercile(r.ability) === g);
      return [g, { n: sub.length, ...metrics(sub).summary }];
    }),
  );
  const rules: Record<string, number> = {};
  for (const r of runs[pol]) for (const s of r.steps) rules[s.rule] = (rules[s.rule] ?? 0) + 1;
  const diffMix: Record<string, number> = { 1: 0, 2: 0, 3: 0 };
  for (const r of runs[pol]) for (const s of r.steps) diffMix[s.served] += 1;
  exp1[pol] = { overall: m.summary, byGroup, rules, diffMix };
}
// Paired comparison of the in-zone share, adaptive vs fixed (same learners in both).
const zone = (pol: Policy) => metrics(runs[pol]).per.map((x) => x.inZone);
const paired = (a: number[], b: number[]) => {
  const d = a.map((x, i) => x - b[i]);
  const s = desc(d);
  return {
    meanDiff: s.mean,
    sd: s.sd,
    n: s.n,
    ci95: [s.mean! - 1.96 * (s.sd! / Math.sqrt(s.n)), s.mean! + 1.96 * (s.sd! / Math.sqrt(s.n))],
  };
};
const comparisons = {
  adaptiveVsFixed_inZone: paired(zone('adaptive'), zone('fixed')),
  warmVsFixed_inZone: paired(zone('warm'), zone('fixed')),
  warmVsAdaptive_inZone: paired(zone('warm'), zone('adaptive')),
  oracleVsFixed_inZone: paired(zone('oracle'), zone('fixed')),
  oracleVsAdaptive_inZone: paired(zone('oracle'), zone('adaptive')),
};

// Estimator fidelity: demonstration estimate vs true success probability after the session.
const pairs = runs.adaptive.flatMap((r) => r.est);
const fid = pearson(
  pairs.map((p) => p.estimate),
  pairs.map((p) => p.truth),
);
const mae = pairs.reduce((a, p) => a + Math.abs(p.estimate - p.truth), 0) / pairs.length;

// One worked trace for a low-ability learner (for a table in the report).
const lowLearner = learners.find((l) => l.ability < -0.9)!;
const trace = runSession(lowLearner, 'adaptive', studyItems).steps.map((s, i) => ({
  step: i + 1,
  skill: nameOf(s.skillId),
  requested: s.requested,
  served: s.served,
  rule: s.rule,
  p: Number(s.p.toFixed(2)),
  correct: s.correct,
}));

// ---------------------------------------------------------------- experiment 2: bank depth
function trimBank(perDifficulty: Record<Difficulty, number>): Question[] {
  return skillIds.flatMap((s) =>
    ([1, 2, 3] as Difficulty[]).flatMap((d) =>
      studyItems
        .filter((q) => q.skillId === s && q.difficulty === d)
        .sort((a, b) => a.id.localeCompare(b.id))
        .slice(0, perDifficulty[d]),
    ),
  );
}
const depths: [string, Record<Difficulty, number>][] = [
  ['1/1/1', { 1: 1, 2: 1, 3: 1 }],
  ['2/2/2', { 1: 2, 2: 2, 3: 2 }],
  ['3/3/3', { 1: 3, 2: 3, 3: 3 }],
  ['5/4/3', { 1: 5, 2: 4, 3: 3 }],
];
const sub = learners.slice(0, 500);
const exp2 = depths.flatMap(([label, depth]) => {
  const items = trimBank(depth);
  return [14, 25].map((len) => {
    const m = metrics(sub.map((l) => runSession(l, 'adaptive', items, len))).summary;
    return {
      bank: label,
      itemsPerSkill: depth[1] + depth[2] + depth[3],
      sessionLength: len,
      fallback: m.fallback,
      exhausted: m.exhausted,
      meanLength: m.length,
      inZone: m.inZone,
    };
  });
});

// ---------------------------------------------------------------- experiment 3: statistics check
// Fixed reference samples; the same numbers are re-computed with SciPy in check_stats.py.
const rs = rng(77);
const sampleA = Array.from({ length: 34 }, () => Number((12 + 9 * normal(rs)).toFixed(2)));
const sampleB = Array.from({ length: 31 }, () => Number((7 + 11 * normal(rs)).toFixed(2)));
const welch = welchTTest(sampleA, sampleB);
const corrX = Array.from({ length: 40 }, () => Number((50 + 15 * normal(rs)).toFixed(2)));
const corrY = corrX.map((x) => Number((0.4 * x + 10 * normal(rs)).toFixed(2)));
const corr = pearson(corrX, corrY);

// ---------------------------------------------------------------- output
const fixedCheck = fixedSequence(bank, STUDY).length;
const out = {
  config: { N, SESSION, B, SLOPE, GAIN, OFFSET, ZONE, studyItems: studyItems.length, fixedCheck },
  exp1,
  comparisons,
  fidelity: { pairs: pairs.length, r: fid?.r, p: fid?.p, mae },
  trace,
  exp2,
  stats: { sampleA, sampleB, welch, corrX, corrY, corr },
  perLearner: Object.fromEntries(
    policies.map((p) => [
      p,
      metrics(runs[p]).per.map((x) => ({ a: Number(x.ability.toFixed(3)), z: x.inZone, m: x.meanP })),
    ]),
  ),
};
const file = process.argv[2] ?? 'simulation-results.json';
writeFileSync(file, JSON.stringify(out, null, 1));
console.log(JSON.stringify({ exp1: Object.fromEntries(policies.map((p) => [p, (exp1[p] as { overall: unknown }).overall])), comparisons, fidelity: out.fidelity, exp2 }, null, 1));
