#!/usr/bin/env bash
# Report Experiment 6 (DKT part): DKT vs the logistic baseline on synthetic students whose true behaviour
# is per-skill BKT, with practice either in runs of one skill (blocked, like skill builders) or mixed at
# random (interleaved). Synthetic data only: checks the pipeline, says nothing about real performance.
set -euo pipefail
cd "$(dirname "$0")/.."
for MODE in blocked interleaved; do
  python tests/make_synthetic.py --students 4000 --mode $MODE --seed 0 --out data/raw/synth_$MODE.csv
  python -m src.preprocess_assistments --csv data/raw/synth_$MODE.csv \
    data.processed_dir=data/processed_synth_$MODE output.results_dir=results/synth_$MODE
  python -m src.train_dkt train.epochs=40 train.patience=6 train.num_workers=0 \
    data.processed_dir=data/processed_synth_$MODE output.results_dir=results/synth_$MODE \
    output.checkpoint_dir=checkpoints/synth_$MODE
  python -m src.evaluate_dkt --checkpoint checkpoints/synth_$MODE/dkt_best.pt \
    data.processed_dir=data/processed_synth_$MODE output.results_dir=results/synth_$MODE
done
