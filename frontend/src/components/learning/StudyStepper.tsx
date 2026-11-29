import { Check } from 'lucide-react';
import { cx } from '@/lib/format';
import type { StudyStage } from '@/types';

const STEPS: { stage: StudyStage; label: string }[] = [
  { stage: 'consent', label: 'Consent' },
  { stage: 'pretest', label: 'Pre-test' },
  { stage: 'learning', label: 'Practice session' },
  { stage: 'posttest', label: 'Post-test' },
  { stage: 'complete', label: 'Done' },
];
const ORDER: StudyStage[] = [
  'consent',
  'pretest',
  'assignment',
  'learning',
  'posttest',
  'complete',
];

export function StudyStepper({ stage }: { stage: StudyStage }) {
  const idx = ORDER.indexOf(stage === 'assignment' ? 'learning' : stage);
  return (
    <ol className="grid grid-cols-5 gap-1.5" aria-label="Study progress">
      {STEPS.map((s, i) => {
        const sIdx = ORDER.indexOf(s.stage);
        const done = sIdx < idx || stage === 'complete';
        const current = sIdx === idx && stage !== 'complete';
        return (
          <li key={s.stage} aria-current={current ? 'step' : undefined}>
            <div
              className={cx(
                'h-1.5 rounded-full',
                done ? 'bg-high' : current ? 'bg-pen' : 'bg-rule',
              )}
            />
            <div
              className={cx(
                'mt-2 flex items-center gap-1 text-xs sm:text-sm',
                current ? 'font-bold text-ink' : 'text-ink-muted',
              )}
            >
              {done && <Check className="h-3.5 w-3.5 text-high" aria-label="done" />}
              <span className="hidden sm:inline">{i + 1}.</span> {s.label}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
