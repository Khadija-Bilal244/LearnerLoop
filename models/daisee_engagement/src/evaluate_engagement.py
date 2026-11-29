"""Final evaluation of one model or an ENSEMBLE. Order matters and is enforced here:
  1. VALIDATION: per member, fit a softmax temperature; average member probabilities; tabulate
     coverage/accuracy for confidence thresholds (0.55 stays frozen - the table only documents it).
  2. TEST (run once): metrics at 4 frames (deployment) and 16 frames (benchmark), on all clips and on
     clips with a usable face; coverage and accuracy of valid windows at the frozen threshold.
Optional flip test-time augmentation (--tta). Writes results/metrics_test.json, confusion matrix,
per-class CSV, threshold_val.csv, coverage plot, and a service checkpoint with all members.

Usage:  python -m src.evaluate_engagement                                     (single model)
        python -m src.evaluate_engagement --checkpoint a.pt b.pt c.pt --tta auto --select --name ensemble
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import torch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT.parent))
sys.path.insert(0, str(ROOT))
from shared.reproducibility import environment, get_device  # noqa: E402
from shared.utils import load_config, save_json  # noqa: E402
from src.daisee_dataset import DAiSEEClips, load_split  # noqa: E402
from src.engagement_model import build_model  # noqa: E402
from src.metrics import CLASSES, fit_temperature, report, threshold_table  # noqa: E402
from src.train_engagement import predict_logits, to_probs  # noqa: E402


def logits_for(model, cfg, split, frames, device, tta=False, workers=0):
    man = load_split(cfg, ROOT, split, for_training=False)
    d = cfg["data"]
    ds = DAiSEEClips(man, ROOT / d["frames_dir"], frames, d["image_size"], train=False,
                     extract_frames=d["extract_frames"])
    ld = torch.utils.data.DataLoader(ds, batch_size=cfg["train"]["batch_size"], num_workers=workers)
    lg, y = predict_logits(model, ld, device, cfg["train"]["amp"], tta_flip=tta)
    return lg, y, man


def plot_cm(cm, out, title):
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    cm = np.asarray(cm)
    norm = cm / cm.sum(1, keepdims=True).clip(min=1)
    fig, ax = plt.subplots(figsize=(4.6, 4))
    ax.imshow(norm, cmap="Blues", vmin=0, vmax=1)
    for i in range(4):
        for j in range(4):
            ax.text(j, i, f"{cm[i, j]}\n{norm[i, j]:.0%}", ha="center", va="center", fontsize=8,
                    color="white" if norm[i, j] > 0.5 else "black")
    ax.set_xticks(range(4), CLASSES, rotation=30)
    ax.set_yticks(range(4), CLASSES)
    ax.set_xlabel("predicted")
    ax.set_ylabel("true")
    ax.set_title(title)
    fig.tight_layout()
    fig.savefig(out, dpi=130)
    plt.close(fig)


def plot_coverage(curves: dict, thr: float, out):
    """Accuracy of the windows the app would accept vs. the share accepted, as the threshold moves."""
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    fig, ax = plt.subplots(figsize=(5, 3.6))
    for name, rows in curves.items():
        rows = [r for r in rows if r["accuracy_on_valid"] is not None]
        ax.plot([r["coverage"] for r in rows], [r["accuracy_on_valid"] for r in rows], marker=".", label=name)
        at = [r for r in rows if abs(r["threshold"] - thr) < 1e-9]
        if at:
            ax.scatter([at[0]["coverage"]], [at[0]["accuracy_on_valid"]], s=60, zorder=3, edgecolor="k")
    ax.set_xlabel("coverage (share of windows accepted)")
    ax.set_ylabel("accuracy on accepted windows")
    ax.set_title(f"Selective accuracy (dot = frozen threshold {thr})")
    ax.grid(alpha=0.3)
    ax.legend()
    fig.tight_layout()
    fig.savefig(out, dpi=130)
    plt.close(fig)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--config", default=str(ROOT / "configs/config.yaml"))
    ap.add_argument("--checkpoint", nargs="+", default=None, help="one checkpoint, or several for an ensemble")
    ap.add_argument("--tta", default="off", choices=["off", "on", "auto"],
                    help="average each clip with its mirror image; 'auto' keeps it only if VALIDATION macro-F1 improves")
    ap.add_argument("--select", action="store_true",
                    help="keep only ensemble members that improve VALIDATION macro-F1 (greedy forward selection)")
    ap.add_argument("--name", default=None, help="name of the service checkpoint (default: from the checkpoint)")
    ap.add_argument("overrides", nargs="*")
    a = ap.parse_args()
    if a.checkpoint:   # 'key=value' typed after --checkpoint is an override, not a file
        a.overrides += [c for c in a.checkpoint if "=" in c]
        a.checkpoint = [c for c in a.checkpoint if "=" not in c] or None
    cfg0 = load_config(a.config, a.overrides)
    paths = [Path(p) for p in (a.checkpoint or [ROOT / cfg0["output"]["checkpoint_dir"] / "engagement_best.pt"])]
    device = get_device(cfg0.get("device", "auto"))
    workers = cfg0["train"]["num_workers"]
    thr = cfg0["inference"]["confidence_threshold"]
    rdir = ROOT / cfg0["output"]["results_dir"]
    rdir.mkdir(parents=True, exist_ok=True)

    members = []
    for p in paths:
        ck = torch.load(p, map_location="cpu", weights_only=False)
        cfg = ck["config"]
        for k in ("frames_dir", "manifest"):     # data locations come from the current config
            cfg["data"][k] = cfg0["data"][k]
        model = build_model(cfg, pretrained=False).to(device)
        model.load_state_dict(ck["state_dict"])
        members.append({"path": p, "ck": ck, "cfg": cfg, "model": model, "head": cfg["model"].get("head", "softmax")})
    ref = members[0]["cfg"]
    T_dep = ref["data"]["num_frames"]
    min_face = ref["data"]["min_face_ratio"]

    def ensemble_probs(split, frames, temps):
        probs, y, man = [], None, None
        for m, tmp in zip(members, temps):
            lg, y, man = logits_for(m["model"], m["cfg"], split, frames, device, a.tta, workers)
            probs.append(to_probs(lg, m["head"], tmp))
        return np.mean(probs, 0), y, man

    # 1. validation: decide TTA (auto), one temperature per member, choose members, then average
    if a.tta == "auto":
        f1 = {}
        for flag in (False, True):
            ps = []
            for m in members:
                lv, yv, _ = logits_for(m["model"], m["cfg"], "val", T_dep, device, flag, workers)
                ps.append(to_probs(lv, m["head"]))
            f1[flag] = report(yv, np.mean(ps, 0))["macro_f1"]
        print(f"TTA auto: validation macro-F1 without {f1[False]:.4f}, with {f1[True]:.4f}")
        a.tta = f1[True] > f1[False] + 1e-4
    else:
        a.tta = a.tta == "on"
    temps, val_probs = [], []
    for m in members:
        lv, yv, _ = logits_for(m["model"], m["cfg"], "val", T_dep, device, a.tta, workers)
        temps.append(fit_temperature(lv, yv, m["head"]))
        val_probs.append(to_probs(lv, m["head"], temps[-1]))
    member_val = [report(yv, p)["macro_f1"] for p in val_probs]
    for m, f1 in zip(members, member_val):
        print(f"member {m['path'].name}: validation macro-F1 {f1:.4f}")
    if a.select and len(members) > 1:
        chosen = [int(np.argmax(member_val))]
        best = member_val[chosen[0]]
        improved = True
        while improved:
            improved = False
            for i in range(len(members)):
                if i in chosen:
                    continue
                f1 = report(yv, np.mean([val_probs[j] for j in chosen + [i]], 0))["macro_f1"]
                if f1 > best + 1e-4:
                    best, pick, improved = f1, i, True
            if improved:
                chosen.append(pick)
        print(f"selected on validation: {[members[i]['path'].name for i in chosen]} (macro-F1 {best:.4f})")
        members = [members[i] for i in chosen]
        temps = [temps[i] for i in chosen]
    pv, yv, _ = ensemble_probs("val", T_dep, temps)
    val_rep = report(yv, pv)
    grid = np.round(np.arange(0.30, 0.96, 0.025), 3)
    val_thr = threshold_table(yv, pv, grid)
    pd.DataFrame(val_thr).to_csv(rdir / "threshold_val.csv", index=False)

    # 2. test, once
    out = {"checkpoints": [str(m["path"]) for m in members], "tta": a.tta, "selected_on_validation": a.select,
           "member_val_macro_f1": member_val, "temperatures": temps,
           "frozen_threshold": thr,
           "validation": {k: val_rep[k] for k in ("accuracy", "macro_f1", "balanced_accuracy", "quadratic_kappa",
                                                   "nll", "ece")},
           "validation_at_frozen_threshold": threshold_table(yv, pv, [thr])[0],
           "test": {}, "environment": environment()}
    curves = {"validation": val_thr}
    for frames in sorted(set(cfg0["data"]["eval_num_frames"]) | {T_dep}):
        pt, yt, man = ensemble_probs("test", frames, temps)
        face = (man["face_ratio"] >= min_face).to_numpy() if "face_ratio" in man else np.ones(len(yt), bool)
        r_all = report(yt, pt)
        r_face = report(yt[face], pt[face]) if face.any() else None
        tt = threshold_table(yt[face], pt[face], [thr])[0] if face.any() else None
        out["test"][f"{frames}_frames"] = {"all_clips": r_all, "face_clips": r_face,
                                           "no_face_clips": int((~face).sum()), "at_frozen_threshold": tt}
        if frames == T_dep:
            curves["test (face clips)"] = threshold_table(yt[face], pt[face], grid) if face.any() else []
            plot_cm(r_all["confusion_matrix"], rdir / "confusion_matrix_test.png",
                    f"DAiSEE test, {frames} frames (n={len(yt)})")
            pd.DataFrame([{"class": c, **v} for c, v in r_all["per_class"].items()]).to_csv(
                rdir / "per_class_test.csv", index=False)
    plot_coverage(curves, thr, rdir / "coverage_accuracy.png")
    save_json(out, rdir / "metrics_test.json")

    # service checkpoint: every member with its temperature
    name = a.name or (paths[0].stem.replace("_best", "") if len(paths) == 1 else "engagement_ensemble")
    final_path = paths[0].with_name(f"{name}_final.pt")
    torch.save({"members": [{"state_dict": m["ck"]["state_dict"], "config": m["cfg"], "temperature": tmp}
                            for m, tmp in zip(members, temps)],
                "tta": a.tta, "confidence_threshold": thr,
                "model_version": ref["output"]["model_version"] + ("" if len(members) == 1 else f"-ens{len(members)}")},
               final_path)

    print(f"members {len(members)}  tta {a.tta}  temperatures {[round(x, 3) for x in temps]}")
    print(f"validation: acc {val_rep['accuracy']:.4f} macroF1 {val_rep['macro_f1']:.4f}  | at {thr}: "
          f"coverage {out['validation_at_frozen_threshold']['coverage']:.3f}")
    print(f"{'TEST setting':<26}{'Acc':>7}{'MacroF1':>9}{'BalAcc':>8}{'QWK':>7}{'ECE':>7}")
    for k, v in out["test"].items():
        for sub in ("all_clips", "face_clips"):
            r = v[sub]
            if r:
                print(f"{k + ' ' + sub:<26}{r['accuracy']:>7.4f}{r['macro_f1']:>9.4f}{r['balanced_accuracy']:>8.4f}"
                      f"{r['quadratic_kappa']:>7.3f}{r['ece']:>7.3f}")
        t = v["at_frozen_threshold"]
        if t:
            acc = "n/a" if t["accuracy_on_valid"] is None else f"{t['accuracy_on_valid']:.4f}"
            print(f"   accepted at {thr}: coverage {t['coverage']:.3f}, accuracy on accepted windows {acc}")
    print(f"majority-class accuracy (test): {out['test'][f'{T_dep}_frames']['all_clips']['majority_class_accuracy']:.4f}")
    print(f"service checkpoint: {final_path}")


if __name__ == "__main__":
    main()
