import type { NextFunction, Request, RequestHandler, Response } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { forbidden, unauthorized } from '../lib/errors.js';
import { UserModel } from '../models/index.js';
import type { Role, User } from '../types/contract.js';

export const COOKIE = 'll_session';

export interface AuthUser extends User {
  tokenVersion: number;
  practiceWebcam: boolean;
}

declare module 'express-serve-static-core' {
  interface Request {
    user?: AuthUser;
  }
}

export function signSession(res: Response, user: { id: string; tokenVersion: number }) {
  const token = jwt.sign({ sub: user.id, tv: user.tokenVersion }, env.JWT_SECRET, {
    expiresIn: `${env.SESSION_DAYS}d`,
  });
  res.cookie(COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.COOKIE_SECURE,
    maxAge: env.SESSION_DAYS * 864e5,
    path: '/',
  });
}

export function clearSession(res: Response) {
  res.clearCookie(COOKIE, { httpOnly: true, sameSite: 'lax', secure: env.COOKIE_SECURE, path: '/' });
}

export function toPublicUser(u: Record<string, unknown>): User {
  return {
    id: u.id as string,
    name: u.name as string,
    email: u.email as string,
    role: u.role as Role,
    participantId: (u.participantId as string) ?? undefined,
    active: u.active as boolean,
    createdAt: u.createdAt as string,
    lastLoginAt: (u.lastLoginAt as string) ?? undefined,
  };
}

/** Reads the session cookie and attaches the user; does not reject anonymous requests. */
export const loadUser: RequestHandler = async (req, _res, next) => {
  const token = req.cookies?.[COOKIE];
  if (!token) return next();
  try {
    const payload = jwt.verify(token, env.JWT_SECRET) as { sub: string; tv: number };
    const u = await UserModel.findOne({ id: payload.sub }).lean();
    if (u && u.active && (u.tokenVersion ?? 0) === payload.tv) {
      req.user = {
        ...toPublicUser(u),
        tokenVersion: u.tokenVersion ?? 0,
        practiceWebcam: !!u.practiceWebcam,
      };
    }
  } catch {
    /* invalid or expired token: treat as anonymous */
  }
  next();
};

export const requireAuth: RequestHandler = (req, _res, next) => {
  if (!req.user) return next(unauthorized());
  next();
};

/** Server-side role check for every protected endpoint (NFR-06). */
export const requireRole =
  (...roles: Role[]): RequestHandler =>
  (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) return next(unauthorized());
    if (!roles.includes(req.user.role)) return next(forbidden());
    next();
  };

export function currentUser(req: Request): AuthUser {
  if (!req.user) throw unauthorized();
  return req.user;
}

export const actorOf = (req: Request) => {
  const u = currentUser(req);
  return { name: u.role === 'student' ? (u.participantId ?? u.name) : u.name, role: u.role };
};
