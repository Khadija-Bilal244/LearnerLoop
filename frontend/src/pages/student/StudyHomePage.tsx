import { Shuffle } from 'lucide-react';
import { Button } from '@/components/ui';
import { SkillMap } from '@/components/learning/SkillMap';
import { useContentTree, useOverview } from '@/hooks/useLearn';
import { Link, useNavigate } from 'react-router-dom';
import {
  CalendarCheck2,
  Camera,
  CameraOff,
  Clock,
  MessageSquareText,
  PartyPopper,
} from 'lucide-react';
import { useEnrollment } from '@/hooks/useEnrollment';
import { useAuth } from '@/context/AuthContext';
import { ErrorState, Notice, PageLoader, Panel } from '@/components/ui';
import { StudyStepper } from '@/components/learning/StudyStepper';
import { errorMessage } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import type { Enrollment } from '@/types';

function NextStep({ e }: { e: Enrollment }) {
  const cta = (to: string, label: string) => (
    <Link
      to={to}
      className="inline-flex h-12 items-center rounded-md bg-pen px-6 font-bold text-white hover:bg-pen-dark"
    >
      {label}
    </Link>
  );
  switch (e.stage) {
    case 'consent':
      return (
        <>
          <h2 className="text-2xl font-extrabold">Start by reading the study information</h2>
          <p className="mt-2 max-w-xl text-ink-soft">
            It takes about three minutes. Taking part includes webcam engagement estimation during
            the study practice session; if you'd rather not use your webcam, you can keep using
            everyday practice instead.
          </p>
          <div className="mt-5">{cta('/learn/consent', 'Read study information')}</div>
        </>
      );
    case 'pretest':
      return (
        <>
          <h2 className="text-2xl font-extrabold">Take the pre-test</h2>
          <p className="mt-2 max-w-xl text-ink-soft">
            21 questions (three per skill), up to 25 minutes, no tutor. It shows where you are starting from, so
            answer on your own and don't worry about getting everything right.
          </p>
          <div className="mt-5">{cta('/learn/test/pretest', 'Start pre-test')}</div>
        </>
      );
    case 'assignment':
    case 'learning':
      return (
        <>
          <h2 className="text-2xl font-extrabold">
            {e.activeSessionId
              ? 'Continue your practice session'
              : 'Your practice session is ready'}
          </h2>
          <p className="mt-2 max-w-xl text-ink-soft">
            About 25 minutes of maths practice with your webcam on. Find a quiet spot with good
            light in front of you.
          </p>
          <div className="mt-5">
            {cta('/learn/session', e.activeSessionId ? 'Continue session' : 'Start session')}
          </div>
        </>
      );
    case 'posttest':
      return (
        <>
          <h2 className="text-2xl font-extrabold">Take the post-test</h2>
          <p className="mt-2 max-w-xl text-ink-soft">
            The last step. 21 questions like the pre-test, up to 25 minutes, with no tutor.
          </p>
          <div className="mt-5">{cta('/learn/test/posttest', 'Start post-test')}</div>
        </>
      );
    case 'complete':
      return (
        <>
          <PartyPopper className="h-8 w-8 text-pen" aria-hidden />
          <h2 className="mt-2 text-2xl font-extrabold">You've finished the study. Thank you.</h2>
          <p className="mt-2 max-w-xl text-ink-soft">Your progress summary is now available.</p>
          <div className="mt-5">{cta('/learn/progress', 'See my progress')}</div>
        </>
      );
    case 'withdrawn':
      return (
        <>
          <h2 className="text-2xl font-extrabold">You've withdrawn from the study</h2>
          <p className="mt-2 max-w-xl text-ink-soft">
            No further data is collected. Contact the study team if you'd like your records deleted.
          </p>
        </>
      );
  }
}

