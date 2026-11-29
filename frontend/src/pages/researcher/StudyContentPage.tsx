import { useMemo, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  FlaskConical,
  Lock,
  Pencil,
  Plus,
} from 'lucide-react';
import { studyContentService } from '@/services/study-content';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Notice,
  PageHeader,
  PageLoader,
  Panel,
  Stat,
  Tabs,
} from '@/components/ui';
import { QuestionEditor } from '@/components/research/QuestionEditor';
import { useToast } from '@/context/ToastContext';
import { useQuery as useConfigQuery } from '@tanstack/react-query';
import { adminService } from '@/services/admin';
import { errorMessage } from '@/lib/api';
import { createsCycle } from '@/lib/graph';
import { cx, formatDate } from '@/lib/format';
import {
  POOL_LABEL,
  STUDY_POOLS,
  type Question,
  type Skill,
  type StudyBankCoverage,
  type StudyPool,
  type StudySkill,
} from '@/types';

const LEVELS = [1, 2, 3] as const;
const LEVEL_LABEL = { 1: 'Easier', 2: 'Standard', 3: 'Harder' } as const;
const STATUS_TONE = { draft: 'mid', published: 'high', archived: 'neutral' } as const;

const short = (c: StudyBankCoverage | undefined, min: number) =>
  !!c && LEVELS.some((d) => c.studyPractice[d] < min);

/** The study's own prerequisite map. Independent of the teacher's curriculum. */
function StudyPrereqs({
  skill,
  skills,
  locked,
}: {
  skill: StudySkill;
  skills: StudySkill[];
  locked: boolean;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [sel, setSel] = useState<string[]>(skill.prerequisites);
  const asSkills = skills.map((k) => ({
    id: k.skillId,
    prerequisites: k.prerequisites,
  })) as Skill[];
  const save = useMutation({
    mutationFn: () => studyContentService.updateSkill(skill.skillId, sel),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['study-content'] });
      toast('Study prerequisites saved.');
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const dirty = [...sel].sort().join() !== [...skill.prerequisites].sort().join();
  return (
    <div>
      <div className="flex flex-wrap gap-2">
        {skills
          .filter((k) => k.skillId !== skill.skillId)
          .map((k) => {
            const on = sel.includes(k.skillId);
            const cyc = !on && createsCycle(asSkills, skill.skillId, k.skillId);
            return (
              <button
                key={k.skillId}
                type="button"
                disabled={cyc || locked}
                title={cyc ? `${k.name} depends on ${skill.name}` : undefined}
                aria-pressed={on}
                onClick={() =>
                  setSel((xs) => (on ? xs.filter((x) => x !== k.skillId) : [...xs, k.skillId]))
                }
                className={cx(
                  'rounded-full border px-3 py-1 text-sm',
                  on
                    ? 'border-pen bg-pen text-white'
                    : 'border-rule bg-sheet text-ink-soft hover:border-pen',
                  (cyc || locked) && 'cursor-not-allowed hover:border-rule',
                  cyc && 'opacity-40',
                )}
              >
                {k.name}
              </button>
            );
          })}
      </div>
      <p className="mt-2 text-sm text-ink-muted">
        Used by the adaptive engine in study sessions only. Changing the teacher&apos;s curriculum
        doesn&apos;t affect this.
      </p>
      {dirty && !locked && (
        <div className="mt-3 flex gap-2">
          <Button size="sm" loading={save.isPending} onClick={() => save.mutate()}>
            Save prerequisites
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setSel(skill.prerequisites)}>
            Undo
          </Button>
        </div>
      )}
    </div>
  );
}

