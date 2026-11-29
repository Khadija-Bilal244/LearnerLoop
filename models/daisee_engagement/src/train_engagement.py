"""Two-stage training on the OFFICIAL Train split; model selection on the OFFICIAL Validation split.
The Test split is never opened here.

Stage 1: backbone frozen, train projection + temporal model + head (AdamW).
Stage 2: unfreeze the last backbone blocks with a lower learning rate, warm-up + cosine, early stopping.
Options (config): loss ce|focal|gce|sce|corn, head softmax|corn, class weights, balanced sampler,
per-clip label weights from clean_labels.py, EMA of weights (validated and saved instead of raw weights).
Usage:  python -m src.train_engagement [--config configs/config.yaml] [key=value ...]
"""
from __future__ import annotations

import argparse
import math
import sys
import time
from pathlib import Path

import numpy as np
import pandas as pd
import torch
import torch.nn as nn
from torch.optim.swa_utils import AveragedModel, get_ema_multi_avg_fn
from torch.utils.data import DataLoader, WeightedRandomSampler

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT.parent))
sys.path.insert(0, str(ROOT))
from shared.reproducibility import autocast, environment, get_device, make_scaler, seed_worker, set_seed  # noqa
from shared.utils import load_config, plot_history, save_json  # noqa: E402
from src.daisee_dataset import DAiSEEClips, load_split  # noqa: E402
from src.engagement_model import build_model  # noqa: E402
from src.losses import EngagementLoss, probs_from_logits  # noqa: E402
from src.metrics import report  # noqa: E402


def class_weights(labels: np.ndarray, kind: str) -> torch.Tensor | None:
    if kind == "none":
        return None
    counts = np.bincount(labels, minlength=4).astype(float)
    counts[counts == 0] = 1
    w = 1 / counts if kind == "inv" else 1 / np.sqrt(counts)
    return torch.tensor(w / w.sum() * 4, dtype=torch.float32)


def label_weights(cfg, train_ids: set[str]) -> dict[str, float] | None:
    path = cfg["train"].get("label_weights")
    if not path:
        return None
    df = pd.read_csv(ROOT / path, dtype={"clip_id": str})
    extra = set(df["clip_id"]) - train_ids
    if extra:   # guard: weights may only come from training clips
        raise SystemExit(f"label_weights contains {len(extra)} clips that are not training clips")
    return dict(zip(df["clip_id"], df["weight"].astype(float)))


def loaders(cfg, splits=("train", "val"), num_frames=None):
    d, t = cfg["data"], cfg["train"]
    out = {}
    g = torch.Generator().manual_seed(cfg["seed"])
    for s in splits:
        man = load_split(cfg, ROOT, s, for_training=(s == "train"))
        w = label_weights(cfg, set(man["clip_id"].astype(str))) if s == "train" else None
        ds = DAiSEEClips(man, ROOT / d["frames_dir"], num_frames or d["num_frames"], d["image_size"],
                         train=(s == "train"), augment=cfg.get("augment"), extract_frames=d["extract_frames"],
                         weights=w)
        sampler = None
        if s == "train" and t.get("sampler") == "balanced":
            cw = 1 / np.bincount(man["label"], minlength=4).clip(min=1)
            sampler = WeightedRandomSampler(cw[man["label"].to_numpy()], len(man), generator=g)
        out[s] = DataLoader(ds, batch_size=t["batch_size"], shuffle=(s == "train" and sampler is None),
                            sampler=sampler, num_workers=t["num_workers"], worker_init_fn=seed_worker,
                            generator=g, pin_memory=torch.cuda.is_available(), drop_last=(s == "train"),
                            persistent_workers=t["num_workers"] > 0)
    return out


@torch.no_grad()
def predict_logits(model, loader, device, amp=True, tta_flip=False):
    """Logits for every clip. With tta_flip the logits of the clip and its mirror image are averaged."""
    model.eval()
    ys, ls = [], []
    for x, y, *_ in loader:
        x = x.to(device, non_blocking=True)
        with autocast(device, amp):
            lg = model(x).float()
            if tta_flip:
                lg = (lg + model(torch.flip(x, dims=[-1])).float()) / 2
        ls.append(lg.cpu())
        ys.append(y)
    return torch.cat(ls).numpy(), torch.cat(ys).numpy()


def to_probs(logits, head, temperature=1.0):
    return probs_from_logits(torch.as_tensor(logits) / temperature, head).numpy()


