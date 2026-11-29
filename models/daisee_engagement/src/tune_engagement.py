"""Optuna search for the engagement model. Objective = best VALIDATION macro-F1; Test is never loaded.
Each trial is a shortened run (stage-1 + stage-2 epochs from --epochs); the winner is retrained in full.

Usage:  python -m src.tune_engagement --config configs/config_strong.yaml --trials 20 --epochs 3 6
(the backbone and label weights come from the config; Optuna tunes losses, schedule and regularisation)
Writes results/optuna_trials.csv, results/best_params.yaml, configs/config_best.yaml.
"""
from __future__ import annotations

import argparse
import copy
import sys
from pathlib import Path

import optuna
import yaml

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT.parent))
sys.path.insert(0, str(ROOT))
from shared.utils import load_config  # noqa: E402
from src.train_engagement import train  # noqa: E402


def suggest(trial, base):
    cfg = copy.deepcopy(base)
    m, t = cfg["model"], cfg["train"]
    m["temporal"] = trial.suggest_categorical("temporal", ["tcn", "gru", "mean"])
    m["dropout"] = trial.suggest_float("dropout", 0.1, 0.5)
    m["feat_dim"] = trial.suggest_categorical("feat_dim", [128, 256, 512])
    m["tcn_channels"] = [m["feat_dim"]] * 2
    t["loss"] = trial.suggest_categorical("loss", ["ce", "focal", "gce", "sce", "corn"])
    m["head"] = "corn" if t["loss"] == "corn" else "softmax"
    t["class_weights"] = trial.suggest_categorical("class_weights", ["none", "inv_sqrt", "inv"])
    t["sampler"] = trial.suggest_categorical("sampler", ["none", "balanced"])
    t["label_smoothing"] = trial.suggest_categorical("label_smoothing", [0.0, 0.05, 0.1])
    t["ema_decay"] = trial.suggest_categorical("ema_decay", [None, 0.999])
    t["stage1"]["lr"] = trial.suggest_float("lr1", 1e-4, 3e-3, log=True)
    t["stage2"]["lr"] = trial.suggest_float("lr2", 3e-5, 1e-3, log=True)
    t["stage2"]["backbone_lr"] = t["stage2"]["lr"] * trial.suggest_categorical("bb_ratio", [0.05, 0.1, 0.3])
    t["stage2"]["weight_decay"] = t["stage1"]["weight_decay"] = trial.suggest_float("wd", 1e-6, 1e-2, log=True)
    last = {"resnet18": ["layer4"], "enet_b0_affectnet": ["blocks.6", "conv_head", "bn2"],
            "enet_b0_imagenet": ["blocks.6", "conv_head", "bn2"]}[m.get("backbone", "resnet18")]
    t["stage2"]["unfreeze"] = "auto" if trial.suggest_categorical("unfreeze", ["auto", "last"]) == "auto" else last
    cfg["output"]["checkpoint_name"] = f"optuna_trial_{trial.number}.pt"
    return cfg


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--config", default=str(ROOT / "configs/config.yaml"))
    ap.add_argument("--trials", type=int, default=20)
    ap.add_argument("--epochs", type=int, nargs=2, default=[3, 6], help="stage-1 and stage-2 epochs per trial")
    ap.add_argument("--timeout", type=int, default=None)
    ap.add_argument("--storage", default=None)
    ap.add_argument("overrides", nargs="*")
    a = ap.parse_args()
    base = load_config(a.config, a.overrides)
    full = copy.deepcopy(base)
    base["train"]["stage1"]["epochs"], base["train"]["stage2"]["epochs"] = a.epochs
    ck_dir = ROOT / base["output"]["checkpoint_dir"]

    def objective(trial):
        cfg = suggest(trial, base)
        try:
            return train(cfg, trial=trial)["best_val"]
        finally:
            (ck_dir / cfg["output"]["checkpoint_name"]).unlink(missing_ok=True)

    study = optuna.create_study(direction="maximize", study_name="engagement", storage=a.storage,
                                load_if_exists=True, sampler=optuna.samplers.TPESampler(seed=base["seed"]),
                                pruner=optuna.pruners.MedianPruner(n_startup_trials=4, n_warmup_steps=2))
    study.optimize(objective, n_trials=a.trials, timeout=a.timeout)
    rdir = ROOT / base["output"]["results_dir"]
    rdir.mkdir(parents=True, exist_ok=True)
    study.trials_dataframe().to_csv(rdir / "optuna_trials.csv", index=False)
    best = suggest(optuna.trial.FixedTrial(study.best_params), full)   # full epoch budget for the final run
    best["output"].pop("checkpoint_name", None)
    (rdir / "best_params.yaml").write_text(yaml.safe_dump({"val_macro_f1": study.best_value, **study.best_params}))
    (ROOT / "configs/config_best.yaml").write_text(yaml.safe_dump(best, sort_keys=False))
    print(f"best validation macro-F1 {study.best_value:.4f} with {study.best_params}")


if __name__ == "__main__":
    main()
