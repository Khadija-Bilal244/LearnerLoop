import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { researchService } from '@/services/research';
import { useContentTree } from '@/hooks/useLearn';
import { Badge, ErrorState, Input, PageHeader, PageLoader, Panel, Stat } from '@/components/ui';
import { errorMessage } from '@/lib/api';
import { cx, formatRelative } from '@/lib/format';
import { BAND_LABEL, masteryBand } from '@/lib/metrics';
import { fmt } from '@/lib/stats';
import type { SkillInsight } from '@/types';

const CELL = {
  low: 'bg-low-soft text-low border-low/20',
  medium: 'bg-mid-soft text-[#8A5D0F] border-mid/20',
  high: 'bg-high-soft text-high border-high/20',
} as const;

function SkillCell({ s }: { s: SkillInsight }) {
  const band = s.meanMastery == null ? null : masteryBand(s.meanMastery);
  return (
    <div
      className={cx(
        'flex h-full flex-col justify-between rounded-md border p-2.5',
        band ? CELL[band] : 'border-rule bg-paper text-ink-muted',
      )}
      title={`${s.skillName}: mean estimate ${fmt(s.meanMastery != null ? s.meanMastery * 100 : null, 0, '%')}, ${s.learners} learners, ${fmt(s.lowShare != null ? s.lowShare * 100 : null, 0, '%')} low, accuracy ${fmt(s.accuracy != null ? s.accuracy * 100 : null, 0, '%')}`}
    >
      <div className="text-[13px] font-bold leading-tight text-ink">{s.skillName}</div>
      <div className="mt-2 flex items-baseline justify-between gap-2">
        <span className="font-display text-xl font-extrabold leading-none">
          {s.meanMastery == null ? '—' : `${Math.floor(s.meanMastery * 100)}%`}
        </span>
        <span className="whitespace-nowrap text-[11px] text-ink-muted">n = {s.learners}</span>
      </div>
    </div>
  );
}

export default function ClassInsightsPage() {
  const q = useQuery({ queryKey: ['class-insights'], queryFn: researchService.classInsights });
  const tree = useContentTree();
  const [search, setSearch] = useState('');
  const attention = useMemo(
    () =>
      (q.data?.skills ?? [])
        .filter((s) => s.learners >= 5 && s.lowShare != null)
        .sort((a, b) => b.lowShare! - a.lowShare!)
        .slice(0, 6),
    [q.data],
  );
  const learners = useMemo(
    () =>
      (q.data?.learnerRows ?? []).filter(
        (l) => !search || l.participantId.toLowerCase().includes(search.toLowerCase()),
      ),
    [q.data, search],
  );

  if (q.isLoading || tree.isLoading) return <PageLoader />;
  if (q.error || !q.data)
    return <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />;
  const d = q.data;
  const topics = [...(tree.data?.topics ?? [])].sort((a, b) => a.order - b.order);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Class insights"
        description="Built from everyday practice across all six topics. Study sessions are kept out of these figures."
      />

      <div className="panel grid grid-cols-2 gap-6 p-5 md:grid-cols-4">
        <Stat label="Learners" value={d.learners} />
        <Stat label="Active this week" value={d.activeThisWeek} tone="pen" />
        <Stat label="Answers this week" value={d.answersThisWeek.toLocaleString()} />
        <Stat
          label="Skills needing attention"
          value={attention.filter((s) => s.lowShare! >= 0.4).length}
          tone={attention.some((s) => s.lowShare! >= 0.4) ? 'low' : undefined}
          sub="40%+ of learners low"
        />
      </div>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        <Panel
          title="Class skill map"
          description="Mean estimate per skill across learners who've practised it."
        >
          <div className="space-y-5">
            {topics.map((t, i) => {
              const skills = d.skills.filter((s) => s.topicId === t.id);
              return (
                <section key={t.id} aria-label={t.title}>
                  <h3 className="mb-2 text-sm font-bold">
                    <span className="text-ink-muted">Topic {i + 1}.</span> {t.title}
                  </h3>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 2xl:grid-cols-4">
                    {skills.map((s) => (
                      <SkillCell key={s.skillId} s={s} />
                    ))}
                  </div>
                </section>
              );
            })}
          </div>
          <div className="mt-5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-muted">
            {(['low', 'medium', 'high'] as const).map((b) => (
              <span key={b} className="inline-flex items-center gap-1.5">
                <span className={cx('h-3 w-3 rounded-sm border', CELL[b])} /> {BAND_LABEL[b]}
              </span>
            ))}
          </div>
        </Panel>

        <Panel title="Needs attention" description="Highest share of learners with a low estimate.">
          {attention.length === 0 ? (
            <p className="text-ink-muted">Not enough practice yet.</p>
          ) : (
            <ol className="space-y-4">
              {attention.map((s) => (
                <li key={s.skillId}>
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="font-bold">{s.skillName}</span>
                    <span className="shrink-0 text-sm tabular-nums text-low">
                      {Math.round(s.lowShare! * 100)}% low
                    </span>
                  </div>
                  <div
                    className="mt-1.5 h-2 overflow-hidden rounded-full bg-rule"
                    role="img"
                    aria-label={`${Math.round(s.lowShare! * 100)}% of learners low`}
                  >
                    <div
                      className="h-full rounded-full bg-low"
                      style={{ width: `${s.lowShare! * 100}%` }}
                    />
                  </div>
                  <div className="mt-1 text-xs text-ink-muted">
                    {s.learners} learners, {s.attempts} answers,{' '}
                    {fmt(s.accuracy != null ? s.accuracy * 100 : null, 0, '%')} correct
                  </div>
                </li>
              ))}
            </ol>
          )}
        </Panel>
      </div>

      <Panel
        title="Learners"
        description="Lowest average estimate first. Pseudonymous IDs only."
        actions={
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
              aria-hidden
            />
            <Input
              aria-label="Search learner ID"
              placeholder="Search ID"
              className="h-9 w-44 pl-9"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        }
        bodyClassName="p-0"
      >
        <div className="max-h-[520px] overflow-auto">
          <table className="table-base">
            <thead className="sticky top-0 bg-sheet">
              <tr>
                <th>Learner</th>
                <th className="text-right">Sessions</th>
                <th className="text-right">Answers</th>
                <th className="text-right">Correct</th>
                <th className="text-right">Avg estimate</th>
                <th>Weakest skills</th>
                <th>Last active</th>
              </tr>
            </thead>
            <tbody>
              {learners.map((l) => (
                <tr key={l.participantId}>
                  <td className="whitespace-nowrap font-bold">
                    {l.participantId}
                    {l.inStudy && (
                      <Badge tone="marker" className="ml-2">
                        In study
                      </Badge>
                    )}
                  </td>
                  <td className="text-right tabular-nums">{l.sessions}</td>
                  <td className="text-right tabular-nums">{l.answered}</td>
                  <td className="text-right tabular-nums">
                    {fmt(l.accuracy != null ? l.accuracy * 100 : null, 0, '%')}
                  </td>
                  <td className="text-right tabular-nums">
                    {l.meanMastery == null ? (
                      '—'
                    ) : (
                      <span
                        className={cx(
                          'font-bold',
                          { low: 'text-low', medium: 'text-[#8A5D0F]', high: 'text-high' }[
                            masteryBand(l.meanMastery)
                          ],
                        )}
                      >
                        {Math.floor(l.meanMastery * 100)}%
                      </span>
                    )}
                  </td>
                  <td className="min-w-[220px] text-ink-soft">{l.weakestSkills.join(', ')}</td>
                  <td className="whitespace-nowrap text-ink-muted">
                    {formatRelative(l.lastActiveAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}