function CoverageTable({
  skills,
  coverage,
  min,
  onSelect,
}: {
  skills: StudySkill[];
  coverage: StudyBankCoverage[];
  min: number;
  onSelect: (id: string) => void;
}) {
  const by = new Map(coverage.map((c) => [c.skillId, c]));
  return (
    <div className="overflow-x-auto">
      <table className="table-base">
        <thead>
          <tr>
            <th>Skill</th>
            {LEVELS.map((d) => (
              <th key={d} className="text-right">
                {LEVEL_LABEL[d]}
              </th>
            ))}
            <th className="text-right">Pre-test</th>
            <th className="text-right">Post-test</th>
          </tr>
        </thead>
        <tbody>
          {skills.map((k) => {
            const c = by.get(k.skillId);
            return (
              <tr key={k.skillId}>
                <td>
                  <button
                    className="text-left font-bold hover:text-pen hover:underline"
                    onClick={() => onSelect(k.skillId)}
                  >
                    {k.name}
                  </button>
                </td>
                {LEVELS.map((d) => {
                  const n = c?.studyPractice[d] ?? 0;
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
                <td className="text-right tabular-nums">{c?.pretest ?? 0}</td>
                <td className="text-right tabular-nums">{c?.posttest ?? 0}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export default function StudyContentPage() {
  const content = useQuery({ queryKey: ['study-content'], queryFn: studyContentService.content });
  const config = useConfigQuery({ queryKey: ['admin', 'config'], queryFn: adminService.config });
  const min = config.data?.content.minItemsPerDifficulty ?? 3;
  const [skillId, setSkillId] = useState('');
  const [pool, setPool] = useState<StudyPool>('study_practice');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<Question | 'new' | null>(null);

  const questions = useQuery({
    queryKey: ['study-questions', pool, skillId, page],
    queryFn: () =>
      studyContentService.questions({ pool, skillId: skillId || undefined, page, pageSize: 10 }),
    placeholderData: keepPreviousData,
  });

  const c = content.data;
  const editorSkills = useMemo(
    () =>
      (c?.skills ?? []).map((k): Skill => ({
        id: k.skillId,
        topicId: c!.topicId,
        name: k.name,
        prerequisites: k.prerequisites,
      })),
    [c],
  );

  if (content.isLoading) return <PageLoader />;
  if (content.error || !c)
    return <ErrorState message={errorMessage(content.error)} onRetry={() => content.refetch()} />;

  const skill = c.skills.find((k) => k.skillId === skillId);
  const cov = (id: string) => c.coverage.find((x) => x.skillId === id);
  const totals = c.coverage.reduce(
    (a, x) => ({
      practice: a.practice + x.studyPractice[1] + x.studyPractice[2] + x.studyPractice[3],
      pre: a.pre + x.pretest,
      post: a.post + x.posttest,
    }),
    { practice: 0, pre: 0, post: 0 },
  );
  const shortCount = c.coverage.filter((x) => short(x, min)).length;
  const pages = questions.data
    ? Math.max(1, Math.ceil(questions.data.total / questions.data.pageSize))
    : 1;
  const nameOf = (id: string) => c.skills.find((k) => k.skillId === id)?.name ?? id;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Study content"
        description={`The study's own copy of ${c.topicTitle.toLowerCase()}: its practice bank, test forms and skill map. It is separate from the teacher's ${c.topicTitle.toLowerCase()} topic, so changes here only affect study sessions.`}
        actions={
          c.locked ? (
            <Badge tone="high" className="px-3 py-1.5 text-sm">
              <Lock className="h-3.5 w-3.5" /> Frozen: protocol locked
            </Badge>
          ) : (
            <Badge tone="marker" className="px-3 py-1.5 text-sm">
              <FlaskConical className="h-3.5 w-3.5" /> {c.title}
            </Badge>
          )
        }
      />

      {c.locked && (
        <Notice tone="marker" icon={<Lock className="h-4 w-4" />}>
          The protocol is locked, so study content can be viewed but not changed.
        </Notice>
      )}

      <div className="panel grid grid-cols-2 gap-6 p-5 md:grid-cols-4">
        <Stat label="Skills in the study" value={c.skills.length} />
        <Stat label="Study practice items" value={totals.practice} tone="pen" />
        <Stat label="Pre-test items" value={totals.pre} />
        <Stat label="Post-test items" value={totals.post} />
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[260px_minmax(0,1fr)]">
        <nav aria-label="Study skills" className="panel h-fit p-3">
          <div className="px-2 pb-2 text-sm font-bold">{c.topicTitle}</div>
          <button
            onClick={() => {
              setSkillId('');
              setPage(1);
            }}
            className={cx(
              'w-full rounded-md px-2 py-1.5 text-left text-sm font-bold',
              !skillId ? 'bg-pen-light text-pen-dark' : 'hover:bg-ink/5',
            )}
          >
            All skills
          </button>
          <ul className="mt-1">
            {c.skills.map((k) => (
              <li key={k.skillId}>
                <button
                  onClick={() => {
                    setSkillId(k.skillId);
                    setPage(1);
                  }}
                  aria-current={skillId === k.skillId || undefined}
                  className={cx(
                    'w-full rounded-md px-2 py-1.5 text-left text-sm',
                    skillId === k.skillId
                      ? 'bg-pen-light font-bold text-pen-dark'
                      : 'text-ink-soft hover:bg-ink/5',
                  )}
                >
                  {k.name}
                  {short(cov(k.skillId), min) && (
                    <span
                      className="ml-1.5 inline-block h-2 w-2 rounded-full bg-low align-middle"
                      aria-label="not enough items"
                    />
                  )}
                </button>
              </li>
            ))}
          </ul>
        </nav>

        <div className="min-w-0 space-y-6">
          {skill ? (
            <Panel
              title={skill.name}
              description={
                skill.assistmentsId ? `ASSISTments skill ${skill.assistmentsId}` : undefined
              }
            >
              <h3 className="mb-2 text-sm font-bold">Prerequisites in the study</h3>
              <StudyPrereqs
                key={skill.skillId + skill.prerequisites.join()}
                skill={skill}
                skills={c.skills}
                locked={c.locked}
              />
              <div className="mt-5 flex flex-wrap gap-x-5 gap-y-1 border-t border-rule pt-4 text-sm">
                <span className="font-bold">Study practice items</span>
                {LEVELS.map((d) => {
                  const n = cov(skill.skillId)?.studyPractice[d] ?? 0;
                  return (
                    <span
                      key={d}
                      className={cx(
                        'tabular-nums',
                        n < min ? 'font-bold text-low' : 'text-ink-soft',
                      )}
                    >
                      {LEVEL_LABEL[d]} {n}
                    </span>
                  );
                })}
                <span className="text-ink-soft">Pre-test {cov(skill.skillId)?.pretest ?? 0}</span>
                <span className="text-ink-soft">Post-test {cov(skill.skillId)?.posttest ?? 0}</span>
              </div>
            </Panel>
          ) : (
            <Panel
              title="Study bank coverage"
              description={
                shortCount
                  ? `${shortCount} skills have fewer than ${min} study practice items at some difficulty. The adaptive condition needs items at every level.`
                  : `Every skill has at least ${min} study practice items at each difficulty.`
              }
              bodyClassName="p-0"
            >
              <CoverageTable
                skills={c.skills}
                coverage={c.coverage}
                min={min}
                onSelect={(id) => {
                  setSkillId(id);
                  setPage(1);
                }}
              />
            </Panel>
          )}

          <Panel
            title="Study questions"
            description={
              questions.data
                ? `${questions.data.total} in ${POOL_LABEL[pool].toLowerCase()}${skill ? ` for ${skill.name}` : ''}`
                : undefined
            }
            actions={
              <Button
                size="sm"
                icon={<Plus className="h-4 w-4" />}
                disabled={c.locked}
                onClick={() => setEditing('new')}
              >
                New question
              </Button>
            }
            bodyClassName="p-0"
          >
            <Tabs
              className="px-4 pt-2"
              value={pool}
              onChange={(v) => {
                setPool(v);
                setPage(1);
              }}
              tabs={STUDY_POOLS.map((pl) => ({ value: pl, label: POOL_LABEL[pl] }))}
            />
            {questions.isLoading ? (
              <PageLoader />
            ) : questions.error ? (
              <div className="p-5">
                <ErrorState
                  message={errorMessage(questions.error)}
                  onRetry={() => questions.refetch()}
                />
              </div>
            ) : !questions.data?.items.length ? (
              <div className="p-5">
                <EmptyState
                  title="No questions here yet"
                  body="Add the first one for this bank."
                  action={
                    !c.locked && (
                      <Button size="sm" onClick={() => setEditing('new')}>
                        New question
                      </Button>
                    )
                  }
                />
              </div>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="table-base">
                    <thead>
                      <tr>
                        <th>Question</th>
                        <th>Type</th>
                        <th className="text-right">Diff.</th>
                        <th>Status</th>
                        <th>Ver.</th>
                        <th>
                          <span className="sr-only">Edit</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {questions.data.items.map((q) => (
                        <tr key={q.id}>
                          <td className="min-w-[260px]">
                            {q.text}
                            {q.isDemo && (
                              <Badge tone="marker" className="ml-2">
                                Demo
                              </Badge>
                            )}
                            {!skill && (
                              <div className="mt-0.5 text-xs text-ink-muted">
                                {nameOf(q.skillId)}
                              </div>
                            )}
                          </td>
                          <td>{q.type === 'mcq' ? 'Choice' : 'Numeric'}</td>
                          <td className="text-right">{q.difficulty}</td>
                          <td>
                            <Badge tone={STATUS_TONE[q.status]}>
                              {q.status[0].toUpperCase() + q.status.slice(1)}
                            </Badge>
                          </td>
                          <td
                            className="whitespace-nowrap text-ink-muted"
                            title={`Updated ${formatDate(q.updatedAt)}`}
                          >
                            v{q.version}
                          </td>
                          <td>
                            {c.locked ? (
                              <span
                                className="inline-flex h-8 w-8 items-center justify-center text-ink-muted"
                                title="Frozen while the protocol is locked"
                                aria-label="Locked"
                              >
                                <Lock className="h-4 w-4" />
                              </span>
                            ) : (
                              <Button
                                size="sm"
                                variant="ghost"
                                aria-label="Edit question"
                                onClick={() => setEditing(q)}
                              >
                                <Pencil className="h-4 w-4" />
                              </Button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="flex items-center justify-between border-t border-rule px-4 py-2.5 text-sm text-ink-muted">
                  <span>
                    Page {page} of {pages}
                  </span>
                  <div className="flex gap-1">
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label="Previous page"
                      disabled={page <= 1}
                      onClick={() => setPage((p) => p - 1)}
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label="Next page"
                      disabled={page >= pages}
                      onClick={() => setPage((p) => p + 1)}
                    >
                      <ChevronRight className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              </>
            )}
          </Panel>
        </div>
      </div>

      {editing && (
        <QuestionEditor
          bank="study"
          question={editing === 'new' ? undefined : editing}
          skills={editorSkills}
          defaultSkillId={skillId || undefined}
          defaultPool={pool}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}
