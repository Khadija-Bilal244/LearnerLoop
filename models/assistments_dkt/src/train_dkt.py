"""Train DKT; select the checkpoint by VALIDATION AUC only. The test split is never read here.

Usage:  python -m src.train_dkt --config configs/config.yaml [key=value ...]
"""
from __future__ import annotations

import argparse
import sys
import time
from pathlib import Path

import numpy as np
import torch
from torch.utils.data import DataLoader

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT.parent))
sys.path.insert(0, str(ROOT))
from shared.reproducibility import autocast, environment, get_device, make_scaler, seed_worker, set_seed  # noqa
from shared.utils import load_config, load_json, plot_history, save_json  # noqa: E402
from src.dkt_dataset import DKTDataset, load_sequences  # noqa: E402
from src.dkt_model import build_model, dkt_loss  # noqa: E402
from src.metrics import binary_report  # noqa: E402


def make_loaders(cfg, splits=("train", "val")):
    d = cfg["data"]
    pdir = ROOT / d["processed_dir"]
    N = len(load_json(pdir / "skill_mapping.json")["skills"])
    g = torch.Generator().manual_seed(cfg["seed"])
    out = {}
    for s in splits:
        ds = DKTDataset(load_sequences(pdir / f"{s}.csv"), N, d["max_len"], d.get("stride"))
        out[s] = DataLoader(ds, batch_size=cfg["train"]["batch_size"], shuffle=(s == "train"),
                            num_workers=cfg["train"].get("num_workers", 0), worker_init_fn=seed_worker,
                            generator=g, pin_memory=torch.cuda.is_available())
    return out, N


@torch.no_grad()
def predict(model, loader, device, amp=True):
    model.eval()
    ys, ps, qs = [], [], []
    for b in loader:
        b = {k: v.to(device) for k, v in b.items()}
        with autocast(device, amp):
            logits, _ = model(b["x"])
        nxt = logits.gather(-1, b["q_next"].unsqueeze(-1)).squeeze(-1).float()
        m = b["mask"].bool()
        ys.append(b["a_next"][m].cpu().numpy())
        ps.append(torch.sigmoid(nxt[m]).cpu().numpy())
        qs.append(b["q_next"][m].cpu().numpy())
    return np.concatenate(qs), np.concatenate(ys), np.concatenate(ps)


def train(cfg: dict, trial=None) -> dict:
    """Returns {'best_val_auc', 'best_epoch', 'history', 'checkpoint'}. `trial` is an optional Optuna trial."""
    set_seed(cfg["seed"], cfg.get("deterministic", True))
    device = get_device(cfg.get("device", "auto"))
    t = cfg["train"]
    loaders, N = make_loaders(cfg)
    model = build_model(cfg, N).to(device)
    opt = torch.optim.Adam(model.parameters(), lr=t["lr"], weight_decay=t["weight_decay"])
    if t.get("scheduler") == "cosine":
        sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=t["epochs"])
    elif t.get("scheduler") == "plateau":
        sched = torch.optim.lr_scheduler.ReduceLROnPlateau(opt, mode="max", factor=0.5, patience=2)
    else:
        sched = None
    scaler = make_scaler(device, t.get("amp", True))
    ck_dir = ROOT / cfg["output"]["checkpoint_dir"]
    ck_dir.mkdir(parents=True, exist_ok=True)
    ck_path = ck_dir / cfg["output"].get("checkpoint_name", "dkt_best.pt")

    best, best_ep, bad, hist = -1.0, -1, 0, []
    for ep in range(1, t["epochs"] + 1):
        model.train()
        t0, tot, cnt = time.time(), 0.0, 0
        for b in loaders["train"]:
            b = {k: v.to(device, non_blocking=True) for k, v in b.items()}
            with autocast(device, t.get("amp", True)):
                logits, _ = model(b["x"])
            loss, _ = dkt_loss(logits.float(), b, N, t.get("lambda_r", 0), t.get("lambda_w1", 0), t.get("lambda_w2", 0))
            opt.zero_grad(set_to_none=True)
            scaler.scale(loss).backward()
            scaler.unscale_(opt)
            torch.nn.utils.clip_grad_norm_(model.parameters(), t.get("grad_clip", 5.0))
            scaler.step(opt)
            scaler.update()
            tot += loss.item() * b["mask"].sum().item()
            cnt += b["mask"].sum().item()
        _, y, p = predict(model, loaders["val"], device, t.get("amp", True))
        vm = binary_report(y, p)
        row = {"epoch": ep, "train_loss": tot / max(cnt, 1), "val_loss": vm["log_loss"], "val_auc": vm["auc"],
               "val_acc": vm["accuracy"], "lr": opt.param_groups[0]["lr"], "sec": round(time.time() - t0, 1)}
        hist.append(row)
        print(f"ep {ep:3d}  train {row['train_loss']:.4f}  val_loss {row['val_loss']:.4f}  "
              f"val_auc {row['val_auc']:.4f}  val_acc {row['val_acc']:.4f}  ({row['sec']}s)", flush=True)
        if isinstance(sched, torch.optim.lr_scheduler.ReduceLROnPlateau):
            sched.step(vm["auc"])
        elif sched:
            sched.step()
        if vm["auc"] > best + 1e-4:
            best, best_ep, bad = vm["auc"], ep, 0
            torch.save({"state_dict": model.state_dict(), "config": cfg, "num_skills": N, "epoch": ep,
                        "skill_index": load_json(ROOT / cfg["data"]["processed_dir"] / "skill_mapping.json")["skill_index"],
                        "val_auc": best, "model_version": cfg["output"]["model_version"]}, ck_path)
        else:
            bad += 1
        if trial is not None:
            import optuna
            trial.report(vm["auc"], ep)
            if trial.should_prune():
                raise optuna.TrialPruned()
        if bad >= t["patience"]:
            print(f"early stop at epoch {ep}; best epoch {best_ep}")
            break
    return {"best_val_auc": best, "best_epoch": best_ep, "history": hist, "checkpoint": str(ck_path)}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--config", default=str(ROOT / "configs/config.yaml"))
    ap.add_argument("overrides", nargs="*")
    a = ap.parse_args()
    cfg = load_config(a.config, a.overrides)
    res = train(cfg)
    rdir = ROOT / cfg["output"]["results_dir"]
    save_json({**res, "environment": environment(), "config": cfg}, rdir / "train_history.json")
    plot_history(res["history"], [("train_loss", "val_loss"), ("val_auc", "val_acc")], rdir / "training_curves.png",
                 "DKT training (validation used for model selection)")
    print(f"best val AUC {res['best_val_auc']:.4f} at epoch {res['best_epoch']} -> {res['checkpoint']}")


if __name__ == "__main__":
    main()
