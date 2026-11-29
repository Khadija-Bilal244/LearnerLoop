/**
 * Webcam engagement (report Section 5.7). Frames arrive in memory, are forwarded once to the
 * FastAPI engagement service and are dropped; only the label is stored.
 *
 * Contract with the engagement service:
 *   POST {ENGAGEMENT_URL}/predict  multipart: frames[] (JPEG)
 *   200 { "modelVersion": "eng-1.0.0", "faceDetected": true, "quality": "ok" | "poor",
 *         "probabilities": { "very_low": 0.05, "low": 0.15, "high": 0.5, "very_high": 0.3 } }
 *   GET {ENGAGEMENT_URL}/health -> 200 { "status": "ok", "modelVersion": "eng-1.0.0" }
 * The API applies the frozen validity rule (face, quality, confidence >= threshold).
 */
import { env } from '../config/env.js';
import { unavailable } from '../lib/errors.js';
import type {
  EngagementLevel,
  EngagementPrediction,
  EngagementSummary,
  WindowQuality,
} from '../types/contract.js';

export const LEVELS: EngagementLevel[] = ['very_low', 'low', 'high', 'very_high'];
export const ORDINAL: Record<EngagementLevel, number> = { very_low: 1, low: 2, high: 3, very_high: 4 };

export interface ServiceVerdict {
  quality: WindowQuality;
  level?: EngagementLevel;
  confidence?: number;
  probabilities?: Record<EngagementLevel, number>;
  modelVersion: string;
}

/** Applies the pre-registered validity rule to the service's raw output. */
export function applyValidityRule(
  raw: {
    faceDetected?: boolean;
    quality?: string;
    probabilities?: Partial<Record<EngagementLevel, number>>;
    modelVersion?: string;
  },
  threshold: number,
): ServiceVerdict {
  const modelVersion = raw.modelVersion ?? 'unknown';
  if (raw.faceDetected === false) return { quality: 'no_face', modelVersion };
  if (raw.quality === 'poor') return { quality: 'poor_quality', modelVersion };
  const probs = Object.fromEntries(LEVELS.map((l) => [l, Number(raw.probabilities?.[l] ?? 0)])) as Record<
    EngagementLevel,
    number
  >;
  const top = LEVELS.reduce((a, b) => (probs[b] > probs[a] ? b : a));
  const confidence = probs[top];
  if (!(confidence >= threshold)) return { quality: 'low_confidence', level: top, confidence, modelVersion };
  return { quality: 'valid', level: top, confidence, probabilities: probs, modelVersion };
}

export async function classifyWindow(
  frames: { buffer: Buffer; mimetype: string; originalname: string }[],
  threshold: number,
) {
  if (!env.ENGAGEMENT_URL)
    throw unavailable('Engagement estimation is not available right now.', 'ENGAGEMENT_UNAVAILABLE');
  const form = new FormData();
  frames.forEach((f, i) =>
    form.append(
      'frames',
      new Blob([new Uint8Array(f.buffer)], { type: f.mimetype || 'image/jpeg' }),
      f.originalname || `f${i}.jpg`,
    ),
  );
  let r: Response;
  try {
    r = await fetch(`${env.ENGAGEMENT_URL.replace(/\/$/, '')}/predict`, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(env.ML_TIMEOUT_MS),
    });
  } catch {
    throw unavailable('Engagement estimation is not available right now.', 'ENGAGEMENT_UNAVAILABLE');
  }
  if (!r.ok) throw unavailable('Engagement estimation is not available right now.', 'ENGAGEMENT_UNAVAILABLE');
  return applyValidityRule(await r.json(), threshold);
}

export async function engagementHealth() {
  if (!env.ENGAGEMENT_URL)
    return {
      status: 'down' as const,
      latencyMs: null,
      version: 'not configured',
      detail: 'ENGAGEMENT_URL is not set; webcam estimation is off.',
    };
  const t = Date.now();
  try {
    const r = await fetch(`${env.ENGAGEMENT_URL.replace(/\/$/, '')}/health`, {
      signal: AbortSignal.timeout(env.ML_TIMEOUT_MS),
    });
    const body = (await r.json().catch(() => ({}))) as {
      status?: string;
      modelVersion?: string;
      detail?: string;
    };
    return {
      status: r.ok && body.status === 'ok' ? ('up' as const) : ('degraded' as const),
      latencyMs: Date.now() - t,
      version: body.modelVersion ?? 'unknown',
      detail: body.detail,
    };
  } catch {
    return {
      status: 'down' as const,
      latencyMs: null,
      version: 'unknown',
      detail: 'Engagement service did not answer.',
    };
  }
}

/**
 * Pre-registered engagement outcome: only valid windows count; excluded windows are reported;
 * with zero valid windows the outcome is missing (null), never 0.
 */
export function summarizeEngagement(
  windows: Pick<EngagementPrediction, 'quality' | 'level'>[],
  highLevels: EngagementLevel[] = ['high', 'very_high'],
  modelVersion = 'unknown',
): EngagementSummary {
  const excluded = { no_face: 0, poor_quality: 0, low_confidence: 0, interrupted: 0 };
  let valid = 0;
  let high = 0;
  let ord = 0;
  for (const w of windows) {
    if (w.quality !== 'valid' || !w.level) {
      if (w.quality !== 'valid') excluded[w.quality] += 1;
      continue;
    }
    valid += 1;
    ord += ORDINAL[w.level];
    if (highLevels.includes(w.level)) high += 1;
  }
  return {
    totalWindows: windows.length,
    validWindows: valid,
    excluded,
    highEngagementPct: valid === 0 ? null : (high / valid) * 100,
    meanOrdinal: valid === 0 ? null : ord / valid,
    modelVersion,
  };
}
