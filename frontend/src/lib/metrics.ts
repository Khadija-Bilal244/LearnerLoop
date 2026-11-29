import type {
  EngagementLevel,
  EngagementPrediction,
  EngagementSummary,
  MasteryBand,
  WindowQuality,
} from '@/types';

/** Learning gain in percentage points. Null when either score is missing. */
export function learningGain(pre: number | null | undefined, post: number | null | undefined) {
  if (pre == null || post == null) return null;
  return post - pre;
}

/**
 * Normalised gain (post − pre) / (100 − pre).
 * Undefined (null) when pre = 100 — callers must report these cases separately.
 */
export function normalizedGain(pre: number | null | undefined, post: number | null | undefined) {
  if (pre == null || post == null) return null;
  if (pre >= 100) return null;
  return (post - pre) / (100 - pre);
}

export const ORDINAL: Record<EngagementLevel, number> = {
  very_low: 1,
  low: 2,
  high: 3,
  very_high: 4,
};

export const LEVEL_LABEL: Record<EngagementLevel, string> = {
  very_low: 'Very low',
  low: 'Low',
  high: 'High',
  very_high: 'Very high',
};

export const QUALITY_LABEL: Record<WindowQuality, string> = {
  valid: 'Valid',
  no_face: 'No face detected',
  poor_quality: 'Poor image quality',
  low_confidence: 'Low confidence',
  interrupted: 'Camera interrupted',
};

/**
 * Summarise engagement windows using the pre-registered definitions:
 *  - only `valid` windows count toward the denominator;
 *  - no-face / poor / low-confidence / interrupted windows are excluded, never scored as disengaged;
 *  - with zero valid windows, the outcome is missing (null), not 0.
 */
export function summarizeEngagement(
  windows: Pick<EngagementPrediction, 'quality' | 'level'>[],
  highLevels: EngagementLevel[] = ['high', 'very_high'],
  modelVersion = 'unknown',
): EngagementSummary {
  const excluded = { no_face: 0, poor_quality: 0, low_confidence: 0, interrupted: 0 };
  let valid = 0;
  let high = 0;
  let ordinalSum = 0;
  for (const w of windows) {
    if (w.quality !== 'valid' || !w.level) {
      if (w.quality !== 'valid') excluded[w.quality] += 1;
      continue;
    }
    valid += 1;
    ordinalSum += ORDINAL[w.level];
    if (highLevels.includes(w.level)) high += 1;
  }
  return {
    totalWindows: windows.length,
    validWindows: valid,
    excluded,
    highEngagementPct: valid === 0 ? null : (high / valid) * 100,
    meanOrdinal: valid === 0 ? null : ordinalSum / valid,
    modelVersion,
  };
}

export function masteryBand(p: number, lowBelow = 0.5, highAbove = 0.75): MasteryBand {
  if (p < lowBelow) return 'low';
  if (p > highAbove) return 'high';
  return 'medium';
}

export const BAND_LABEL: Record<MasteryBand, string> = {
  low: 'Building',
  medium: 'Developing',
  high: 'Secure',
};