def run_stage(model, ema, ld, opt, sched, crit, epochs, device, cfg, state, stage, trial=None):
    t = cfg["train"]
    head = cfg["model"].get("head", "softmax")
    scaler = make_scaler(device, t["amp"])
    for ep in range(1, epochs + 1):
        model.train()
        model.backbone.eval()   # backbone BatchNorm statistics stay fixed (small batches)
        t0, tot, n = time.time(), 0.0, 0
        for x, y, w in ld["train"]:
            x, y, w = x.to(device, non_blocking=True), y.to(device, non_blocking=True), w.to(device).float()
            with autocast(device, t["amp"]):
                logits = model(x)
            loss = crit(logits.float(), y, w)
            opt.zero_grad(set_to_none=True)
            scaler.scale(loss).backward()
            scaler.unscale_(opt)
            nn.utils.clip_grad_norm_([p for p in model.parameters() if p.requires_grad], t["grad_clip"])
            scaler.step(opt)
            scaler.update()
            if sched is not None:
                sched.step()
            if ema is not None:
                ema.update_parameters(model)
            tot += loss.item() * len(y)
            n += len(y)
        judged = ema.module if ema is not None else model
        lg, yv = predict_logits(judged, ld["val"], device, t["amp"])
        m = report(yv, to_probs(lg, head))
        state["epoch"] += 1
        row = {"epoch": state["epoch"], "stage": stage, "train_loss": tot / max(n, 1), "val_nll": m["nll"],
               "val_acc": m["accuracy"], "val_macro_f1": m["macro_f1"], "val_bal_acc": m["balanced_accuracy"],
               "val_qwk": m["quadratic_kappa"], "sec": round(time.time() - t0, 1)}
        state["history"].append(row)
        print(f"[S{stage}] ep {state['epoch']:3d} loss {row['train_loss']:.4f} val_nll {m['nll']:.4f} "
              f"acc {m['accuracy']:.4f} macroF1 {m['macro_f1']:.4f} balAcc {m['balanced_accuracy']:.4f}"
              f"{' (EMA)' if ema is not None else ''} ({row['sec']}s)", flush=True)
        score = m[t["select_metric"]]
        if score > state["best"] + 1e-4:
            state.update(best=score, best_epoch=state["epoch"], bad=0,
                         best_val={k: m[k] for k in ("accuracy", "macro_f1", "balanced_accuracy", "nll",
                                                     "quadratic_kappa")})
            torch.save({"state_dict": judged.state_dict(), "config": cfg, "epoch": state["epoch"],
                        "val": state["best_val"], "model_version": cfg["output"]["model_version"]}, state["ck"])
        else:
            state["bad"] += 1
        if trial is not None:
            import optuna
            trial.report(score, state["epoch"])
            if trial.should_prune():
                raise optuna.TrialPruned()
        if stage == 2 and state["bad"] >= t["patience"]:
            print(f"early stop; best epoch {state['best_epoch']}")
            return


def train(cfg: dict, trial=None) -> dict:
    set_seed(cfg["seed"], cfg.get("deterministic", False))
    device = get_device(cfg.get("device", "auto"))
    t = cfg["train"]
    head = cfg["model"].get("head", "softmax")
    ld = loaders(cfg)
    tr_ds = ld["train"].dataset
    y_train = tr_ds.df["label"].to_numpy()
    w = class_weights(y_train, t["class_weights"])
    crit = EngagementLoss(t["loss"], w, t.get("label_smoothing", 0.0), t.get("focal_gamma", 2.0),
                          t.get("gce_q", 0.7), t.get("sce_alpha", 0.5), t.get("sce_beta", 1.0), head).to(device)
    model = build_model(cfg).to(device)
    ck_dir = ROOT / cfg["output"]["checkpoint_dir"]
    ck_dir.mkdir(parents=True, exist_ok=True)
    state = {"epoch": 0, "best": -1.0, "best_epoch": 0, "bad": 0, "history": [], "best_val": {},
             "ck": ck_dir / cfg["output"].get("checkpoint_name", "engagement_best.pt")}
    n_down = sum(1 for v in tr_ds.w.values() if v < 1)
    print(f"backbone {cfg['model'].get('backbone', 'resnet18')} head {head} loss {crit.kind} | train clips "
          f"{len(y_train)} {np.bincount(y_train, minlength=4).tolist()} | class weights "
          f"{None if w is None else [round(v, 3) for v in w.tolist()]} | down-weighted clips {n_down} | {device}")

    s1 = t["stage1"]
    model.freeze_backbone()
    opt = torch.optim.AdamW(model.param_groups(s1["lr"], 0, s1["weight_decay"]))
    run_stage(model, None, ld, opt, None, crit, s1["epochs"], device, cfg, state, 1, trial)

    s2 = t["stage2"]
    if s2["epochs"] > 0:
        model.load_state_dict(torch.load(state["ck"], map_location=device, weights_only=False)["state_dict"])
        model.unfreeze(s2.get("unfreeze", "auto"))
        opt = torch.optim.AdamW(model.param_groups(s2["lr"], s2["backbone_lr"], s2["weight_decay"]))
        steps = s2["epochs"] * len(ld["train"])
        warm = max(1, len(ld["train"]))
        sched = torch.optim.lr_scheduler.LambdaLR(
            opt, lambda i: min(1.0, (i + 1) / warm) * 0.5 * (1 + math.cos(math.pi * min(i, steps) / steps)))
        ema = (AveragedModel(model, multi_avg_fn=get_ema_multi_avg_fn(t["ema_decay"]), use_buffers=True)
               if t.get("ema_decay") else None)
        state["bad"] = 0
        run_stage(model, ema, ld, opt, sched, crit, s2["epochs"], device, cfg, state, 2, trial)
    return {"best_val": state["best"], "select_metric": t["select_metric"], "best_epoch": state["best_epoch"],
            "best_val_metrics": state["best_val"], "history": state["history"], "checkpoint": str(state["ck"])}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--config", default=str(ROOT / "configs/config.yaml"))
    ap.add_argument("overrides", nargs="*")
    a = ap.parse_args()
    cfg = load_config(a.config, a.overrides)
    res = train(cfg)
    rdir = ROOT / cfg["output"]["results_dir"]
    save_json({**res, "environment": environment(), "config": cfg}, rdir / "train_history.json")
    plot_history(res["history"], [("train_loss", "val_nll"), ("val_acc", "val_macro_f1", "val_bal_acc")],
                 rdir / "training_curves.png", "Engagement training (validation used for selection)")
    print(f"best val {res['select_metric']} {res['best_val']:.4f} at epoch {res['best_epoch']} -> {res['checkpoint']}")


if __name__ == "__main__":
    main()
