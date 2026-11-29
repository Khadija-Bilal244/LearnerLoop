"""Final evaluation of the chosen checkpoint on the held-out TEST split (run once, after all tuning).

Writes results/metrics_test.json, per_skill_test.csv, calibration plot, and the baseline comparison.
Usage:  python -m src.evaluate_dkt --config configs/config.yaml [--checkpoint checkpoints/dkt_best.pt]
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

import pandas as pd
import torch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT.parent))
sys.path.insert(0, str(ROOT))
from shared.reproducibility import environment, get_device  # noqa: E402
from shared.utils import load_config, load_json, save_json  # noqa: E402
from src.baseline import run as run_baseline  # noqa: E402
from src.dkt_model import build_model  # noqa: E402
from src.metrics import binary_report, per_skill  # noqa: E402
from src.train_dkt import make_loaders, predict  # noqa: E402


def calibration_plot(table, out):
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    fig, ax = plt.subplots(figsize=(4, 4))
    ax.plot([0, 1], [0, 1], "--", color="grey", lw=1)
    ax.plot([r["mean_pred"] for r in table], [r["frac_correct"] for r in table], "o-")
    ax.set_xlabel("predicted P(correct)")
    ax.set_ylabel("observed fraction correct")
    ax.set_title("DKT reliability (test)")
    fig.tight_layout()
    fig.savefig(out, dpi=130)
    plt.close(fig)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--config", default=str(ROOT / "configs/config.yaml"))
    ap.add_argument("--checkpoint", default=None)
    ap.add_argument("--split", default="test", choices=["val", "test"])
    ap.add_argument("overrides", nargs="*")
    a = ap.parse_args()
    cfg = load_config(a.config, a.overrides)
    ck = torch.load(a.checkpoint or ROOT / cfg["output"]["checkpoint_dir"] / "dkt_best.pt",
                    map_location="cpu", weights_only=False)
    device = get_device(cfg.get("device", "auto"))
    model = build_model(ck["config"], ck["num_skills"]).to(device)
    model.load_state_dict(ck["state_dict"])
    loaders, N = make_loaders(ck["config"], splits=(a.split,))
    q, y, p = predict(model, loaders[a.split], device)
    rep = binary_report(y, p)
    pdir = ROOT / cfg["data"]["processed_dir"]
    skills = load_json(pdir / "skill_mapping.json")["skills"]
    names = {i: f"{s['assistmentsId']} {s['name']}" for i, s in enumerate(skills)}
    rdir = ROOT / cfg["output"]["results_dir"]
    pd.DataFrame(per_skill(q, y, p, names)).to_csv(rdir / f"per_skill_{a.split}.csv", index=False)
    calibration_plot(rep["calibration"], rdir / f"calibration_{a.split}.png")
    base = run_baseline(pdir, N, splits=(a.split,))[a.split]
    out = {"split": a.split, "checkpoint_epoch": ck["epoch"], "checkpoint_val_auc": ck["val_auc"],
           "model_version": ck["model_version"], "dkt": rep, "logistic_baseline": base,
           "environment": environment()}
    save_json(out, rdir / f"metrics_{a.split}.json")
    print(f"{'':<20}{'AUC':>8}{'PR-AUC':>8}{'Acc':>8}{'LogLoss':>9}{'ECE':>7}")
    for name, r in (("DKT", rep), ("Logistic baseline", base)):
        print(f"{name:<20}{r['auc']:>8.4f}{r['pr_auc']:>8.4f}{r['accuracy']:>8.4f}{r['log_loss']:>9.4f}{r['ece']:>7.4f}")
    print(f"majority-class accuracy {rep['majority_baseline_acc']:.4f}; n={rep['n']}")


if __name__ == "__main__":
    main()
