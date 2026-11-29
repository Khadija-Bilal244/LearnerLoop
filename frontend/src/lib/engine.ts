/**
 * Adaptive next-item selection (report Section 5.5). A pure function of its inputs, so the same
 * history and bank always give the same decision; the demo API, the unit tests and the
 * simulation experiments all call this one implementation.
 *
 *  R0  after a wrong answer, stay on that skill one difficulty lower
 *  R1  review a weak prerequisite first (difficulty 1)
 *  R2  estimate below the low threshold   -> difficulty 1
 *  R3  estimate between the thresholds    -> difficulty 2
 *  R4  estimate above the high threshold  -> difficulty 3
 *  cool-down: after 3 wrong answers in a row on one skill, choose another skill
 */
import type { ActivityKind, Difficulty, MasteryBand, Question } from '@/types';

export type RuleId =
  | 'R0_recent_error_step_down'
  | 'R1_prereq_review'
  | 'R2_easier_item'
  | 'R3_continue_practice'
  | 'R4_increase_difficulty';

export const PRIOR = 0.35;

export interface EngineInput {
  /** Skills the session may practise, in curriculum order. */
  skills: string[];
  /** Prerequisite map in force (curriculum in practice, the study's own map in study sessions). */
  prerequisites: Record<string, string[]>;
  /** Skills outside the scope that a prerequisite review may still use (everyday practice only). */
  reviewableSkills: string[];
  estimates: Record<string, number>;
  /** Published items of the session's bank. */
  items: Question[];
  served: string[];
  allowRepeat: boolean;
  lastAnswer?: { skillId: string; difficulty: Difficulty; correct: boolean } | null;
  wrongStreak: number;
  lowBelow: number;
  highAbove: number;
  stepDown: boolean;
  skillName: (id: string) => string;
}

export interface EngineDecision {
  question: Question;
  kind: ActivityKind;
  rule: RuleId;
  reason: string;
  targetSkillId: string;
  /** Difficulty the rule asked for; the served item may differ when that level is used up. */
  requestedDifficulty: Difficulty;
  probability: number;
  band: MasteryBand;
}

export function masteryBand(p: number, lowBelow = 0.5, highAbove = 0.75): MasteryBand {
  if (p < lowBelow) return 'low';
  if (p > highAbove) return 'high';
  return 'medium';
}

/** Unseen item of the skill with the difficulty nearest to `d`; repeats only when allowed. */
export function chooseItem(
  items: Question[],
  served: string[],
  skillId: string,
  d: Difficulty,
  allowRepeat: boolean,
): Question | null {
  const mine = items.filter((q) => q.skillId === skillId);
  const fresh = mine.filter((q) => !served.includes(q.id));
  const pool = fresh.length ? fresh : allowRepeat ? mine : [];
  if (!pool.length) return null;
  return [...pool].sort(
    (a, b) =>
      Math.abs(a.difficulty - d) - Math.abs(b.difficulty - d) ||
      a.difficulty - b.difficulty ||
      a.id.localeCompare(b.id),
  )[0];
}

