#!/usr/bin/env bash
# Runs both pipelines end to end on SYNTHETIC data (CPU, ~3 minutes). Proves the code works on your
# machine before you spend GPU hours. Synthetic numbers mean nothing about real performance.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"

echo "== DKT =="
cd "$HERE/assistments_dkt"
python tests/make_synthetic.py --students 1500 --out data/raw/synthetic_skill_builder.csv
python -m src.preprocess_assistments --csv data/raw/synthetic_skill_builder.csv \
  data.processed_dir=data/processed_synthetic output.results_dir=results/synthetic
python -m src.train_dkt train.epochs=6 train.num_workers=0 data.processed_dir=data/processed_synthetic \
  output.results_dir=results/synthetic output.checkpoint_dir=checkpoints/synthetic
python -m src.evaluate_dkt --checkpoint checkpoints/synthetic/dkt_best.pt data.processed_dir=data/processed_synthetic \
  output.results_dir=results/synthetic

echo "== Engagement =="
cd "$HERE/daisee_engagement"
python tests/make_synthetic_daisee.py --root data/DAiSEE_synthetic --clips 8
SYN="data.root=data/DAiSEE_synthetic data.manifest=data/manifest_synthetic.csv data.frames_dir=data/frames_synthetic \
 output.results_dir=results/synthetic output.checkpoint_dir=checkpoints/synthetic"
python -m src.preprocess_daisee $SYN
python -m src.extract_frames --workers 2 $SYN
python -m src.train_engagement $SYN model.pretrained=false data.image_size=112 train.batch_size=8 \
  train.num_workers=0 train.amp=false train.stage1.epochs=2 train.stage2.epochs=2
python -m src.evaluate_engagement --checkpoint checkpoints/synthetic/engagement_best.pt $SYN train.num_workers=0

echo "== Engagement, strong recipe (AffectNet backbone, label cleaning, SCE, EMA, ensemble) =="
python -m src.clean_labels --config configs/config_strong.yaml $SYN train.num_workers=0 train.amp=false data.image_size=112
for s in 1 2; do
  python -m src.train_engagement --config configs/config_strong.yaml $SYN seed=$s data.image_size=112 train.batch_size=8 \
    train.num_workers=0 train.amp=false train.stage1.epochs=1 train.stage2.epochs=1 \
    output.checkpoint_name=strong_s$s.pt output.results_dir=results/synthetic/strong_s$s
done
python -m src.evaluate_engagement --config configs/config_strong.yaml \
  --checkpoint checkpoints/synthetic/strong_s1.pt checkpoints/synthetic/strong_s2.pt --tta auto --select \
  --name engagement_ensemble $SYN train.num_workers=0 output.results_dir=results/synthetic/strong_ens
rm -f data/label_weights.csv   # synthetic weights must not be reused for real training
echo "Smoke test finished. Delete the *_synthetic folders before real training if you like."
