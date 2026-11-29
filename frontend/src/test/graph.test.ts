import { createsCycle } from '@/lib/graph';
import type { Skill } from '@/types';

const s = (id: string, prerequisites: string[] = []): Skill => ({
  id,
  topicId: 't',
  name: id,
  prerequisites,
});

describe('prerequisite cycle check', () => {
  const skills = [s('a'), s('b', ['a']), s('c', ['b'])];
  it('blocks a skill depending on its own dependant', () => {
    expect(createsCycle(skills, 'a', 'c')).toBe(true);
  });
  it('allows a valid prerequisite', () => {
    expect(createsCycle(skills, 'c', 'a')).toBe(false);
  });
});
