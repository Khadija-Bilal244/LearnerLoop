import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, FlaskConical, Play, Shuffle } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useContentTree, useOverview } from '@/hooks/useLearn';
import { enrollmentKey } from '@/hooks/useEnrollment';
import { studyService } from '@/services/study';
import { Button, ErrorState, Field, Input, Notice, PageLoader, Panel, Stat } from '@/components/ui';
import { SkillMap } from '@/components/learning/SkillMap';
import { MasteryLegend } from '@/components/learning/MasteryTrace';
import { useToast } from '@/context/ToastContext';
import { ApiError, errorMessage } from '@/lib/api';
import { formatRelative } from '@/lib/format';
import { fmt } from '@/lib/stats';
import type { Enrollment } from '@/types';

export function practiceUrl(scope?: { topicId?: string; skillId?: string }) {
  if (scope?.skillId) return `/learn/practice?skill=${scope.skillId}`;
  if (scope?.topicId) return `/learn/practice?topic=${scope.topicId}`;
  return '/learn/practice';
}

function JoinStudy() {
  const qc = useQueryClient();
  const toast = useToast();
  const [code, setCode] = useState('');
  const join = useMutation({
    mutationFn: () => studyService.joinStudy(code),
    onSuccess: (e) => {
      qc.setQueryData(enrollmentKey, e);
      toast(`You've joined “${e.studyTitle}”.`);
    },
  });
  const err =
    join.error instanceof ApiError
      ? (join.error.fields?.inviteCode ?? join.error.message)
      : join.error
        ? errorMessage(join.error)
        : undefined;
  return (
    <Panel
      title="Taking part in a study?"
      description="If your teacher gave you a study code, enter it here."
    >
      <form
        className="flex flex-wrap items-start gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (code.trim()) join.mutate();
        }}
      >
        <Field label="Study code" error={err} className="min-w-[200px] flex-1">
          {(p) => (
            <Input
              {...p}
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="e.g. LOOP-2026"
              autoComplete="off"
            />
          )}
        </Field>
        <Button
          type="submit"
          variant="secondary"
          className="mt-[30px]"
          loading={join.isPending}
          disabled={!code.trim()}
        >
          Join study
        </Button>
      </form>
    </Panel>
  );
}

export default function LearnHomePage({ pastEnrollment }: { pastEnrollment: Enrollment | null }) {
  const { user } = useAuth();
  const nav = useNavigate();
  const ov = useOverview();
  const tree = useContentTree();

  if (ov.isLoading || tree.isLoading) return <PageLoader />;
  if (ov.error || !ov.data)
    return <ErrorState message={errorMessage(ov.error)} onRetry={() => ov.refetch()} />;
  if (tree.error || !tree.data)
    return <ErrorState message={errorMessage(tree.error)} onRetry={() => tree.refetch()} />;
  const o = ov.data;
  const practiced = new Set(o.practicedSkillIds);
  const accuracy = o.totals.answered ? (o.totals.correct / o.totals.answered) * 100 : null;
  const first = o.totals.answered === 0;

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-ink-muted">Hello {user?.name.split(' ')[0]}</p>
          <h1 className="text-[28px] font-extrabold sm:text-[32px]">
            {first ? 'Where would you like to start?' : 'Keep going'}
          </h1>
        </div>
        <Button
          variant="secondary"
          icon={<Shuffle className="h-4 w-4" />}
          onClick={() => nav('/learn/practice')}
        >
          Mixed practice
        </Button>
      </div>

      {pastEnrollment?.stage === 'complete' && (
        <Notice tone="high" icon={<FlaskConical className="h-4 w-4 text-high" />}>
          You finished “{pastEnrollment.studyTitle}”. Thank you. Every topic is open for practice
          again.
        </Notice>
      )}

      <section className="graph-paper grid grid-cols-[minmax(0,1fr)] gap-6 rounded-panel border border-rule p-6 sm:p-8 lg:grid-cols-[minmax(0,1fr)_auto]">
        {o.activeSessionId ? (
          <div>
            <h2 className="text-2xl font-extrabold">Pick up where you left off</h2>
            <p className="mt-2 max-w-xl text-ink-soft">You have a practice session in progress.</p>
            <Button
              size="lg"
              className="mt-5"
              icon={<Play className="h-4 w-4" />}
              onClick={() => nav(practiceUrl(o.activeSessionScope))}
            >
              Continue practice
            </Button>
          </div>
        ) : o.recommendation ? (
          <div>
            <div className="text-sm font-bold text-pen">Suggested next</div>
            <h2 className="mt-1 text-2xl font-extrabold">{o.recommendation.skillName}</h2>
            <p className="mt-2 max-w-xl text-ink-soft">{o.recommendation.reason}</p>
            <div className="mt-5 flex flex-wrap gap-2">
              <Button
                size="lg"
                icon={<Play className="h-4 w-4" />}
                onClick={() => nav(`/learn/practice?skill=${o.recommendation!.skillId}`)}
              >
                Practise this skill
              </Button>
              <Link
                to={`/learn/topics/${o.recommendation.topicId}`}
                className="inline-flex h-12 items-center gap-1.5 rounded-md px-4 font-bold text-ink-soft hover:bg-ink/5"
              >
                See the topic <ArrowRight className="h-4 w-4" aria-hidden />
              </Link>
            </div>
          </div>
        ) : (
          <div>
            <h2 className="text-2xl font-extrabold">Everything open to you is looking secure</h2>
            <p className="mt-2 text-ink-soft">Try mixed practice to keep it that way.</p>
          </div>
        )}
        {!first && (
          <div className="grid grid-cols-3 gap-6 self-end rounded-panel bg-sheet/90 p-4 lg:grid-cols-1 lg:gap-4">
            <Stat label="Answers" value={o.totals.answered} />
            <Stat label="Correct" value={fmt(accuracy, 0, '%')} />
            <Stat label="Sessions" value={o.totals.sessions} />
          </div>
        )}
      </section>

      <section>
        <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-xl font-bold">Your skill map</h2>
            <p className="text-sm text-ink-muted">
              Each bar is one skill, filled to how likely you are to get the next question right.
            </p>
          </div>
          <MasteryLegend showUntried />
        </div>
        <SkillMap
          topics={o.topics}
          skills={tree.data.skills}
          estimates={o.mastery?.estimates ?? null}
          practiced={practiced}
        />
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Panel
          title="Recent practice"
          actions={
            o.recentSessions.length > 0 && (
              <Link to="/learn/progress" className="text-sm font-bold text-pen hover:underline">
                All progress
              </Link>
            )
          }
          bodyClassName="p-0"
        >
          {o.recentSessions.length === 0 ? (
            <p className="p-5 text-ink-muted">Your practice sessions will show up here.</p>
          ) : (
            <ul className="divide-y divide-rule">
              {o.recentSessions.map((s) => (
                <li key={s.sessionId} className="flex items-center justify-between gap-3 px-5 py-3">
                  <div className="min-w-0">
                    <div className="truncate font-bold">{s.scopeLabel}</div>
                    <div className="text-sm text-ink-muted">{formatRelative(s.endedAt)}</div>
                  </div>
                  <div className="shrink-0 text-right text-sm tabular-nums">
                    <b>{s.correct}</b>/{s.answered} correct
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        {pastEnrollment == null && <JoinStudy />}
      </div>
    </div>
  );
}
