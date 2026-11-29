/**
 * Turns an evaluation report written by LearnerLoop-Models (results/metrics_test.json) into the
 * fields of a model card. Pure function, so it can be tested without a database.
 */
import type { ModelCard } from '../types/contract.js';

type Json = Record<string, unknown>;
export type CardUpdate = Pick<
  ModelCard,
  'metrics' | 'evaluationN' | 'confusionMatrix' | 'perClass' | 'limitations'
> & { version: string };

const num = (v: unknown, what: string): number => {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`Report is missing ${what}.`);
  return v;
};
const r4 = (v: number) => Math.round(v * 10000) / 10000;
const obj = (v: unknown, what: string): Json => {
  if (!v || typeof v !== 'object') throw new Error(`Report is missing ${what}.`);
  return v as Json;
};

export function dktCardFromReport(report: Json, version?: string): CardUpdate {
  if (report.split !== 'test')
    throw new Error('Use the TEST report written by evaluate.py (split "test").');
  const dkt = obj(report.dkt, 'the "dkt" section');
  const base = obj(report.logistic_baseline, 'the "logistic_baseline" section');
  const auc = num(dkt.auc, 'dkt.auc');
  const baseAuc = num(base.auc, 'logistic_baseline.auc');
  return {
    version: version ?? String(report.model_version ?? 'dkt-1.0.0'),
    evaluationN: num(dkt.n, 'dkt.n'),
    metrics: {
      auc: r4(auc),
      accuracy: r4(num(dkt.accuracy, 'dkt.accuracy')),
      logLoss: r4(num(dkt.log_loss, 'dkt.log_loss')),
      brier: r4(num(dkt.brier, 'dkt.brier')),
      ece: r4(num(dkt.ece, 'dkt.ece')),
      baselineAuc: r4(baseAuc),
      majorityAccuracy: r4(num(dkt.majority_baseline_acc, 'dkt.majority_baseline_acc')),
    },
    confusionMatrix: undefined,
    perClass: undefined,
    limitations: [
      'Next-answer prediction on held-out ASSISTments 2009-2010 students (28 skills, duplicates removed); test set evaluated once.',
      auc > baseAuc
        ? `DKT AUC ${auc.toFixed(3)} against ${baseAuc.toFixed(3)} for the logistic baseline on the same split.`
        : `DKT did not beat the logistic baseline (AUC ${auc.toFixed(3)} against ${baseAuc.toFixed(3)}).`,
      'Trained on 2009-2010 US skill-builder data; estimates for LearnerLoop students may differ.',
    ],
  };
}

const LABELS = ['very_low', 'low', 'high', 'very_high'] as const;
const NICE: Record<string, string> = {
  very_low: 'Very low',
  low: 'Low',
  high: 'High',
  very_high: 'Very high',
};

export function engagementCardFromReport(report: Json, version: string): CardUpdate {
  const test = obj(report.test, 'the "test" section');
  // The app sends 4 frames per window, so the card shows the 4-frame result on all test clips.
  const four = obj(test['4_frames'], 'test["4_frames"]');
  const all = obj(four.all_clips, 'test["4_frames"].all_clips');
  const thr = obj(four.at_frozen_threshold, 'test["4_frames"].at_frozen_threshold');
  const pc = obj(all.per_class, 'per_class');
  const cm = all.confusion_matrix;
  if (!Array.isArray(cm) || cm.length !== 4) throw new Error('Report is missing a 4x4 confusion matrix.');
  const acc = num(all.accuracy, 'accuracy');
  const maj = num(all.majority_class_accuracy, 'majority_class_accuracy');
  return {
    version,
    evaluationN: num(all.n, 'n'),
    metrics: {
      accuracy: r4(acc),
      macroF1: r4(num(all.macro_f1, 'macro_f1')),
      weightedF1: r4(num(all.weighted_f1, 'weighted_f1')),
      balancedAccuracy: r4(num(all.balanced_accuracy, 'balanced_accuracy')),
      quadraticKappa: r4(num(all.quadratic_kappa, 'quadratic_kappa')),
      ece: r4(num(all.ece, 'ece')),
      majorityAccuracy: r4(maj),
      coverageAtThreshold: r4(num(thr.coverage, 'coverage')),
      accuracyOnValidWindows: r4(num(thr.accuracy_on_valid, 'accuracy_on_valid')),
    },
    confusionMatrix: cm as number[][],
    perClass: LABELS.map((k) => {
      const c = obj(pc[k], `per_class.${k}`);
      return {
        label: NICE[k],
        precision: r4(num(c.precision, `${k}.precision`)),
        recall: r4(num(c.recall, `${k}.recall`)),
        f1: r4(num(c.f1, `${k}.f1`)),
        support: num(c.support, `${k}.support`),
      };
    }),
    limitations: [
      'Four-level engagement on the official, subject-independent DAiSEE test split, 4 frames per clip as in the app; test set evaluated once.',
      `Majority-class accuracy on the same clips is ${(maj * 100).toFixed(1)}%; read accuracy together with macro-F1 and balanced accuracy.`,
      'DAiSEE labels are crowd-sourced and noisy, and very low engagement is rare; predictions estimate observable cues, not internal mental state.',
      'Windows below the frozen confidence threshold of 0.55, or without a face, are stored as not valid and never as low engagement.',
    ],
  };
}

export const _test = { LABELS };
