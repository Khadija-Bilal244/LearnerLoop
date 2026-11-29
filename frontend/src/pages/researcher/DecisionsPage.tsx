import { useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { researchService } from '@/services/research';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Input,
  PageHeader,
  PageLoader,
  Panel,
} from '@/components/ui';
import { errorMessage } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { BAND_LABEL } from '@/lib/metrics';

const RULES: Record<string, string> = {
  R0_recent_error_step_down: 'Step down after error',
  R1_prereq_review: 'Prerequisite review',
  R2_easier_item: 'Easier item',
  R3_continue_practice: 'Continue practice',
  R4_increase_difficulty: 'Increase difficulty',
};
const BAND_TONE = { low: 'low', medium: 'mid', high: 'high' } as const;

export default function DecisionsPage() {
  const [params, setParams] = useSearchParams();
  const participant = params.get('participant') ?? '';
  const q = useQuery({
    queryKey: ['research', 'decisions', participant],
    queryFn: () => researchService.decisions(participant || undefined),
  });
  const ruleCounts = useMemo(() => {
    const c: Record<string, number> = {};
    (q.data ?? []).forEach((d) => (c[d.rule] = (c[d.rule] ?? 0) + 1));
    return Object.keys(RULES).map((r) => ({ rule: RULES[r], n: c[r] ?? 0 }));
  }, [q.data]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Adaptive decisions"
        description="Every activity the adaptive engine chose, with the mastery estimate, rule and configuration version behind it. Fixed-sequence sessions don't appear here."
      />
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const v = new FormData(e.currentTarget).get('p') as string;
          setParams(v ? { participant: v.trim() } : {});
        }}
      >
        <div>
          <label htmlFor="pfilter" className="label">
            Participant
          </label>
          <Input
            id="pfilter"
            name="p"
            defaultValue={participant}
            placeholder="e.g. P-2002"
            className="w-48"
          />
        </div>
        <Button type="submit" variant="secondary">
          Filter
        </Button>
        {participant && (
          <Button type="button" variant="ghost" onClick={() => setParams({})}>
            Clear
          </Button>
        )}
      </form>

      {q.isLoading ? (
        <PageLoader />
      ) : q.error ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />
      ) : !q.data?.length ? (
        <EmptyState
          title="No decisions recorded"
          body={
            participant
              ? 'This participant may be in the fixed-sequence condition.'
              : 'Decisions appear once adaptive sessions start.'
          }
        />
      ) : (
        <>
          <Panel title="Rules fired" description={`${q.data.length} decisions`}>
            <div className="h-48">
              <ResponsiveContainer>
                <BarChart data={ruleCounts} layout="vertical" margin={{ left: 40, right: 24 }}>
                  <CartesianGrid stroke="#E6ECF1" horizontal={false} />
                  <XAxis
                    type="number"
                    allowDecimals={false}
                    tick={{ fontSize: 12, fill: '#64708A' }}
                  />
                  <YAxis
                    type="category"
                    dataKey="rule"
                    width={120}
                    tick={{ fontSize: 12, fill: '#3A4660' }}
                  />
                  <Tooltip
                    cursor={{ fill: 'rgba(22,33,58,.04)' }}
                    formatter={(v: number) => [v, 'Decisions']}
                  />
                  <Bar
                    dataKey="n"
                    fill="#3347B0"
                    radius={[0, 4, 4, 0]}
                    maxBarSize={22}
                    isAnimationActive={false}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Panel>
          <Panel bodyClassName="p-0 overflow-x-auto">
            <table className="table-base">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Participant</th>
                  <th>Skill</th>
                  <th className="text-right">Estimate</th>
                  <th>Band</th>
                  <th>Rule</th>
                  <th>Reason</th>
                  <th>Config</th>
                </tr>
              </thead>
              <tbody>
                {q.data.map((d) => (
                  <tr key={d.id}>
                    <td className="whitespace-nowrap">{formatDateTime(d.at)}</td>
                    <td className="font-bold">{d.participantId}</td>
                    <td>{d.skillName}</td>
                    <td className="text-right tabular-nums">{d.probability.toFixed(2)}</td>
                    <td>
                      <Badge tone={BAND_TONE[d.masteryBand]}>{BAND_LABEL[d.masteryBand]}</Badge>
                    </td>
                    <td className="whitespace-nowrap">{RULES[d.rule] ?? d.rule}</td>
                    <td className="min-w-[260px] text-ink-soft">{d.reason}</td>
                    <td className="whitespace-nowrap text-ink-muted">{d.configVersion}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>
        </>
      )}
    </div>
  );
}
