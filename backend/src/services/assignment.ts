/**
 * Condition assignment after the pre-test (report Section 5.9).
 *
 * stratified_random: participants are grouped by pre-test score (low < 40%, mid 40-69%, high >= 70%).
 * Within a stratum the next participant goes to the arm with fewer participants; ties are broken
 * by a seeded random draw, so the sequence is reproducible from the study seed and the order of
 * arrival. simple_random: a seeded coin flip per participant.
 */
import { createHash } from 'node:crypto';
import { mulberry32 } from '../lib/util.js';
import type { Condition } from '../types/contract.js';

export type Stratum = 'low' | 'mid' | 'high';

export const stratumOf = (pretestPct: number): Stratum =>
  pretestPct < 40 ? 'low' : pretestPct < 70 ? 'mid' : 'high';

function seeded(seed: number, key: string) {
  const h = createHash('sha256').update(`${seed}:${key}`).digest().readUInt32BE(0);
  return mulberry32(h)();
}

export function assignCondition(opts: {
  method: 'stratified_random' | 'simple_random';
  seed: number;
  participantId: string;
  pretestPct: number;
  /** Current arm sizes in this participant's stratum (stratified) or overall (simple). */
  counts: Record<Condition, number>;
}): { condition: Condition; stratum: Stratum } {
  const stratum = stratumOf(opts.pretestPct);
  const draw = seeded(opts.seed, opts.participantId);
  if (opts.method === 'simple_random')
    return { condition: draw < 0.5 ? 'adaptive' : 'non_adaptive', stratum };
  const { adaptive, non_adaptive } = opts.counts;
  if (adaptive < non_adaptive) return { condition: 'adaptive', stratum };
  if (non_adaptive < adaptive) return { condition: 'non_adaptive', stratum };
  return { condition: draw < 0.5 ? 'adaptive' : 'non_adaptive', stratum };
}
