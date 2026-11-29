import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Lock } from 'lucide-react';
import { adminService } from '@/services/admin';
import {
  Badge,
  Button,
  Checkbox,
  ErrorState,
  Field,
  Input,
  Modal,
  Notice,
  PageHeader,
  PageLoader,
  Panel,
  Textarea,
} from '@/components/ui';
import { useToast } from '@/context/ToastContext';
import { errorMessage } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { LEVEL_LABEL } from '@/lib/metrics';
import type { EngagementLevel, PlatformConfig } from '@/types';

const num = (min: number, max: number) =>
  z.coerce
    .number({ invalid_type_error: 'Enter a number.' })
    .min(min, `At least ${min}.`)
    .max(max, `At most ${max}.`);
const schema = z
  .object({
    mastery: z.object({ lowBelow: num(0.05, 0.95), highAbove: num(0.05, 0.99) }),
    session: z.object({ durationMin: num(5, 120), activityLimit: num(3, 100) }),
    engagement: z.object({
      inferenceIntervalSec: num(2, 120),
      framesPerWindow: num(1, 16),
      confidenceThreshold: num(0, 1),
      highLevels: z
        .array(z.enum(['very_low', 'low', 'high', 'very_high']))
        .min(1, 'Choose at least one level.'),
    }),
    tutor: z.object({ enabled: z.boolean(), requestsPerSession: num(0, 200) }),
    student: z.object({ showMastery: z.boolean() }),
    practice: z.object({ questionsPerSession: num(3, 50) }),
    engine: z.object({ recentErrorStepDown: z.boolean() }),
    content: z.object({ minItemsPerDifficulty: num(1, 50) }),
  })
  .refine((v) => v.mastery.lowBelow < v.mastery.highAbove, {
    path: ['mastery', 'highAbove'],
    message: 'Must be above the low threshold.',
  });
type Form = z.infer<typeof schema>;
const LEVELS: EngagementLevel[] = ['very_low', 'low', 'high', 'very_high'];

