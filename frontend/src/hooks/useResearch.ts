import { useQuery } from '@tanstack/react-query';
import { researchService } from '@/services/research';

export const summaryKey = ['research', 'summary'] as const;
export function useResearchSummary() {
  return useQuery({ queryKey: summaryKey, queryFn: researchService.summary });
}
