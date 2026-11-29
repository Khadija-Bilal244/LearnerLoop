import { randomBytes } from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';

/** Short random id with a readable prefix, e.g. ses_k3j9x2a1. */
export const newId = (prefix: string) => `${prefix}_${randomBytes(6).toString('base64url').toLowerCase()}`;

export const nowIso = () => new Date().toISOString();

/** Wraps an async route handler so rejections reach the error middleware. */
export const ah =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>): RequestHandler =>
  (req, res, next) => {
    fn(req, res, next).catch(next);
  };

/** Removes Mongo internals from a lean document. */
export function clean<T extends Record<string, unknown>>(doc: T | null): Omit<T, '_id' | '__v'> | null {
  if (!doc) return null;
  const { _id, __v, ...rest } = doc as T & { _id?: unknown; __v?: unknown };
  void _id;
  void __v;
  return rest;
}

export function cleanAll<T extends Record<string, unknown>>(docs: T[]): Omit<T, '_id' | '__v'>[] {
  return docs.map((d) => clean(d)!);
}

/** Deterministic PRNG for reproducible assignment tie-breaks. */
export function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function toCsv(rows: Record<string, unknown>[]): string {
  if (!rows.length) return 'note\n"No rows for this dataset."\n';
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const cell = (v: unknown) => {
    if (v == null) return '';
    const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
    // Neutralise spreadsheet formula injection and quote everything.
    const safe = /^[=+\-@]/.test(s) && !/^-?\d/.test(s) ? `'${s}` : s;
    return `"${safe.replace(/"/g, '""')}"`;
  };
  return [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\n') + '\n';
}
