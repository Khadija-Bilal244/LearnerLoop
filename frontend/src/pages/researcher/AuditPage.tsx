import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Info, OctagonAlert } from 'lucide-react';
import { researchService } from '@/services/research';
import { EmptyState, ErrorState, PageHeader, PageLoader, Panel, Tabs } from '@/components/ui';
import { errorMessage } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import type { AuditEntry } from '@/types';

const LEVEL_ICON = {
  info: <Info className="h-4 w-4 text-ink-muted" aria-label="info" />,
  warn: <AlertTriangle className="h-4 w-4 text-mid" aria-label="warning" />,
  error: <OctagonAlert className="h-4 w-4 text-low" aria-label="error" />,
};

export function AuditTable({ entries }: { entries: AuditEntry[] }) {
  if (!entries.length)
    return (
      <div className="p-5">
        <EmptyState title="Nothing logged yet" />
      </div>
    );
  return (
    <div className="overflow-x-auto">
      <table className="table-base">
        <thead>
          <tr>
            <th>
              <span className="sr-only">Level</span>
            </th>
            <th>Time</th>
            <th>Actor</th>
            <th>Action</th>
            <th>Target</th>
            <th>Detail</th>
          </tr>
        </thead>
        <tbody>
          {entries.map((e) => (
            <tr key={e.id}>
              <td className="w-6">{LEVEL_ICON[e.level]}</td>
              <td className="whitespace-nowrap">{formatDateTime(e.at)}</td>
              <td className="whitespace-nowrap">
                {e.actor} <span className="text-ink-muted">({e.actorRole})</span>
              </td>
              <td className="whitespace-nowrap font-bold">{e.action}</td>
              <td>{e.target}</td>
              <td className="min-w-[220px] text-ink-soft">{e.detail ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function AuditPage() {
  const [cat, setCat] = useState<'all' | AuditEntry['category']>('all');
  const q = useQuery({
    queryKey: ['audit', cat],
    queryFn: () => researchService.audit(cat === 'all' ? undefined : cat),
  });
  return (
    <div className="space-y-6">
      <PageHeader
        title="Audit log"
        description="Append-only record of consent, assignment, content, configuration and export events."
      />
      <Panel bodyClassName="p-0">
        <Tabs
          className="px-4 pt-2"
          value={cat}
          onChange={setCat}
          tabs={[
            { value: 'all', label: 'All' },
            { value: 'experiment', label: 'Experiment' },
            { value: 'content', label: 'Content' },
            { value: 'config', label: 'Configuration' },
            { value: 'auth', label: 'Accounts' },
          ]}
        />
        {q.isLoading ? (
          <PageLoader />
        ) : q.error ? (
          <div className="p-5">
            <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />
          </div>
        ) : (
          <AuditTable entries={q.data!} />
        )}
      </Panel>
    </div>
  );
}
