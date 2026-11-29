"""Find probably-mislabelled TRAINING clips with confident learning (Northcutt et al., 2021).
Validation and test labels are never read or changed.

1. Embed every training clip with the frozen pre-trained backbone (mean of its frame features).
2. 5-fold cross-validation grouped by SUBJECT: a logistic-regression model trained on the other folds
   gives each clip an out-of-fold probability for every class.
3. Per-class threshold t_j = mean probability of class j among clips labelled j. A clip labelled y is
   flagged when p_y < t_y, some other class j has p_j >= t_j, and the prediction disagrees with y.
4. Flagged clips are ranked by how strongly the model disagrees; at most `max_fraction` of the training
   set is flagged and protected (rare) classes are never flagged.
Output: data/label_weights.csv (clip_id, label, p_label, suggested, weight). Training multiplies each
clip's loss by its weight (default 0.3 for flagged clips; 0 = drop).

Usage:  python -m src.clean_labels [--weight 0.3] [--max-fraction 0.1]
Then:   python train.py train.label_weights=data/label_weights.csv
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import torch
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import GroupKFold
from sklearn.preprocessing import StandardScaler
from torch.utils.data import DataLoader

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT.parent))
sys.path.insert(0, str(ROOT))
from shared.reproducibility import autocast, get_device, set_seed  # noqa: E402
from shared.utils import load_config, save_json  # noqa: E402
from src.daisee_dataset import DAiSEEClips, load_split  # noqa: E402
from src.engagement_model import build_model  # noqa: E402
from src.metrics import CLASSES  # noqa: E402


@torch.no_grad()
def embed(cfg, man, device):
    d = cfg["data"]
    ds = DAiSEEClips(man, ROOT / d["frames_dir"], d["extract_frames"], d["image_size"], train=False,
                     extract_frames=d["extract_frames"])
    ld = DataLoader(ds, batch_size=max(1, cfg["train"]["batch_size"] // 2), num_workers=cfg["train"]["num_workers"])
    model = build_model(cfg).to(device).eval()
    out = []
    for x, _, _ in ld:
        with autocast(device, cfg["train"]["amp"]):
            out.append(model.frame_features(x.to(device)).float().mean(1).cpu())
    return torch.cat(out).numpy()


def confident_learning(p: np.ndarray, y: np.ndarray, max_fraction: float, protect: list[int]):
    t = np.array([p[y == j, j].mean() if (y == j).any() else 1.0 for j in range(p.shape[1])])
    above = p >= t
    above[np.arange(len(y)), y] = False
    flagged = (p[np.arange(len(y)), y] < t[y]) & above.any(1) & (p.argmax(1) != y) & ~np.isin(y, protect)
    margin = p.max(1) - p[np.arange(len(y)), y]
    order = np.where(flagged)[0][np.argsort(-margin[flagged])]
    keep = order[: int(max_fraction * len(y))]
    out = np.zeros(len(y), bool)
    out[keep] = True
    return out, t


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--config", default=str(ROOT / "configs/config.yaml"))
    ap.add_argument("--weight", type=float, default=0.3, help="loss weight for flagged clips (0 = drop)")
    ap.add_argument("--max-fraction", type=float, default=0.10)
    ap.add_argument("--protect", type=int, nargs="*", default=[0], help="classes never flagged (0 = very_low)")
    ap.add_argument("--folds", type=int, default=5)
    ap.add_argument("overrides", nargs="*")
    a = ap.parse_args()
    cfg = load_config(a.config, a.overrides)
    set_seed(cfg["seed"])
    device = get_device(cfg.get("device", "auto"))
    man = load_split(cfg, ROOT, "train", for_training=True).reset_index(drop=True)
    y = man["label"].to_numpy()
    print(f"embedding {len(man)} training clips with {cfg['model'].get('backbone', 'resnet18')} ...")
    X = embed(cfg, man, device)

    folds = min(a.folds, man["subject_id"].nunique())
    oof = np.zeros((len(y), 4))
    for tr, va in GroupKFold(folds).split(X, y, groups=man["subject_id"]):
        sc = StandardScaler().fit(X[tr])
        clf = LogisticRegression(max_iter=3000, C=0.5, class_weight="balanced").fit(sc.transform(X[tr]), y[tr])
        pr = np.zeros((len(va), 4))
        pr[:, clf.classes_] = clf.predict_proba(sc.transform(X[va]))
        oof[va] = pr
    flagged, t = confident_learning(oof, y, a.max_fraction, a.protect)

    out = pd.DataFrame({"clip_id": man["clip_id"].astype(str), "subject_id": man["subject_id"], "label": y,
                        "p_label": oof[np.arange(len(y)), y].round(4), "suggested": oof.argmax(1),
                        "flagged": flagged, "weight": np.where(flagged, a.weight, 1.0)})
    path = ROOT / "data/label_weights.csv"
    out.to_csv(path, index=False)
    oof_acc = float((oof.argmax(1) == y).mean())
    rep = {"train_clips": len(y), "flagged": int(flagged.sum()), "flagged_by_class": {
        CLASSES[k]: int((flagged & (y == k)).sum()) for k in range(4)}, "thresholds": t.round(4).tolist(),
        "oof_accuracy_linear_probe": oof_acc, "weight": a.weight, "max_fraction": a.max_fraction,
        "protected_classes": a.protect}
    save_json(rep, ROOT / cfg["output"]["results_dir"] / "label_cleaning.json")
    print(f"linear-probe out-of-fold accuracy {oof_acc:.3f}; flagged {flagged.sum()} clips "
          f"{rep['flagged_by_class']} -> {path}")


if __name__ == "__main__":
    main()
