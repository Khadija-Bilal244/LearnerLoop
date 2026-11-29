/**
 * Curriculum and question banks.
 *  /content/*  the teacher's curriculum and everyday practice bank (UC-18, UC-19)
 *  /study/*    the researcher's study topic, skill map and study bank (UC-20)
 * The two banks never mix: teachers cannot read or write study items and vice versa.
 */
import { Router } from 'express';
import { z } from 'zod';
import { CourseModel, QuestionModel, SkillModel, StudyModel, TopicModel } from '../models/index.js';
import { ah, newId, nowIso } from '../lib/util.js';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { actorOf, requireAuth, requireRole } from '../middleware/auth.js';
import { audit } from '../services/audit.js';
import { getStudy, getTree, toSkill } from '../services/platform.js';
import { toQuestion } from '../services/grading.js';
import type {
  BankCoverage,
  Paginated,
  Question,
  StudyBankCoverage,
  StudyContent,
} from '../types/contract.js';

export const contentRouter = Router();
export const studyContentRouter = Router();

const STUDY_POOLS = ['study_practice', 'pretest', 'posttest'] as const;
const teacher = requireRole('teacher');

// ------------------------------------------------------------ question validation
const optionSchema = z.object({
  id: z.string().trim().min(1).max(20),
  text: z.string().trim().min(1).max(300),
});
const questionBase = z.object({
  skillId: z.string().trim().min(1).max(60),
  type: z.enum(['mcq', 'numeric']),
  text: z.string().trim().min(5, 'Write the question.').max(2000),
  options: z.array(optionSchema).max(8).optional(),
  correctAnswer: z.string().trim().min(1, 'Give the correct answer.').max(200),
  tolerance: z.number().min(0).max(1000).optional(),
  explanation: z.string().trim().max(2000).optional().default(''),
  difficulty: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  supportingSkillIds: z.array(z.string().max(60)).max(10).optional(),
  expectedSeconds: z.number().int().min(5).max(3600).optional(),
  status: z.enum(['draft', 'published', 'archived']).default('draft'),
  pool: z.enum(['practice', 'study_practice', 'pretest', 'posttest']).default('practice'),
  isDemo: z.boolean().optional().default(false),
});
type QuestionInput = z.infer<typeof questionBase>;

/** Rules that depend on several fields together. */
function checkQuestion(q: QuestionInput) {
  if (q.type === 'mcq') {
    const opts = q.options ?? [];
    if (opts.length < 2)
      throw badRequest('Some fields need attention.', { options: 'Give at least two options.' });
    if (new Set(opts.map((o) => o.id)).size !== opts.length)
      throw badRequest('Some fields need attention.', { options: 'Option ids must be unique.' });
    if (!opts.some((o) => o.id === q.correctAnswer))
      throw badRequest('Some fields need attention.', {
        correctAnswer: 'Mark one of the options as correct.',
      });
  } else {
    if (!Number.isFinite(Number(q.correctAnswer)))
      throw badRequest('Some fields need attention.', { correctAnswer: 'The answer must be a number.' });
    q.options = undefined;
  }
}

async function placeQuestion(skillId: string) {
  const skill = await SkillModel.findOne({ id: skillId }).lean();
  if (!skill) throw badRequest('Choose a valid skill.', { skillId: 'Choose a valid skill.' });
  const topic = await TopicModel.findOne({ id: skill.topicId }).lean();
  if (!topic) throw badRequest('The skill has no topic.');
  return { topicId: topic.id, courseId: topic.courseId };
}

const pageQuery = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(10),
  skillId: z.string().max(60).optional(),
  topicId: z.string().max(60).optional(),
  status: z.enum(['draft', 'published', 'archived']).optional(),
  pool: z.enum(['practice', 'study_practice', 'pretest', 'posttest']).optional(),
  search: z.string().max(100).optional(),
});

