/** Authentication (UC-01, UC-02). Sessions are JWTs in an httpOnly cookie. */
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { CounterModel, EnrollmentModel, UserModel } from '../models/index.js';
import { ah, newId, nowIso } from '../lib/util.js';
import { badRequest, HttpError } from '../lib/errors.js';
import { clearSession, currentUser, signSession, toPublicUser } from '../middleware/auth.js';
import { audit } from '../services/audit.js';
import { getStudy } from '../services/platform.js';
import { env } from '../config/env.js';

export const authRouter = Router();
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: env.NODE_ENV === 'test' ? 1000 : 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: (_req, res) =>
    res
      .status(429)
      .json({ message: 'Too many attempts. Wait a few minutes and try again.', code: 'RATE_LIMITED' }),
});

const registerSchema = z.object({
  name: z.string().trim().min(2, 'Enter your name.').max(80),
  email: z.string().trim().toLowerCase().email('Enter a valid email address.').max(160),
  password: z
    .string()
    .min(8, 'Use at least 8 characters.')
    .max(128)
    .regex(/[A-Za-z]/, 'Include at least one letter.')
    .regex(/\d/, 'Include at least one number.'),
  inviteCode: z.string().trim().max(40).optional(),
});

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().min(1).max(160),
  password: z.string().min(1).max(128),
});

/** Next pseudonymous participant id, e.g. P-1007. */
export async function nextParticipantId() {
  const c = await CounterModel.findOneAndUpdate(
    { key: 'participant' },
    { $inc: { value: 1 } },
    { upsert: true, new: true },
  ).lean();
  return `P-${1000 + (c?.value ?? 1)}`;
}

authRouter.get(
  '/me',
  ah(async (req, res) => {
    const u = currentUser(req);
    res.json(toPublicUser(u as unknown as Record<string, unknown>));
  }),
);

authRouter.post(
  '/login',
  limiter,
  ah(async (req, res) => {
    const body = loginSchema.parse(req.body);
    const u = await UserModel.findOne({ email: body.email });
    // Compare against a dummy hash when the user does not exist so timing does not reveal accounts.
    const ok = await bcrypt.compare(body.password, u?.passwordHash ?? DUMMY_HASH);
    if (!u || !ok) throw new HttpError(401, 'Email or password is incorrect.', 'INVALID_CREDENTIALS');
    if (!u.active)
      throw new HttpError(
        403,
        'This account is deactivated. Contact your teacher or the study team.',
        'DEACTIVATED',
      );
    u.lastLoginAt = nowIso();
    await u.save();
    signSession(res, { id: u.id, tokenVersion: u.tokenVersion ?? 0 });
    await audit(
      { name: u.role === 'student' ? (u.participantId ?? u.name) : u.name, role: u.role as never },
      'auth.login',
      u.role === 'student' ? (u.participantId ?? '') : u.email,
      'auth',
    );
    res.json(toPublicUser(u.toObject()));
  }),
);

authRouter.post(
  '/register',
  limiter,
  ah(async (req, res) => {
    const body = registerSchema.parse(req.body);
    if (await UserModel.exists({ email: body.email }))
      throw new HttpError(409, 'An account with this email already exists.', 'EMAIL_TAKEN');
    const code = (body.inviteCode ?? '').toUpperCase();
    let study: Awaited<ReturnType<typeof getStudy>> | null = null;
    if (code) {
      study = await getStudy().catch(() => null);
      if (!study || code !== study.inviteCode || !study.enrollmentOpen)
        throw badRequest('Some fields need attention.', {
          inviteCode: 'This study code is not valid or the study is closed.',
        });
    }
    const participantId = await nextParticipantId();
    const createdAt = nowIso();
    const u = await UserModel.create({
      id: newId('u'),
      name: body.name,
      email: body.email,
      passwordHash: await bcrypt.hash(body.password, 10),
      role: 'student',
      participantId,
      active: true,
      createdAt,
      lastLoginAt: createdAt,
    });
    if (study) {
      await EnrollmentModel.create({
        id: newId('en'),
        userId: u.id,
        studyId: study.studyId,
        studyTitle: study.title,
        studyTopicIds: study.topicIds,
        participantId,
        stage: 'consent',
        consent: null,
        createdAt,
      });
      await audit({ name: participantId, role: 'student' }, 'study.enrolled', study.studyId, 'experiment');
    }
    await audit({ name: participantId, role: 'student' }, 'auth.registered', participantId, 'auth');
    signSession(res, { id: u.id, tokenVersion: 0 });
    res.status(201).json(toPublicUser(u.toObject()));
  }),
);

authRouter.post('/logout', (_req, res) => {
  clearSession(res);
  res.json({});
});
