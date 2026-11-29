import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Download, ShieldCheck } from 'lucide-react';
import { researchService } from '@/services/research';
import { Button, Notice, PageHeader, Panel } from '@/components/ui';
import { useToast } from '@/context/ToastContext';
import { errorMessage } from '@/lib/api';
import { cx, downloadBlob } from '@/lib/format';
import type { ExportDataset } from '@/types';

const DATASETS: { id: ExportDataset; title: string; body: string }[] = [
  {
    id: 'participants',
    title: 'Participants',
    body: 'One row per participant: condition, stage, test scores, engagement summary, consent flags.',
  },
  {
    id: 'assessments',
    title: 'Assessment responses',
    body: 'Item-level pre-test and post-test answers with correctness.',
  },
  {
    id: 'interactions',
    title: 'Practice interactions',
    body: 'Every practice answer in order, with skill, correctness, response time and DKT estimates.',
  },
  {
    id: 'decisions',
    title: 'Adaptive decisions',
    body: 'Engine decisions with estimates, rule, reason and configuration version.',
  },
  {
    id: 'engagement_windows',
    title: 'Engagement windows',
    body: 'Per-window predictions, confidence, quality flag and model version. No images.',
  },
];

export default function ExportPage() {
  const [dataset, setDataset] = useState<ExportDataset>('participants');
  const [format, setFormat] = useState<'csv' | 'json'>('csv');
  const toast = useToast();
  const m = useMutation({
    mutationFn: () => researchService.export(dataset, format),
    onSuccess: (blob) => {
      const stamp = new Date().toISOString().slice(0, 10);
      downloadBlob(
        blob,
        `learnerloop_${dataset}_${stamp}.${format}`,
        format === 'csv' ? 'text/csv' : 'application/json',
      );
      toast('Export downloaded and logged.');
    },
  });
  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader
        title="Export data"
        description="De-identified exports for analysis. Every export is recorded in the audit log."
      />
      <Notice tone="high" icon={<ShieldCheck className="h-4 w-4 text-high" />}>
        Exports contain participant IDs only. Names, emails and raw webcam frames are never
        included.
      </Notice>
      <Panel title="Dataset">
        <fieldset className="grid gap-2">
          <legend className="sr-only">Dataset</legend>
          {DATASETS.map((d) => (
            <label
              key={d.id}
              className={cx(
                'flex cursor-pointer gap-3 rounded-md border-2 p-3.5',
                dataset === d.id
                  ? 'border-pen bg-pen-light'
                  : 'border-rule hover:border-ink-muted/50',
              )}
            >
              <input
                type="radio"
                name="ds"
                className="mt-1 accent-pen"
                checked={dataset === d.id}
                onChange={() => setDataset(d.id)}
              />
              <span>
                <span className="font-bold">{d.title}</span>
                <span className="block text-sm text-ink-muted">{d.body}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <div className="mt-5 flex flex-wrap items-center gap-4">
          <fieldset className="flex gap-4">
            <legend className="sr-only">Format</legend>
            {(['csv', 'json'] as const).map((f) => (
              <label key={f} className="flex items-center gap-2">
                <input
                  type="radio"
                  name="fmt"
                  className="accent-pen"
                  checked={format === f}
                  onChange={() => setFormat(f)}
                />
                {f.toUpperCase()}
              </label>
            ))}
          </fieldset>
          <Button
            className="ml-auto"
            icon={<Download className="h-4 w-4" />}
            loading={m.isPending}
            onClick={() => m.mutate()}
          >
            Download export
          </Button>
        </div>
        {m.error && (
          <Notice tone="low" className="mt-4">
            {errorMessage(m.error)}
          </Notice>
        )}
      </Panel>
    </div>
  );
}
