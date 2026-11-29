import { useQuery } from '@tanstack/react-query';
import { studyService } from '@/services/study';

export const enrollmentKey = ['enrollment'] as const;

export function useEnrollment() {
  return useQuery({ queryKey: enrollmentKey, queryFn: studyService.enrollment });
}