export default function ConfigPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['admin', 'config'], queryFn: adminService.config });
  const [pending, setPending] = useState<Form | null>(null);
  const [reason, setReason] = useState('');
  const { register, handleSubmit, reset, watch, setValue, formState } = useForm<Form>({
    resolver: zodResolver(schema),
  });
  useEffect(() => {
    if (q.data) reset(q.data);
  }, [q.data, reset]);

  const save = useMutation({
    mutationFn: ({ v, reason }: { v: Form; reason?: string }) =>
      adminService.saveConfig(
        {
          ...q.data!,
          ...v,
          engagement: { ...q.data!.engagement, ...v.engagement, retainRawVideo: false },
          tutor: { ...q.data!.tutor, ...v.tutor },
        } as PlatformConfig,
        reason,
      ),
    onSuccess: (c) => {
      qc.setQueryData(['admin', 'config'], c);
      reset(c);
      setPending(null);
      setReason('');
      toast(`Configuration saved as ${c.version}.`);
    },
  });

  if (q.isLoading) return <PageLoader />;
  if (q.error || !q.data)
    return <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />;
  const c = q.data;
  const e = formState.errors;
  const levels = watch('engagement.highLevels') ?? [];

  const onSubmit = handleSubmit((v) => (c.lockedAt ? setPending(v) : save.mutate({ v })));

  return (
    <form onSubmit={onSubmit} noValidate className="max-w-4xl space-y-6">
      <PageHeader
        title="Configuration"
        description="Settings shared by both study conditions. Each save creates a new configuration version."
        actions={
          <>
            <Badge className="px-3 py-1.5 text-sm">{c.version}</Badge>
            {c.lockedAt && (
              <Badge tone="marker" className="px-3 py-1.5 text-sm">
                <Lock className="h-3.5 w-3.5" /> Locked {formatDateTime(c.lockedAt)}
              </Badge>
            )}
          </>
        }
      />
      {c.lockedAt && (
        <Notice tone="marker">
          The study protocol is locked. Saving changes requires a reason and is logged as a protocol
          deviation.
        </Notice>
      )}

      <Panel
        title="Adaptive engine thresholds"
        description="Mastery bands the engine uses to choose activities."
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Low mastery below" error={e.mastery?.lowBelow?.message}>
            {(p) => <Input {...p} type="number" step="0.01" {...register('mastery.lowBelow')} />}
          </Field>
          <Field label="High mastery above" error={e.mastery?.highAbove?.message}>
            {(p) => <Input {...p} type="number" step="0.01" {...register('mastery.highAbove')} />}
          </Field>
        </div>
        <Checkbox
          className="mt-5"
          label="Step down after a wrong answer"
          description="Next activity stays on the same skill one difficulty lower, unless a prerequisite review applies first. Applies in practice and in the adaptive study condition."
          {...register('engine.recentErrorStepDown')}
        />
      </Panel>

      <Panel
        title="Everyday practice"
        description="Normal-mode sessions. Study sessions use the limits below."
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Questions per practice session"
            error={e.practice?.questionsPerSession?.message}
            hint="Students can end earlier."
          >
            {(p) => <Input {...p} type="number" {...register('practice.questionsPerSession')} />}
          </Field>
          <Field
            label="Minimum practice items per difficulty"
            error={e.content?.minItemsPerDifficulty?.message}
            hint="Skills below this are flagged on the Content page."
          >
            {(p) => <Input {...p} type="number" {...register('content.minItemsPerDifficulty')} />}
          </Field>
        </div>
      </Panel>

      <Panel
        title="Study session limits"
        description="Applied identically to adaptive and fixed-sequence study sessions."
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Duration (minutes)" error={e.session?.durationMin?.message}>
            {(p) => <Input {...p} type="number" {...register('session.durationMin')} />}
          </Field>
          <Field label="Activity limit" error={e.session?.activityLimit?.message}>
            {(p) => <Input {...p} type="number" {...register('session.activityLimit')} />}
          </Field>
        </div>
      </Panel>

      <Panel title="Engagement estimation">
        <div className="grid gap-4 sm:grid-cols-3">
          <Field
            label="Inference interval (s)"
            error={e.engagement?.inferenceIntervalSec?.message}
            hint="How often a window is sent."
          >
            {(p) => <Input {...p} type="number" {...register('engagement.inferenceIntervalSec')} />}
          </Field>
          <Field label="Frames per window" error={e.engagement?.framesPerWindow?.message}>
            {(p) => <Input {...p} type="number" {...register('engagement.framesPerWindow')} />}
          </Field>
          <Field
            label="Confidence threshold"
            error={e.engagement?.confidenceThreshold?.message}
            hint="Below this, a window is excluded."
          >
            {(p) => (
              <Input
                {...p}
                type="number"
                step="0.01"
                {...register('engagement.confidenceThreshold')}
              />
            )}
          </Field>
        </div>
        <fieldset className="mt-5">
          <legend className="label">Levels counted as high engagement</legend>
          <div className="flex flex-wrap gap-4">
            {LEVELS.map((l) => (
              <label key={l} className="flex items-center gap-2">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-pen"
                  checked={levels.includes(l)}
                  onChange={(ev) =>
                    setValue(
                      'engagement.highLevels',
                      ev.target.checked ? [...levels, l] : levels.filter((x) => x !== l),
                      { shouldDirty: true, shouldValidate: true },
                    )
                  }
                />
                {LEVEL_LABEL[l]}
              </label>
            ))}
          </div>
          {e.engagement?.highLevels && (
            <p className="mt-1.5 text-sm text-low">{e.engagement.highLevels.message}</p>
          )}
        </fieldset>
        <p className="mt-4 text-sm text-ink-muted">
          Raw video retention is off and can't be enabled here; it requires separate consent and an
          approved retention policy.
        </p>
      </Panel>

      <Panel title="Tutor and student view">
        <div className="space-y-4">
          <Checkbox
            label="Tutor enabled"
            description="Applies to both conditions."
            {...register('tutor.enabled')}
          />
          <Field
            label="Tutor requests per session"
            error={e.tutor?.requestsPerSession?.message}
            className="max-w-xs"
          >
            {(p) => <Input {...p} type="number" {...register('tutor.requestsPerSession')} />}
          </Field>
          <Checkbox
            label="Show skill estimates to students"
            description="Shown in both conditions when on."
            {...register('student.showMastery')}
          />
          <p className="text-sm text-ink-muted">
            Tutor provider: {c.tutor.provider}. API keys are configured on the server only.
          </p>
        </div>
      </Panel>

      {save.error && !pending && <Notice tone="low">{errorMessage(save.error)}</Notice>}
      <div className="sticky bottom-0 -mx-4 flex items-center justify-end gap-2 border-t border-rule bg-paper/95 px-4 py-3 backdrop-blur sm:mx-0 sm:rounded-panel sm:border">
        <span className="mr-auto text-sm text-ink-muted">
          {formState.isDirty ? 'Unsaved changes' : 'No changes'}
        </span>
        <Button
          type="button"
          variant="ghost"
          disabled={!formState.isDirty}
          onClick={() => reset(c)}
        >
          Discard
        </Button>
        <Button type="submit" disabled={!formState.isDirty} loading={save.isPending && !pending}>
          Save configuration
        </Button>
      </div>

      <Modal
        open={!!pending}
        onClose={() => setPending(null)}
        title="Record a protocol deviation"
        description="The protocol is locked. Explain why this change is needed."
        footer={
          <>
            <Button variant="secondary" onClick={() => setPending(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              disabled={reason.trim().length < 10}
              loading={save.isPending}
              onClick={() => save.mutate({ v: pending!, reason })}
            >
              Save as deviation
            </Button>
          </>
        }
      >
        <Field label="Reason" hint="At least 10 characters. Written to the audit log.">
          {(p) => <Textarea {...p} value={reason} onChange={(ev) => setReason(ev.target.value)} />}
        </Field>
        {save.error && (
          <Notice tone="low" className="mt-3">
            {errorMessage(save.error)}
          </Notice>
        )}
      </Modal>
    </form>
  );
}
