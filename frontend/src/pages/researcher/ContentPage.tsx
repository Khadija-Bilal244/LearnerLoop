import { adminService } from '@/services/admin';
import { CoverageTable, SkillCoverageLine, isShort } from '@/components/research/BankCoverage';
import { useMemo, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, FolderTree, Pencil, Plus } from 'lucide-react';
import { contentService } from '@/services/content';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Field,
  Input,
  Modal,
  Notice,
  PageHeader,
  PageLoader,
  Panel,
  Select,
} from '@/components/ui';
import { QuestionEditor } from '@/components/research/QuestionEditor';
import { useToast } from '@/context/ToastContext';
import { errorMessage } from '@/lib/api';
import { cx, formatDate } from '@/lib/format';
import type { ContentTree, Question, Skill } from '@/types';
import { createsCycle } from '@/lib/graph';

function PrereqEditor({ tree, skill }: { tree: ContentTree; skill: Skill }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [sel, setSel] = useState<string[]>(skill.prerequisites);
  const save = useMutation({
    mutationFn: () => contentService.updateSkill(skill.id, { prerequisites: sel }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['content-tree'] });
      toast('Prerequisites saved.');
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const dirty = sel.slice().sort().join() !== skill.prerequisites.slice().sort().join();
  return (
    <div>
      <div className="flex flex-wrap gap-2">
        {tree.skills
          .filter((s) => s.id !== skill.id)
          .map((s) => {
            const on = sel.includes(s.id);
            const cyc = !on && createsCycle(tree.skills, skill.id, s.id);
            return (
              <button
                key={s.id}
                type="button"
                disabled={cyc}
                title={cyc ? `${s.name} depends on ${skill.name}` : undefined}
                aria-pressed={on}
                onClick={() => setSel((xs) => (on ? xs.filter((x) => x !== s.id) : [...xs, s.id]))}
                className={cx(
                  'rounded-full border px-3 py-1 text-sm',
                  on
                    ? 'border-pen bg-pen text-white'
                    : 'border-rule bg-sheet text-ink-soft hover:border-pen',
                  cyc && 'cursor-not-allowed opacity-40 hover:border-rule',
                )}
              >
                {s.name}
              </button>
            );
          })}
      </div>
      {dirty && (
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

function AddNodeModal({
  tree,
  kind,
  onClose,
}: {
  tree: ContentTree;
  kind: 'course' | 'topic' | 'skill';
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [title, setTitle] = useState('');
  const [parent, setParent] = useState(
    kind === 'topic' ? (tree.courses[0]?.id ?? '') : (tree.topics[0]?.id ?? ''),
  );
  const [assist, setAssist] = useState('');
  const m = useMutation({
    mutationFn: (): Promise<unknown> =>
      kind === 'course'
        ? contentService.createCourse({ title, description: '', status: 'draft' })
        : kind === 'topic'
          ? contentService.createTopic({
              title,
              courseId: parent,
              order: tree.topics.filter((t) => t.courseId === parent).length + 1,
            })
          : contentService.createSkill({
              name: title,
              topicId: parent,
              prerequisites: [],
              assistmentsSkillId: assist || undefined,
            }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['content-tree'] });
      onClose();
    },
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={`Add ${kind}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={title.trim().length < 2 || (kind !== 'course' && !parent)}
            loading={m.isPending}
            onClick={() => m.mutate()}
          >
            Add {kind}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {kind !== 'course' && (
          <Field label={kind === 'topic' ? 'Course' : 'Topic'}>
            {(p) => (
              <Select {...p} value={parent} onChange={(e) => setParent(e.target.value)}>
                {(kind === 'topic'
                  ? tree.courses.map((c) => [c.id, c.title])
                  : tree.topics.map((t) => [t.id, t.title])
                ).map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        )}
        <Field label={kind === 'skill' ? 'Skill name' : 'Title'}>
          {(p) => (
            <Input {...p} value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
          )}
        </Field>
        {kind === 'skill' && (
          <Field
            label="ASSISTments skill name"
            optional
            hint="Must match the DKT skill mapping to receive estimates."
          >
            {(p) => <Input {...p} value={assist} onChange={(e) => setAssist(e.target.value)} />}
          </Field>
        )}
        {m.error && <Notice tone="low">{errorMessage(m.error)}</Notice>}
      </div>
    </Modal>
  );
}

const POOL_TONE = {
  practice: 'neutral',
  study_practice: 'marker',
  pretest: 'pen',
  posttest: 'fixed',
} as const;
const STATUS_TONE = { draft: 'mid', published: 'high', archived: 'neutral' } as const;

export default function ContentPage() {
  const tree = useQuery({ queryKey: ['content-tree'], queryFn: contentService.tree });
  const [skillId, setSkillId] = useState<string>('');
  const [pool, setPool] = useState<'' | Question['pool']>('');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<Question | 'new' | null>(null);
  const [adding, setAdding] = useState<'course' | 'topic' | 'skill' | null>(null);

  const questions = useQuery({
    queryKey: ['questions', skillId, pool, page],
    queryFn: () =>
      contentService.questions({
        skillId: skillId || undefined,
        pool: pool || undefined,
        page,
        pageSize: 10,
      }),
    placeholderData: keepPreviousData,
  });
  const skill = useMemo(
    () => tree.data?.skills.find((s) => s.id === skillId),
    [tree.data, skillId],
  );
  // Teacher-only page: the study bank lives in Study content and is never shown here.
  const showTests = false;
  const coverage = useQuery({ queryKey: ['content-coverage'], queryFn: contentService.coverage });
  const config = useQuery({ queryKey: ['admin', 'config'], queryFn: adminService.config });
  const minItems = config.data?.content.minItemsPerDifficulty ?? 3;
  const covOf = (id: string) => coverage.data?.find((c) => c.skillId === id);
  const shortCount = (coverage.data ?? []).filter((c) => isShort(c, minItems)).length;

  if (tree.isLoading) return <PageLoader />;
  if (tree.error || !tree.data)
    return <ErrorState message={errorMessage(tree.error)} onRetry={() => tree.refetch()} />;
  const t = tree.data;
  const pages = questions.data
    ? Math.max(1, Math.ceil(questions.data.total / questions.data.pageSize))
    : 1;
  const skillName = (id: string) => t.skills.find((s) => s.id === id)?.name ?? id;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Content"
        description={
          showTests
            ? 'Courses, topics, skills and the question bank. Pre-test and post-test items are kept separate from practice.'
            : 'Courses, topics, skills and practice questions. Study test items are managed by the study team.'
        }
        actions={
          <>
            <Button variant="secondary" size="sm" onClick={() => setAdding('course')}>
              Add course
            </Button>
            <Button variant="secondary" size="sm" onClick={() => setAdding('topic')}>
              Add topic
            </Button>
            <Button variant="secondary" size="sm" onClick={() => setAdding('skill')}>
              Add skill
            </Button>
          </>
        }
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[280px_minmax(0,1fr)]">
        <nav aria-label="Content tree" className="panel h-fit p-3">
          <button
            onClick={() => {
              setSkillId('');
              setPage(1);
            }}
            className={cx(
              'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm font-bold',
              !skillId ? 'bg-pen-light text-pen-dark' : 'hover:bg-ink/5',
            )}
          >
            <FolderTree className="h-4 w-4" /> All questions
          </button>
          {t.courses.map((c) => (
            <div key={c.id} className="mt-3">
              <div className="px-2 text-sm font-bold">{c.title}</div>
              {t.topics
                .filter((tp) => tp.courseId === c.id)
                .sort((a, b) => a.order - b.order)
                .map((tp) => (
                  <div key={tp.id} className="ml-2 mt-1.5 border-l border-rule pl-2">
                    <div className="px-2 text-xs font-bold text-ink-muted">{tp.title}</div>
                    <ul className="mt-0.5">
                      {t.skills
                        .filter((s) => s.topicId === tp.id)
                        .map((s) => (
                          <li key={s.id}>
                            <button
                              onClick={() => {
                                setSkillId(s.id);
                                setPage(1);
                              }}
                              aria-current={skillId === s.id || undefined}
                              className={cx(
                                'w-full rounded-md px-2 py-1 text-left text-sm',
                                skillId === s.id
                                  ? 'bg-pen-light font-bold text-pen-dark'
                                  : 'text-ink-soft hover:bg-ink/5',
                              )}
                            >
                              {s.name}
                              {isShort(covOf(s.id), minItems) && (
                                <span
                                  className="ml-1.5 inline-block h-2 w-2 rounded-full bg-low align-middle"
                                  aria-label="not enough items"
                                />
                              )}
                            </button>
                          </li>
                        ))}
                    </ul>
                  </div>
                ))}
            </div>
          ))}
        </nav>

        <div className="min-w-0 space-y-6">
          {skill && (
            <Panel
              title={skill.name}
              description={
                skill.assistmentsSkillId
                  ? `ASSISTments skill ${skill.assistmentsId ?? ''}: ${skill.assistmentsSkillId}`
                  : 'No DKT skill mapping. This skill will not receive mastery estimates.'
              }
            >
              <h3 className="mb-2 text-sm font-bold">Prerequisites</h3>
              <PrereqEditor key={skill.id + skill.prerequisites.join()} tree={t} skill={skill} />
              <div className="mt-5 border-t border-rule pt-4">
                <SkillCoverageLine c={covOf(skill.id)} min={minItems} />
              </div>
            </Panel>
          )}

          {!skill && coverage.data && (
            <Panel
              title="Question bank coverage"
              description={
                shortCount
                  ? `${shortCount} skills have fewer than ${minItems} practice items at some difficulty. The adaptive engine needs items at every level.`
                  : `Every skill has at least ${minItems} practice items at each difficulty.`
              }
              bodyClassName="p-0"
            >
              <CoverageTable
                showTests={showTests}
                tree={t}
                coverage={coverage.data}
                min={minItems}
                onSelect={(id) => {
                  setSkillId(id);
                  setPage(1);
                }}
              />
            </Panel>
          )}

          <Panel
            title="Questions"
            description={questions.data ? `${questions.data.total} matching` : undefined}
            actions={
              <>
                <Select
                  aria-label="Pool"
                  className="h-8 w-auto py-0 text-sm"
                  value={pool}
                  onChange={(e) => {
                    setPool(e.target.value as typeof pool);
                    setPage(1);
                  }}
                >
                  <option value="">All pools</option>
                  <option value="practice">Practice</option>
                  {showTests && (
                    <>
                      <option value="pretest">Pre-test</option>
                      <option value="posttest">Post-test</option>
                    </>
                  )}
                </Select>
                <Button
                  size="sm"
                  icon={<Plus className="h-4 w-4" />}
                  onClick={() => setEditing('new')}
                >
                  New question
                </Button>
              </>
            }
            bodyClassName="p-0"
          >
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
                  title="No questions yet"
                  body="Add the first question for this selection."
                  action={
                    <Button size="sm" onClick={() => setEditing('new')}>
                      New question
                    </Button>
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
                        <th>Skill</th>
                        <th>Pool</th>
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
                          <td className="min-w-[240px]">
                            {q.text}
                            {q.isDemo && (
                              <Badge tone="marker" className="ml-2">
                                Demo
                              </Badge>
                            )}
                          </td>
                          <td className="whitespace-nowrap">{skillName(q.skillId)}</td>
                          <td>
                            <Badge tone={POOL_TONE[q.pool]}>
                              {q.pool === 'practice'
                                ? 'Practice'
                                : q.pool === 'pretest'
                                  ? 'Pre-test'
                                  : 'Post-test'}
                            </Badge>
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
                            <Button
                              size="sm"
                              variant="ghost"
                              aria-label="Edit question"
                              onClick={() => setEditing(q)}
                            >
                              <Pencil className="h-4 w-4" />
                            </Button>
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
          question={editing === 'new' ? undefined : editing}
          skills={t.skills}
          defaultSkillId={skillId || undefined}
          onClose={() => setEditing(null)}
        />
      )}
      {adding && <AddNodeModal tree={t} kind={adding} onClose={() => setAdding(null)} />}
    </div>
  );
}
