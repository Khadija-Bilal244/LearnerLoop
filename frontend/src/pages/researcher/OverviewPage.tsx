import { useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ErrorBar,
  Legend,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from 'recharts';
import { Lock, LockOpen } from 'lucide-react';
import { useResearchSummary, summaryKey } from '@/hooks/useResearch';
import { useContentTree } from '@/hooks/useLearn';
import { researchService } from '@/services/research';
import {
  Badge,
  Button,
  ErrorState,
  Modal,
  Notice,
  PageHeader,
  PageLoader,
  Panel,
  Stat,
} from '@/components/ui';
import { CONDITION_COLOR } from '@/components/research/ConditionBadge';
import { useToast } from '@/context/ToastContext';
import { errorMessage } from '@/lib/api';
import { CONDITION_LABEL, formatDateTime } from '@/lib/format';
import { learningGain, normalizedGain } from '@/lib/metrics';
import {
  describe,
  fmt,
  fmtP,
  pearson,
  welchTTest,
  type Describe,
  type WelchResult,
} from '@/lib/stats';
import type { Condition, ParticipantRow } from '@/types';

const CONDS: Condition[] = ['adaptive', 'non_adaptive'];
const axisTick = { fontSize: 12, fill: '#64708A' };

function GroupBar({
  data,
  unit,
  label,
}: {
  data: { condition: Condition; d: Describe }[];
  unit: string;
  label: string;
}) {
  const rows = data.map((r) => ({
    name: CONDITION_LABEL[r.condition],
    condition: r.condition,
    mean: r.d.mean == null ? 0 : +r.d.mean.toFixed(2),
    sd: r.d.sd ?? 0,
    n: r.d.n,
    labelText: r.d.mean == null ? 'no data' : `${fmt(r.d.mean, 1)}${unit} (n=${r.d.n})`,
  }));
  return (
    <div className="h-72" role="img" aria-label={`${label} by condition`}>
      <ResponsiveContainer>
        <BarChart
          data={rows}
          margin={{ top: 12, right: 12, left: -8, bottom: 0 }}
          barCategoryGap="30%"
        >
          <CartesianGrid stroke="#E6ECF1" vertical={false} />
          <XAxis
            dataKey="name"
            interval={0}
            height={44}
            axisLine={{ stroke: '#DCE3EA' }}
            tickLine={false}
            tick={({
              x,
              y,
              payload,
              index,
            }: {
              x: number;
              y: number;
              payload: { value: string };
              index: number;
            }) => (
              <g transform={`translate(${x},${y + 14})`}>
                <text textAnchor="middle" fontSize={12} fill="#64708A">
                  {payload.value}
                </text>
                <text textAnchor="middle" y={17} fontSize={13} fontWeight={700} fill="#16213A">
                  {rows[index]?.labelText}
                </text>
              </g>
            )}
          />
          <YAxis tick={axisTick} axisLine={false} tickLine={false} unit={unit} />
          <Tooltip
            contentStyle={{ borderRadius: 6, border: '1px solid #DCE3EA', fontSize: 13 }}
            cursor={{ fill: 'rgba(22,33,58,.04)' }}
            formatter={(v: number, _n, p) => [
              `${v}${unit} (SD ${fmt(p.payload.sd, 1)}, n=${p.payload.n})`,
              'Mean',
            ]}
          />
          <Bar dataKey="mean" radius={[4, 4, 0, 0]} maxBarSize={88} isAnimationActive={false}>
            {rows.map((r) => (
              <Cell key={r.condition} fill={CONDITION_COLOR[r.condition]} />
            ))}
            <ErrorBar dataKey="sd" width={10} stroke="#16213A" strokeWidth={1.5} />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

function TestLine({ t, unit }: { t: WelchResult | null; unit: string }) {
  if (!t)
    return (
      <p className="text-sm text-ink-muted">
        Needs at least two complete participants per condition.
      </p>
    );
  return (
    <p className="text-sm text-ink-soft">
      Difference (adaptive − fixed){' '}
      <b>
        {t.meanDiff >= 0 ? '+' : ''}
        {fmt(t.meanDiff, 1)}
        {unit}
      </b>
      ; Welch t({fmt(t.df, 1)}) = {fmt(t.t, 2)}, {fmtP(t.p)}; Cohen's d = {fmt(t.d, 2)}.
    </p>
  );
}

export default function OverviewPage() {
  const q = useResearchSummary();
  const qc = useQueryClient();
  const toast = useToast();
  const [locking, setLocking] = useState(false);
  const lock = useMutation({
    mutationFn: researchService.lockProtocol,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: summaryKey });
      setLocking(false);
      toast('Protocol locked. Thresholds and primary metrics are now frozen.');
    },
  });

  const a = useMemo(() => {
    const rows = q.data?.participants ?? [];
    const complete = rows.filter(
      (r) => r.stage === 'complete' && r.pretestPct != null && r.posttestPct != null && r.condition,
    );
    const by = (c: Condition) => complete.filter((r) => r.condition === c);
    const gains = (rs: ParticipantRow[]) =>
      rs.map((r) => learningGain(r.pretestPct, r.posttestPct));
    const ngains = (rs: ParticipantRow[]) =>
      rs.map((r) => normalizedGain(r.pretestPct, r.posttestPct));
    const eng = (rs: ParticipantRow[]) => rs.map((r) => r.highEngagementPct);
    const scatter = complete
      .filter((r) => r.highEngagementPct != null)
      .map((r) => ({
        x: +r.highEngagementPct!.toFixed(1),
        y: learningGain(r.pretestPct, r.posttestPct)!,
        condition: r.condition!,
        id: r.participantId,
      }));
    return {
      rows,
      complete,
      gain: CONDS.map((c) => ({ condition: c, d: describe(gains(by(c))) })),
      ngain: CONDS.map((c) => ({
        condition: c,
        d: describe(ngains(by(c))),
        undef: by(c).filter((r) => r.pretestPct === 100).length,
      })),
      eng: CONDS.map((c) => ({
        condition: c,
        d: describe(eng(by(c))),
        missing: by(c).filter((r) => r.highEngagementPct == null).length,
      })),
      gainTest: welchTTest(gains(by('adaptive')), gains(by('non_adaptive'))),
      engTest: welchTTest(eng(by('adaptive')), eng(by('non_adaptive'))),
      scatter,
      corr: pearson(
        scatter.map((s) => s.x),
        scatter.map((s) => s.y),
      ),
    };
  }, [q.data]);

  if (q.isLoading) return <PageLoader />;
  if (q.error || !q.data)
    return <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />;
  const { protocol } = q.data;
  const count = (f: (r: ParticipantRow) => boolean) => a.rows.filter(f).length;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Results overview"
        description="Live monitoring of the adaptive vs fixed-sequence comparison. Figures use study-tagged data from participants who completed both tests."
        actions={
          protocol.lockedAt ? (
            <Badge tone="high" className="px-3 py-1.5 text-sm">
              <Lock className="h-3.5 w-3.5" /> Protocol {protocol.version} locked{' '}
              {formatDateTime(protocol.lockedAt)}
            </Badge>
          ) : (
            <Button
              variant="marker"
              icon={<LockOpen className="h-4 w-4" />}
              onClick={() => setLocking(true)}
            >
              Lock protocol
            </Button>
          )
        }
      />

      <StudyBar />

      {!protocol.lockedAt && (
        <Notice tone="marker">
          The protocol isn't locked. Lock it before collecting research data so thresholds, the
          engagement model and primary metrics are fixed. Any change after locking is logged as a
          deviation.
        </Notice>
      )}

      <div className="panel grid grid-cols-2 gap-6 p-5 md:grid-cols-5">
        <Stat label="Enrolled" value={a.rows.length} />
        <Stat label="Completed" value={a.complete.length} tone="pen" />
        <Stat
          label="In progress"
          value={count((r) => !['complete', 'withdrawn'].includes(r.stage))}
        />
        <Stat
          label="Withdrawn"
          value={count((r) => r.stage === 'withdrawn')}
          tone={count((r) => r.stage === 'withdrawn') ? 'low' : undefined}
        />
        <Stat
          label="Valid-window rate"
          value={fmt(
            (a.rows.reduce((s, r) => s + r.validWindows, 0) /
              Math.max(1, a.rows.reduce((s, r) => s + r.totalWindows, 0))) *
              100,
            0,
            '%',
          )}
        />
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        <Panel
          title="RQ1: Learning gain"
          description="Post-test minus pre-test, percentage points. Bars show mean, whiskers ±1 SD."
        >
          <GroupBar data={a.gain} unit=" pp" label="Learning gain" />
          <div className="mt-3 space-y-1.5">
            <TestLine t={a.gainTest} unit=" pp" />
            <p className="text-sm text-ink-muted">
              Normalised gain (secondary):{' '}
              {a.ngain
                .map(
                  (g) =>
                    `${CONDITION_LABEL[g.condition]} ${fmt(g.d.mean, 2)}${g.undef ? ` (${g.undef} undefined, pre-test 100%)` : ''}`,
                )
                .join('; ')}
            </p>
          </div>
        </Panel>

        <Panel
          title="RQ2: Webcam-estimated engagement"
          description={`Share of valid windows classified ${protocol.highEngagementLevels.join(' or ').replace(/_/g, ' ')}. Mean ±1 SD.`}
        >
          <GroupBar data={a.eng} unit="%" label="High-engagement window proportion" />
          <div className="mt-3 space-y-1.5">
            <TestLine t={a.engTest} unit=" pts" />
            <p className="text-sm text-ink-muted">
              Missing (no valid windows, not scored as zero):{' '}
              {a.eng.map((g) => `${CONDITION_LABEL[g.condition]} ${g.missing}`).join('; ')}
            </p>
          </div>
        </Panel>
      </div>

      <Panel
        title="RQ3 (exploratory): Engagement and learning gain"
        description="Each point is one completed participant with engagement data."
        actions={
          a.corr && (
            <span className="text-sm text-ink-soft">
              Pearson r = {fmt(a.corr.r, 2)}, {fmtP(a.corr.p)}, n = {a.corr.n}
            </span>
          )
        }
      >
        <div className="h-80" role="img" aria-label="Scatter of engagement against learning gain">
          <ResponsiveContainer>
            <ScatterChart margin={{ top: 8, right: 16, left: -4, bottom: 16 }}>
              <CartesianGrid stroke="#E6ECF1" />
              <XAxis
                type="number"
                dataKey="x"
                name="High-engagement windows"
                unit="%"
                domain={[0, 100]}
                tick={axisTick}
                label={{
                  value: 'High-engagement windows (%)',
                  position: 'insideBottom',
                  offset: -10,
                  fontSize: 12,
                  fill: '#64708A',
                }}
              />
              <YAxis type="number" dataKey="y" name="Learning gain" unit=" pp" tick={axisTick} />
              <ZAxis range={[70, 70]} />
              <Tooltip
                cursor={{ strokeDasharray: '3 3' }}
                content={({ payload }) => {
                  const p = payload?.[0]?.payload as (typeof a.scatter)[number] | undefined;
                  if (!p) return null;
                  return (
                    <div className="rounded-md border border-rule bg-sheet px-3 py-2 text-sm shadow-lift">
                      <div className="font-bold">{p.id}</div>
                      <div className="text-ink-muted">{CONDITION_LABEL[p.condition]}</div>
                      <div>
                        Engagement {p.x}%, gain {fmt(p.y, 1)} pp
                      </div>
                    </div>
                  );
                }}
              />
              <Legend
                verticalAlign="top"
                height={30}
                iconSize={10}
                wrapperStyle={{ fontSize: 13 }}
              />
              {CONDS.map((c) => (
                <Scatter
                  key={c}
                  name={CONDITION_LABEL[c]}
                  data={a.scatter.filter((s) => s.condition === c)}
                  fill={CONDITION_COLOR[c]}
                  shape={c === 'adaptive' ? 'circle' : 'triangle'}
                  legendType={c === 'adaptive' ? 'circle' : 'triangle'}
                  stroke="#fff"
                  strokeWidth={1.5}
                  isAnimationActive={false}
                />
              ))}
            </ScatterChart>
          </ResponsiveContainer>
        </div>
      </Panel>

      <Panel title="Data completeness by condition" bodyClassName="p-0 overflow-x-auto">
        <table className="table-base">
          <thead>
            <tr>
              <th>Condition</th>
              <th>Assigned</th>
              <th>Completed</th>
              <th>Withdrawn</th>
              <th>No valid windows</th>
              <th>Valid-window rate</th>
            </tr>
          </thead>
          <tbody>
            {CONDS.map((c) => {
              const rs = a.rows.filter((r) => r.condition === c);
              const tw = rs.reduce((s, r) => s + r.totalWindows, 0);
              const vw = rs.reduce((s, r) => s + r.validWindows, 0);
              return (
                <tr key={c}>
                  <td className="font-bold">
                    <span
                      className="mr-2 inline-block h-2.5 w-2.5 rounded-sm"
                      style={{ background: CONDITION_COLOR[c] }}
                    />
                    {CONDITION_LABEL[c]}
                  </td>
                  <td>{rs.length}</td>
                  <td>{rs.filter((r) => r.stage === 'complete').length}</td>
                  <td>{rs.filter((r) => r.stage === 'withdrawn').length}</td>
                  <td>{rs.filter((r) => r.stage !== 'withdrawn' && r.validWindows === 0).length}</td>
                  <td>{tw ? fmt((vw / tw) * 100, 1, '%') : '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Panel>

      <p className="text-sm text-ink-muted">
        These figures are for monitoring and can change as data arrives. Confirmatory results come
        from the pre-registered analysis pipeline. Engagement model accuracy (see Models) is a
        separate question from whether engagement differs by condition.
      </p>

      <Modal
        open={locking}
        onClose={() => setLocking(false)}
        title="Lock the study protocol?"
        description="This freezes mastery thresholds, the engagement model version, scoring rules and primary metrics."
        footer={
          <>
            <Button variant="secondary" onClick={() => setLocking(false)}>
              Cancel
            </Button>
            <Button
              loading={lock.isPending}
              icon={<Lock className="h-4 w-4" />}
              onClick={() => lock.mutate()}
            >
              Lock protocol
            </Button>
          </>
        }
      >
        <ul className="list-disc space-y-1 pl-5 text-sm text-ink-soft">
          <li>Primary outcomes: {protocol.primaryOutcomes.join('; ')}</li>
          <li>Assignment: {protocol.assignment.replace('_', ' ')}</li>
          <li>Engagement confidence threshold: {protocol.confidenceThreshold}</li>
        </ul>
        <p className="mt-3 text-sm">
          Later changes are still possible but are recorded as protocol deviations in the audit log.
        </p>
        {lock.error && (
          <Notice tone="low" className="mt-3">
            {errorMessage(lock.error)}
          </Notice>
        )}
      </Modal>
    </div>
  );
}

function StudyBar() {
  const q = useResearchSummary();
  const tree = useContentTree();
  const qc = useQueryClient();
  const toast = useToast();
  const toggle = useMutation({
    mutationFn: (open: boolean) => researchService.updateStudy({ enrollmentOpen: open }),
    onSuccess: (p) => {
      qc.invalidateQueries({ queryKey: summaryKey });
      toast(
        p.enrollmentOpen
          ? 'Enrolment opened.'
          : 'Enrolment closed. Existing participants can still finish.',
      );
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const p = q.data?.protocol;
  if (!p) return null;
  const topics = p.topicIds.map((id) => tree.data?.topics.find((t) => t.id === id)?.title ?? id);
  return (
    <section className="panel flex flex-wrap items-center gap-x-8 gap-y-3 p-5">
      <div className="min-w-0 flex-1">
        <div className="text-sm text-ink-muted">Study</div>
        <div className="font-bold">{p.title}</div>
        <div className="mt-0.5 text-sm text-ink-soft">Topics: {topics.join(', ')}</div>
      </div>
      <div>
        <div className="text-sm text-ink-muted">Invite code</div>
        <code className="font-bold">{p.inviteCode}</code>
      </div>
      <div className="flex items-center gap-3">
        <Badge tone={p.enrollmentOpen ? 'high' : 'neutral'}>
          {p.enrollmentOpen ? 'Enrolment open' : 'Enrolment closed'}
        </Badge>
        <Button
          size="sm"
          variant="secondary"
          loading={toggle.isPending}
          onClick={() => toggle.mutate(!p.enrollmentOpen)}
        >
          {p.enrollmentOpen ? 'Close enrolment' : 'Open enrolment'}
        </Button>
      </div>
    </section>
  );
}
