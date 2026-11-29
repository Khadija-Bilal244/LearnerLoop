"""Optuna search over DKT hyper-parameters. Objective = best VALIDATION AUC. Test data is never loaded.

Usage:  python -m src.tune_dkt --trials 40 [--timeout 7200]
Writes results/optuna_trials.csv, results/best_params.yaml and configs/config_best.yaml
(then train the final model with:  python train.py --config configs/config_best.yaml).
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
from src.train_dkt import train  # noqa: E402


def suggest(trial: optuna.Trial, base: dict) -> dict:
    cfg = copy.deepcopy(base)
    m, t = cfg["model"], cfg["train"]
    m["hidden_size"] = trial.suggest_categorical("hidden_size", [64, 128, 200, 256])
    m["num_layers"] = trial.suggest_int("num_layers", 1, 2)
    m["dropout"] = trial.suggest_float("dropout", 0.0, 0.5)
    m["cell"] = trial.suggest_categorical("cell", ["lstm", "gru"])
    m["embed"] = trial.suggest_categorical("embed", ["onehot", "embedding"])
    t["lr"] = trial.suggest_float("lr", 3e-4, 1e-2, log=True)
    t["weight_decay"] = trial.suggest_float("weight_decay", 1e-7, 1e-3, log=True)
    t["batch_size"] = trial.suggest_categorical("batch_size", [32, 64, 128])
    t["lambda_r"] = trial.suggest_categorical("lambda_r", [0.0, 0.01, 0.1])
    t["lambda_w2"] = trial.suggest_categorical("lambda_w2", [0.0, 1.0, 3.0])
    cfg["output"]["checkpoint_name"] = f"optuna_trial_{trial.number}.pt"
    return cfg


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--config", default=str(ROOT / "configs/config.yaml"))
    ap.add_argument("--trials", type=int, default=40)
    ap.add_argument("--timeout", type=int, default=None)
    ap.add_argument("--storage", default=None, help="e.g. sqlite:///results/optuna.db to resume")
    ap.add_argument("overrides", nargs="*")
    a = ap.parse_args()
    base = load_config(a.config, a.overrides)
    ck_dir = ROOT / base["output"]["checkpoint_dir"]

    def objective(trial):
        cfg = suggest(trial, base)
        try:
            res = train(cfg, trial=trial)
        finally:
            (ck_dir / cfg["output"]["checkpoint_name"]).unlink(missing_ok=True)  # keep disk small
        trial.set_user_attr("best_epoch", res["best_epoch"])
        return res["best_val_auc"]

    study = optuna.create_study(direction="maximize", study_name="dkt", storage=a.storage, load_if_exists=True,
                                sampler=optuna.samplers.TPESampler(seed=base["seed"]),
                                pruner=optuna.pruners.MedianPruner(n_startup_trials=5, n_warmup_steps=3))
    study.optimize(objective, n_trials=a.trials, timeout=a.timeout)
    rdir = ROOT / base["output"]["results_dir"]
    rdir.mkdir(parents=True, exist_ok=True)
    study.trials_dataframe().to_csv(rdir / "optuna_trials.csv", index=False)
    best = suggest(optuna.trial.FixedTrial(study.best_params), base)
    best["output"].pop("checkpoint_name", None)
    (rdir / "best_params.yaml").write_text(yaml.safe_dump({"val_auc": study.best_value, **study.best_params}))
    (ROOT / "configs/config_best.yaml").write_text(yaml.safe_dump(best, sort_keys=False))
    print(f"best validation AUC {study.best_value:.4f} with {study.best_params}")


if __name__ == "__main__":
    main()
