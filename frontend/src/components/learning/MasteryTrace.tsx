import { BAND_LABEL, masteryBand } from '@/lib/metrics';
import { cx } from '@/lib/format';
import type { MasteryEstimate } from '@/types';

const BAND_COLOR = { low: '#C8414F', medium: '#C98A1E', high: '#00798C' } as const;

/**
 * The knowledge trace: one column per skill, filled to the model's estimated
 * probability of a correct next answer. The two dashed lines are the mastery
 * thresholds used by the adaptive engine.
 */
export function MasteryTrace({
  estimates,
  lowBelow = 0.5,
  highAbove = 0.75,
  highlightSkillId,
  height = 140,
  compact,
  untried,
}: {
  estimates: MasteryEstimate[];
  lowBelow?: number;
  highAbove?: number;
  highlightSkillId?: string;
  height?: number;
  compact?: boolean;
  /** Skills never practised: drawn as a neutral placeholder, not as a low estimate. */
  untried?: Set<string>;
}) {
  return (
    <figure className="w-full">
      <div className="relative" style={{ height }}>
        {[lowBelow, highAbove].map((t) => (
          <div
            key={t}
            className="pointer-events-none absolute inset-x-0 border-t border-dashed border-ink-muted/40"
            style={{ bottom: `${t * 100}%` }}
            aria-hidden
          >
            {!compact && (
              <span className="absolute -top-2.5 right-0 bg-sheet pl-1 text-[11px] leading-none text-ink-muted">
                {t.toFixed(2)}
              </span>
            )}
          </div>
        ))}
        <ol className="absolute inset-0 flex items-end gap-1.5 pr-8">
          {estimates.map((e, i) => {
            const band = masteryBand(e.probability, lowBelow, highAbove);
            const active = e.skillId === highlightSkillId;
            const none = untried?.has(e.skillId);
            return (
              <li
                key={e.skillId}
                className="group relative flex h-full min-w-0 flex-1 flex-col justify-end"
                aria-label={
                  none
                    ? `${e.skillName}: not practised yet`
                    : `${e.skillName}: ${Math.floor(e.probability * 100)}% estimated, ${BAND_LABEL[band]}`
                }
              >
                <div
                  className={cx(
                    'trace-cell w-full rounded-t-[3px] transition-[height] duration-500',
                    active && 'ring-2 ring-marker ring-offset-2',
                  )}
                  style={{
                    height: none ? '8%' : `${Math.max(3, e.probability * 100)}%`,
                    background: none ? '#DCE3EA' : BAND_COLOR[band],
                    animationDelay: `${i * 40}ms`,
                  }}
                />
                <span className="pointer-events-none absolute -top-7 left-1/2 z-10 hidden -translate-x-1/2 whitespace-nowrap rounded bg-ink px-2 py-1 text-xs text-white group-hover:block">
                  {e.skillName}: {none ? 'not practised yet' : e.probability.toFixed(2)}
                </span>
              </li>
            );
          })}
        </ol>
      </div>
      {!compact && (
        <ol className="mt-2 flex gap-1.5 pr-8">
          {estimates.map((e) => (
            <li
              key={e.skillId}
              className={cx(
                'min-w-0 flex-1 truncate text-center text-[11px] leading-tight text-ink-muted',
                e.skillId === highlightSkillId && 'font-bold text-ink',
              )}
              title={e.skillName}
            >
              {e.skillName}
            </li>
          ))}
        </ol>
      )}
      <figcaption className="sr-only">Estimated mastery per skill</figcaption>
    </figure>
  );
}

export function MasteryLegend({
  lowBelow = 0.5,
  highAbove = 0.75,
  showUntried,
}: {
  lowBelow?: number;
  highAbove?: number;
  showUntried?: boolean;
}) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-muted">
      {(['low', 'medium', 'high'] as const).map((b) => (
        <span key={b} className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm" style={{ background: BAND_COLOR[b] }} />
          {BAND_LABEL[b]}{' '}
          {b === 'low'
            ? `(< ${lowBelow})`
            : b === 'medium'
              ? `(${lowBelow}–${highAbove})`
              : `(> ${highAbove})`}
        </span>
      ))}
      {showUntried && (
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm bg-rule" /> Not practised yet
        </span>
      )}
    </div>
  );
}
