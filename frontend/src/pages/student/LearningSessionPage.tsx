import { Link, Navigate, useNavigate } from 'react-router-dom';
import { RotateCcw } from 'lucide-react';
import { sessionService } from '@/services/session';
import { useEnrollment } from '@/hooks/useEnrollment';
import { Button, PageLoader } from '@/components/ui';
import { Workspace } from '@/components/learning/Workspace';
import { DemoBanner } from '@/components/layout/DemoBanner';
import type { SessionState } from '@/types';

/** Study-mode session: one fixed-length session in the participant's assigned condition. */
export default function LearningSessionPage() {
  const enrollment = useEnrollment();
  const nav = useNavigate();
  if (enrollment.isLoading) return <PageLoader />;
  if (!enrollment.data || !['learning', 'assignment'].includes(enrollment.data.stage))
    return <Navigate to="/learn" replace />;
  return (
    <Workspace
      start={async () => {
        const s = await sessionService.startOrResume();
        // A resumed session may have hit its time limit while away: finalise it.
        return s.completed ? sessionService.next(s.sessionId) : s;
      }}
      renderComplete={(s) => (
        <SessionComplete
          reason={s.completedReason}
          onContinue={() => nav('/learn/test/posttest')}
        />
      )}
    />
  );
}

function SessionComplete({
  reason,
  onContinue,
}: {
  reason?: SessionState['completedReason'];
  onContinue: () => void;
}) {
  return (
    <div className="graph-paper flex min-h-screen flex-col">
      <DemoBanner />
      <div className="flex flex-1 items-center justify-center px-4">
        <div className="panel max-w-md p-8 text-center shadow-lift">
          <RotateCcw className="mx-auto h-8 w-8 text-pen" aria-hidden />
          <h1 className="mt-3 text-2xl font-extrabold">Study session complete</h1>
          <p className="mt-2 text-ink-soft">
            {reason === 'time_limit'
              ? "Time's up for practice."
              : 'You finished all the activities.'}{' '}
            The camera is now off. One step left: the post-test.
          </p>
          <div className="mt-6 flex flex-col items-center gap-3">
            <Button size="lg" onClick={onContinue}>
              Start post-test
            </Button>
            <Link to="/learn" className="text-sm font-bold text-ink-muted hover:text-ink">
              I'll do it later
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
