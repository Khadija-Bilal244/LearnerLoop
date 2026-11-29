/**
 * Adaptive next-item selection (report Section 5.5, Algorithm 1). Pure function: all inputs are
 * passed in, so the same inputs always give the same decision.
 *
 *  R0  after a wrong answer, stay on that skill one difficulty lower
 *  R1  review a weak prerequisite first (difficulty 1)
 *  R2  mastery below the low threshold -> easier item (difficulty 1)
 *  R3  mastery between thresholds      -> same level (difficulty 2)
 *  R4  mastery above the high threshold -> harder item (difficulty 3)
 *  cool-down: after 3 wrong answers in a row on one skill, choose another skill
 */
import type { ActivityKind, Difficulty, MasteryBand, Question } from '../types/contract.js';

export type RuleId =
  | 'R0_recent_error_step_down'
  | 'R1_prereq_review'
  | 'R2_easier_item'
  | 'R3_continue_practice'
  | 'R4_increase_difficulty';

export interface EngineInput {
  /** Skills the session may practise, in curriculum order. */
  skills: string[];
  /** Prerequisite map to use (curriculum in practice, the study's own map in study sessions). */
  prerequisites: Record<string, string[]>;
  /** Skills outside the scope that prerequisite review may still use (practice only). */
  reviewableSkills: string[];
  estimates: Record<string, number>;
  /** Published items of the session's bank, any skill. */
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
  probability: number;
  band: MasteryBand;
}

export function masteryBand(p: number, lowBelow = 0.5, highAbove = 0.75): MasteryBand {
  if (p < lowBelow) return 'low';
  if (p > highAbove) return 'high';
  return 'medium';
}

/** Unseen item of the skill with difficulty nearest to `d` (repeats only when allowed and none left). */
export function chooseItem(
  items: Question[],
  served: string[],
  skillId: string,
  d: Difficulty,
  allowRepeat: boolean,
) {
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
  const p = (sid: string) => est[sid] ?? 0.35;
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
    probability: p(target),
    band: masteryBand(p(target), lowBelow, highAbove),
  };
}

/**
 * Fixed easiest-first sequence for the non-adaptive condition (report Algorithm 2): for difficulty
 * 1, 2, 3, the first item of each study skill in curriculum order. Never depends on estimates.
 */
export function fixedSequence(studySkillOrder: string[], studyItems: Question[]): string[] {
  const out: string[] = [];
  for (const d of [1, 2, 3] as Difficulty[]) {
    for (const sid of studySkillOrder) {
      const first = studyItems
        .filter((q) => q.skillId === sid && q.difficulty === d)
        .sort((a, b) => a.id.localeCompare(b.id))[0];
      if (first) out.push(first.id);
    }
  }
  return out;
}
