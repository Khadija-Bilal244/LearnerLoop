/**
 * End-to-end API tests against a real MongoDB-compatible server.
 * Set TEST_MONGO_URL (default mongodb://127.0.0.1:27017/learnerloop_test). The database is dropped first.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import mongoose from 'mongoose';
import request from 'supertest';
import type { Express } from 'express';
import { createApp } from '../src/app.js';
import { seedDatabase } from '../src/seed/seed-data.js';
import { DecisionModel, QuestionModel, SessionModel } from '../src/models/index.js';
import { fixedSequence } from '../src/services/engine.js';
import { toQuestion } from '../src/services/grading.js';

const URL = process.env.TEST_MONGO_URL ?? 'mongodb://127.0.0.1:27017/learnerloop_test';
const P = '/api/v1';
let app: Express;
let reachable = true;

beforeAll(async () => {
  try {
    await mongoose.connect(URL, { serverSelectionTimeoutMS: 3000 });
  } catch {
    reachable = false;
    return;
  }
  await mongoose.connection.dropDatabase();
  await seedDatabase({ demoUsers: true });
  app = createApp();
});

afterAll(async () => {
  if (reachable) await mongoose.disconnect();
});

/** A cookie-keeping client that always sends the CSRF header. */
function client() {
  const agent = request.agent(app);
  const h = (r: request.Test) => r.set('X-Requested-With', 'XMLHttpRequest');
  return {
    get: (p: string) => h(agent.get(P + p)),
    post: (p: string, body?: object) => h(agent.post(P + p)).send(body ?? {}),
    patch: (p: string, body?: object) => h(agent.patch(P + p)).send(body ?? {}),
    put: (p: string, body?: object) => h(agent.put(P + p)).send(body ?? {}),
    upload: (p: string) =>
      h(agent.post(P + p)).attach('frames', Buffer.from([0xff, 0xd8, 0xff, 0xe0]), {
        filename: 'f0.jpg',
        contentType: 'image/jpeg',
      }),
  };
}
type Client = ReturnType<typeof client>;

async function login(email: string, password = 'demo1234') {
  const c = client();
  const r = await c.post('/auth/login', { email, password });
  expect(r.status).toBe(200);
  return c;
}

let n = 0;
async function registerStudent(inviteCode?: string) {
  const c = client();
  n += 1;
  const r = await c.post('/auth/register', {
    name: `Student ${n}`,
    email: `s${n}@test.local`,
    password: 'passw0rd1',
    inviteCode,
  });
  expect(r.status).toBe(201);
  return { c, user: r.body as { participantId: string; id: string } };
}

const answerOf = async (questionId: string, right: boolean) => {
  const q = toQuestion((await QuestionModel.findOne({ id: questionId }).lean())!);
  if (right) return q.correctAnswer!;
  if (q.type === 'mcq') return q.options!.find((o) => o.id !== q.correctAnswer)!.id;
  return String(Number(q.correctAnswer) + 1000);
};

/** Answers the current activity and moves on until the session completes. */
async function playSession(c: Client, sessionId: string, pickRight: (i: number) => boolean, maxSteps = 60) {
  let state = (await c.get(`/sessions/${sessionId}`)).body;
  let i = 0;
  while (!state.completed && state.current && i < maxSteps) {
    const a = state.current;
    const fb = await c.post(`/sessions/${sessionId}/answers`, {
      activityId: a.activityId,
      questionId: a.question.id,
      answer: await answerOf(a.question.id, pickRight(i)),
      responseTimeMs: 4000,
    });
    expect(fb.status).toBe(200);
    expect(typeof fb.body.correctAnswer).toBe('string');
    state = (await c.post(`/sessions/${sessionId}/next`)).body;
    i += 1;
  }
  return { state, steps: i };
}

async function submitTest(c: Client, kind: 'pretest' | 'posttest', fractionRight: number) {
  const a = await c.get(`/assessments/${kind}`);
  expect(a.status).toBe(200);
  expect(a.body.questions).toHaveLength(21);
  expect(a.body.questions[0]).not.toHaveProperty('correctAnswer');
  const k = Math.round(a.body.questions.length * fractionRight);
  const answers = await Promise.all(
    a.body.questions.map(async (q: { id: string }, i: number) => ({
      questionId: q.id,
      answer: await answerOf(q.id, i < k),
      answeredAt: new Date().toISOString(),
    })),
  );
  return c.post(`/assessments/${kind}/submit`, { answers });
}

