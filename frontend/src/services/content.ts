import { api } from '@/lib/api';
import type { BankCoverage, ContentTree, Course, Paginated, Question, Skill, Topic } from '@/types';

export interface QuestionFilters {
  skillId?: string;
  pool?: Question['pool'];
  status?: Question['status'];
  search?: string;
  page?: number;
  pageSize?: number;
}

export type QuestionInput = Omit<Question, 'id' | 'version' | 'updatedAt' | 'courseId' | 'topicId'>;

export const contentService = {
  tree: () => api.get<ContentTree>('/content/tree').then((r) => r.data),
  coverage: () => api.get<BankCoverage[]>('/content/coverage').then((r) => r.data),
  createCourse: (c: Omit<Course, 'id'>) =>
    api.post<Course>('/content/courses', c).then((r) => r.data),
  createTopic: (t: Omit<Topic, 'id'>) => api.post<Topic>('/content/topics', t).then((r) => r.data),
  createSkill: (s: Omit<Skill, 'id'>) => api.post<Skill>('/content/skills', s).then((r) => r.data),
  updateSkill: (id: string, s: Partial<Skill>) =>
    api.patch<Skill>(`/content/skills/${id}`, s).then((r) => r.data),
  questions: (filters: QuestionFilters) =>
    api.get<Paginated<Question>>('/content/questions', { params: filters }).then((r) => r.data),
  createQuestion: (q: QuestionInput) =>
    api.post<Question>('/content/questions', q).then((r) => r.data),
  updateQuestion: (id: string, q: Partial<QuestionInput>) =>
    api.patch<Question>(`/content/questions/${id}`, q).then((r) => r.data),
};
