/** Administration (UC-21 to UC-24): users, versioned configuration, model registry, audit log, health. */
import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { AuditModel, ModelCardModel, PlatformConfigModel, UserModel } from '../models/index.js';
import { ah, nowIso } from '../lib/util.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { actorOf, currentUser, requireRole, toPublicUser } from '../middleware/auth.js';
import { audit } from '../services/audit.js';
import { getConfig, getStudy } from '../services/platform.js';
import { pingDb } from '../db/connect.js';
import { dktHealth } from '../services/mastery.js';
import { engagementHealth } from '../services/engagement.js';
import { tutorProviderInfo } from '../services/tutor.js';
import { nextParticipantId } from './auth.js';
import type { AuditEntry, ModelCard, ServiceHealth } from '../types/contract.js';

export const adminRouter = Router();
export const modelsRouter = Router();
export const auditRouter = Router();

const VERSION = '1.0.0';

// ------------------------------------------------------------ users
adminRouter.get(
  '/users',
  requireRole('admin'),
  ah(async (_req, res) => {
    const users = await UserModel.find({}, { passwordHash: 0 }).sort({ createdAt: 1 }).lean();
    res.json(users.map((u) => toPublicUser(u)));
  }),
);

adminRouter.patch(
  '/users/:id',
  requireRole('admin'),
  ah(async (req, res) => {
    const body = z
      .object({
        role: z.enum(['student', 'teacher', 'researcher', 'admin']).optional(),
        active: z.boolean().optional(),
      })
      .parse(req.body);
    const me = currentUser(req);
    const u = await UserModel.findOne({ id: req.params.id });
    if (!u) throw notFound('User not found.');
    if (u.id === me.id && ((body.role && body.role !== 'admin') || body.active === false))
      throw badRequest('You cannot remove your own admin access.');
    const changed =
      (body.role && body.role !== u.role) || (body.active !== undefined && body.active !== u.active);
    if (body.role) u.role = body.role;
    if (body.active !== undefined) u.active = body.active;
    if (u.role === 'student' && !u.participantId) u.participantId = await nextParticipantId();
    // Any change to role or access signs the user out everywhere.
    if (changed) u.tokenVersion = (u.tokenVersion ?? 0) + 1;
    await u.save();
    await audit(actorOf(req), 'admin.user_updated', u.email, 'auth', 'warn', JSON.stringify(body));
    res.json(toPublicUser(u.toObject()));
  }),
);

// ------------------------------------------------------------ configuration
const level = z.enum(['very_low', 'low', 'high', 'very_high']);
const configSchema = z.object({
  mastery: z.object({ lowBelow: z.number().min(0.05).max(0.95), highAbove: z.number().min(0.05).max(0.99) }),
  session: z.object({
    durationMin: z.number().int().min(5).max(120),
    activityLimit: z.number().int().min(3).max(100),
  }),
  engagement: z.object({
    inferenceIntervalSec: z.number().int().min(3).max(120),
    framesPerWindow: z.number().int().min(1).max(12),
    confidenceThreshold: z.number().min(0.25).max(0.99),
    highLevels: z.array(level).min(1).max(4),
    retainRawVideo: z.boolean().optional(),
  }),
  tutor: z.object({
    enabled: z.boolean(),
    requestsPerSession: z.number().int().min(0).max(200),
    provider: z.string().max(80).optional(),
  }),
  student: z.object({ showMastery: z.boolean() }),
  practice: z.object({ questionsPerSession: z.number().int().min(3).max(100) }),
  engine: z.object({ recentErrorStepDown: z.boolean() }),
  content: z.object({ minItemsPerDifficulty: z.number().int().min(1).max(100) }),
});

adminRouter.get(
  '/config',
  requireRole('teacher', 'researcher', 'admin'),
  ah(async (_req, res) => res.json(await getConfig())),
);

adminRouter.put(
  '/config',
  requireRole('admin'),
  ah(async (req, res) => {
    const body = z
      .object({ config: configSchema, reason: z.string().trim().max(1000).optional() })
      .parse(req.body);
    const current = await getConfig();
    const c = body.config;
    if (current.lockedAt && (body.reason ?? '').length < 10)
      throw badRequest('The protocol is locked. Describe this deviation (at least 10 characters).', {
        reason: 'At least 10 characters.',
      });
    if (c.mastery.lowBelow >= c.mastery.highAbove)
      throw badRequest('The low threshold must be below the high threshold.');
    const [maj, min, patch] = current.version.replace('cfg-', '').split('.').map(Number);
    const version = `cfg-${maj}.${min}.${(patch || 0) + 1}`;
    const a = actorOf(req);
    await PlatformConfigModel.create({
      ...c,
      // Raw video is never retained, whatever the request says.
      engagement: { ...c.engagement, retainRawVideo: false },
      tutor: { ...c.tutor, provider: current.tutor.provider },
      version,
      lockedAt: current.lockedAt,
      reason: body.reason,
      createdBy: a.name,
      createdAt: nowIso(),
    });
    await audit(
      a,
      current.lockedAt ? 'config.deviation' : 'config.updated',
      version,
      'config',
      current.lockedAt ? 'warn' : 'info',
      body.reason,
    );
    res.json(await getConfig());
  }),
);