async function paginate(
  filter: Record<string, unknown>,
  page: number,
  pageSize: number,
): Promise<Paginated<Question>> {
  const [total, docs] = await Promise.all([
    QuestionModel.countDocuments(filter),
    QuestionModel.find(filter)
      .sort({ skillId: 1, pool: 1, difficulty: 1, id: 1 })
      .skip((page - 1) * pageSize)
      .limit(pageSize)
      .lean(),
  ]);
  return { items: docs.map(toQuestion), total, page, pageSize };
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ------------------------------------------------------------ curriculum (teacher)
contentRouter.get(
  '/tree',
  requireAuth,
  ah(async (_req, res) => res.json(await getTree())),
);

contentRouter.get(
  '/coverage',
  teacher,
  ah(async (_req, res) => {
    const tree = await getTree();
    const rows = await QuestionModel.find(
      { pool: 'practice', status: 'published' },
      { skillId: 1, difficulty: 1 },
    ).lean();
    const out: BankCoverage[] = tree.skills.map((s) => {
      const by = (d: number) => rows.filter((q) => q.skillId === s.id && q.difficulty === d).length;
      // The teacher's view never includes the study bank.
      return { skillId: s.id, practice: { 1: by(1), 2: by(2), 3: by(3) }, pretest: 0, posttest: 0 };
    });
    res.json(out);
  }),
);

contentRouter.post(
  '/courses',
  teacher,
  ah(async (req, res) => {
    const b = z
      .object({
        title: z.string().trim().min(2).max(120),
        description: z.string().trim().max(1000).default(''),
        status: z.enum(['draft', 'published', 'archived']).default('published'),
      })
      .parse(req.body);
    const c = await CourseModel.create({ id: newId('c'), ...b });
    await audit(actorOf(req), 'content.course_created', b.title, 'content');
    res.status(201).json({ id: c.id, title: c.title, description: c.description ?? '', status: c.status });
  }),
);

contentRouter.post(
  '/topics',
  teacher,
  ah(async (req, res) => {
    const b = z
      .object({
        courseId: z.string().max(60),
        title: z.string().trim().min(2).max(120),
        description: z.string().trim().max(1000).optional(),
        order: z.number().int().min(0).max(10_000).optional(),
      })
      .parse(req.body);
    if (!(await CourseModel.exists({ id: b.courseId })))
      throw badRequest('Choose a valid course.', { courseId: 'Choose a valid course.' });
    const order = b.order ?? (await TopicModel.countDocuments({ courseId: b.courseId })) + 1;
    const t = await TopicModel.create({ id: newId('t'), ...b, order });
    await audit(actorOf(req), 'content.topic_created', b.title, 'content');
    res.status(201).json({
      id: t.id,
      courseId: t.courseId,
      title: t.title,
      description: t.description ?? undefined,
      order: t.order,
    });
  }),
);

const skillSchema = z.object({
  topicId: z.string().max(60),
  name: z.string().trim().min(2).max(160),
  description: z.string().trim().max(1000).optional(),
  prerequisites: z.array(z.string().max(60)).max(20).default([]),
  assistmentsId: z.number().int().positive().optional(),
  assistmentsSkillId: z.string().max(200).optional(),
});

async function checkPrereqs(pre: string[], selfId?: string) {
  if (selfId && pre.includes(selfId))
    throw badRequest('A skill cannot be its own prerequisite.', {
      prerequisites: 'A skill cannot be its own prerequisite.',
    });
  if (pre.length && (await SkillModel.countDocuments({ id: { $in: pre } })) !== new Set(pre).size)
    throw badRequest('Some prerequisites do not exist.', {
      prerequisites: 'Some prerequisites do not exist.',
    });
  if (selfId) {
    // Reject cycles: none of the new prerequisites may (transitively) depend on this skill.
    const all = await SkillModel.find({}, { id: 1, prerequisites: 1 }).lean();
    const map = new Map(all.map((s) => [s.id, s.id === selfId ? pre : (s.prerequisites ?? [])]));
    const seen = new Set<string>();
    const stack = [...pre];
    while (stack.length) {
      const cur = stack.pop()!;
      if (cur === selfId)
        throw badRequest('These prerequisites would create a loop.', {
          prerequisites: 'These prerequisites would create a loop.',
        });
      if (seen.has(cur)) continue;
      seen.add(cur);
      stack.push(...(map.get(cur) ?? []));
    }
  }
}

contentRouter.post(
  '/skills',
  teacher,
  ah(async (req, res) => {
    const b = skillSchema.parse(req.body);
    if (!(await TopicModel.exists({ id: b.topicId })))
      throw badRequest('Choose a valid topic.', { topicId: 'Choose a valid topic.' });
    await checkPrereqs(b.prerequisites);
    const s = await SkillModel.create({ id: newId('sk'), ...b });
    await audit(actorOf(req), 'content.skill_created', b.name, 'content');
    res.status(201).json(toSkill(s.toObject()));
  }),
);

contentRouter.patch(
  '/skills/:id',
  teacher,
  ah(async (req, res) => {
    const b = skillSchema.partial().parse(req.body);
    const s = await SkillModel.findOne({ id: req.params.id });
    if (!s) throw notFound('Skill not found.');
    if (b.topicId && !(await TopicModel.exists({ id: b.topicId })))
      throw badRequest('Choose a valid topic.', { topicId: 'Choose a valid topic.' });
    if (b.prerequisites) await checkPrereqs(b.prerequisites, s.id);
    s.set(b);
    await s.save();
    await audit(actorOf(req), 'content.skill_updated', s.name, 'content');
    res.json(toSkill(s.toObject()));
  }),
);

contentRouter.get(
  '/questions',
  teacher,
  ah(async (req, res) => {
    const q = pageQuery.parse(req.query);
    if (q.pool && q.pool !== 'practice')
      throw forbidden('The study bank is managed by the study team in Study content.');
    const filter: Record<string, unknown> = { pool: 'practice' };
    if (q.skillId) filter.skillId = q.skillId;
    if (q.topicId) filter.topicId = q.topicId;
    if (q.status) filter.status = q.status;
    if (q.search?.trim()) filter.text = { $regex: escapeRe(q.search.trim()), $options: 'i' };
    res.json(await paginate(filter, q.page, q.pageSize));
  }),
);

contentRouter.post(
  '/questions',
  teacher,
  ah(async (req, res) => {
    const b = questionBase.parse(req.body);
    if (b.pool !== 'practice')
      throw forbidden('The study bank is managed by the study team in Study content.');
    checkQuestion(b);
    const place = await placeQuestion(b.skillId);
    const u = actorOf(req);
    const doc = await QuestionModel.create({
      ...b,
      ...place,
      id: newId('q'),
      version: 1,
      createdBy: u.name,
      updatedAt: nowIso(),
    });
    await audit(u, 'content.question_created', doc.id, 'content');
    res.status(201).json(toQuestion(doc.toObject()));
  }),
);

contentRouter.patch(
  '/questions/:id',
  teacher,
  ah(async (req, res) => {
    const doc = await QuestionModel.findOne({ id: req.params.id });
    if (!doc || doc.pool !== 'practice') throw notFound('Question not found.');
    const patch = questionBase.partial().parse(req.body);
    if (patch.pool && patch.pool !== 'practice')
      throw forbidden('Practice items cannot be moved into the study bank.');
    const merged = questionBase.parse({ ...toQuestion(doc.toObject()), ...patch });
    checkQuestion(merged);
    const place = await placeQuestion(merged.skillId);
    doc.set({ ...merged, ...place, version: (doc.version ?? 1) + 1, updatedAt: nowIso() });
    if (merged.type === 'numeric') doc.set('options', undefined);
    await doc.save();
    await audit(actorOf(req), 'content.question_updated', `${doc.id} v${doc.version}`, 'content');
    res.json(toQuestion(doc.toObject()));
  }),
);

// ------------------------------------------------------------ study content (researcher)
const researcher = requireRole('researcher');
studyContentRouter.use(researcher);

async function studyCoverage(skillIds: string[]): Promise<StudyBankCoverage[]> {
  const rows = await QuestionModel.find(
    { pool: { $in: STUDY_POOLS }, status: 'published', skillId: { $in: skillIds } },
    { skillId: 1, pool: 1, difficulty: 1 },
  ).lean();
  return skillIds.map((sid) => {
    const mine = rows.filter((q) => q.skillId === sid);
    const by = (d: number) => mine.filter((q) => q.pool === 'study_practice' && q.difficulty === d).length;
    return {
      skillId: sid,
      studyPractice: { 1: by(1), 2: by(2), 3: by(3) },
      pretest: mine.filter((q) => q.pool === 'pretest').length,
      posttest: mine.filter((q) => q.pool === 'posttest').length,
    };
  });
}

async function editableStudy() {
  const study = await getStudy();
  if (study.lockedAt)
    throw conflict('Study content is frozen while the protocol is locked.', 'PROTOCOL_LOCKED');
  return study;
}

studyContentRouter.get(
  '/content',
  ah(async (_req, res) => {
    const study = await getStudy();
    const topicId = study.topicIds[0];
    const topic = await TopicModel.findOne({ id: topicId }).lean();
    const body: StudyContent = {
      studyId: study.studyId,
      title: study.title,
      topicId,
      topicTitle: topic?.title ?? topicId,
      locked: !!study.lockedAt,
      skills: study.skills,
      coverage: await studyCoverage(study.skills.map((k) => k.skillId)),
    };
    res.json(body);
  }),
);

studyContentRouter.patch(
  '/skills/:id',
  ah(async (req, res) => {
    const { prerequisites } = z
      .object({ prerequisites: z.array(z.string().max(60)).max(20) })
      .parse(req.body);
    const study = await editableStudy();
    const ids = study.skills.map((k) => k.skillId);
    const k = study.skills.find((x) => x.skillId === req.params.id);
    if (!k) throw notFound('This skill is not part of the study.');
    if (prerequisites.includes(k.skillId)) throw badRequest('A skill cannot be its own prerequisite.');
    if (prerequisites.some((p) => !ids.includes(p)))
      throw badRequest("Prerequisites must be skills in the study's topic.");
    // Reject loops inside the study map.
    const map = new Map(
      study.skills.map((s) => [s.skillId, s.skillId === k.skillId ? prerequisites : s.prerequisites]),
    );
    const seen = new Set<string>();
    const stack = [...prerequisites];
    while (stack.length) {
      const cur = stack.pop()!;
      if (cur === k.skillId) throw badRequest('These prerequisites would create a loop.');
      if (seen.has(cur)) continue;
      seen.add(cur);
      stack.push(...(map.get(cur) ?? []));
    }
    const skills = study.skills.map((s) =>
      s.skillId === k.skillId ? { ...s, prerequisites: [...new Set(prerequisites)] } : s,
    );
    await StudyModel.updateOne({ studyId: study.studyId }, { $set: { skills } });
    await audit(
      actorOf(req),
      'study.skill_map_updated',
      k.name,
      'experiment',
      'info',
      `prerequisites=${prerequisites.length}`,
    );
    res.json(skills.find((s) => s.skillId === k.skillId));
  }),
);

studyContentRouter.get(
  '/questions',
  ah(async (req, res) => {
    const q = pageQuery.parse(req.query);
    const study = await getStudy();
    const filter: Record<string, unknown> = {
      pool: q.pool && q.pool !== 'practice' ? q.pool : { $in: STUDY_POOLS },
      skillId: { $in: study.skills.map((k) => k.skillId) },
    };
    if (q.pool === 'practice') throw forbidden('The practice bank is managed by teachers in Content.');
    if (q.skillId) filter.skillId = q.skillId;
    if (q.status) filter.status = q.status;
    if (q.search?.trim()) filter.text = { $regex: escapeRe(q.search.trim()), $options: 'i' };
    res.json(await paginate(filter, q.page, q.pageSize));
  }),
);

function checkStudyItem(b: QuestionInput, studySkillIds: string[]) {
  if (!(STUDY_POOLS as readonly string[]).includes(b.pool))
    throw badRequest('Choose study practice, pre-test or post-test.', {
      pool: 'Choose study practice, pre-test or post-test.',
    });
  if (!studySkillIds.includes(b.skillId))
    throw badRequest("Choose a skill from the study's topic.", {
      skillId: "Choose a skill from the study's topic.",
    });
}

studyContentRouter.post(
  '/questions',
  ah(async (req, res) => {
    const study = await editableStudy();
    const b = questionBase.parse({ pool: 'study_practice', ...req.body });
    checkStudyItem(
      b,
      study.skills.map((k) => k.skillId),
    );
    checkQuestion(b);
    const place = await placeQuestion(b.skillId);
    const u = actorOf(req);
    const doc = await QuestionModel.create({
      ...b,
      ...place,
      id: newId('sq'),
      version: 1,
      createdBy: u.name,
      updatedAt: nowIso(),
    });
    await audit(u, 'study.question_created', `${doc.id} (${doc.pool})`, 'experiment');
    res.status(201).json(toQuestion(doc.toObject()));
  }),
);

studyContentRouter.patch(
  '/questions/:id',
  ah(async (req, res) => {
    const study = await editableStudy();
    const doc = await QuestionModel.findOne({ id: req.params.id });
    if (!doc || !(STUDY_POOLS as readonly string[]).includes(doc.pool))
      throw notFound('Study question not found.');
    const patch = questionBase.partial().parse(req.body);
    const merged = questionBase.parse({ ...toQuestion(doc.toObject()), ...patch });
    checkStudyItem(
      merged,
      study.skills.map((k) => k.skillId),
    );
    checkQuestion(merged);
    const place = await placeQuestion(merged.skillId);
    doc.set({ ...merged, ...place, version: (doc.version ?? 1) + 1, updatedAt: nowIso() });
    if (merged.type === 'numeric') doc.set('options', undefined);
    await doc.save();
    await audit(
      actorOf(req),
      'study.question_updated',
      `${doc.id} v${doc.version} (${doc.pool})`,
      'experiment',
    );
    res.json(toQuestion(doc.toObject()));
  }),
);
