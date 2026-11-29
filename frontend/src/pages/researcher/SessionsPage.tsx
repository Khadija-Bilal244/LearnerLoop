import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { researchService } from '@/services/research';
import {
  Badge,
  EmptyState,
  ErrorState,
  PageHeader,
  PageLoader,
  Panel,
  Tabs,
} from '@/components/ui';
import { ConditionBadge } from '@/components/research/ConditionBadge';
import { errorMessage } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import type { ExperimentSession } from '@/types';

const WEBCAM_TONE = {
  active: 'high',
  declined: 'neutral',
  unavailable: 'neutral',
  interrupted: 'mid',
} as const;
const STATUS_TONE = { active: 'mid', completed: 'high', abandoned: 'low' } as const;

export default function SessionsPage() {
  const q = useQuery({
    queryKey: ['research', 'sessions'],
    queryFn: researchService.sessions,
    refetchInterval: 30_000,
  });
  const [tab, setTab] = useState<'all' | ExperimentSession['status']>('all');
  const rows = useMemo(
    () => (q.data ?? []).filter((s) => tab === 'all' || s.status === tab),
    [q.data, tab],
  );
  if (q.isLoading) return <PageLoader />;
  if (q.error) return <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />;
  const n = (s: ExperimentSession['status']) => q.data!.filter((x) => x.status === s).length;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Sessions"
        description="Learning sessions across both conditions. Refreshes every 30 seconds."
      />
      <Panel bodyClassName="p-0">
        <Tabs
          className="px-4 pt-2"
          value={tab}
          onChange={setTab}
          tabs={[
            { value: 'all', label: `All (${q.data!.length})` },
            { value: 'active', label: `Active (${n('active')})` },
            { value: 'completed', label: `Completed (${n('completed')})` },
            { value: 'abandoned', label: `Incomplete (${n('abandoned')})` },
          ]}
        />
        {rows.length === 0 ? (
          <div className="p-5">
            <EmptyState title="No sessions here" />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="table-base">
              <thead>
                <tr>
                  <th>Participant</th>
                  <th>Condition</th>
                  <th>Status</th>
                  <th>Started</th>
                  <th>Ended</th>
                  <th className="text-right">Activities</th>
                  <th>Webcam</th>
                  <th className="text-right">Tutor requests</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((s) => (
                  <tr key={s.sessionId}>
                    <td className="font-bold">{s.participantId}</td>
                    <td>
                      <ConditionBadge condition={s.condition} />
                    </td>
                    <td>
                      <Badge tone={STATUS_TONE[s.status]}>
                        {s.status === 'abandoned'
                          ? 'Incomplete'
                          : s.status[0].toUpperCase() + s.status.slice(1)}
                      </Badge>
                    </td>
                    <td className="whitespace-nowrap">{formatDateTime(s.startedAt)}</td>
                    <td className="whitespace-nowrap">{formatDateTime(s.endedAt)}</td>
                    <td className="text-right tabular-nums">
                      {s.activitiesCompleted}/{s.activityLimit}
                    </td>
                    <td>
                      <Badge tone={WEBCAM_TONE[s.webcam]}>
                        {s.webcam[0].toUpperCase() + s.webcam.slice(1)}
                      </Badge>
                    </td>
                    <td className="text-right tabular-nums">{s.tutorRequests}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      <p className="text-sm text-ink-muted">
        Tutor request counts are contextual only and are not used as an engagement measure.
      </p>
    </div>
  );
}
