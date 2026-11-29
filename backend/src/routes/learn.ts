/** Everyday learning home (UC-13): topics, mastery, a recommendation and recent sessions. */
import { Router } from 'express';
import { SessionModel } from '../models/index.js';
import { ah } from '../lib/util.js';
import { currentUser, requireRole } from '../middleware/auth.js';
import { getConfig, getTree } from '../services/platform.js';
import { lockedTopicsFor, masteryFor, summaryOf } from '../services/learning.js';
import { PRIOR } from '../services/mastery.js';
import type { LearnOverview, PracticeScope } from '../types/contract.js';

export const learnRouter = Router();
learnRouter.use(requireRole('student'));

learnRouter.get(
  '/overview',
  ah(async (req, res) => {
    const u = currentUser(req);
    const [tree, cfg, locked] = await Promise.all([getTree(), getConfig(), lockedTopicsFor(u.id)]);
    const { history, result, snapshot } = await masteryFor(u.id, tree.skills);
    const est = result.estimates;
    const practiced = new Set(history.map((h) => h.skillId));
    const { lowBelow, highAbove } = cfg.mastery;

    const topics = [...tree.topics]
      .sort((a, b) => a.order - b.order)
      .map((t) => {
        const skills = tree.skills.filter((s) => s.topicId === t.id);
        const ids = new Set(skills.map((s) => s.id));
        const seen = skills.some((s) => practiced.has(s.id));
        return {
          topicId: t.id,
          title: t.title,
          description: t.description,
          skillCount: skills.length,
          meanMastery:
            seen && skills.length
              ? skills.reduce((a, s) => a + (est[s.id] ?? PRIOR), 0) / skills.length
              : null,
          secureCount: skills.filter((s) => (est[s.id] ?? PRIOR) > highAbove).length,
          answered: history.filter((h) => ids.has(h.skillId)).length,
          locked: locked.includes(t.id),
        };
      });

    // Weakest skill the learner is ready for (prerequisites at least developing), outside paused topics.
    const p = (id: string) => est[id] ?? PRIOR;
    const rec = tree.skills
      .filter((s) => !locked.includes(s.topicId) && p(s.id) <= highAbove)
      .filter((s) =>
        s.prerequisites.every((pr) => p(pr) >= lowBelow || (!practiced.has(pr) && p(pr) >= PRIOR)),
      )
      .sort((a, b) => (practiced.has(b.id) ? 1 : 0) - (practiced.has(a.id) ? 1 : 0) || p(a.id) - p(b.id))[0];

    const recent = await SessionModel.find({ userId: u.id, mode: 'practice', answered: { $gt: 0 } })
      .sort({ startedAt: -1 })
      .limit(5)
      .lean();
    const sessionCount = await SessionModel.countDocuments({ userId: u.id, answered: { $gt: 0 } });
    const open = await SessionModel.findOne({
      userId: u.id,
      mode: 'practice',
      completed: false,
      current: { $ne: null },
    })
      .sort({ startedAt: -1 })
      .lean();

    const body: LearnOverview = {
      mastery: history.length ? snapshot : null,
      topics,
      recommendation: rec
        ? {
            skillId: rec.id,
            skillName: rec.name,
            topicId: rec.topicId,
            reason: practiced.has(rec.id)
              ? `Your estimate here is ${p(rec.id).toFixed(2)}, the lowest of the skills you're ready for.`
              : "You haven't practised this yet, and you're ready for it.",
          }
        : null,
      recentSessions: await Promise.all(recent.map((s) => summaryOf(s as never, tree, cfg))),
      practicedSkillIds: [...practiced],
      totals: {
        answered: history.length,
        correct: history.filter((h) => h.correct).length,
        sessions: sessionCount,
      },
      activeSessionId: open?.sessionId,
      activeSessionScope: open?.scope?.label
        ? ({
            label: open.scope.label,
            topicId: open.scope.topicId ?? undefined,
            skillId: open.scope.skillId ?? undefined,
          } as PracticeScope)
        : undefined,
    };
    res.json(body);
  }),
);
