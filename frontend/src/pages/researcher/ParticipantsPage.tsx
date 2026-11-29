import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Camera, CameraOff, Search } from 'lucide-react';
import { summaryKey, useResearchSummary } from '@/hooks/useResearch';
import { researchService } from '@/services/research';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Field,
  Input,
  Modal,
  Notice,
  PageHeader,
  PageLoader,
  Panel,
  Select,
  Textarea,
} from '@/components/ui';
import { ConditionBadge } from '@/components/research/ConditionBadge';
import { StageBadge } from '@/components/research/StageBadge';
import { useToast } from '@/context/ToastContext';
import { errorMessage } from '@/lib/api';
import { CONDITION_LABEL, STAGE_LABEL } from '@/lib/format';
import { learningGain } from '@/lib/metrics';
import { fmt } from '@/lib/stats';
import type { Condition, ParticipantRow, StudyStage } from '@/types';

const reassignSchema = z.object({
  to: z.enum(['adaptive', 'non_adaptive']),
  reason: z
    .string()
    .trim()
    .min(10, 'Give a reason of at least 10 characters. It is recorded in the audit log.'),
});
type ReassignForm = z.infer<typeof reassignSchema>;

function ReassignModal({
  row,
  locked,
  onClose,
}: {
  row: ParticipantRow;
  locked: boolean;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const { register, handleSubmit, formState } = useForm<ReassignForm>({
    resolver: zodResolver(reassignSchema),
    defaultValues: { to: row.condition === 'adaptive' ? 'non_adaptive' : 'adaptive', reason: '' },
  });
  const m = useMutation({
    mutationFn: (v: ReassignForm) =>
      researchService.changeCondition({
        participantId: row.participantId,
        from: row.condition,
        ...v,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: summaryKey });
      toast(`${row.participantId} reassigned. Logged in the audit trail.`);
      onClose();
    },
  });
  const hasOutcomes = row.posttestPct != null || row.stage === 'learning';
  return (
    <Modal
      open
      onClose={onClose}
      title={`Change condition for ${row.participantId}`}
      description={`Currently: ${row.condition ? CONDITION_LABEL[row.condition] : 'unassigned'}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={m.isPending} onClick={handleSubmit((v) => m.mutate(v))}>
            Change condition
          </Button>
        </>
      }
    >
      <form className="space-y-4" onSubmit={handleSubmit((v) => m.mutate(v))}>
        {(locked || hasOutcomes) && (
          <Notice tone="marker">
            {hasOutcomes
              ? 'This participant already has session or outcome data. Reassigning now is a protocol deviation and their data may need to be excluded.'
              : 'The protocol is locked. This change will be logged as a deviation.'}
          </Notice>
        )}
        <Field label="New condition">
          {(p) => (
            <Select {...p} {...register('to')}>
              <option value="adaptive">{CONDITION_LABEL.adaptive}</option>
              <option value="non_adaptive">{CONDITION_LABEL.non_adaptive}</option>
            </Select>
          )}
        </Field>
        <Field
          label="Reason"
          error={formState.errors.reason?.message}
          hint="Visible to anyone who can read the audit log."
        >
          {(p) => <Textarea {...p} {...register('reason')} />}
        </Field>
        {m.error && <Notice tone="low">{errorMessage(m.error)}</Notice>}
      </form>
    </Modal>
  );
}

export default function ParticipantsPage() {
  const q = useResearchSummary();
  const [search, setSearch] = useState('');
  const [cond, setCond] = useState<'' | Condition>('');
  const [stage, setStage] = useState<'' | StudyStage>('');
  const [flagged, setFlagged] = useState(false);
  const [editing, setEditing] = useState<ParticipantRow | null>(null);

  const rows = useMemo(
    () =>
      (q.data?.participants ?? []).filter(
        (r) =>
          (!search || r.participantId.toLowerCase().includes(search.toLowerCase())) &&
          (!cond || r.condition === cond) &&
          (!stage || r.stage === stage) &&
          (!flagged || r.flags.length > 0),
      ),
    [q.data, search, cond, stage, flagged],
  );

  if (q.isLoading) return <PageLoader />;
  if (q.error || !q.data)
    return <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Participants"
        description="Pseudonymous records only. Condition changes require a reason and are written to the audit log."
      />
      <Panel bodyClassName="p-0">
        <div className="flex flex-wrap items-end gap-3 border-b border-rule p-4">
          <div className="relative min-w-[200px] flex-1">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
              aria-hidden
            />
            <Input
              aria-label="Search participant ID"
              placeholder="Search participant ID"
              className="pl-9"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <Select
            aria-label="Condition"
            className="w-auto"
            value={cond}
            onChange={(e) => setCond(e.target.value as Condition | '')}
          >
            <option value="">All conditions</option>
            <option value="adaptive">{CONDITION_LABEL.adaptive}</option>
            <option value="non_adaptive">{CONDITION_LABEL.non_adaptive}</option>
          </Select>
          <Select
            aria-label="Stage"
            className="w-auto"
            value={stage}
            onChange={(e) => setStage(e.target.value as StudyStage | '')}
          >
            <option value="">All stages</option>
            {Object.entries(STAGE_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </Select>
          <label className="flex h-10 items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="h-4 w-4 accent-pen"
              checked={flagged}
              onChange={(e) => setFlagged(e.target.checked)}
            />
            Flagged only
          </label>
        </div>
        {rows.length === 0 ? (
          <div className="p-5">
            <EmptyState title="No participants match" body="Clear a filter to see more." />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="table-base">
              <thead>
                <tr>
                  <th>Participant</th>
                  <th>Condition</th>
                  <th>Stage</th>
                  <th className="text-right">Pre</th>
                  <th className="text-right">Post</th>
                  <th className="text-right">Gain</th>
                  <th>Webcam</th>
                  <th className="text-right">High eng.</th>
                  <th>Flags</th>
                  <th>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const gain = learningGain(r.pretestPct, r.posttestPct);
                  return (
                    <tr key={r.participantId}>
                      <td className="font-bold">{r.participantId}</td>
                      <td>
                        <ConditionBadge condition={r.condition} />
                      </td>
                      <td>
                        <StageBadge stage={r.stage} />
                      </td>
                      <td className="text-right tabular-nums">{fmt(r.pretestPct, 0, '%')}</td>
                      <td className="text-right tabular-nums">{fmt(r.posttestPct, 0, '%')}</td>
                      <td className="text-right tabular-nums font-bold">
                        {gain == null ? '—' : `${gain >= 0 ? '+' : ''}${fmt(gain, 0)}`}
                      </td>
                      <td>
                        {r.consentWebcam ? (
                          <span
                            className="inline-flex items-center gap-1 text-ink-soft"
                            title={`${r.validWindows} valid of ${r.totalWindows} windows`}
                          >
                            <Camera className="h-4 w-4 text-high" aria-label="consented" />{' '}
                            {r.validWindows}/{r.totalWindows}
                          </span>
                        ) : (
                          <CameraOff className="h-4 w-4 text-ink-muted" aria-label="declined" />
                        )}
                      </td>
                      <td className="text-right tabular-nums">
                        {fmt(r.highEngagementPct, 0, '%')}
                      </td>
                      <td>
                        <div className="flex flex-wrap gap-1">
                          {r.flags.map((f) => (
                            <Badge key={f} tone={f.startsWith('Live') ? 'marker' : 'mid'}>
                              {f}
                            </Badge>
                          ))}
                        </div>
                      </td>
                      <td className="whitespace-nowrap text-right">
                        <Link
                          to={`/research/decisions?participant=${r.participantId}`}
                          className="mr-3 text-sm font-bold text-pen hover:underline"
                        >
                          Decisions
                        </Link>
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={r.stage === 'withdrawn'}
                          onClick={() => setEditing(r)}
                        >
                          Reassign
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <div className="border-t border-rule px-4 py-3 text-sm text-ink-muted">
          Showing {rows.length} of {q.data.participants.length}
        </div>
      </Panel>
      {editing && (
        <ReassignModal
          row={editing}
          locked={!!q.data.protocol.lockedAt}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}
