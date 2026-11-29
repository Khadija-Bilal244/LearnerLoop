import { useQuery } from '@tanstack/react-query';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { studyService } from '@/services/study';
import { useEnrollment } from '@/hooks/useEnrollment';
import { useContentTree, useOverview } from '@/hooks/useLearn';
import {
  Badge,
  EmptyState,
  ErrorState,
  Notice,
  PageHeader,
  PageLoader,
  Panel,
  Stat,
} from '@/components/ui';
import { SkillMap } from '@/components/learning/SkillMap';
import { MasteryLegend } from '@/components/learning/MasteryTrace';
import { errorMessage } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { fmt } from '@/lib/stats';
import { QUALITY_LABEL } from '@/lib/metrics';

export default function ProgressPage() {
  const enrollment = useEnrollment();
  const q = useQuery({ queryKey: ['progress'], queryFn: studyService.progress });
  const ov = useOverview();
  const tree = useContentTree();
  if (q.isLoading || enrollment.isLoading || ov.isLoading || tree.isLoading) return <PageLoader />;
  if (q.error || !q.data)
    return <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />;
  const p = q.data;
  const e = enrollment.data;
  const studyDone = e?.stage === 'complete';
  const accuracy = p.interactions.total
    ? (p.interactions.correct / p.interactions.total) * 100
    : null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Progress"
        description="Your skill estimates and practice history. These are for you, not grades."
      />

      <div className="panel grid grid-cols-2 gap-6 p-5 sm:grid-cols-4">
        <Stat label="Questions answered" value={p.interactions.total} />
        <Stat label="Answered correctly" value={fmt(accuracy, 0, '%')} />
        <Stat label="Sessions" value={p.sessions.length} />
        <Stat
          label="Skills secure"
          value={`${ov.data?.topics.reduce((a, t) => a + t.secureCount, 0) ?? 0}/${tree.data?.skills.length ?? 28}`}
          tone="pen"
        />
      </div>

      <Panel
        title="Skill map"
        description="Estimated chance of answering the next question on each skill correctly."
      >
        <div className="mb-4">
          <MasteryLegend showUntried />
        </div>
        {ov.data && tree.data ? (
          <SkillMap
            topics={ov.data.topics}
            skills={tree.data.skills}
            estimates={ov.data.mastery?.estimates ?? null}
            practiced={new Set(ov.data.practicedSkillIds)}
          />
        ) : (
          <EmptyState
            title="No estimates yet"
            body="Estimates appear once you've answered some questions."
          />
        )}
      </Panel>

      {p.masteryHistory.length > 1 && (
        <Panel
          title="Average estimate over time"
          description="Across all 28 skills, including ones not practised yet."
        >
          <div className="h-56">
            <ResponsiveContainer>
              <LineChart
                data={p.masteryHistory.map((h, i) => ({
                  n: i + 1,
                  at: h.at,
                  mean: +(h.mean * 100).toFixed(1),
                }))}
                margin={{ left: -12, right: 8, top: 8 }}
              >
                <CartesianGrid stroke="#E6ECF1" vertical={false} />
                <XAxis dataKey="n" tick={{ fontSize: 12, fill: '#64708A' }} tickLine={false} />
                <YAxis
                  domain={[0, 100]}
                  tick={{ fontSize: 12, fill: '#64708A' }}
                  unit="%"
                  tickLine={false}
                  axisLine={false}
                />
                <Tooltip
                  contentStyle={{ borderRadius: 6, border: '1px solid #DCE3EA', fontSize: 13 }}
                  formatter={(v: number) => [`${v}%`, 'Average estimate']}
                  labelFormatter={(_, pl) => (pl?.[0] ? formatDateTime(pl[0].payload.at) : '')}
                />
                <Line
                  type="monotone"
                  dataKey="mean"
                  stroke="#3347B0"
                  strokeWidth={2}
                  dot={false}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Panel>
      )}

      <Panel title="Sessions" bodyClassName="p-0">
        {p.sessions.length === 0 ? (
          <p className="p-5 text-ink-muted">Your sessions will appear here.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="table-base">
              <thead>
                <tr>
                  <th>When</th>
                  <th>What</th>
                  <th className="text-right">Correct</th>
                  <th>Skills practised</th>
                </tr>
              </thead>
              <tbody>
                {p.sessions.map((s) => (
                  <tr key={s.sessionId}>
                    <td className="whitespace-nowrap">{formatDateTime(s.endedAt)}</td>
                    <td>
                      <span className="font-bold">{s.scopeLabel}</span>
                      {s.mode === 'study' && (
                        <Badge tone="marker" className="ml-2">
                          Study
                        </Badge>
                      )}
                    </td>
                    <td className="whitespace-nowrap text-right tabular-nums">
                      {s.correct}/{s.answered}
                    </td>
                    <td className="min-w-[200px] text-ink-soft">
                      {s.skills.map((k) => k.skillName).join(', ')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {e && (
        <Panel title="Your study" description={e.studyTitle}>
          {!studyDone ? (
            <Notice>
              Your test scores and engagement summary appear here after you finish the study, so
              they can't influence how it goes.
            </Notice>
          ) : (
            <div className="space-y-5">
              <div className="grid grid-cols-2 gap-6 sm:grid-cols-4">
                <Stat label="Pre-test" value={fmt(p.pretest?.scorePct, 0, '%')} />
                <Stat label="Post-test" value={fmt(p.posttest?.scorePct, 0, '%')} tone="pen" />
                <Stat
                  label="Change"
                  value={
                    p.pretest && p.posttest
                      ? `${p.posttest.scorePct - p.pretest.scorePct >= 0 ? '+' : ''}${fmt(p.posttest.scorePct - p.pretest.scorePct, 0)}`
                      : '—'
                  }
                  sub="percentage points"
                />
                <Stat
                  label="High-engagement windows"
                  value={fmt(p.engagement?.highEngagementPct, 0, '%')}
                  sub={
                    p.engagement
                      ? `${p.engagement.validWindows} valid of ${p.engagement.totalWindows}`
                      : 'No webcam data'
                  }
                />
              </div>
              {p.engagement && (
                <p className="text-sm text-ink-muted">
                  Excluded windows:{' '}
                  {Object.entries(p.engagement.excluded)
                    .map(
                      ([k, v]) =>
                        `${QUALITY_LABEL[k as keyof typeof QUALITY_LABEL].toLowerCase()} ${v}`,
                    )
                    .join(', ')}
                  . Engagement estimates describe visible cues, not how you felt or how hard you
                  tried.
                </p>
              )}
            </div>
          )}
        </Panel>
      )}
    </div>
  );
}
