/**
 * Registers a trained model's TEST report on its model card (Researcher -> Models, Admin -> Models).
 *
 *   npm run register-model -- dkt        ../LearnerLoop-Models/assistments_dkt/results/metrics_test.json
 *   npm run register-model -- engagement ../LearnerLoop-Models/daisee_engagement/results/strong/ensemble/metrics_test.json --version eng-1.0.0
 *   add --activate to make it the active model (refused once the study protocol is locked)
 *
 * The card is updated in place (metrics, evaluation size, confusion matrix, per-class table, limitations,
 * training date). Without --activate the card is set to "staged"; activate it after the service is
 * running and Admin -> System health shows it up.
 */
import { readFileSync } from 'node:fs';
import mongoose from 'mongoose';
import { connectDb } from '../db/connect.js';
import { ModelCardModel, StudyModel } from '../models/index.js';
import { dktCardFromReport, engagementCardFromReport } from './model-report.js';

const args = process.argv.slice(2);
const kind = args[0];
const file = args[1];
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const activate = args.includes('--activate');

if ((kind !== 'dkt' && kind !== 'engagement') || !file) {
  console.error('Usage: npm run register-model -- <dkt|engagement> <metrics_test.json> [--version v] [--activate]');
  process.exit(1);
}

try {
  const report = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
  const update =
    kind === 'dkt'
      ? dktCardFromReport(report, flag('--version'))
      : engagementCardFromReport(report, flag('--version') ?? 'eng-1.0.0');
  await connectDb();
  const id = kind === 'dkt' ? 'm_dkt_1' : 'm_eng_1';
  const card = await ModelCardModel.findOne({ id });
  if (!card) throw new Error(`Model card ${id} not found. Run "npm run seed" first.`);
  const study = await StudyModel.findOne().lean();
  const locked = Boolean((study as { lockedAt?: unknown } | null)?.lockedAt);
  if (locked && (activate || card.status === 'active'))
    throw new Error('The protocol is locked: changing the active model must be logged as a deviation by the research lead.');
  if (activate)
    await ModelCardModel.updateMany({ kind, status: 'active', id: { $ne: id } }, { $set: { status: 'staged' } });
  card.set({
    ...update,
    status: activate ? 'active' : 'staged',
    trainedAt: new Date().toISOString(),
  });
  await card.save();
  console.log(`${id}: ${update.version} registered (${activate ? 'active' : 'staged'}), n=${update.evaluationN}`);
  console.log(update.metrics);
} catch (err) {
  console.error('register-model failed:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
