#!/usr/bin/env bash
# Adds one improvement at a time and records VALIDATION metrics only (test is never touched).
# Usage: bash scripts/ablation.sh [extra key=value overrides, e.g. train.batch_size=8]
set -euo pipefail
cd "$(dirname "$0")/.."
X="$*"
run () { name=$1; shift
  echo "=== $name ==="
  python -m src.train_engagement "$@" output.results_dir=results/ablation/$name output.checkpoint_name=abl_$name.pt $X
  rm -f checkpoints/abl_$name.pt; }
[ -f pretrained/hsemotion_enet_b0.pt ] || python scripts/get_face_weights.py
[ -f data/label_weights.csv ] || python -m src.clean_labels --config configs/config_strong.yaml $X
run A_resnet18_ce            --config configs/config.yaml
run B_enetImageNet_ce        --config configs/config.yaml model.backbone=enet_b0_imagenet
run C_enetAffectNet_ce       --config configs/config.yaml model.backbone=enet_b0_affectnet
run D_C_plus_sce             --config configs/config.yaml model.backbone=enet_b0_affectnet train.loss=sce
run E_C_plus_gce             --config configs/config.yaml model.backbone=enet_b0_affectnet train.loss=gce
run F_C_plus_corn            --config configs/config.yaml model.backbone=enet_b0_affectnet train.loss=corn model.head=corn
run G_D_plus_cleaning        --config configs/config.yaml model.backbone=enet_b0_affectnet train.loss=sce train.label_weights=data/label_weights.csv
run H_G_plus_ema             --config configs/config_strong.yaml
run I_H_gru                  --config configs/config_strong.yaml model.temporal=gru
python -m src.compare_runs results/ablation
