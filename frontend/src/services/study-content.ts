import { api } from '@/lib/api';
import type { QuestionInput } from '@/services/content';
import type { Paginated, Question, StudyContent, StudyPool, StudySkill } from '@/types';

/** Researcher-only study content: the study's own topic, skill map and question bank. */
export const studyContentService = {
  content: () => api.get<StudyContent>('/study/content').then((r) => r.data),
  updateSkill: (skillId: string, prerequisites: string[]) =>
    api.patch<StudySkill>(`/study/skills/${skillId}`, { prerequisites }).then((r) => r.data),
  questions: (f: { pool?: StudyPool; skillId?: string; page?: number; pageSize?: number }) =>
    api.get<Paginated<Question>>('/study/questions', { params: f }).then((r) => r.data),
  createQuestion: (q: QuestionInput) =>
    api.post<Question>('/study/questions', q).then((r) => r.data),
  updateQuestion: (id: string, q: Partial<QuestionInput>) =>
    api.patch<Question>(`/study/questions/${id}`, q).then((r) => r.data),
};
