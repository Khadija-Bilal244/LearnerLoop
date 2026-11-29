import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Clock, Flag, Lightbulb, XCircle } from 'lucide-react';
import { sessionService } from '@/services/session';
import { learnService } from '@/services/learn';
import { contentService } from '@/services/content';
import { enrollmentKey } from '@/hooks/useEnrollment';
import { useCountdown } from '@/hooks/useCountdown';
import { useWebcamEngagement } from '@/hooks/useWebcamEngagement';
import { Button, ErrorState, Notice, PageLoader, Tabs } from '@/components/ui';
import { QuestionView } from '@/components/learning/QuestionView';
import { TutorPanel } from '@/components/learning/TutorPanel';
import { CameraWidget } from '@/components/learning/CameraWidget';
import { MasteryLegend, MasteryTrace } from '@/components/learning/MasteryTrace';
import { Logo } from '@/components/layout/Logo';
import { DemoBanner } from '@/components/layout/DemoBanner';
import { errorMessage } from '@/lib/api';
import { cx, formatClock } from '@/lib/format';
import type { AnswerFeedback, SessionState } from '@/types';

const KIND_LABEL = {
  practice: 'Practice',
  prerequisite_review: 'Review',
  challenge: 'Challenge',
} as const;

/**
 * The learning workspace shared by study sessions and normal-mode practice.
 * Only the header controls and the end-of-session screen differ by mode.
 */
