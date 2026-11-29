import { useEnrollment } from '@/hooks/useEnrollment';
import { ErrorState, PageLoader } from '@/components/ui';
import { errorMessage } from '@/lib/api';
import StudyHomePage from './StudyHomePage';
import LearnHomePage from './LearnHomePage';

/**
 * One home, two modes: students in an active study see the study flow;
 * everyone else (including after the study) gets the learning platform.
 */
export default function HomePage() {
  const e = useEnrollment();
  if (e.isLoading) return <PageLoader />;
  if (e.error) return <ErrorState message={errorMessage(e.error)} onRetry={() => e.refetch()} />;
  const active = e.data && !['complete', 'withdrawn'].includes(e.data.stage);
  return active ? <StudyHomePage /> : <LearnHomePage pastEnrollment={e.data ?? null} />;
}