export function selectNext(input: EngineInput): EngineDecision | null {
  const { skills, estimates: est, lowBelow, highAbove, items, served, allowRepeat } = input;
  const p = (sid: string) => est[sid] ?? PRIOR;
  const prereqsOf = (sid: string) => input.prerequisites[sid] ?? [];
  const usable = (sid: string) => !!chooseItem(items, served, sid, 2, allowRepeat);
  const canReview = (sid: string) => skills.includes(sid) || input.reviewableSkills.includes(sid);
  const prereqToReview = (sid: string) =>
    prereqsOf(sid).find((pr) => p(pr) < lowBelow && canReview(pr) && usable(pr));

  let target: string | undefined;
  let rule: RuleId = 'R3_continue_practice';
  let reason = '';
  let kind: ActivityKind = 'practice';
  let difficulty: Difficulty = 2;

  const la = input.lastAnswer;
  const coolDown = la && !la.correct && input.wrongStreak >= 3 ? la.skillId : undefined;

  if (input.stepDown && la && !la.correct && !coolDown && skills.includes(la.skillId)) {
    const pre = prereqToReview(la.skillId);
    if (pre && p(la.skillId) < lowBelow) {
      target = pre;
      kind = 'prerequisite_review';
      difficulty = 1;
      rule = 'R1_prereq_review';
      reason = `Last answer on ${input.skillName(la.skillId)} was wrong and its estimate is ${p(la.skillId).toFixed(2)} (low); reviewing prerequisite ${input.skillName(pre)}.`;
    } else if (usable(la.skillId)) {
      target = la.skillId;
      difficulty = Math.max(1, la.difficulty - 1) as Difficulty;
      rule = 'R0_recent_error_step_down';
      reason = `Last answer on ${input.skillName(la.skillId)} was wrong; staying on it one level easier (difficulty ${difficulty}).`;
    }
  }

  if (!target) {
    const pool = skills.filter((sid) => sid !== coolDown);
    const ordered = [...(pool.length ? pool : skills)]
      .filter(usable)
      .sort((a, b) => p(a) - p(b) || skills.indexOf(a) - skills.indexOf(b));
    if (!ordered.length) return null;
    const unlocked = ordered.filter((sid) =>
      prereqsOf(sid).every((pr) => p(pr) >= lowBelow || !skills.includes(pr)),
    );
    const t = unlocked.find((sid) => p(sid) <= highAbove) ?? unlocked[0] ?? ordered[0];
    const band = masteryBand(p(t), lowBelow, highAbove);
    const pre = band === 'low' ? prereqToReview(t) : undefined;
    if (pre) {
      target = pre;
      kind = 'prerequisite_review';
      difficulty = 1;
      rule = 'R1_prereq_review';
      reason = `Mastery of ${input.skillName(t)} is ${p(t).toFixed(2)} (low); reviewing prerequisite ${input.skillName(pre)} first.`;
    } else {
      target = t;
      difficulty = band === 'low' ? 1 : band === 'medium' ? 2 : 3;
      if (band === 'high') kind = 'challenge';
      rule =
        band === 'low'
          ? 'R2_easier_item'
          : band === 'medium'
            ? 'R3_continue_practice'
            : 'R4_increase_difficulty';
      reason =
        `Mastery of ${input.skillName(t)} is ${p(t).toFixed(2)} (${band}); ` +
        (band === 'low'
          ? 'selecting an easier item'
          : band === 'medium'
            ? 'continuing targeted practice'
            : 'increasing difficulty') +
        '.' +
        (coolDown ? ` Moved off ${input.skillName(coolDown)} after 3 wrong answers in a row.` : '');
    }
  }

  const question = chooseItem(items, served, target, difficulty, allowRepeat);
  if (!question) return null;
  return {
    question,
    kind,
    rule,
    reason,
    targetSkillId: target,
    requestedDifficulty: difficulty,
    probability: p(target),
    band: masteryBand(p(target), lowBelow, highAbove),
  };
}

/**
 * Fixed easiest-first sequence for the non-adaptive condition (report Section 5.6): for
 * difficulty 1, then 2, then 3, the first item of each study skill in curriculum order.
 * It never reads estimates.
 */
export function fixedOrder(skillOrder: string[], studyItems: Question[]): string[] {
  const out: string[] = [];
  for (const d of [1, 2, 3] as Difficulty[])
    for (const sid of skillOrder) {
      const first = studyItems
        .filter((q) => q.skillId === sid && q.difficulty === d)
        .sort((a, b) => a.id.localeCompare(b.id))[0];
      if (first) out.push(first.id);
    }
  return out;
}

/**
 * Demonstration estimator (NOT DKT), used until the trained model is connected: every skill
 * starts at 0.35, rises by 22% of the remaining distance after a correct answer, falls by 18%
 * after a wrong one, and passes a small share of a correct answer to dependent skills.
 */
export function demoEstimates(
  history: { skillId: string; correct: boolean }[],
  skills: { id: string; prerequisites: string[] }[],
): Record<string, number> {
  const est: Record<string, number> = Object.fromEntries(skills.map((s) => [s.id, PRIOR]));
  for (const h of history) {
    if (est[h.skillId] == null) continue;
    const p = est[h.skillId];
    est[h.skillId] = h.correct ? p + 0.22 * (1 - p) : p - 0.18 * p;
    if (h.correct)
      for (const s of skills)
        if (s.prerequisites.includes(h.skillId)) est[s.id] += 0.03 * (1 - est[s.id]);
  }
  for (const k of Object.keys(est)) est[k] = Math.max(0.02, Math.min(0.98, est[k]));
  return est;
}