// ------------------------------------------------------------ health
adminRouter.get(
  '/health',
  requireRole('admin'),
  ah(async (_req, res) => {
    const checkedAt = nowIso();
    const t = Date.now();
    const [db, dkt, eng] = await Promise.all([pingDb(), dktHealth(), engagementHealth()]);
    let dbVersion = 'unknown';
    try {
      const info = await mongoose.connection.db?.admin().serverInfo();
      dbVersion = String(info?.version ?? 'unknown');
    } catch {
      /* ignore */
    }
    const tutor = tutorProviderInfo();
    const cfg = await getConfig().catch(() => null);
    const out: ServiceHealth[] = [
      {
        name: 'API (Express)',
        status: 'up',
        latencyMs: Date.now() - t,
        version: VERSION,
        checkedAt,
        detail: `Node ${process.version}`,
      },
      { name: 'MongoDB', status: db == null ? 'down' : 'up', latencyMs: db, version: dbVersion, checkedAt },
      { name: 'DKT service (FastAPI)', checkedAt, ...dkt },
      { name: 'Engagement service (FastAPI)', checkedAt, ...eng },
      {
        name: 'Tutor provider',
        checkedAt,
        ...tutor,
        status: cfg && !cfg.tutor.enabled ? 'degraded' : tutor.status,
        detail: cfg && !cfg.tutor.enabled ? 'The tutor is switched off in configuration.' : tutor.detail,
      },
    ];
    res.json(out);
  }),
);

// ------------------------------------------------------------ model registry
const toCard = (m: Record<string, unknown>): ModelCard => {
  const { _id, ...rest } = m as Record<string, unknown> & { _id?: unknown };
  void _id;
  return rest as unknown as ModelCard;
};

modelsRouter.get(
  '/',
  requireRole('researcher', 'admin'),
  ah(async (_req, res) => {
    const rows = await ModelCardModel.find().sort({ kind: 1, version: -1 }).lean();
    res.json(rows.map(toCard));
  }),
);

modelsRouter.patch(
  '/:id',
  requireRole('admin'),
  ah(async (req, res) => {
    const { status } = z
      .object({ status: z.enum(['active', 'staged', 'retired', 'unavailable']) })
      .parse(req.body);
    const m = await ModelCardModel.findOne({ id: req.params.id });
    if (!m) throw notFound('Model not found.');
    const study = await getStudy().catch(() => null);
    if (study?.lockedAt && m.status === 'active' && status !== 'active')
      throw conflict(
        'The protocol is locked. Changing the active model must be logged as a deviation by the research lead.',
        'PROTOCOL_LOCKED',
      );
    if (status === 'active' && m.status !== 'active') {
      if (study?.lockedAt)
        throw conflict(
          'The protocol is locked. Activating another model must be logged as a deviation by the research lead.',
          'PROTOCOL_LOCKED',
        );
      // One active model per kind.
      await ModelCardModel.updateMany(
        { kind: m.kind, status: 'active', id: { $ne: m.id } },
        { $set: { status: 'staged' } },
      );
    }
    const from = m.status;
    m.status = status;
    await m.save();
    await audit(
      actorOf(req),
      'model.status_changed',
      `${m.name} ${m.version}`,
      'config',
      'warn',
      `${from} -> ${status}`,
    );
    res.json(toCard(m.toObject()));
  }),
);

// ------------------------------------------------------------ audit log
auditRouter.get(
  '/',
  requireRole('researcher', 'admin'),
  ah(async (req, res) => {
    const q = z
      .object({
        category: z.enum(['experiment', 'content', 'auth', 'config', 'system']).optional(),
        level: z.enum(['info', 'warn', 'error']).optional(),
      })
      .parse(req.query);
    const filter: Record<string, unknown> = {};
    if (q.category) filter.category = q.category;
    if (q.level) filter.level = q.level;
    const rows = await AuditModel.find(filter).sort({ at: -1 }).limit(500).lean();
    res.json(
      rows.map((r): AuditEntry => ({
        id: r.id,
        at: r.at,
        actor: r.actor,
        actorRole: r.actorRole as AuditEntry['actorRole'],
        action: r.action,
        target: r.target,
        detail: r.detail ?? undefined,
        level: r.level as AuditEntry['level'],
        category: r.category as AuditEntry['category'],
      })),
    );
  }),
);
