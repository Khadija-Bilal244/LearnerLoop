import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { adminService } from '@/services/admin';
import { ErrorState, PageHeader, PageLoader, Panel, Tabs } from '@/components/ui';
import { AuditTable } from '@/pages/researcher/AuditPage';
import { errorMessage } from '@/lib/api';
import type { AuditEntry } from '@/types';

export default function LogsPage() {
  const [level, setLevel] = useState<'all' | AuditEntry['level']>('all');
  const q = useQuery({
    queryKey: ['admin', 'logs', level],
    queryFn: () => adminService.logs(level === 'all' ? undefined : level),
  });
  return (
    <div className="space-y-6">
      <PageHeader
        title="System logs"
        description="Operational events and errors from the platform services."
      />
      <Panel bodyClassName="p-0">
        <Tabs
          className="px-4 pt-2"
          value={level}
          onChange={setLevel}
          tabs={[
            { value: 'all', label: 'All' },
            { value: 'error', label: 'Errors' },
            { value: 'warn', label: 'Warnings' },
            { value: 'info', label: 'Info' },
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
