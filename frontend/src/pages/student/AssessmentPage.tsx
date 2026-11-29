import { useEffect, useMemo, useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Clock, Send } from 'lucide-react';
import { studyService } from '@/services/study';
import { enrollmentKey, useEnrollment } from '@/hooks/useEnrollment';
import { useCountdown } from '@/hooks/useCountdown';
import { Button, ErrorState, Modal, Notice, PageLoader } from '@/components/ui';
import { QuestionView } from '@/components/learning/QuestionView';
import { Logo } from '@/components/layout/Logo';
import { DemoBanner } from '@/components/layout/DemoBanner';
import { errorMessage } from '@/lib/api';
import { cx, formatClock } from '@/lib/format';
import type { AssessmentKind } from '@/types';

function useStored<T>(key: string, initial: T) {
  const [v, setV] = useState<T>(() => {
    try {
      const raw = sessionStorage.getItem(key);
      return raw ? (JSON.parse(raw) as T) : initial;
    } catch {
      return initial;
    }
  });
  useEffect(() => {
    try {
      sessionStorage.setItem(key, JSON.stringify(v));
    } catch {
      /* storage unavailable */
    }
  }, [key, v]);
  return [v, setV] as const;
}

export default function AssessmentPage() {
  const kind = useParams().kind as AssessmentKind;
  const enrollment = useEnrollment();
  const [done, setDone] = useState(false);
  if (kind !== 'pretest' && kind !== 'posttest') return <Navigate to="/learn" replace />;
  if (enrollment.isLoading) return <PageLoader />;
  if (enrollment.error)
    return (
      <ErrorState message={errorMessage(enrollment.error)} onRetry={() => enrollment.refetch()} />
    );
  if (!enrollment.data) return <Navigate to="/learn" replace />;
  if (enrollment.data.stage !== kind && !done) return <Navigate to="/learn" replace />;
  return (
    <AssessmentRunner
      key={kind}
      kind={kind}
      pid={enrollment.data.participantId}
      done={done}
      onDone={() => setDone(true)}
    />
  );
}

