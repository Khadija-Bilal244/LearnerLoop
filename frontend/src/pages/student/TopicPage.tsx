import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { ChevronLeft, Lock, Play } from 'lucide-react';
import { useContentTree, useOverview } from '@/hooks/useLearn';
import { Badge, Button, ErrorState, Notice, PageLoader } from '@/components/ui';
import { MasteryLegend, MasteryTrace } from '@/components/learning/MasteryTrace';
import { BAND_LABEL, masteryBand } from '@/lib/metrics';
import { errorMessage } from '@/lib/api';
import { cx } from '@/lib/format';

const BAND_TONE = { low: 'low', medium: 'mid', high: 'high' } as const;
const BAND_BAR = { low: 'bg-low', medium: 'bg-mid', high: 'bg-high' } as const;

export default function TopicPage() {
  const { topicId } = useParams();
  const nav = useNavigate();
  const ov = useOverview();
  const tree = useContentTree();
  if (ov.isLoading || tree.isLoading) return <PageLoader />;
  if (ov.error || tree.error)
    return (
      <ErrorState message={errorMessage(ov.error ?? tree.error)} onRetry={() => ov.refetch()} />
    );
  const topic = ov.data!.topics.find((t) => t.topicId === topicId);
  if (!topic) return <Navigate to="/learn" replace />;

  const skills = tree.data!.skills.filter((s) => s.topicId === topicId);
  const est = new Map(ov.data!.mastery?.estimates.map((e) => [e.skillId, e.probability]) ?? []);
  const practiced = new Set(ov.data!.practicedSkillIds);
  const name = (id: string) => tree.data!.skills.find((s) => s.id === id)?.name ?? id;
  const index = ov.data!.topics.findIndex((t) => t.topicId === topicId) + 1;

  return (
    <div className="space-y-6">
      <Link
        to="/learn"
        className="inline-flex items-center gap-1 text-sm font-bold text-ink-muted hover:text-ink"
      >
        <ChevronLeft className="h-4 w-4" aria-hidden /> Home
      </Link>

      <header className="graph-paper grid grid-cols-[minmax(0,1fr)] gap-6 rounded-panel border border-rule p-6 sm:p-8 md:grid-cols-[minmax(0,1fr)_minmax(0,360px)]">
        <div>
          <div className="text-sm text-ink-muted">Topic {index}</div>
          <h1 className="mt-1 text-[28px] font-extrabold sm:text-[32px]">{topic.title}</h1>
          {topic.description && <p className="mt-2 max-w-xl text-ink-soft">{topic.description}</p>}
          <div className="mt-5">
            {topic.locked ? (
              <Notice tone="marker" icon={<Lock className="h-4 w-4" />}>
                This topic is part of your study, so practice here is paused until you finish the
                post-test.
              </Notice>
            ) : (
              <Button
                size="lg"
                icon={<Play className="h-4 w-4" />}
                onClick={() => nav(`/learn/practice?topic=${topic.topicId}`)}
              >
                Practise this topic
              </Button>
            )}
          </div>
        </div>
        <div className="rounded-panel bg-sheet/90 p-4">
          <MasteryTrace
            estimates={skills.map((s) => ({
              skillId: s.id,
              skillName: s.name,
              probability: est.get(s.id) ?? 0,
            }))}
            untried={new Set(skills.filter((s) => !practiced.has(s.id)).map((s) => s.id))}
            height={120}
          />
          <div className="mt-3">
            <MasteryLegend showUntried />
          </div>
        </div>
      </header>

      <section aria-labelledby="skills-h">
        <h2 id="skills-h" className="mb-3 text-xl font-bold">
          Skills
        </h2>
        <ul className="panel divide-y divide-rule">
          {skills.map((s) => {
            const p = est.get(s.id);
            const tried = practiced.has(s.id) && p != null;
            const band = tried ? masteryBand(p!) : null;
            const weakPre = s.prerequisites.filter(
              (pr) => practiced.has(pr) && (est.get(pr) ?? 1) < 0.5,
            );
            return (
              <li
                key={s.id}
                className="grid items-center gap-x-6 gap-y-3 px-5 py-4 sm:grid-cols-[minmax(0,1fr)_200px_auto]"
              >
                <div className="min-w-0">
                  <div className="font-bold">{s.name}</div>
                  {s.prerequisites.length > 0 && (
                    <div className="mt-0.5 text-sm text-ink-muted">
                      Builds on {s.prerequisites.map(name).join(', ')}
                    </div>
                  )}
                  {weakPre.length > 0 && (
                    <div className="mt-1 text-sm text-[#8A5D0F]">
                      Practice may start with a quick review of {weakPre.map(name).join(', ')}.
                    </div>
                  )}
                </div>
                <div>
                  {tried ? (
                    <>
                      <div className="flex items-center justify-between text-sm">
                        <Badge tone={BAND_TONE[band!]}>{BAND_LABEL[band!]}</Badge>
                        <span className="tabular-nums text-ink-muted">{Math.floor(p! * 100)}%</span>
                      </div>
                      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-rule">
                        <div
                          className={cx('h-full rounded-full', BAND_BAR[band!])}
                          style={{ width: `${p! * 100}%` }}
                        />
                      </div>
                    </>
                  ) : (
                    <span className="text-sm text-ink-muted">Not practised yet</span>
                  )}
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={topic.locked}
                  onClick={() => nav(`/learn/practice?skill=${s.id}`)}
                  aria-label={`Practise ${s.name}`}
                >
                  Practise
                </Button>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