describe('LearnerLoop API', () => {
  it('requires a database for these tests', () => {
    if (!reachable) console.warn(`Skipping API tests: no MongoDB at ${URL}`);
  });

  describe('auth and security', () => {
    it('health is public', async () => {
      if (!reachable) return;
      expect((await request(app).get(`${P}/health`)).body).toEqual({ status: 'ok' });
    });

    it('rejects anonymous and cross-site requests', async () => {
      if (!reachable) return;
      expect((await request(app).get(`${P}/auth/me`).set('X-Requested-With', 'XMLHttpRequest')).status).toBe(
        401,
      );
      const noHeader = await request(app)
        .post(`${P}/auth/login`)
        .send({ email: 'admin@demo.test', password: 'demo1234' });
      expect(noHeader.status).toBe(403);
    });

    it('validates registration and refuses duplicates and bad codes', async () => {
      if (!reachable) return;
      const c = client();
      const weak = await c.post('/auth/register', {
        name: 'A B',
        email: 'weak@test.local',
        password: 'short',
      });
      expect(weak.status).toBe(400);
      expect(weak.body.fields.password).toBeTruthy();
      const dup = await c.post('/auth/register', {
        name: 'A B',
        email: 'ADMIN@demo.test',
        password: 'passw0rd1',
      });
      expect(dup.status).toBe(409);
      expect(dup.body.code).toBe('EMAIL_TAKEN');
      const code = await c.post('/auth/register', {
        name: 'A B',
        email: 'code@test.local',
        password: 'passw0rd1',
        inviteCode: 'NOPE',
      });
      expect(code.status).toBe(400);
      expect(code.body.fields.inviteCode).toBeTruthy();
    });

    it('signs in, reports the user, never leaks the password hash and signs out', async () => {
      if (!reachable) return;
      const bad = await client().post('/auth/login', { email: 'admin@demo.test', password: 'wrong' });
      expect(bad.status).toBe(401);
      expect(bad.body.code).toBe('INVALID_CREDENTIALS');
      const c = await login('admin@demo.test');
      const me = await c.get('/auth/me');
      expect(me.body.role).toBe('admin');
      expect(me.body).not.toHaveProperty('passwordHash');
      const users = await c.get('/admin/users');
      expect(JSON.stringify(users.body)).not.toContain('passwordHash');
      await c.post('/auth/logout');
      expect((await c.get('/auth/me')).status).toBe(401);
    });

    it('enforces roles on the server', async () => {
      if (!reachable) return;
      const s = await login('student@demo.test');
      expect((await s.get('/research/summary')).status).toBe(403);
      expect((await s.get('/admin/users')).status).toBe(403);
      expect((await s.get('/content/questions')).status).toBe(403);
      const t = await login('teacher@demo.test');
      expect((await t.get('/study/content')).status).toBe(403);
      expect((await t.post('/practice', {})).status).toBe(403);
    });
  });

  describe('everyday practice', () => {
    it('runs a practice session end to end with logged decisions', async () => {
      if (!reachable) return;
      const s = await login('student@demo.test');
      const ov = await s.get('/learn/overview');
      expect(ov.status).toBe(200);
      expect(ov.body.topics).toHaveLength(6);
      expect(ov.body.mastery).toBeNull();
      expect(ov.body.recommendation).toBeTruthy();

      const start = await s.post('/practice', { topicId: 't2' });
      expect(start.status).toBe(201);
      expect(start.body.current.question).not.toHaveProperty('correctAnswer');
      expect(start.body.activityLimit).toBe(10);
      expect(start.body.dktStatus).toBe('model_unavailable');

      // Resuming the same scope returns the same session.
      const again = await s.post('/practice', { topicId: 't2' });
      expect(again.body.sessionId).toBe(start.body.sessionId);

      const a = start.body.current;
      const stale = await s.post(`/sessions/${start.body.sessionId}/answers`, {
        activityId: 'act_x',
        questionId: a.question.id,
        answer: '1',
      });
      expect(stale.status).toBe(409);

      const { state, steps } = await playSession(s, start.body.sessionId, (i) => i % 3 !== 0);
      expect(steps).toBe(10);
      expect(state.completed).toBe(true);
      expect(state.completedReason).toBe('activity_limit');
      expect(state.mastery.modelVersion).toBe('heuristic-fallback (not DKT)');

      const sum = await s.get(`/sessions/${start.body.sessionId}/summary`);
      expect(sum.body.answered).toBe(10);
      expect(sum.body.skills.length).toBeGreaterThan(0);
      expect(sum.body.scopeLabel).toBe('Integers and number sense');

      const d = await DecisionModel.find({ sessionId: start.body.sessionId }).lean();
      expect(d.length).toBe(10);
      expect(d.every((x) => x.context === 'practice' && /^R[0-4]_/.test(x.rule))).toBe(true);

      const ov2 = await s.get('/learn/overview');
      expect(ov2.body.totals.answered).toBe(10);
      expect(ov2.body.recentSessions).toHaveLength(1);
    });

    it('prevents double answers and lets the student end a session early', async () => {
      if (!reachable) return;
      const s = await login('student@demo.test');
      const st = (await s.post('/practice', { skillId: 'sk92' })).body;
      const a = st.current;
      const body = {
        activityId: a.activityId,
        questionId: a.question.id,
        answer: await answerOf(a.question.id, true),
      };
      expect((await s.post(`/sessions/${st.sessionId}/answers`, body)).status).toBe(200);
      expect((await s.post(`/sessions/${st.sessionId}/answers`, body)).status).toBe(409);
      const end = await s.post(`/sessions/${st.sessionId}/end`);
      expect(end.body.answered).toBe(1);
      expect((await s.post(`/sessions/${st.sessionId}/answers`, body)).status).toBe(409);
    });

    it('serves the scripted tutor, filters answers and enforces the quota', async () => {
      if (!reachable) return;
      const s = await login('student@demo.test');
      const st = (await s.post('/practice', { topicId: 't5' })).body;
      const r = await s.post(`/sessions/${st.sessionId}/tutor`, {
        intent: 'hint',
        message: 'help please',
        questionId: st.current.question.id,
      });
      expect(r.status).toBe(200);
      expect(r.body.reply.role).toBe('tutor');
      expect(r.body.quota).toEqual({ used: 1, limit: 20 });
      const hist = await s.get(`/sessions/${st.sessionId}/tutor`);
      expect(hist.body.messages).toHaveLength(2);
      await SessionModel.updateOne({ sessionId: st.sessionId }, { $set: { tutorUsed: 20 } });
      expect(
        (await s.post(`/sessions/${st.sessionId}/tutor`, { intent: 'hint', message: 'again' })).status,
      ).toBe(429);
    });

    it('refuses webcam windows without consent and reports the service as unavailable with it', async () => {
      if (!reachable) return;
      const s = await login('student@demo.test');
      const st = (await s.post('/practice', { topicId: 't5' })).body;
      expect((await s.get('/me/settings')).body.practiceWebcam).toBe(false);
      expect((await s.upload(`/sessions/${st.sessionId}/engagement/windows`)).status).toBe(403);
      expect((await s.post(`/sessions/${st.sessionId}/engagement/events`, { type: 'paused' })).status).toBe(
        200,
      );
      await s.patch('/me/settings', { practiceWebcam: true });
      const win = await s.upload(`/sessions/${st.sessionId}/engagement/windows`);
      expect(win.status).toBe(503);
      expect(win.body.code).toBe('ENGAGEMENT_UNAVAILABLE');
      const ev = await s.post(`/sessions/${st.sessionId}/engagement/events`, { type: 'interrupted' });
      expect(ev.status).toBe(200);
      const sum = await s.get(`/sessions/${st.sessionId}/summary`);
      expect(sum.body.engagement.excluded.interrupted).toBe(1);
      expect(sum.body.engagement.highEngagementPct).toBeNull();
    });
  });

  describe('study workflow', () => {
    it('takes a participant from invite code to completion', async () => {
      if (!reachable) return;
      const { c, user } = await registerStudent('loop-2026');
      let e = (await c.get('/me/enrollment')).body;
      expect(e.stage).toBe('consent');
      expect((await c.get('/assessments/pretest')).status).toBe(409);
      expect((await c.post('/me/consent', { study: false })).status).toBe(400);
      // The webcam is mandatory in the study: consent without it is refused.
      const noCam = await c.post('/me/consent', { study: true, webcam: false });
      expect(noCam.status).toBe(400);
      expect(noCam.body.code).toBe('WEBCAM_REQUIRED');
      expect((await c.get('/me/enrollment')).body.stage).toBe('consent');
      e = (await c.post('/me/consent', { study: true, webcam: true, rawVideoRetention: true })).body;
      expect(e.stage).toBe('pretest');
      expect(e.consent.rawVideoRetention).toBe(false);
      expect(e.consent.webcam).toBe(true);
      const off = await c.patch('/me/consent/webcam', { webcam: false });
      expect(off.status).toBe(409);
      expect(off.body.code).toBe('WEBCAM_REQUIRED');

      // Study topic is paused in everyday practice.
      const ov = await c.get('/learn/overview');
      expect(ov.body.topics.find((t: { topicId: string }) => t.topicId === 't1').locked).toBe(true);
      expect((await c.post('/practice', { topicId: 't1' })).status).toBe(409);

      const pre = await submitTest(c, 'pretest', 0.5);
      expect(pre.status).toBe(200);
      expect(pre.body.stage).toBe('learning');
      expect(pre.body).not.toHaveProperty('condition');
      expect((await c.get('/assessments/pretest')).status).toBe(409);
      expect((await c.post('/assessments/pretest/submit', { answers: [] })).status).toBe(409);

      const st = await c.post('/sessions');
      expect(st.status).toBe(200);
      expect(st.body.mode).toBe('study');
      expect(st.body.activityLimit).toBe(14);
      expect(st.body.settings.webcamConsented).toBe(true);
      expect((await c.post('/sessions')).body.sessionId).toBe(st.body.sessionId);
      expect((await c.post(`/sessions/${st.body.sessionId}/end`)).status).toBe(409);

      // Webcam windows reach the (unconfigured) engagement service: 503, never stored.
      expect((await c.upload(`/sessions/${st.body.sessionId}/engagement/windows`)).status).toBe(503);

      const { state } = await playSession(c, st.body.sessionId, (i) => i % 2 === 0);
      expect(state.completed).toBe(true);
      e = (await c.get('/me/enrollment')).body;
      expect(e.stage).toBe('posttest');

      const post = await submitTest(c, 'posttest', 0.8);
      expect(post.body.stage).toBe('complete');
      const prog = await c.get('/me/progress');
      expect(prog.body.pretest.scorePct).toBeCloseTo(52.38, 1);
      expect(prog.body.posttest.total).toBe(21);
      expect(prog.body.masteryHistory.length).toBeGreaterThan(0);
      expect((await c.post('/me/enrollment', { inviteCode: 'LOOP-2026' })).status).toBe(409);

      const r = await login('researcher@demo.test');
      const sum = await r.get('/research/summary');
      const row = sum.body.participants.find(
        (p: { participantId: string }) => p.participantId === user.participantId,
      );
      expect(row.stage).toBe('complete');
      expect(['adaptive', 'non_adaptive']).toContain(row.condition);
      expect(row.posttestPct).toBeCloseTo(80.95, 1);
    });

    it('runs the non-adaptive condition as the frozen easiest-first sequence', async () => {
      if (!reachable) return;
      const { c, user } = await registerStudent('LOOP-2026');
      await c.post('/me/consent', { study: true, webcam: true });
      const r = await login('researcher@demo.test');
      const short = await r.post(`/research/participants/${user.participantId}/condition`, {
        to: 'non_adaptive',
        reason: 'short',
      });
      expect(short.status).toBe(400);
      const ok = await r.post(`/research/participants/${user.participantId}/condition`, {
        to: 'non_adaptive',
        reason: 'Balancing a pilot participant by hand',
      });
      expect(ok.status).toBe(200);
      expect(ok.body.flags).toContain('Condition changed by researcher');
      await submitTest(c, 'pretest', 1);
      const st = (await c.post('/sessions')).body;
      const served: string[] = [];
      let state = st;
      while (!state.completed && state.current) {
        served.push(state.current.question.id);
        const a = state.current;
        await c.post(`/sessions/${st.sessionId}/answers`, {
          activityId: a.activityId,
          questionId: a.question.id,
          answer: await answerOf(a.question.id, false),
        });
        state = (await c.post(`/sessions/${st.sessionId}/next`)).body;
      }
      const studyItems = (
        await QuestionModel.find({ pool: 'study_practice', status: 'published' }).lean()
      ).map(toQuestion);
      const order = ['sk47', 'sk50', 'sk280', 'sk67', 'sk49', 'sk70', 'sk77'];
      expect(served).toEqual(fixedSequence(order, studyItems).slice(0, 14));
      // No engine decisions are logged for the fixed sequence.
      expect(await DecisionModel.countDocuments({ sessionId: st.sessionId })).toBe(0);
      expect(
        (
          await r.post(`/research/participants/${user.participantId}/condition`, {
            to: 'adaptive',
            reason: 'Should be refused now',
          })
        ).status,
      ).toBe(409);
    });

    it('balances assignment within strata', async () => {
      if (!reachable) return;
      const conds: string[] = [];
      for (let i = 0; i < 6; i++) {
        const { c, user } = await registerStudent('LOOP-2026');
        await c.post('/me/consent', { study: true, webcam: true });
        await submitTest(c, 'pretest', 0.1);
        const r = await login('researcher@demo.test');
        const row = (await r.get('/research/summary')).body.participants.find(
          (p: { participantId: string }) => p.participantId === user.participantId,
        );
        conds.push(row.condition);
      }
      const low = await mongoose.connection
        .collection('enrollments')
        .find({ assignmentStratum: 'low', assignmentMethod: 'stratified_random' })
        .toArray();
      const a = low.filter((x) => x.condition === 'adaptive').length;
      expect(Math.abs(a - (low.length - a))).toBeLessThanOrEqual(1);
      expect(conds.length).toBe(6);
    });

    it('lets a participant withdraw and ends their open session', async () => {
      if (!reachable) return;
      const { c } = await registerStudent('LOOP-2026');
      await c.post('/me/consent', { study: true, webcam: true });
      await submitTest(c, 'pretest', 0.6);
      const st = (await c.post('/sessions')).body;
      const w = await c.post('/me/withdraw', { reason: 'Busy this week' });
      expect(w.body.stage).toBe('withdrawn');
      expect(w.body.consent.webcam).toBe(false);
      expect((await c.get(`/sessions/${st.sessionId}`)).body.completed).toBe(true);
      expect((await c.post('/sessions')).status).toBe(409);
      const ov = await c.get('/learn/overview');
      expect(ov.body.topics.every((t: { locked: boolean }) => !t.locked)).toBe(true);
    });
  });

  describe('research, content and administration', () => {
    it('exports de-identified study data and audits it', async () => {
      if (!reachable) return;
      const r = await login('researcher@demo.test');
      for (const dataset of [
        'participants',
        'interactions',
        'engagement_windows',
        'decisions',
        'assessments',
      ]) {
        const x = await r.post('/research/export', { dataset, format: 'csv' });
        expect(x.status).toBe(200);
        expect(x.headers['content-type']).toMatch(/text\/csv/);
        expect(x.text).not.toMatch(/@test\.local|@demo\.test/);
      }
      const interactions = await r.post('/research/export', { dataset: 'interactions', format: 'json' });
      const rows = JSON.parse(interactions.text);
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.every((x: { participant_id: string }) => x.participant_id.startsWith('P-'))).toBe(true);
      const decisions = (await r.get('/research/decisions')).body;
      expect(decisions.every((d: { context: string }) => d.context === 'study')).toBe(true);
      const sessions = (await r.get('/research/sessions')).body;
      expect(sessions.length).toBeGreaterThan(0);
      const audit = (await r.get('/audit?category=experiment')).body;
      expect(audit.some((a: { action: string }) => a.action === 'research.exported')).toBe(true);
    });

    it('keeps the teacher and study banks apart', async () => {
      if (!reachable) return;
      const t = await login('teacher@demo.test');
      const page = await t.get('/content/questions?skillId=sk47&page=1&pageSize=5');
      expect(page.body.total).toBe(24);
      expect(page.body.items).toHaveLength(5);
      expect(page.body.items.every((q: { pool: string }) => q.pool === 'practice')).toBe(true);
      const cov = (await t.get('/content/coverage')).body;
      expect(cov.find((x: { skillId: string }) => x.skillId === 'sk47').practice).toEqual({
        1: 10,
        2: 8,
        3: 6,
      });
      const base = {
        skillId: 'sk47',
        type: 'numeric',
        text: 'Write 3/4 as a decimal.',
        correctAnswer: '0.75',
        difficulty: 1,
        status: 'published',
      };
      expect((await t.post('/content/questions', { ...base, pool: 'pretest' })).status).toBe(403);
      const badMcq = await t.post('/content/questions', {
        ...base,
        type: 'mcq',
        options: [
          { id: 'a', text: '1' },
          { id: 'b', text: '2' },
        ],
        correctAnswer: 'c',
      });
      expect(badMcq.status).toBe(400);
      const created = await t.post('/content/questions', base);
      expect(created.status).toBe(201);
      const upd = await t.patch(`/content/questions/${created.body.id}`, {
        text: 'Write three quarters as a decimal.',
      });
      expect(upd.body.version).toBe(2);
      expect((await t.patch('/content/skills/sk50', { prerequisites: ['sk50'] })).status).toBe(400);
      expect((await t.patch('/content/skills/sk47', { prerequisites: ['sk50'] })).status).toBe(400); // loop
      const r = await login('researcher@demo.test');
      const sc = (await r.get('/study/content')).body;
      expect(sc.coverage.find((x: { skillId: string }) => x.skillId === 'sk47')).toMatchObject({
        studyPractice: { 1: 5, 2: 4, 3: 3 },
        pretest: 3,
        posttest: 3,
      });
      const sq = await r.get('/study/questions?pool=pretest&pageSize=50');
      expect(sq.body.total).toBe(21);
    });

    it('locks the protocol: study content freezes and config changes need a deviation reason', async () => {
      if (!reachable) return;
      const r = await login('researcher@demo.test');
      const lock = await r.post('/research/protocol/lock');
      expect(lock.body.lockedAt).toBeTruthy();
      expect((await r.post('/research/protocol/lock')).status).toBe(409);
      expect((await r.patch('/study/skills/sk50', { prerequisites: [] })).status).toBe(409);
      const a = await login('admin@demo.test');
      const cfg = (await a.get('/admin/config')).body;
      expect(cfg.lockedAt).toBeTruthy();
      const noReason = await a.put('/admin/config', { config: cfg });
      expect(noReason.status).toBe(400);
      const saved = await a.put('/admin/config', {
        config: { ...cfg, engagement: { ...cfg.engagement, retainRawVideo: true } },
        reason: 'Pilot showed the threshold is too strict',
      });
      expect(saved.status).toBe(200);
      expect(saved.body.version).toBe('cfg-1.0.1');
      expect(saved.body.engagement.retainRawVideo).toBe(false);
      const log = (await a.get('/audit?category=config')).body;
      expect(log[0].action).toBe('config.deviation');
      expect((await a.patch('/models/m_dkt_1', { status: 'active' })).status).toBe(409);
    });

    it('administers users safely and reports health', async () => {
      if (!reachable) return;
      const a = await login('admin@demo.test');
      const me = (await a.get('/auth/me')).body;
      expect((await a.patch(`/admin/users/${me.id}`, { role: 'teacher' })).status).toBe(400);
      const users = (await a.get('/admin/users')).body as { id: string; email: string }[];
      const t = users.find((u) => u.email === 'teacher@demo.test')!;
      const teacher = await login('teacher@demo.test');
      expect((await a.patch(`/admin/users/${t.id}`, { active: false })).body.active).toBe(false);
      expect((await teacher.get('/auth/me')).status).toBe(401); // signed out everywhere
      expect(
        (await client().post('/auth/login', { email: 'teacher@demo.test', password: 'demo1234' })).status,
      ).toBe(403);
      await a.patch(`/admin/users/${t.id}`, { active: true });
      const health = (await a.get('/admin/health')).body as { name: string; status: string }[];
      expect(health.map((h) => h.name)).toEqual([
        'API (Express)',
        'MongoDB',
        'DKT service (FastAPI)',
        'Engagement service (FastAPI)',
        'Tutor provider',
      ]);
      expect(health[1].status).toBe('up');
      expect(health[2].status).toBe('degraded');
    });
  });
});