export function Workspace({
  start: startSession,
  renderComplete,
}: {
  /** Starts or resumes the session. */
  start: () => Promise<SessionState>;
  /** Shown once the session has ended. */
  renderComplete: (state: SessionState) => ReactNode;
}) {
  const qc = useQueryClient();
  const [state, setState] = useState<SessionState | null>(null);
  const [answer, setAnswer] = useState('');
  const [feedback, setFeedback] = useState<AnswerFeedback | null>(null);
  const [tab, setTab] = useState<'tutor' | 'skills'>('tutor');
  const [wrongRun, setWrongRun] = useState(0);
  const shownAt = useRef(Date.now());

  const start = useMutation({
    mutationFn: async () => {
      const s = await startSession();
      // A resumed session may have hit its time limit while away: finalise it.
      return s.completed ? sessionService.next(s.sessionId) : s;
    },
    onSuccess: (s) => {
      setState(s);
      if (s.completed) invalidate();
    },
  });
  useEffect(() => {
    start.mutate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: enrollmentKey });
    qc.invalidateQueries({ queryKey: ['learn-overview'] });
    qc.invalidateQueries({ queryKey: ['progress'] });
  };
  const sid = state?.sessionId ?? null;
  const settings = state?.settings;
  const cam = useWebcamEngagement({
    sessionId: sid,
    consented: !!settings?.webcamConsented,
    intervalSec: settings?.inferenceIntervalSec ?? 10,
    framesPerWindow: settings?.framesPerWindow ?? 4,
  });

  // Study sessions: the webcam is mandatory, so it starts with the session (practice waits for the learner).
  const camStart = cam.start;
  const studyCam = state?.mode === 'study' && !!settings?.webcamConsented;
  useEffect(() => {
    if (studyCam && cam.status === 'off') camStart();
  }, [studyCam, cam.status, camStart]);

  const submit = useMutation({
    mutationFn: () =>
      sessionService.answer(sid!, {
        activityId: state!.current!.activityId,
        questionId: state!.current!.question.id,
        answer,
        responseTimeMs: Date.now() - shownAt.current,
      }),
    onSuccess: (fb) => {
      setFeedback(fb);
      setWrongRun((n) => (fb.correct ? 0 : n + 1));
      setState((s) =>
        s
          ? {
              ...s,
              mastery: fb.mastery ?? s.mastery,
              dktStatus: fb.dktStatus,
              activitiesCompleted: s.activitiesCompleted + 1,
            }
          : s,
      );
    },
  });

  const next = useMutation({
    mutationFn: () => sessionService.next(sid!),
    onSuccess: (s) => {
      setState(s);
      setFeedback(null);
      setAnswer('');
      shownAt.current = Date.now();
      if (s.completed) {
        cam.stop();
        invalidate();
      }
    },
  });

  const end = useMutation({
    mutationFn: () => learnService.endSession(sid!),
    onSuccess: () => {
      cam.stop();
      invalidate();
      setState((s) =>
        s ? { ...s, completed: true, completedReason: 'ended_by_student', current: null } : s,
      );
    },
  });

  const left = useCountdown(state?.startedAt, state?.durationLimitSec);
  useEffect(() => {
    if (left === 0 && state && !state.completed && !next.isPending) next.mutate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [left]);

  const canSubmit = !!answer.trim() && !feedback && !submit.isPending;
  const onKey = useCallback(
    (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || (e.target as HTMLElement)?.id === 'tutor-input') return;
      if (canSubmit) submit.mutate();
      else if (feedback && !next.isPending) next.mutate();
    },
    [canSubmit, feedback, next, submit],
  );
  useEffect(() => {
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onKey]);

  if (start.isPending || (!state && !start.error))
    return <PageLoader label="Preparing your session" />;
  if (start.error || !state)
    return (
      <div className="mx-auto max-w-lg p-8">
        <ErrorState message={errorMessage(start.error)} onRetry={() => start.mutate()} />
      </div>
    );

  if (state.completed) return <>{renderComplete(state)}</>;
  const practice = state.mode === 'practice';

  const act = state.current;
  const progress = Math.min(1, state.activitiesCompleted / state.activityLimit);
  const lowTime = left != null && left < 180;

  return (
    <div className="flex min-h-screen flex-col bg-paper">
      <DemoBanner />
      <header className="sticky top-0 z-20 border-b border-rule bg-sheet">
        <div className="mx-auto flex max-w-[1280px] flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
          <Link
            to="/learn"
            aria-label={practice ? 'Back to home' : 'Back to my study'}
            className="flex min-w-0 items-center gap-3"
          >
            <Logo compact />
            <span className="truncate font-display text-lg font-bold">
              {practice ? (state.scope?.label ?? 'Practice') : 'Study session'}
            </span>
          </Link>
          <div className="order-last flex w-full items-center gap-3 sm:order-none sm:w-auto sm:flex-1">
            <div
              className="h-2 flex-1 overflow-hidden rounded-full bg-rule sm:max-w-xs"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={state.activityLimit}
              aria-valuenow={state.activitiesCompleted}
              aria-label="Activities completed"
            >
              <div
                className="h-full rounded-full bg-pen transition-[width] duration-500"
                style={{ width: `${progress * 100}%` }}
              />
            </div>
            <span className="whitespace-nowrap text-sm text-ink-muted">
              {state.activitiesCompleted} of {state.activityLimit} done
            </span>
          </div>
          {practice && (
            <Button
              variant="secondary"
              size="sm"
              className="ml-auto"
              loading={end.isPending}
              onClick={() => end.mutate()}
            >
              End practice
            </Button>
          )}
          {left != null && (
            <div
              className={cx(
                'ml-auto flex items-center gap-1.5 rounded-md px-2.5 py-1 font-bold tabular-nums',
                lowTime ? 'bg-low-soft text-low' : 'text-ink-soft',
              )}
              role="timer"
              aria-label={`Time left ${formatClock(left)}`}
            >
              <Clock className="h-4 w-4" aria-hidden /> {formatClock(left)}
            </div>
          )}
        </div>
      </header>

      <main className="mx-auto grid w-full max-w-[1280px] flex-1 grid-cols-[minmax(0,1fr)] gap-6 px-4 py-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <section
          className="graph-paper rounded-panel border border-rule p-5 sm:p-8"
          aria-label="Current activity"
        >
          {!act ? (
            <PageLoader label="Choosing your next activity" />
          ) : (
            <>
              <div className="mb-5 flex flex-wrap items-center gap-2">
                <span
                  className={cx(
                    'rounded px-2 py-0.5 text-sm font-bold',
                    act.kind === 'prerequisite_review'
                      ? 'bg-mid-soft text-[#8A5D0F]'
                      : act.kind === 'challenge'
                        ? 'bg-pen-light text-pen-dark'
                        : 'bg-sheet text-ink-soft',
                  )}
                >
                  {KIND_LABEL[act.kind]}
                </span>
                <span className="text-sm text-ink-muted">{act.skillName}</span>
              </div>

              <div className="rounded-panel bg-sheet/90 p-5 sm:p-7">
                <QuestionView
                  key={act.question.id}
                  question={act.question}
                  value={answer}
                  onChange={setAnswer}
                  disabled={!!feedback || submit.isPending}
                  reveal={
                    feedback
                      ? { correct: feedback.correct, correctAnswer: feedback.correctAnswer }
                      : undefined
                  }
                  numberLabel={`Activity ${act.position}`}
                  autoFocus
                />
              </div>

              {submit.error && (
                <Notice tone="low" className="mt-4">
                  {errorMessage(submit.error)}
                </Notice>
              )}
              {next.error && (
                <Notice tone="low" className="mt-4">
                  {errorMessage(next.error)}
                </Notice>
              )}

              {feedback && (
                <div
                  role="status"
                  className={cx(
                    'mt-5 rounded-panel border-l-4 bg-sheet p-5',
                    feedback.correct ? 'border-high' : 'border-low',
                  )}
                >
                  <div
                    className={cx(
                      'flex items-center gap-2 font-display text-lg font-bold',
                      feedback.correct ? 'text-high' : 'text-low',
                    )}
                  >
                    {feedback.correct ? (
                      <CheckCircle2 className="h-5 w-5" />
                    ) : (
                      <XCircle className="h-5 w-5" />
                    )}
                    {feedback.correct
                      ? 'Correct'
                      : `Not quite. The answer is ${feedback.correctAnswer}.`}
                  </div>
                  {feedback.explanation && (
                    <p className="mt-2 flex gap-2 text-ink-soft">
                      <Lightbulb className="mt-1 h-4 w-4 shrink-0 text-mid" aria-hidden />
                      {feedback.explanation}
                    </p>
                  )}
                  {!feedback.correct &&
                    (wrongRun >= 2 ? (
                      <div className="mt-3 flex flex-wrap items-center gap-3 rounded-md bg-pen-light px-3 py-2 text-sm">
                        <span>That's {wrongRun} in a row. A worked example often helps.</span>
                        <button
                          className="font-bold text-pen hover:underline"
                          onClick={() => setTab('tutor')}
                        >
                          Open the tutor
                        </button>
                      </div>
                    ) : (
                      <button
                        className="mt-3 text-sm font-bold text-pen hover:underline"
                        onClick={() => setTab('tutor')}
                      >
                        Ask the tutor why
                      </button>
                    ))}
                </div>
              )}

              <div className="mt-6 flex flex-wrap items-center gap-3">
                {!feedback ? (
                  <Button
                    size="lg"
                    disabled={!canSubmit}
                    loading={submit.isPending}
                    onClick={() => submit.mutate()}
                  >
                    Check answer
                  </Button>
                ) : (
                  <Button
                    size="lg"
                    loading={next.isPending}
                    onClick={() => next.mutate()}
                    icon={feedback.sessionComplete ? <Flag className="h-4 w-4" /> : undefined}
                  >
                    {feedback.sessionComplete ? 'Finish session' : 'Next activity'}
                  </Button>
                )}
                <span className="hidden text-sm text-ink-muted sm:inline">or press Enter</span>
              </div>
            </>
          )}
        </section>

        <aside className="flex flex-col gap-4" aria-label="Help and status">
          <CameraWidget
            required={state.mode === 'study'}
            consented={!!settings?.webcamConsented}
            status={cam.status}
            videoRef={cam.videoRef}
            last={cam.last}
            error={cam.error}
            intervalSec={settings?.inferenceIntervalSec ?? 10}
            onStart={cam.start}
            onPause={cam.pause}
          />
          <div className="panel flex flex-1 flex-col p-4">
            <Tabs
              className="mb-4"
              value={tab}
              onChange={setTab}
              tabs={[
                { value: 'tutor', label: 'Tutor' },
                ...(settings?.showMastery
                  ? [{ value: 'skills' as const, label: 'My skills' }]
                  : []),
              ]}
            />
            {tab === 'tutor' || !settings?.showMastery ? (
              <TutorPanel
                sessionId={state.sessionId}
                questionId={act?.question.id}
                enabled={!!settings?.tutorEnabled}
                answered={!!feedback && !feedback.correct}
              />
            ) : (
              <SkillsTab state={state} highlight={act?.skillId} />
            )}
          </div>
        </aside>
      </main>
    </div>
  );
}