export default function StudyHomePage() {
  const { user } = useAuth();
  const q = useEnrollment();
  if (q.isLoading) return <PageLoader />;
  if (q.error || !q.data)
    return <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />;
  const e = q.data;

  return (
    <div className="space-y-6">
      <div>
        <p className="text-ink-muted">Hello {user?.name.split(' ')[0]}</p>
        <h1 className="text-[28px] font-extrabold sm:text-[32px]">My study</h1>
        <p className="mt-1 text-ink-muted">{e.studyTitle}</p>
      </div>

      {e.stage !== 'withdrawn' && (
        <div className="panel px-5 py-4">
          <StudyStepper stage={e.stage} />
        </div>
      )}

      <section className="graph-paper rounded-panel border border-rule p-6 sm:p-8">
        <NextStep e={e} />
      </section>

      <div className="grid gap-4 md:grid-cols-3">
        <Panel>
          <div className="flex items-start gap-3">
            {e.consent?.webcam ? (
              <Camera className="mt-0.5 h-5 w-5 shrink-0 text-high" aria-hidden />
            ) : (
              <CameraOff className="mt-0.5 h-5 w-5 shrink-0 text-ink-muted" aria-hidden />
            )}
            <div>
              <h3 className="font-bold">Webcam estimation</h3>
              <p className="mt-0.5 text-sm text-ink-muted">
                {e.consent == null
                  ? 'Required for this study; you agree to it during consent.'
                  : 'On for the study practice session. Required for this study.'}
              </p>
              <Link
                to="/learn/privacy"
                className="mt-2 inline-block text-sm font-bold text-pen hover:underline"
              >
                Manage consent
              </Link>
            </div>
          </div>
        </Panel>
        <Panel>
          <div className="flex items-start gap-3">
            <MessageSquareText className="mt-0.5 h-5 w-5 shrink-0 text-pen" aria-hidden />
            <div>
              <h3 className="font-bold">AI tutor</h3>
              <p className="mt-0.5 text-sm text-ink-muted">
                Available during the practice session for hints, worked examples and explanations.
                Not during tests.
              </p>
            </div>
          </div>
        </Panel>
        <Panel>
          <div className="flex items-start gap-3">
            <CalendarCheck2 className="mt-0.5 h-5 w-5 shrink-0 text-ink-muted" aria-hidden />
            <div>
              <h3 className="font-bold">Your record</h3>
              <dl className="mt-1 space-y-0.5 text-sm text-ink-muted">
                <div>
                  Participant ID: <span className="font-bold text-ink">{e.participantId}</span>
                </div>
                {e.pretestSubmittedAt && (
                  <div>Pre-test: {formatDateTime(e.pretestSubmittedAt)}</div>
                )}
                {e.sessionCompletedAt && <div>Session: {formatDateTime(e.sessionCompletedAt)}</div>}
                {e.posttestSubmittedAt && (
                  <div>Post-test: {formatDateTime(e.posttestSubmittedAt)}</div>
                )}
              </dl>
            </div>
          </div>
        </Panel>
      </div>

      {(e.stage === 'learning' || e.stage === 'pretest' || e.stage === 'posttest') && (
        <Notice tone="marker" icon={<Clock className="h-4 w-4" />}>
          Please complete each step in one sitting. If you get disconnected, sign back in and you'll
          continue where you left off.
        </Notice>
      )}

      <OtherTopics />
    </div>
  );
}

/** Normal-mode practice stays available for topics outside the study. */
function OtherTopics() {
  const nav = useNavigate();
  const ov = useOverview();
  const tree = useContentTree();
  if (!ov.data || !tree.data) return null;
  return (
    <section className="border-t border-rule pt-6">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">Everyday practice</h2>
          <p className="text-sm text-ink-muted">
            Topics in your study are paused until you finish the post-test. The rest stay open.
          </p>
        </div>
        <Button
          variant="secondary"
          icon={<Shuffle className="h-4 w-4" />}
          onClick={() => nav('/learn/practice')}
        >
          Mixed practice
        </Button>
      </div>
      <SkillMap
        topics={ov.data.topics}
        skills={tree.data.skills}
        estimates={ov.data.mastery?.estimates ?? null}
        practiced={new Set(ov.data.practicedSkillIds)}
      />
    </section>
  );
}
