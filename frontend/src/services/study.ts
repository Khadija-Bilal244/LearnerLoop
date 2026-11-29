import { api, ApiError } from '@/lib/api';
import type {
  Assessment,
  AssessmentAnswer,
  AssessmentKind,
  ConsentRecord,
  Enrollment,
  StudentProgress,
} from '@/types';

export interface ProtocolDocument {
  version: string;
  title: string;
  sections: { heading: string; body: string }[];
  contact: string;
}

export const studyService = {
  /** Current or most recent study enrolment; null when the student has never joined a study. */
  enrollment: () =>
    api
      .get<Enrollment>('/me/enrollment')
      .then((r) => r.data)
      .catch((e) => {
        if (e instanceof ApiError && e.status === 404) return null;
        throw e;
      }),
  joinStudy: (inviteCode: string) =>
    api.post<Enrollment>('/me/enrollment', { inviteCode }).then((r) => r.data),
  protocol: () => api.get<ProtocolDocument>('/me/consent/protocol').then((r) => r.data),
  consent: (input: Omit<ConsentRecord, 'consentedAt'>) =>
    api.post<Enrollment>('/me/consent', input).then((r) => r.data),
  setWebcamConsent: (webcam: boolean) =>
    api.patch<Enrollment>('/me/consent/webcam', { webcam }).then((r) => r.data),
  withdraw: (reason?: string) =>
    api.post<Enrollment>('/me/withdraw', { reason }).then((r) => r.data),
  assessment: (kind: AssessmentKind) =>
    api.get<Assessment>(`/assessments/${kind}`).then((r) => r.data),
  submitAssessment: (kind: AssessmentKind, answers: AssessmentAnswer[]) =>
    api.post<Enrollment>(`/assessments/${kind}/submit`, { answers }).then((r) => r.data),
  progress: () => api.get<StudentProgress>('/me/progress').then((r) => r.data),
};
