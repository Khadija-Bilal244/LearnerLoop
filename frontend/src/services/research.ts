import { api } from '@/lib/api';
import type {
  AuditEntry,
  ClassInsights,
  ConditionChange,
  DecisionLogEntry,
  ExperimentSession,
  ExportDataset,
  ModelCard,
  ParticipantRow,
  StudyProtocol,
} from '@/types';

export const researchService = {
  classInsights: () => api.get<ClassInsights>('/teach/insights').then((r) => r.data),
  updateStudy: (patch: { enrollmentOpen?: boolean }) =>
    api.patch<StudyProtocol>('/research/study', patch).then((r) => r.data),
  summary: () =>
    api
      .get<{ protocol: StudyProtocol; participants: ParticipantRow[] }>('/research/summary')
      .then((r) => r.data),
  changeCondition: ({ participantId, ...body }: ConditionChange) =>
    api
      .post<ParticipantRow>(`/research/participants/${participantId}/condition`, body)
      .then((r) => r.data),
  lockProtocol: () => api.post<StudyProtocol>('/research/protocol/lock').then((r) => r.data),
  sessions: () => api.get<ExperimentSession[]>('/research/sessions').then((r) => r.data),
  decisions: (participantId?: string) =>
    api
      .get<DecisionLogEntry[]>('/research/decisions', { params: { participantId } })
      .then((r) => r.data),
  models: () => api.get<ModelCard[]>('/models').then((r) => r.data),
  setModelStatus: (id: string, status: ModelCard['status']) =>
    api.patch<ModelCard>(`/models/${id}`, { status }).then((r) => r.data),
  export: (dataset: ExportDataset, format: 'csv' | 'json') =>
    api
      .post<Blob>('/research/export', { dataset, format }, { responseType: 'blob' })
      .then((r) => r.data),
  audit: (category?: AuditEntry['category']) =>
    api.get<AuditEntry[]>('/audit', { params: { category } }).then((r) => r.data),
};
