import { api } from '@/lib/api';
import type { LearnOverview, SessionState, SessionSummary } from '@/types';

export const learnService = {
  overview: () => api.get<LearnOverview>('/learn/overview').then((r) => r.data),
  /** Start (or resume) an open-ended adaptive practice session, optionally scoped to a topic or skill. */
  startPractice: (scope: { topicId?: string; skillId?: string }) =>
    api.post<SessionState>('/practice', scope).then((r) => r.data),
  endSession: (id: string) => api.post<SessionSummary>(`/sessions/${id}/end`).then((r) => r.data),
  settings: () => api.get<{ practiceWebcam: boolean }>('/me/settings').then((r) => r.data),
  updateSettings: (patch: { practiceWebcam?: boolean }) =>
    api.patch<{ practiceWebcam: boolean }>('/me/settings', patch).then((r) => r.data),
  summary: (id: string) => api.get<SessionSummary>(`/sessions/${id}/summary`).then((r) => r.data),
};
