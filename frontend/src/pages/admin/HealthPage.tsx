import { useQuery } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { adminService } from '@/services/admin';
import { Button, ErrorState, PageHeader, PageLoader } from '@/components/ui';
import { errorMessage } from '@/lib/api';
import { cx, formatRelative } from '@/lib/format';

const DOT = { up: 'bg-high', degraded: 'bg-mid', down: 'bg-low' } as const;
const LABEL = { up: 'Operational', degraded: 'Degraded', down: 'Down' } as const;

export default function HealthPage() {
  const q = useQuery({
    queryKey: ['admin', 'health'],
    queryFn: adminService.health,
    refetchInterval: 20_000,
  });
  return (
    <div className="space-y-6">
      <PageHeader
        title="Service health"
        description="API, database and the separate ML services. Checks every 20 seconds."
        actions={
          <Button
            variant="secondary"
            icon={<RefreshCw className={cx('h-4 w-4', q.isFetching && 'animate-spin')} />}
            onClick={() => q.refetch()}
          >
            Check now
          </Button>
        }
      />
      {q.isLoading ? (
        <PageLoader />
      ) : q.error ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />
      ) : (
        <ul className="panel divide-y divide-rule">
          {q.data!.map((s) => (
            <li key={s.name} className="flex flex-wrap items-start gap-x-6 gap-y-1 px-5 py-4">
              <div className="flex min-w-[240px] flex-1 items-start gap-3">
                <span
                  className={cx('mt-1.5 h-3 w-3 shrink-0 rounded-full', DOT[s.status])}
                  aria-hidden
                />
                <div>
                  <div className="font-bold">{s.name}</div>
                  <div className="text-sm text-ink-muted">
                    {LABEL[s.status]}, version {s.version}
                  </div>
                  {s.detail && <div className="mt-1 text-sm text-ink-soft">{s.detail}</div>}
                </div>
              </div>
              <div className="text-right text-sm">
                <div className="font-bold tabular-nums">
                  {s.latencyMs == null ? '—' : `${Math.round(s.latencyMs)} ms`}
                </div>
                <div className="text-ink-muted">{formatRelative(s.checkedAt)}</div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
