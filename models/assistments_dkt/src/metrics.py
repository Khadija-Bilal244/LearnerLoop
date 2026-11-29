"""Binary metrics for next-answer prediction."""
from __future__ import annotations

import numpy as np
from sklearn.metrics import (accuracy_score, average_precision_score, brier_score_loss, confusion_matrix,
                             log_loss, roc_auc_score)


def ece(y: np.ndarray, p: np.ndarray, bins: int = 10) -> tuple[float, list[dict]]:
    """Expected calibration error with equal-width bins; also returns the reliability table."""
    edges = np.linspace(0, 1, bins + 1)
    idx = np.clip(np.digitize(p, edges[1:-1]), 0, bins - 1)
    table, total = [], 0.0
    for b in range(bins):
        sel = idx == b
        if not sel.any():
            continue
        conf, acc = float(p[sel].mean()), float(y[sel].mean())
        total += sel.mean() * abs(conf - acc)
        table.append({"bin": b, "lo": float(edges[b]), "hi": float(edges[b + 1]), "n": int(sel.sum()),
                      "mean_pred": round(conf, 4), "frac_correct": round(acc, 4)})
    return float(total), table


def binary_report(y, p, threshold: float = 0.5) -> dict:
    y = np.asarray(y).astype(int)
    p = np.clip(np.asarray(p, dtype=np.float64), 1e-7, 1 - 1e-7)
    both = len(np.unique(y)) == 2
    e, table = ece(y, p)
    pred = (p >= threshold).astype(int)
    tn, fp, fn, tp = confusion_matrix(y, pred, labels=[0, 1]).ravel()
    return {
        "n": int(len(y)),
        "auc": float(roc_auc_score(y, p)) if both else None,
        "pr_auc": float(average_precision_score(y, p)) if both else None,
        "accuracy": float(accuracy_score(y, pred)),
        "log_loss": float(log_loss(y, p, labels=[0, 1])),
        "brier": float(brier_score_loss(y, p)),
        "ece": e,
        "majority_baseline_acc": float(max(y.mean(), 1 - y.mean())),
        "confusion": {"tn": int(tn), "fp": int(fp), "fn": int(fn), "tp": int(tp)},
        "calibration": table,
    }


def per_skill(q, y, p, names: dict[int, str]) -> list[dict]:
    q, y, p = map(np.asarray, (q, y, p))
    rows = []
    for k in sorted(np.unique(q)):
        s = q == k
        both = len(np.unique(y[s])) == 2
        rows.append({"skill_idx": int(k), "skill": names.get(int(k), str(k)), "n": int(s.sum()),
                     "correct_rate": round(float(y[s].mean()), 4),
                     "auc": round(float(roc_auc_score(y[s], p[s])), 4) if both else None,
                     "accuracy": round(float(((p[s] >= 0.5) == y[s]).mean()), 4)})
    return rows
