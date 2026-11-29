#!/usr/bin/env bash
# Full strong pipeline: face-expression backbone, label cleaning, robust loss, EMA,
# 3-seed TCN + 1 GRU ensemble, mirror TTA. Test is evaluated ONCE at the end.
# Usage: bash scripts/run_strong.sh [extra key=value overrides]
set -euo pipefail
cd "$(dirname "$0")/.."
X="$*"
C=configs/config_strong.yaml
[ -f configs/config_best.yaml ] && C=configs/config_best.yaml && echo "using Optuna result $C"
[ -f pretrained/hsemotion_enet_b0.pt ] || python scripts/get_face_weights.py
[ -f data/label_weights.csv ] || python -m src.clean_labels --config $C $X
for s in 1 2 3; do
  python -m src.train_engagement --config $C seed=$s output.checkpoint_name=strong_tcn_s$s.pt output.results_dir=results/strong/tcn_s$s $X
done
python -m src.train_engagement --config $C model.temporal=gru seed=4 output.checkpoint_name=strong_gru_s4.pt output.results_dir=results/strong/gru_s4 $X
# single model (for the table) and the ensemble (what the service runs)
python -m src.evaluate_engagement --config $C --checkpoint checkpoints/strong_tcn_s1.pt output.results_dir=results/strong/single $X
python -m src.evaluate_engagement --config $C --checkpoint checkpoints/strong_tcn_s1.pt checkpoints/strong_tcn_s2.pt \
  checkpoints/strong_tcn_s3.pt checkpoints/strong_gru_s4.pt --tta auto --select --name engagement_ensemble \
  output.results_dir=results/strong/ensemble $X
echo "Service: ENGAGEMENT_CHECKPOINT=checkpoints/engagement_ensemble_final.pt uvicorn service.app:app --port 8002"
