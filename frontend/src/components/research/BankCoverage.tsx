import { AlertTriangle } from 'lucide-react';
import { cx } from '@/lib/format';
import type { BankCoverage, ContentTree, Difficulty } from '@/types';

const LEVELS: { d: Difficulty; label: string }[] = [
  { d: 1, label: 'Easier' },
  { d: 2, label: 'Standard' },
  { d: 3, label: 'Harder' },
];

export const isShort = (c: BankCoverage | undefined, min: number) =>
  !!c && LEVELS.some(({ d }) => c.practice[d] < min);

/**
 * Practice items per difficulty for each skill. The adaptive engine needs several items at every
 * level, or it silently falls back to a different difficulty and the adaptive condition weakens.
 */
export function CoverageTable({
  tree,
  coverage,
  min,
  onSelect,
  showTests = true,
}: {
  showTests?: boolean;
  tree: ContentTree;
  coverage: BankCoverage[];
  min: number;
  onSelect: (skillId: string) => void;
}) {
  const by = new Map(coverage.map((c) => [c.skillId, c]));
  const topics = [...tree.topics].sort((a, b) => a.order - b.order);
  return (
    <div className="overflow-x-auto">
      <table className="table-base">
        <thead>
          <tr>
            <th>Skill</th>
            <th className="text-right">ASSISTments ID</th>
            {LEVELS.map((l) => (
              <th key={l.d} className="text-right">
                {l.label}
              </th>
            ))}
            {showTests && <th className="text-right">Pre-test</th>}
            {showTests && <th className="text-right">Post-test</th>}
          </tr>
        </thead>
        {topics.map((t) => (
          <tbody key={t.id}>
            <tr>
              <td
                colSpan={showTests ? 7 : 5}
                className="bg-paper py-1.5 text-xs font-bold text-ink-muted"
              >
                {t.title}
              </td>
            </tr>
            {tree.skills
              .filter((s) => s.topicId === t.id)
              .map((s) => {
                const c = by.get(s.id);
                return (
                  <tr key={s.id}>
                    <td>
                      <button
                        className="text-left font-bold hover:text-pen hover:underline"
                        onClick={() => onSelect(s.id)}
                      >
                        {s.name}
                      </button>
                    </td>
                    <td className="text-right tabular-nums text-ink-muted">
                      {s.assistmentsId ?? '—'}
                    </td>
                    {LEVELS.map(({ d }) => {
                      const n = c?.practice[d] ?? 0;
                      return (
                        <td
                          key={d}
                          className={cx('text-right tabular-nums', n < min && 'font-bold text-low')}
                        >
                          {n < min && (
                            <AlertTriangle
                              className="mr-1 inline h-3.5 w-3.5"
                              aria-label="below minimum"
                            />
                          )}
                          {n}
                        </td>
                      );
                    })}
                    {showTests && <td className="text-right tabular-nums">{c?.pretest || '—'}</td>}
                    {showTests && <td className="text-right tabular-nums">{c?.posttest || '—'}</td>}
                  </tr>
                );
              })}
          </tbody>
        ))}
      </table>
    </div>
  );
}

export function SkillCoverageLine({ c, min }: { c?: BankCoverage; min: number }) {
  if (!c) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
      <span className="font-bold">Practice items</span>
      {LEVELS.map(({ d, label }) => (
        <span
          key={d}
          className={cx(
            'tabular-nums',
            c.practice[d] < min ? 'font-bold text-low' : 'text-ink-soft',
          )}
        >
          {label} {c.practice[d]}
        </span>
      ))}
      {isShort(c, min) && (
        <span className="text-low">Add items: at least {min} per level is recommended.</span>
      )}
    </div>
  );
}
