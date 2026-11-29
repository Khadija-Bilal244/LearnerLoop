import type { Question } from '../types/contract.js';

/** MCQ: the chosen option id must match. Numeric: within the item's tolerance (default 0.001). */
export function isCorrect(
  q: Pick<Question, 'type' | 'correctAnswer' | 'tolerance'>,
  answer: string,
): boolean {
  if (q.type === 'mcq') return String(answer) === q.correctAnswer;
  const a = Number(String(answer).trim());
  const c = Number(q.correctAnswer);
  return (
    String(answer).trim() !== '' &&
    Number.isFinite(a) &&
    Number.isFinite(c) &&
    Math.abs(a - c) <= (q.tolerance ?? 0.001) + 1e-9
  );
}

export const displayAnswer = (q: Question) =>
  q.type === 'mcq' ? (q.options?.find((o) => o.id === q.correctAnswer)?.text ?? '') : (q.correctAnswer ?? '');

/** The version of a question students may see: never the answer, tolerance or explanation. */
export function publicQuestion(q: Question): Question {
  return {
    id: q.id,
    courseId: q.courseId,
    topicId: q.topicId,
    skillId: q.skillId,
    type: q.type,
    text: q.text,
    options: q.options,
    difficulty: q.difficulty,
    supportingSkillIds: q.supportingSkillIds,
    expectedSeconds: q.expectedSeconds,
    version: q.version,
    status: q.status,
    pool: q.pool,
    isDemo: q.isDemo,
    updatedAt: q.updatedAt,
  };
}

export function toQuestion(d: Record<string, unknown>): Question {
  return {
    id: d.id as string,
    courseId: d.courseId as string,
    topicId: d.topicId as string,
    skillId: d.skillId as string,
    type: d.type as Question['type'],
    text: d.text as string,
    options: (d.options as Question['options']) ?? undefined,
    correctAnswer: d.correctAnswer as string,
    tolerance: (d.tolerance as number) ?? undefined,
    explanation: (d.explanation as string) ?? '',
    difficulty: d.difficulty as Question['difficulty'],
    supportingSkillIds: (d.supportingSkillIds as string[]) ?? undefined,
    expectedSeconds: (d.expectedSeconds as number) ?? undefined,
    version: (d.version as number) ?? 1,
    status: d.status as Question['status'],
    pool: d.pool as Question['pool'],
    isDemo: !!d.isDemo,
    updatedAt: d.updatedAt as string,
  };
}
