import { api } from '@/lib/api';
import type {
  AnswerFeedback,
  EngagementPrediction,
  SessionState,
  TutorIntent,
  TutorMessage,
  TutorQuota,
} from '@/types';

export interface AnswerInput {
  activityId: string;
  questionId: string;
  answer: string;
  responseTimeMs: number;
}

export const sessionService = {
  startOrResume: () => api.post<SessionState>('/sessions').then((r) => r.data),
  get: (id: string) => api.get<SessionState>(`/sessions/${id}`).then((r) => r.data),
  answer: (id: string, input: AnswerInput) =>
    api.post<AnswerFeedback>(`/sessions/${id}/answers`, input).then((r) => r.data),
  next: (id: string) => api.post<SessionState>(`/sessions/${id}/next`).then((r) => r.data),

  tutorHistory: (id: string) =>
    api
      .get<{ messages: TutorMessage[]; quota: TutorQuota }>(`/sessions/${id}/tutor`)
      .then((r) => r.data),
  askTutor: (id: string, input: { intent: TutorIntent; message: string; questionId?: string }) =>
    api
      .post<{ reply: TutorMessage; quota: TutorQuota }>(`/sessions/${id}/tutor`, input)
      .then((r) => r.data),

  /** Sends one short window of frames. Frames are not persisted by the client. */
  sendEngagementWindow: (id: string, frames: Blob[], capturedAt: string, signal?: AbortSignal) => {
    const form = new FormData();
    frames.forEach((f, i) => form.append('frames', f, `f${i}.jpg`));
    form.append('capturedAt', capturedAt);
    return api
      .post<EngagementPrediction>(`/sessions/${id}/engagement/windows`, form, { signal })
      .then((r) => r.data);
  },
  reportEngagementEvent: (
    id: string,
    type: 'interrupted' | 'declined' | 'unavailable' | 'resumed' | 'paused',
  ) => api.post(`/sessions/${id}/engagement/events`, { type, at: new Date().toISOString() }),
};
