/**
 * Mastery estimation. The DKT model runs in a separate FastAPI service (report Section 5.4.4).
 *
 * Contract with the DKT service:
 *   POST {DKT_URL}/predict
 *     { "skills": [{ "skillId": "sk47", "assistmentsId": 47 }, ...],
 *       "history": [{ "skillId": "sk47", "assistmentsId": 47, "correct": true }, ...] }   (oldest first)
 *   200 { "modelVersion": "dkt-1.0.0", "estimates": [{ "skillId": "sk47", "probability": 0.62 }, ...] }
 *   GET  {DKT_URL}/health -> 200 { "status": "ok", "modelVersion": "dkt-1.0.0" }
 *
 * When the service is not configured or fails, a documented heuristic keeps learning going. Its
 * snapshots are labelled "heuristic-fallback (not DKT)" and the session reports dktStatus
 * "model_unavailable" or "error", so these estimates can be excluded from analysis.
 */
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';
import type { DktStatus, MasterySnapshot, Skill } from '../types/contract.js';

export const PRIOR = 0.35;
export const FALLBACK_VERSION = 'heuristic-fallback (not DKT)';

export interface HistoryItem {
  skillId: string;
  correct: boolean;
}

export interface MasteryResult {
  estimates: Record<string, number>;
  modelVersion: string;
  status: DktStatus;
}

/** Documented fallback: start at 0.35; +22% of the gap after a correct answer, -18% after a wrong one. */
export function heuristicEstimates(history: HistoryItem[], skills: Skill[]): Record<string, number> {
  const est: Record<string, number> = Object.fromEntries(skills.map((s) => [s.id, PRIOR]));
  for (const h of history) {
    if (est[h.skillId] == null) continue;
    const p = est[h.skillId];
    est[h.skillId] = h.correct ? p + 0.22 * (1 - p) : p - 0.18 * p;
    if (h.correct)
      for (const s of skills) if (s.prerequisites.includes(h.skillId)) est[s.id] += 0.03 * (1 - est[s.id]);
  }
  for (const k of Object.keys(est)) est[k] = Math.max(0.02, Math.min(0.98, est[k]));
  return est;
}

let lastDkt: { ok: boolean; at: number } = { ok: true, at: 0 };

export async function estimateMastery(history: HistoryItem[], skills: Skill[]): Promise<MasteryResult> {
  if (!env.DKT_URL) {
    return {
      estimates: heuristicEstimates(history, skills),
      modelVersion: FALLBACK_VERSION,
      status: 'model_unavailable',
    };
  }
  // After a failure, skip the service for 30 s instead of waiting on every answer.
  if (!lastDkt.ok && Date.now() - lastDkt.at < 30_000) {
    return {
      estimates: heuristicEstimates(history, skills),
      modelVersion: FALLBACK_VERSION,
      status: 'error',
    };
  }
  const aid = Object.fromEntries(skills.map((s) => [s.id, s.assistmentsId]));
  try {
    const r = await fetch(`${env.DKT_URL.replace(/\/$/, '')}/predict`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        skills: skills.map((s) => ({ skillId: s.id, assistmentsId: s.assistmentsId })),
        history: history.map((h) => ({
          skillId: h.skillId,
          assistmentsId: aid[h.skillId],
          correct: h.correct,
        })),
      }),
      signal: AbortSignal.timeout(env.ML_TIMEOUT_MS),
    });
    if (r.status === 503) {
      lastDkt = { ok: false, at: Date.now() };
      return {
        estimates: heuristicEstimates(history, skills),
        modelVersion: FALLBACK_VERSION,
        status: 'model_unavailable',
      };
    }
    if (!r.ok) throw new Error(`DKT service answered ${r.status}`);
    const body = (await r.json()) as {
      modelVersion: string;
      estimates: { skillId: string; probability: number }[];
    };
    const estimates: Record<string, number> = Object.fromEntries(skills.map((s) => [s.id, PRIOR]));
    for (const e of body.estimates ?? []) {
      if (estimates[e.skillId] != null && Number.isFinite(e.probability))
        estimates[e.skillId] = Math.min(1, Math.max(0, e.probability));
    }
    lastDkt = { ok: true, at: Date.now() };
    return { estimates, modelVersion: body.modelVersion ?? 'dkt-unknown', status: 'ok' };
  } catch (err) {
    logger.warn({ err: String(err) }, 'DKT service unavailable; using heuristic fallback');
    lastDkt = { ok: false, at: Date.now() };
    return {
      estimates: heuristicEstimates(history, skills),
      modelVersion: FALLBACK_VERSION,
      status: 'error',
    };
  }
}

export function toSnapshot(r: MasteryResult, skills: Skill[], history: HistoryItem[]): MasterySnapshot {
  return {
    modelVersion: r.modelVersion,
    computedAt: new Date().toISOString(),
    attemptedSkillIds: [...new Set(history.map((h) => h.skillId))],
    estimates: skills.map((s) => ({
      skillId: s.id,
      skillName: s.name,
      probability: r.estimates[s.id] ?? PRIOR,
    })),
  };
}

export async function dktHealth(): Promise<{
  status: 'up' | 'degraded' | 'down';
  latencyMs: number | null;
  version: string;
  detail?: string;
}> {
  if (!env.DKT_URL)
    return {
      status: 'degraded',
      latencyMs: null,
      version: FALLBACK_VERSION,
      detail: 'DKT_URL is not set; using the heuristic fallback.',
    };
  const t = Date.now();
  try {
    const r = await fetch(`${env.DKT_URL.replace(/\/$/, '')}/health`, {
      signal: AbortSignal.timeout(env.ML_TIMEOUT_MS),
    });
    const body = (await r.json().catch(() => ({}))) as {
      status?: string;
      modelVersion?: string;
      detail?: string;
    };
    return {
      status: r.ok && body.status === 'ok' ? 'up' : 'degraded',
      latencyMs: Date.now() - t,
      version: body.modelVersion ?? 'unknown',
      detail: body.detail,
    };
  } catch {
    return {
      status: 'down',
      latencyMs: null,
      version: 'unknown',
      detail: 'DKT service did not answer; using the heuristic fallback.',
    };
  }
}
