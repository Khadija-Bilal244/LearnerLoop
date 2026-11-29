/** Study pre-test and post-test (UC-04, UC-06) and condition assignment after the pre-test. */
import { Router } from 'express';
import { z } from 'zod';
import { AssessmentResultModel, EnrollmentModel, QuestionModel } from '../models/index.js';
import { ah, newId, nowIso } from '../lib/util.js';
import { conflict, notFound } from '../lib/errors.js';
import { currentUser, requireRole } from '../middleware/auth.js';
import { audit } from '../services/audit.js';
import { getStudy } from '../services/platform.js';
import { latestEnrollment, toEnrollment } from '../services/learning.js';
import { isCorrect, publicQuestion, toQuestion } from '../services/grading.js';
import { assignCondition, stratumOf } from '../services/assignment.js';
import type { Assessment, AssessmentKind, Condition } from '../types/contract.js';

export const assessmentsRouter = Router();
assessmentsRouter.use(requireRole('student'));

/** Time allowed for each test (report Table 5.3: 21 items, 25 minutes). */
export const TEST_TIME_LIMIT_SEC = 25 * 60;

const kindSchema = z.enum(['pretest', 'posttest']);
const label = (k: AssessmentKind) => (k === 'pretest' ? 'pre-test' : 'post-test');

async function itemsFor(kind: AssessmentKind, topicIds: string[]) {
  const study = await getStudy();
  const order = study.skills.map((k) => k.skillId);
  const docs = await QuestionModel.find({
    pool: kind,
    status: 'published',
    topicId: { $in: topicIds },
  }).lean();
  return docs
    .map(toQuestion)
    .sort(
      (a, b) =>
        order.indexOf(a.skillId) - order.indexOf(b.skillId) ||
        a.difficulty - b.difficulty ||
        a.id.localeCompare(b.id),
    );
}

assessmentsRouter.get(
  '/:kind',
  ah(async (req, res) => {
    const kind = kindSchema.parse(req.params.kind);
    const e = await latestEnrollment(currentUser(req).id);
    if (!e) throw notFound("You haven't joined a study.");
    if (e.stage !== kind) throw conflict(`The ${label(kind)} isn't available at this stage.`);
    const qs = await itemsFor(kind, e.studyTopicIds ?? []);
    const body: Assessment = {
      id: `as_${e.studyId}_${kind}`,
      kind,
      title: kind === 'pretest' ? 'Pre-test' : 'Post-test',
      instructions:
        'Answer each question on your own. No tutor or hints are available. You can move between questions and change answers until you submit.',
      timeLimitSec: TEST_TIME_LIMIT_SEC,
      questions: qs.map(publicQuestion),
    };
    res.json(body);
  }),
);

const submitSchema = z.object({
  answers: z
    .array(
      z.object({
        questionId: z.string().max(80),
        answer: z.string().max(200),
        answeredAt: z.string().max(40).optional(),
      }),
    )
    .max(200),
});

assessmentsRouter.post(
  '/:kind/submit',
  ah(async (req, res) => {
    const kind = kindSchema.parse(req.params.kind);
    const u = currentUser(req);
    const { answers } = submitSchema.parse(req.body);
    const e = await latestEnrollment(u.id);
    if (!e) throw notFound("You haven't joined a study.");
    if (e.stage !== kind)
      throw conflict(`The ${label(kind)} has already been submitted or isn't available yet.`);

    const qs = await itemsFor(kind, e.studyTopicIds ?? []);
    const graded = qs.map((q) => {
      const a = answers.find((x) => x.questionId === q.id);
      return {
        questionId: q.id,
        skillId: q.skillId,
        answer: a?.answer ?? '',
        correct: a ? isCorrect(q, a.answer) : false,
        answeredAt: a?.answeredAt ?? '',
      };
    });
    const correct = graded.filter((g) => g.correct).length;
    const scorePct = qs.length ? (correct / qs.length) * 100 : 0;
    const submittedAt = nowIso();
    // Guard against a double submit racing: only the request that moves the stage wins.
    const next = kind === 'pretest' ? 'learning' : 'complete';
    const moved = await EnrollmentModel.findOneAndUpdate(
      { id: e.id, stage: kind },
      { $set: { stage: next, [`${kind}SubmittedAt`]: submittedAt, [`${kind}Pct`]: scorePct } },
      { new: true },
    );
    if (!moved) throw conflict(`The ${label(kind)} has already been submitted.`);
    await AssessmentResultModel.create({
      id: newId('ar'),
      userId: u.id,
      participantId: e.participantId,
      studyId: e.studyId,
      kind,
      answers: graded,
      correct,
      total: qs.length,
      scorePct,
      submittedAt,
    });

    if (kind === 'pretest') {
      const study = await getStudy();
      let condition = moved.condition as Condition | null;
      let method: string = study.assignment;
      const stratum = stratumOf(scorePct);
      if (condition) {
        method = 'researcher_override';
      } else {
        const scope: Record<string, unknown> = {
          studyId: e.studyId,
          condition: { $ne: null },
          id: { $ne: e.id },
        };
        if (study.assignment === 'stratified_random') scope.assignmentStratum = stratum;
        const counts = { adaptive: 0, non_adaptive: 0 } as Record<Condition, number>;
        const agg = await EnrollmentModel.find(scope, { condition: 1 }).lean();
        for (const r of agg) if (r.condition) counts[r.condition as Condition] += 1;
        condition = assignCondition({
          method: study.assignment,
          seed: study.assignmentSeed,
          participantId: e.participantId,
          pretestPct: scorePct,
          counts,
        }).condition;
      }
      moved.condition = condition;
      moved.assignedAt = nowIso();
      moved.assignmentMethod = method;
      moved.assignmentStratum = stratum;
      await moved.save();
      await audit(
        { name: 'system', role: 'admin' },
        'experiment.assigned',
        e.participantId,
        'experiment',
        'info',
        `method=${method}, stratum=${stratum}`,
      );
    } else {
      await audit(
        { name: e.participantId, role: 'student' },
        'study.completed',
        e.participantId,
        'experiment',
      );
    }
    res.json(toEnrollment(moved.toObject()));
  }),
);
