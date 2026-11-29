import { useId } from 'react';
import { Check, X } from 'lucide-react';
import { cx } from '@/lib/format';
import type { Question } from '@/types';

const DIFF = { 1: 'Easier', 2: 'Standard', 3: 'Harder' } as const;

export function QuestionView({
  question,
  value,
  onChange,
  disabled,
  reveal,
  numberLabel,
  autoFocus,
}: {
  question: Question;
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
  /** After answering in practice: which option was right/wrong. */
  reveal?: { correct: boolean; correctAnswer: string };
  numberLabel?: string;
  autoFocus?: boolean;
}) {
  const name = useId();
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2 text-sm text-ink-muted">
        {numberLabel && <span className="font-bold text-ink">{numberLabel}</span>}
        <span>{DIFF[question.difficulty]}</span>
        {question.isDemo && (
          <span className="rounded bg-marker-soft px-1.5 text-xs text-ink">Demo item</span>
        )}
      </div>
      <p
        className="font-display text-[22px] font-bold leading-snug sm:text-[26px]"
        id={`${name}-q`}
      >
        {question.text}
      </p>

      <div className="mt-6">
        {question.type === 'mcq' ? (
          <div
            role="radiogroup"
            aria-labelledby={`${name}-q`}
            className="grid gap-2.5 sm:grid-cols-2"
          >
            {question.options?.map((o, i) => {
              const selected = value === o.id;
              const isRight = reveal && o.text === reveal.correctAnswer;
              const isWrongPick = reveal && selected && !reveal.correct;
              return (
                <label
                  key={o.id}
                  className={cx(
                    'flex cursor-pointer items-center gap-3 rounded-md border-2 bg-sheet px-4 py-3.5 text-lg transition-colors',
                    !reveal && selected && 'border-pen bg-pen-light',
                    !reveal && !selected && 'border-rule hover:border-ink-muted/50',
                    isRight && 'border-high bg-high-soft',
                    isWrongPick && 'border-low bg-low-soft',
                    reveal && !isRight && !isWrongPick && 'border-rule opacity-60',
                    disabled && 'cursor-default',
                  )}
                >
                  <input
                    type="radio"
                    name={name}
                    value={o.id}
                    checked={selected}
                    disabled={disabled}
                    onChange={() => onChange(o.id)}
                    className="sr-only"
                    autoFocus={autoFocus && i === 0}
                  />
                  <span
                    className={cx(
                      'flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 font-display text-sm font-bold',
                      isRight
                        ? 'border-high bg-high text-white'
                        : isWrongPick
                          ? 'border-low bg-low text-white'
                          : selected
                            ? 'border-pen bg-pen text-white'
                            : 'border-rule text-ink-muted',
                    )}
                    aria-hidden
                  >
                    {isRight ? (
                      <Check className="h-4 w-4" />
                    ) : isWrongPick ? (
                      <X className="h-4 w-4" />
                    ) : (
                      o.id.toUpperCase()
                    )}
                  </span>
                  <span>{o.text}</span>
                </label>
              );
            })}
          </div>
        ) : (
          <div className="max-w-xs">
            <label htmlFor={`${name}-num`} className="label">
              Your answer
            </label>
            <input
              id={`${name}-num`}
              inputMode="decimal"
              autoComplete="off"
              className={cx(
                'input h-14 text-2xl font-bold',
                reveal && (reveal.correct ? 'border-high bg-high-soft' : 'border-low bg-low-soft'),
              )}
              value={value}
              disabled={disabled}
              autoFocus={autoFocus}
              onChange={(e) => onChange(e.target.value.replace(/[^0-9.\-/]/g, ''))}
              placeholder="Type a number"
            />
            <p className="mt-1.5 text-sm text-ink-muted">Numbers and decimals, e.g. 12 or 0.5</p>
          </div>
        )}
      </div>
    </div>
  );
}
