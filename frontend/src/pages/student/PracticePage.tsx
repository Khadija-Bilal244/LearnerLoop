import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Flag, Minus } from 'lucide-react';
import { learnService } from '@/services/learn';
import { Workspace } from '@/components/learning/Workspace';
import { DemoBanner } from '@/components/layout/DemoBanner';
import { Button, ErrorState, Notice, PageLoader, Stat } from '@/components/ui';
import { errorMessage } from '@/lib/api';
import { BAND_LABEL, masteryBand } from '@/lib/metrics';
import { cx } from '@/lib/format';
import { fmt } from '@/lib/stats';

/** Normal-mode practice: open-ended, always adaptive, scoped to a topic, a skill, or mixed. */
export default function PracticePage() {
  const [params] = useSearchParams();
  const topicId = params.get('topic') ?? undefined;
  const skillId = params.get('skill') ?? undefined;
  // A fresh nonce in history state remounts the workspace for "Practise again".
  const nonce = (useLocation().state as { n?: number } | null)?.n ?? 0;
  const key = `${topicId ?? ''}|${skillId ?? ''}|${nonce}`;
  return (
    <Workspace
      key={key}
      start={() => learnService.startPractice({ topicId, skillId })}
      renderComplete={(s) => (
        <PracticeSummary
          sessionId={s.sessionId}
          again={`/learn/practice${params.toString() ? `?${params}` : ''}`}
        />
      )}
    />
  );
}

function PracticeSummary({ sessionId, again }: { sessionId: string; again: string }) {
  const nav = useNavigate();
  const q = useQuery({
    queryKey: ['session-summary', sessionId],
    queryFn: () => learnService.summary(sessionId),
  });
  return (
    <div className="graph-paper flex min-h-screen flex-col">
      <DemoBanner />
      <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-10">
        {q.isLoading ? (
          <PageLoader label="Adding up your session" />
        ) : q.error || !q.data ? (
          <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />
        ) : (
          <div className="panel p-6 shadow-lift sm:p-8">
            <Flag className="h-7 w-7 text-pen" aria-hidden />
            <h1 className="mt-2 text-2xl font-extrabold">Session done: {q.data.scopeLabel}</h1>
            {q.data.answered === 0 ? (
              <p className="mt-2 text-ink-soft">You ended before answering anything. No problem.</p>
            ) : (
              <>
                <div className="mt-6 grid grid-cols-3 gap-6">
                  <Stat label="Answered" value={q.data.answered} />
                  <Stat label="Correct" value={q.data.correct} tone="high" />
                  <Stat
                    label="Accuracy"
                    value={fmt((q.data.correct / q.data.answered) * 100, 0, '%')}
                  />
                </div>

                <h2 className="mt-8 text-lg font-bold">How your skills moved</h2>
                <ul className="mt-3 divide-y divide-rule rounded-md border border-rule">
                  {q.data.skills.map((sk) => {
                    const diff = sk.before == null ? null : sk.after - sk.before;
                    const up = diff != null && diff > 0.005;
                    const down = diff != null && diff < -0.005;
                    return (
                      <li
                        key={sk.skillId}
                        className="flex items-center justify-between gap-3 px-4 py-3"
                      >
                        <div className="min-w-0">
                          <div className="truncate font-bold">{sk.skillName}</div>
                          <div className="text-sm text-ink-muted">
                            Now {BAND_LABEL[masteryBand(sk.after)].toLowerCase()}
                          </div>
                        </div>
                        <div
                          className={cx(
                            'flex shrink-0 items-center gap-1 text-sm font-bold tabular-nums',
                            up ? 'text-high' : down ? 'text-low' : 'text-ink-muted',
                          )}
                        >
                          {up ? (
                            <ArrowUp className="h-4 w-4" aria-label="up" />
                          ) : down ? (
                            <ArrowDown className="h-4 w-4" aria-label="down" />
                          ) : (
                            <Minus className="h-4 w-4" aria-label="no change" />
                          )}
                          {sk.before != null && `${Math.round(sk.before * 100)}% → `}
                          {Math.round(sk.after * 100)}%
                        </div>
                      </li>
                    );
                  })}
                </ul>
                <p className="mt-2 text-xs text-ink-muted">
                  Estimates can dip after a wrong answer; they settle as you practise more.
                </p>

                {q.data.engagement && (
                  <Notice className="mt-6">
                    Webcam: {q.data.engagement.validWindows} of {q.data.engagement.totalWindows}{' '}
                    checks were usable; {fmt(q.data.engagement.highEngagementPct, 0, '%')} looked
                    highly engaged. This is an estimate of visible cues only.
                  </Notice>
                )}
              </>
            )}
            <div className="mt-8 flex flex-wrap gap-2">
              <Button
                size="lg"
                onClick={() => nav(again, { replace: true, state: { n: Date.now() } })}
              >
                Practise again
              </Button>
              <Link
                to="/learn"
                className="inline-flex h-12 items-center rounded-md px-5 font-bold text-ink-soft hover:bg-ink/5"
              >
                Back to home
              </Link>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
