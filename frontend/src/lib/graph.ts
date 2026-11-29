import type { Skill } from '@/types';

/** Would adding `candidate` as a prerequisite of `skill` create a cycle? */
export function createsCycle(skills: Skill[], skillId: string, candidate: string): boolean {
  const byId = new Map(skills.map((s) => [s.id, s]));
  const stack = [candidate];
  const seen = new Set<string>();
  while (stack.length) {
    const cur = stack.pop()!;
    if (cur === skillId) return true;
    if (seen.has(cur)) continue;
    seen.add(cur);
    byId.get(cur)?.prerequisites.forEach((p) => stack.push(p));
  }
  return false;
}