function SkillsTab({ state, highlight }: { state: SessionState; highlight?: string }) {
  const tree = useQuery({
    queryKey: ['content-tree'],
    queryFn: contentService.tree,
    staleTime: Infinity,
  });
  const topicId = tree.data?.skills.find((s) => s.id === highlight)?.topicId;
  const topic = tree.data?.topics.find((t) => t.id === topicId);
  const inTopic = new Set(tree.data?.skills.filter((s) => s.topicId === topicId).map((s) => s.id));
  if (state.dktStatus === 'model_unavailable')
    return (
      <Notice tone="marker">
        Skill estimates are unavailable right now. Your answers are still recorded.
      </Notice>
    );
  if (!state.mastery)
    return <p className="text-sm text-ink-muted">Answer a question to see your first estimate.</p>;
  return (
    <div>
      <p className="mb-4 text-sm text-ink-muted">
        How likely you are to answer the next question on each skill
        {topic ? ` in ${topic.title.toLowerCase()}` : ''} correctly, estimated from your answers.
      </p>
      <MasteryTrace
        estimates={
          inTopic.size
            ? state.mastery.estimates.filter((e) => inTopic.has(e.skillId))
            : state.mastery.estimates
        }
        lowBelow={state.settings.masteryLowBelow}
        highAbove={state.settings.masteryHighAbove}
        highlightSkillId={highlight}
        untried={
          state.mastery.attemptedSkillIds
            ? new Set(
                state.mastery.estimates
                  .map((e) => e.skillId)
                  .filter((id) => !state.mastery!.attemptedSkillIds!.includes(id)),
              )
            : undefined
        }
        height={180}
      />
      <div className="mt-4">
        <MasteryLegend
          showUntried={!!state.mastery.attemptedSkillIds}
          lowBelow={state.settings.masteryLowBelow}
          highAbove={state.settings.masteryHighAbove}
        />
      </div>
      <p className="mt-3 text-xs text-ink-muted">Model {state.mastery.modelVersion}</p>
    </div>
  );
}
