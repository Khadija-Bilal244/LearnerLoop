import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { dktCardFromReport, engagementCardFromReport } from '../src/seed/model-report.js';

const load = (f: string) => JSON.parse(readFileSync(new URL(`./fixtures/${f}`, import.meta.url), 'utf8'));

describe('model reports -> model cards', () => {
  it('maps a DKT test report, including the baseline comparison', () => {
    const r = load('dkt_report.json');
    const c = dktCardFromReport(r);
    expect(c.version).toBe('dkt-1.0.0');
    expect(c.evaluationN).toBe(r.dkt.n);
    expect(c.metrics.auc).toBeCloseTo(r.dkt.auc, 3);
    expect(c.metrics.baselineAuc).toBeCloseTo(r.logistic_baseline.auc, 3);
    // in this synthetic report the baseline wins, and the card must say so
    expect(c.limitations.join(' ')).toMatch(/did not beat the logistic baseline/);
  });
  it('refuses a validation report for DKT', () => {
    const r = { ...load('dkt_report.json'), split: 'val' };
    expect(() => dktCardFromReport(r)).toThrow(/TEST report/);
  });
  it('maps an engagement report at 4 frames with per-class rows and the confusion matrix', () => {
    const r = load('engagement_report.json');
    const c = engagementCardFromReport(r, 'eng-1.0.0');
    const all = r.test['4_frames'].all_clips;
    expect(c.evaluationN).toBe(all.n);
    expect(c.metrics.macroF1).toBeCloseTo(all.macro_f1, 3);
    expect(c.metrics.coverageAtThreshold).toBeCloseTo(r.test['4_frames'].at_frozen_threshold.coverage, 3);
    expect(c.confusionMatrix).toHaveLength(4);
    expect(c.perClass?.map((p) => p.label)).toEqual(['Very low', 'Low', 'High', 'Very high']);
  });
  it('rejects an incomplete engagement report', () => {
    expect(() => engagementCardFromReport({ test: {} }, 'x')).toThrow(/4_frames/);
  });
});
