/** Teacher class view (UC-25). Everyday practice data only; study data never appears here. */
import { Router } from 'express';
import {
  AttemptModel,
  EnrollmentModel,
  MasterySnapshotModel,
  SessionModel,
  UserModel,
} from '../models/index.js';
import { ah } from '../lib/util.js';
import { requireRole } from '../middleware/auth.js';
import { getConfig, getTree } from '../services/platform.js';
import type { ClassInsights, LearnerRow, SkillInsight } from '../types/contract.js';

export const teachRouter = Router();

teachRouter.get(
  '/insights',
  requireRole('teacher', 'researcher', 'admin'),
  ah(async (_req, res) => {
    const [tree, cfg] = await Promise.all([getTree(), getConfig()]);
    const students = await UserModel.find(
      { role: 'student', active: true },
      { id: 1, participantId: 1 },
    ).lean();
    const ids = students.map((s) => s.id);
    const attempts = await AttemptModel.find(
      { userId: { $in: ids }, context: 'practice' },
      { userId: 1, skillId: 1, correct: 1, at: 1 },
    ).lean();
    const weekAgo = new Date(Date.now() - 7 * 864e5).toISOString();
    const active = await EnrollmentModel.find(
      { userId: { $in: ids }, stage: { $nin: ['complete', 'withdrawn'] } },
      { userId: 1 },
    ).lean();
    const inStudy = new Set(active.map((e) => e.userId));

    type L = {
      pid: string;
      est: Record<string, number>;
      att: Record<string, [number, number]>;
      sessions: number;
      last: string;
      inStudy: boolean;
    };
    const learners: L[] = [];
    for (const s of students) {
      const mine = attempts.filter((a) => a.userId === s.id);
      if (!mine.length) continue;
      const att: Record<string, [number, number]> = {};
      for (const a of mine) {
        const x = (att[a.skillId] ??= [0, 0]);
        x[0] += 1;
        if (a.correct) x[1] += 1;
      }
      // Latest stored estimate for the skills this learner practised.
      const snap = await MasterySnapshotModel.findOne({ userId: s.id }).sort({ computedAt: -1 }).lean();
      const all = Object.fromEntries((snap?.estimates ?? []).map((e) => [e.skillId!, e.probability!]));
      const est: Record<string, number> = {};
      for (const k of Object.keys(att)) if (all[k] != null) est[k] = all[k];
      learners.push({
        pid: s.participantId ?? s.id,
        est,
        att,
        sessions: await SessionModel.countDocuments({ userId: s.id, mode: 'practice', answered: { $gt: 0 } }),
        last: mine.reduce((m, a) => (a.at > m ? a.at : m), ''),
        inStudy: inStudy.has(s.id),
      });
    }

    const low = cfg.mastery.lowBelow;
    const skillName = (id: string) => tree.skills.find((k) => k.id === id)?.name ?? id;
    const skills: SkillInsight[] = tree.skills.map((s) => {
      const ls = learners.filter((l) => l.att[s.id]);
      const withEst = ls.filter((l) => l.est[s.id] != null);
      const n = ls.reduce((a, l) => a + l.att[s.id][0], 0);
      const c = ls.reduce((a, l) => a + l.att[s.id][1], 0);
      return {
        skillId: s.id,
        skillName: s.name,
        topicId: s.topicId,
        learners: ls.length,
        meanMastery: withEst.length ? withEst.reduce((a, l) => a + l.est[s.id], 0) / withEst.length : null,
        lowShare: withEst.length ? withEst.filter((l) => l.est[s.id] < low).length / withEst.length : null,
        attempts: n,
        accuracy: n ? c / n : null,
      };
    });
    const learnerRows: LearnerRow[] = learners
      .map((l) => {
        const ks = Object.keys(l.att);
        const n = ks.reduce((a, k) => a + l.att[k][0], 0);
        const c = ks.reduce((a, k) => a + l.att[k][1], 0);
        const ek = Object.keys(l.est);
        return {
          participantId: l.pid,
          sessions: l.sessions,
          answered: n,
          accuracy: n ? c / n : null,
          meanMastery: ek.length ? ek.reduce((a, k) => a + l.est[k], 0) / ek.length : null,
          weakestSkills: [...ek]
            .sort((a, b) => l.est[a] - l.est[b])
            .slice(0, 2)
            .map(skillName),
          lastActiveAt: l.last || undefined,
          inStudy: l.inStudy,
        };
      })
      .sort((a, b) => (a.meanMastery ?? 1) - (b.meanMastery ?? 1));
    const body: ClassInsights = {
      learners: learners.length,
      activeThisWeek: learners.filter((l) => l.last > weekAgo).length,
      answersThisWeek: attempts.filter((a) => a.at > weekAgo).length,
      skills,
      learnerRows,
    };
    res.json(body);
  }),
);
