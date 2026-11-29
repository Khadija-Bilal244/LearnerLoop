import { studyContentService } from '@/services/study-content';
import { useFieldArray, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { contentService, type QuestionInput } from '@/services/content';
import { Button, Checkbox, Field, Input, Modal, Notice, Select, Textarea } from '@/components/ui';
import { useToast } from '@/context/ToastContext';
import { errorMessage } from '@/lib/api';
import { POOL_LABEL, STUDY_POOLS, type Question, type QuestionPool, type Skill } from '@/types';

const schema = z
  .object({
    skillId: z.string().min(1, 'Choose a skill.'),
    type: z.enum(['mcq', 'numeric']),
    text: z.string().trim().min(5, 'Write the question.'),
    options: z.array(z.object({ id: z.string(), text: z.string().trim() })),
    correctAnswer: z.string().trim().min(1, 'Give the correct answer.'),
    tolerance: z.coerce.number().min(0).optional(),
    explanation: z.string().trim().min(5, 'Add an explanation shown after answering.'),
    difficulty: z.coerce.number().int().min(1).max(3),
    expectedSeconds: z.coerce.number().int().min(10).max(1800).optional(),
    pool: z.enum(['practice', 'study_practice', 'pretest', 'posttest']),
    status: z.enum(['draft', 'published', 'archived']),
    isDemo: z.boolean(),
  })
  .superRefine((v, ctx) => {
    if (v.type === 'mcq') {
      const filled = v.options.filter((o) => o.text);
      if (filled.length < 2)
        ctx.addIssue({ code: 'custom', path: ['options'], message: 'Add at least two options.' });
      if (!v.options.some((o) => o.id === v.correctAnswer && o.text))
        ctx.addIssue({
          code: 'custom',
          path: ['correctAnswer'],
          message: 'Mark one filled option as correct.',
        });
    } else if (!Number.isFinite(Number(v.correctAnswer))) {
      ctx.addIssue({
        code: 'custom',
        path: ['correctAnswer'],
        message: 'Numeric answers must be a number.',
      });
    }
  });
type Form = z.infer<typeof schema>;

const letter = (i: number) => String.fromCharCode(97 + i);

export function QuestionEditor({
  question,
  skills,
  defaultSkillId,
  bank = 'practice',
  defaultPool,
  onClose,
}: {
  question?: Question;
  skills: Skill[];
  defaultSkillId?: string;
  /** `practice`: the teacher's everyday bank. `study`: the researcher's separate study bank. */
  bank?: 'practice' | 'study';
  defaultPool?: QuestionPool;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const pools: QuestionPool[] = bank === 'study' ? STUDY_POOLS : ['practice'];
  const { register, handleSubmit, watch, control, setValue, formState } = useForm<Form>({
    resolver: zodResolver(schema),
    defaultValues: question
      ? {
          ...question,
          options: question.options ?? [
            { id: 'a', text: '' },
            { id: 'b', text: '' },
          ],
          correctAnswer: question.correctAnswer ?? '',
          explanation: question.explanation ?? '',
        }
      : {
          skillId: defaultSkillId ?? '',
          type: 'mcq',
          text: '',
          options: [0, 1, 2, 3].map((i) => ({ id: letter(i), text: '' })),
          correctAnswer: '',
          explanation: '',
          difficulty: 2,
          pool: defaultPool && pools.includes(defaultPool) ? defaultPool : pools[0],
          status: 'draft',
          isDemo: false,
        },
  });
  const opts = useFieldArray({ control, name: 'options' });
  const type = watch('type');
  const correct = watch('correctAnswer');

  const save = useMutation({
    mutationFn: (v: Form) => {
      const payload: QuestionInput = {
        ...v,
        difficulty: v.difficulty as 1 | 2 | 3,
        options: v.type === 'mcq' ? v.options.filter((o) => o.text) : undefined,
        tolerance: v.type === 'numeric' ? (v.tolerance ?? 0) : undefined,
      };
      const svc = bank === 'study' ? studyContentService : contentService;
      return question ? svc.updateQuestion(question.id, payload) : svc.createQuestion(payload);
    },
    onSuccess: () => {
      if (bank === 'study') {
        qc.invalidateQueries({ queryKey: ['study-questions'] });
        qc.invalidateQueries({ queryKey: ['study-content'] });
      } else {
        qc.invalidateQueries({ queryKey: ['questions'] });
        qc.invalidateQueries({ queryKey: ['content-coverage'] });
      }
      toast(question ? 'Question saved as a new version.' : 'Question created.');
      onClose();
    },
  });

  const e = formState.errors;
  return (
    <Modal
      open
      size="lg"
      onClose={onClose}
      title={question ? `Edit question (v${question.version})` : 'New question'}
      description={
        question
          ? 'Saving creates a new version. Earlier responses keep their original version.'
          : undefined
      }
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={save.isPending} onClick={handleSubmit((v) => save.mutate(v))}>
            {question ? 'Save new version' : 'Create question'}
          </Button>
        </>
      }
    >
      <form className="space-y-4" onSubmit={handleSubmit((v) => save.mutate(v))} noValidate>
        {save.error && <Notice tone="low">{errorMessage(save.error)}</Notice>}
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Skill" error={e.skillId?.message} className="sm:col-span-2">
            {(p) => (
              <Select {...p} {...register('skillId')}>
                <option value="">Choose a skill</option>
                {skills.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field
            label={bank === 'study' ? 'Study bank' : 'Pool'}
            hint={
              bank === 'study' ? 'Used only by the study.' : 'Everyday practice for all students.'
            }
          >
            {(p) => (
              <Select {...p} {...register('pool')}>
                {pools.map((pl) => (
                  <option key={pl} value={pl}>
                    {POOL_LABEL[pl]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>
        <Field label="Question" error={e.text?.message}>
          {(p) => <Textarea {...p} {...register('text')} />}
        </Field>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Type">
            {(p) => (
              <Select
                {...p}
                {...register('type', {
                  onChange: () => setValue('correctAnswer', ''),
                })}
              >
                <option value="mcq">Multiple choice</option>
                <option value="numeric">Numeric</option>
              </Select>
            )}
          </Field>
          <Field label="Difficulty">
            {(p) => (
              <Select {...p} {...register('difficulty')}>
                <option value={1}>1, easier</option>
                <option value={2}>2, standard</option>
                <option value={3}>3, harder</option>
              </Select>
            )}
          </Field>
          <Field label="Time (s)" optional error={e.expectedSeconds?.message}>
            {(p) => (
              <Input
                {...p}
                type="number"
                {...register('expectedSeconds', {
                  setValueAs: (v) => (v === '' ? undefined : Number(v)),
                })}
              />
            )}
          </Field>
        </div>

        {type === 'mcq' ? (
          <fieldset>
            <legend className="label">Options (select the correct one)</legend>
            <div className="space-y-2">
              {opts.fields.map((f, i) => (
                <div key={f.id} className="flex items-center gap-2">
                  <input
                    type="radio"
                    aria-label={`Option ${letter(i).toUpperCase()} is correct`}
                    className="h-4 w-4 accent-high"
                    checked={correct === watch(`options.${i}.id`)}
                    onChange={() =>
                      setValue('correctAnswer', watch(`options.${i}.id`), { shouldValidate: true })
                    }
                  />
                  <span className="w-5 font-bold text-ink-muted">{letter(i).toUpperCase()}</span>
                  <Input
                    aria-label={`Option ${letter(i).toUpperCase()}`}
                    {...register(`options.${i}.text`)}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label="Remove option"
                    disabled={opts.fields.length <= 2}
                    onClick={() => opts.remove(i)}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              ))}
            </div>
            {opts.fields.length < 6 && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="mt-2"
                icon={<Plus className="h-4 w-4" />}
                onClick={() =>
                  opts.append({
                    id: letter(opts.fields.length) + Date.now().toString(36).slice(-2),
                    text: '',
                  })
                }
              >
                Add option
              </Button>
            )}
            {(e.options?.message || e.options?.root?.message || e.correctAnswer?.message) && (
              <p className="mt-1.5 text-sm text-low" role="alert">
                {e.options?.message ?? e.options?.root?.message ?? e.correctAnswer?.message}
              </p>
            )}
          </fieldset>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Correct answer" error={e.correctAnswer?.message}>
              {(p) => <Input {...p} inputMode="decimal" {...register('correctAnswer')} />}
            </Field>
            <Field label="Tolerance (±)" hint="0 means exact match." optional>
              {(p) => <Input {...p} type="number" step="any" {...register('tolerance')} />}
            </Field>
          </div>
        )}

        <Field
          label="Explanation"
          error={e.explanation?.message}
          hint="Shown after a practice answer. Not shown in tests."
        >
          {(p) => <Textarea {...p} {...register('explanation')} />}
        </Field>
        <div className="flex flex-wrap items-center gap-6">
          <Field label="Status" className="w-48">
            {(p) => (
              <Select {...p} {...register('status')}>
                <option value="draft">Draft</option>
                <option value="published">Published</option>
                <option value="archived">Archived</option>
              </Select>
            )}
          </Field>
          <Checkbox
            label="Demonstration item"
            description="Not part of the research assessment set."
            {...register('isDemo')}
          />
        </div>
      </form>
    </Modal>
  );
}
