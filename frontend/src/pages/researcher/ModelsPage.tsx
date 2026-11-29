import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Terminal } from 'lucide-react';
import { researchService } from '@/services/research';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { Badge, Button, ErrorState, Notice, PageHeader, PageLoader, Panel } from '@/components/ui';
import { errorMessage } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import type { ModelCard } from '@/types';

const STATUS_TONE = {
  active: 'high',
  staged: 'pen',
  retired: 'neutral',
  unavailable: 'low',
} as const;

function ConfusionMatrix({ labels, m }: { labels: string[]; m: number[][] }) {
  const rowSums = m.map((r) => r.reduce((a, b) => a + b, 0));
  return (
    <div className="overflow-x-auto">
      <table
        className="text-sm"
        aria-label="Confusion matrix, rows are true labels, columns are predictions, cells show row percentage"
      >
        <thead>
          <tr>
            <th className="p-1.5 text-left text-xs font-normal text-ink-muted">
              True ↓ / Predicted →
            </th>
            {labels.map((l) => (
              <th key={l} className="p-1.5 text-xs font-bold text-ink-muted">
                {l}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {m.map((row, i) => (
            <tr key={i}>
              <th className="whitespace-nowrap p-1.5 text-left text-xs font-bold text-ink-muted">
                {labels[i]}
              </th>
              {row.map((v, j) => {
                const p = rowSums[i] ? v / rowSums[i] : 0;
                return (
                  <td
                    key={j}
                    className="h-12 w-16 rounded border-2 border-sheet text-center tabular-nums"
                    style={{
                      background: `rgba(51,71,176,${0.06 + p * 0.85})`,
                      color: p > 0.45 ? '#fff' : '#16213A',
                    }}
                    title={`${v} of ${rowSums[i]}`}
                  >
                    <div className="font-bold">{(p * 100).toFixed(0)}%</div>
                    <div className="text-[10px] opacity-80">{v}</div>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-1 text-xs text-ink-muted">
        Cells show the share of each true class; diagonal is correct.
      </p>
    </div>
  );
}

function ModelCardView({ m, canManage }: { m: ModelCard; canManage: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const set = useMutation({
    mutationFn: (status: ModelCard['status']) => researchService.setModelStatus(m.id, status),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['models'] });
      toast('Model status updated.');
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const metricsEmpty = Object.values(m.metrics).every((v) => !v);
  return (
    <Panel
      title={
        <span className="flex flex-wrap items-center gap-2">
          {m.name} <span className="font-sans text-sm font-normal text-ink-muted">{m.version}</span>
        </span>
      }
      description={m.dataset}
      actions={
        <>
          {m.isDemo && <Badge tone="marker">Demo</Badge>}
          <Badge tone={STATUS_TONE[m.status]}>
            {m.status[0].toUpperCase() + m.status.slice(1)}
          </Badge>
        </>
      }
    >
      <div className="space-y-5">
        <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
          <div>
            <dt className="inline text-ink-muted">Split: </dt>
            <dd className="inline">{m.split}</dd>
          </div>
          {m.evaluationN != null && (
            <div>
              <dt className="inline text-ink-muted">Test n: </dt>
              <dd className="inline">{m.evaluationN.toLocaleString()}</dd>
            </div>
          )}
          {m.trainedAt && (
            <div>
              <dt className="inline text-ink-muted">Trained: </dt>
              <dd className="inline">{formatDateTime(m.trainedAt)}</dd>
            </div>
          )}
        </dl>

        {metricsEmpty ? (
          <Notice tone="marker">No held-out evaluation is registered for this version.</Notice>
        ) : (
          <div className="flex flex-wrap gap-x-10 gap-y-3">
            {Object.entries(m.metrics).map(([k, v]) => (
              <div key={k}>
                <div className="text-sm text-ink-muted">{k}</div>
                <div className="font-display text-2xl font-extrabold">{v.toFixed(3)}</div>
              </div>
            ))}
          </div>
        )}

        {m.perClass && (
          <div className="overflow-x-auto">
            <table className="table-base">
              <thead>
                <tr>
                  <th>Class</th>
                  <th className="text-right">Precision</th>
                  <th className="text-right">Recall</th>
                  <th className="text-right">F1</th>
                  <th className="text-right">Support</th>
                </tr>
              </thead>
              <tbody>
                {m.perClass.map((c) => (
                  <tr key={c.label}>
                    <td className="font-bold">{c.label}</td>
                    <td className="text-right tabular-nums">{c.precision.toFixed(2)}</td>
                    <td className="text-right tabular-nums">{c.recall.toFixed(2)}</td>
                    <td className="text-right tabular-nums">{c.f1.toFixed(2)}</td>
                    <td className="text-right tabular-nums">{c.support}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {m.confusionMatrix && m.classLabels && (
          <ConfusionMatrix labels={m.classLabels} m={m.confusionMatrix} />
        )}

        {m.classMapping && (
          <p className="text-sm text-ink-soft">
            Output mapping:{' '}
            {Object.entries(m.classMapping)
              .map(([k, v]) => `${k} → ${v}`)
              .join(', ')}
          </p>
        )}

        <div>
          <h3 className="mb-1.5 text-sm font-bold">Limitations</h3>
          <ul className="list-disc space-y-1 pl-5 text-sm text-ink-soft">
            {m.limitations.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        </div>

        {m.trainCommand && (
          <div className="flex items-start gap-2 rounded-md bg-ink px-3 py-2.5 font-mono text-[13px] text-white">
            <Terminal className="mt-0.5 h-4 w-4 shrink-0 text-marker" aria-hidden />
            <code className="break-all">{m.trainCommand}</code>
          </div>
        )}

        {canManage && (
          <div className="flex flex-wrap gap-2 border-t border-rule pt-4">
            {(['active', 'staged', 'retired'] as const)
              .filter((s) => s !== m.status)
              .map((s) => (
                <Button
                  key={s}
                  size="sm"
                  variant="secondary"
                  loading={set.isPending && set.variables === s}
                  onClick={() => set.mutate(s)}
                >
                  Mark {s}
                </Button>
              ))}
          </div>
        )}
      </div>
    </Panel>
  );
}

export default function ModelsPage() {
  const { user } = useAuth();
  const q = useQuery({ queryKey: ['models'], queryFn: researchService.models });
  if (q.isLoading) return <PageLoader />;
  if (q.error) return <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />;
  const dkt = q.data!.filter((m) => m.kind === 'dkt');
  const eng = q.data!.filter((m) => m.kind === 'engagement');
  return (
    <div className="space-y-8">
      <PageHeader
        title={user?.role === 'admin' ? 'Model registry' : 'Models'}
        description="Held-out evaluation for each registered model version. Model accuracy measures the model, not whether the adaptive condition worked."
      />
      <section className="space-y-4">
        <h2 className="text-xl font-bold">Knowledge tracing (DKT)</h2>
        {dkt.map((m) => (
          <ModelCardView key={m.id} m={m} canManage={user?.role === 'admin'} />
        ))}
      </section>
      <section className="space-y-4">
        <h2 className="text-xl font-bold">Engagement (DAiSEE)</h2>
        {eng.map((m) => (
          <ModelCardView key={m.id} m={m} canManage={user?.role === 'admin'} />
        ))}
      </section>
    </div>
  );
}
