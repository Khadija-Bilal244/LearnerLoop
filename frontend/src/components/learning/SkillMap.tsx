import { Link } from 'react-router-dom';
import { Lock } from 'lucide-react';
import { MasteryTrace } from './MasteryTrace';
import { cx } from '@/lib/format';
import type { MasteryEstimate, Skill, TopicProgress } from '@/types';

const untriedFor = (ids: string[], practiced?: Set<string>) =>
  practiced ? new Set(ids.filter((id) => !practiced.has(id))) : undefined;

/** Six topic blocks, each with a compact knowledge trace of its skills. */
export function SkillMap({
  topics,
  skills,
  estimates,
  lowBelow,
  highAbove,
  practiced,
}: {
  practiced?: Set<string>;
  topics: TopicProgress[];
  skills: Skill[];
  estimates: MasteryEstimate[] | null;
  lowBelow?: number;
  highAbove?: number;
}) {
  return (
    <ol className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {topics.map((t, i) => {
        const ids = skills.filter((s) => s.topicId === t.topicId).map((s) => s.id);
        const est =
          estimates?.filter((e) => ids.includes(e.skillId)) ??
          skills
            .filter((s) => s.topicId === t.topicId)
            .map((s) => ({ skillId: s.id, skillName: s.name, probability: 0 }));
        return (
          <li key={t.topicId}>
            <Link
              to={`/learn/topics/${t.topicId}`}
              className={cx(
                'panel group flex h-full flex-col p-4 transition-colors hover:border-pen',
                t.locked && 'bg-paper',
              )}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs text-ink-muted">Topic {i + 1}</div>
                  <h3 className="mt-0.5 min-h-[2.75em] text-[17px] font-bold leading-snug group-hover:text-pen">
                    {t.title}
                  </h3>
                </div>
                {t.locked ? (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded bg-marker-soft px-2 py-0.5 text-xs font-bold">
                    <Lock className="h-3 w-3" aria-hidden /> In your study
                  </span>
                ) : (
                  <span className="shrink-0 text-right text-sm tabular-nums text-ink-muted">
                    <b className="text-ink">{t.secureCount}</b>/{t.skillCount} secure
                  </span>
                )}
              </div>
              <div className={cx('mt-4', t.locked && 'opacity-40')}>
                <MasteryTrace
                  estimates={est}
                  lowBelow={lowBelow}
                  highAbove={highAbove}
                  height={64}
                  compact
                  untried={untriedFor(ids, practiced)}
                />
              </div>
              <div className="mt-3 text-xs text-ink-muted">
                {t.locked
                  ? 'Paused until you finish the study post-test'
                  : t.answered
                    ? `${t.answered} answers so far`
                    : `${t.skillCount} skills, not started`}
              </div>
            </Link>
          </li>
        );
      })}
    </ol>
  );
}