function AssessmentRunner({
  kind,
  pid,
  done,
  onDone,
}: {
  kind: AssessmentKind;
  pid: string;
  done: boolean;
  onDone: () => void;
}) {
  const qc = useQueryClient();
  const nav = useNavigate();
  const assessment = useQuery({
    queryKey: ['assessment', kind],
    queryFn: () => studyService.assessment(kind),
    enabled: !done,
    staleTime: Infinity,
  });
  const [answers, setAnswers] = useStored<Record<string, { answer: string; at: string }>>(
    `ll-${pid}-${kind}-answers`,
    {},
  );
  const [startedAt] = useStored<string>(`ll-${pid}-${kind}-start`, new Date().toISOString());
  const [index, setIndex] = useState(0);
  const [confirming, setConfirming] = useState(false);
  const left = useCountdown(startedAt, assessment.data?.timeLimitSec);

  const submit = useMutation({
    mutationFn: () =>
      studyService.submitAssessment(
        kind,
        Object.entries(answers).map(([questionId, a]) => ({
          questionId,
          answer: a.answer,
          answeredAt: a.at,
        })),
      ),
    onSuccess: (e) => {
      // Mark done before the stage changes, so the wrapper shows the confirmation instead of redirecting.
      onDone();
      setConfirming(false);
      sessionStorage.removeItem(`ll-${pid}-${kind}-answers`);
      sessionStorage.removeItem(`ll-${pid}-${kind}-start`);
      qc.setQueryData(enrollmentKey, e);
    },
  });

  // Auto-submit when time runs out
  useEffect(() => {
    if (left === 0 && !submit.isPending && !done && assessment.data) submit.mutate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [left]);

  // Warn before leaving mid-test
  useEffect(() => {
    if (done) return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [done]);

  const questions = useMemo(() => assessment.data?.questions ?? [], [assessment.data]);
  const unanswered = questions.filter((q) => !answers[q.id]?.answer).length;

  const title = kind === 'pretest' ? 'Pre-test' : 'Post-test';

  if (done) {
    return (
      <div className="graph-paper flex min-h-screen items-center justify-center px-4">
        <div className="panel max-w-md p-8 text-center shadow-lift">
          <h1 className="text-2xl font-extrabold">{title} submitted</h1>
          <p className="mt-2 text-ink-soft">
            {kind === 'pretest'
              ? 'Thanks. Your practice session is ready whenever you are.'
              : "Thanks. That's the final step of the study."}
          </p>
          <div className="mt-6 flex justify-center gap-2">
            {kind === 'pretest' ? (
              <Button size="lg" onClick={() => nav('/learn/session')}>
                Start practice session
              </Button>
            ) : (
              <Button size="lg" onClick={() => nav('/learn')}>
                Back to my study
              </Button>
            )}
          </div>
        </div>
      </div>
    );
  }

  const q = questions[index];
  const lowTime = left != null && left < 120;

  return (
    <div className="flex min-h-screen flex-col bg-paper">
      <DemoBanner />
      <header className="sticky top-0 z-20 border-b border-rule bg-sheet">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <Link to="/learn" aria-label="Back to my study">
              <Logo compact />
            </Link>
            <span className="font-display text-lg font-bold">{title}</span>
          </div>
          {left != null && (
            <div
              className={cx(
                'flex items-center gap-1.5 rounded-md px-2.5 py-1 font-bold tabular-nums',
                lowTime ? 'bg-low-soft text-low' : 'text-ink-soft',
              )}
              role="timer"
              aria-live={lowTime ? 'polite' : 'off'}
              aria-label={`Time left ${formatClock(left)}`}
            >
              <Clock className="h-4 w-4" aria-hidden /> {formatClock(left)}
            </div>
          )}
        </div>
      </header>

      <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-8">
        {assessment.isLoading && <PageLoader label="Loading questions" />}
        {assessment.error && (
          <ErrorState
            message={errorMessage(assessment.error)}
            onRetry={() => assessment.refetch()}
          />
        )}
        {assessment.data && q && (
          <>
            {index === 0 && <Notice className="mb-6">{assessment.data.instructions}</Notice>}
            <nav aria-label="Questions" className="mb-6 flex flex-wrap gap-1.5">
              {questions.map((qq, i) => (
                <button
                  key={qq.id}
                  onClick={() => setIndex(i)}
                  aria-current={i === index ? 'true' : undefined}
                  aria-label={`Question ${i + 1}${answers[qq.id]?.answer ? ', answered' : ''}`}
                  className={cx(
                    'h-9 w-9 rounded-md border font-bold',
                    i === index
                      ? 'border-pen bg-pen text-white'
                      : answers[qq.id]?.answer
                        ? 'border-high/40 bg-high-soft text-high'
                        : 'border-rule bg-sheet text-ink-muted',
                  )}
                >
                  {i + 1}
                </button>
              ))}
            </nav>

            <section className="panel p-6 sm:p-8">
              <QuestionView
                key={q.id}
                question={q}
                numberLabel={`Question ${index + 1} of ${questions.length}`}
                value={answers[q.id]?.answer ?? ''}
                onChange={(v) =>
                  setAnswers((a) => ({ ...a, [q.id]: { answer: v, at: new Date().toISOString() } }))
                }
                autoFocus
              />
            </section>

            <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
              <Button
                variant="secondary"
                icon={<ChevronLeft className="h-4 w-4" />}
                disabled={index === 0}
                onClick={() => setIndex((i) => i - 1)}
              >
                Previous
              </Button>
              {index < questions.length - 1 ? (
                <Button onClick={() => setIndex((i) => i + 1)}>
                  Next question <ChevronRight className="h-4 w-4" />
                </Button>
              ) : (
                <Button
                  variant="marker"
                  icon={<Send className="h-4 w-4" />}
                  onClick={() => setConfirming(true)}
                >
                  Review and submit
                </Button>
              )}
            </div>
          </>
        )}
      </main>

      <Modal
        open={confirming}
        onClose={() => setConfirming(false)}
        title={`Submit ${title.toLowerCase()}?`}
        description="You can't change answers after submitting."
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirming(false)}>
              Keep working
            </Button>
            <Button loading={submit.isPending} onClick={() => submit.mutate()}>
              Submit answers
            </Button>
          </>
        }
      >
        {unanswered > 0 ? (
          <Notice tone="marker">
            {unanswered} {unanswered === 1 ? 'question is' : 'questions are'} unanswered. Unanswered
            questions count as incorrect.
          </Notice>
        ) : (
          <p>All {questions.length} questions answered.</p>
        )}
        {submit.error && (
          <Notice tone="low" className="mt-3">
            {errorMessage(submit.error)}
          </Notice>
        )}
      </Modal>
    </div>
  );
}
