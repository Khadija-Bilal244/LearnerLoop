import { cx } from '@/lib/format';

/** Loop mark: an arc over a node — a learner moving through the trace. */
export function Logo({ className, compact }: { className?: string; compact?: boolean }) {
  return (
    <span className={cx('inline-flex items-center gap-2', className)}>
      <svg viewBox="0 0 32 32" className="h-8 w-8 shrink-0" aria-hidden>
        <rect width="32" height="32" rx="7" fill="#3347B0" />
        <path
          d="M9 21c0-6 3-11 7-11s7 5 7 11"
          fill="none"
          stroke="#F6D743"
          strokeWidth="3"
          strokeLinecap="round"
        />
        <circle cx="16" cy="21" r="3" fill="#fff" />
      </svg>
      {!compact && (
        <span className="font-display text-xl font-extrabold tracking-tight text-ink">
          LearnerLoop
        </span>
      )}
    </span>
  );
}
