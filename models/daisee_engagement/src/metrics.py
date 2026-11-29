"""4-class engagement metrics, temperature scaling and confidence-threshold analysis."""
from __future__ import annotations

import numpy as np
import torch
from sklearn.metrics import (accuracy_score, balanced_accuracy_score, cohen_kappa_score, confusion_matrix, f1_score,
                             precision_recall_fscore_support)

CLASSES = ["very_low", "low", "high", "very_high"]


def report(y, prob) -> dict:
    y = np.asarray(y)
    prob = np.asarray(prob)
    pred = prob.argmax(1)
    p, r, f, s = precision_recall_fscore_support(y, pred, labels=[0, 1, 2, 3], zero_division=0)
    conf = prob.max(1)
    nll = float(-np.log(np.clip(prob[np.arange(len(y)), y], 1e-12, 1)).mean())
    # binary view used by the app's summaries: disengaged (0,1) vs engaged (2,3)
    yb, pb = (y >= 2).astype(int), (pred >= 2).astype(int)
    return {
        "n": int(len(y)),
        "accuracy": float(accuracy_score(y, pred)),
        "macro_f1": float(f1_score(y, pred, average="macro", labels=[0, 1, 2, 3], zero_division=0)),
        "weighted_f1": float(f1_score(y, pred, average="weighted", labels=[0, 1, 2, 3], zero_division=0)),
        "balanced_accuracy": float(balanced_accuracy_score(y, pred)),
        "quadratic_kappa": float(cohen_kappa_score(y, pred, weights="quadratic")),
        "nll": nll,
        "ece": ece(conf, pred == y),
        "majority_class_accuracy": float(np.bincount(y, minlength=4).max() / len(y)),
        "per_class": {c: {"precision": float(p[k]), "recall": float(r[k]), "f1": float(f[k]), "support": int(s[k])}
                      for k, c in enumerate(CLASSES)},
        "confusion_matrix": confusion_matrix(y, pred, labels=[0, 1, 2, 3]).tolist(),
        "binary_engaged": {"accuracy": float(accuracy_score(yb, pb)),
                           "balanced_accuracy": float(balanced_accuracy_score(yb, pb)) if len(set(yb)) > 1 else None},
    }


def ece(conf, correct, bins=10) -> float:
    conf, correct = np.asarray(conf), np.asarray(correct, dtype=float)
    edges = np.linspace(0, 1, bins + 1)
    e = 0.0
    for lo, hi in zip(edges[:-1], edges[1:]):
        s = (conf > lo) & (conf <= hi)
        if s.any():
            e += s.mean() * abs(conf[s].mean() - correct[s].mean())
    return float(e)


def fit_temperature(logits: np.ndarray, y: np.ndarray, head: str = "softmax") -> float:
    """Single temperature minimising validation NLL (Guo et al., 2017). Does not change the argmax
    for softmax heads; for CORN it rescales the ordinal logits."""
    from src.losses import probs_from_logits
    lg = torch.tensor(logits, dtype=torch.float64)
    yt = torch.tensor(y)
    log_t = torch.zeros(1, dtype=torch.float64, requires_grad=True)
    opt = torch.optim.LBFGS([log_t], lr=0.1, max_iter=200)

    def closure():
        opt.zero_grad()
        p = probs_from_logits(lg / log_t.exp(), head)
        loss = -torch.log(p[torch.arange(len(yt)), yt].clamp(min=1e-12)).mean()
        loss.backward()
        return loss

    opt.step(closure)
    return float(log_t.exp().clamp(0.05, 20).item())


def softmax(logits, temperature=1.0):
    z = np.asarray(logits) / temperature
    z = z - z.max(1, keepdims=True)
    e = np.exp(z)
    return e / e.sum(1, keepdims=True)


def threshold_table(y, prob, thresholds=None) -> list[dict]:
    """Coverage (share of windows that would be valid) and accuracy among valid windows, per threshold."""
    y, prob = np.asarray(y), np.asarray(prob)
    conf, pred = prob.max(1), prob.argmax(1)
    rows = []
    for t in thresholds if thresholds is not None else np.round(np.arange(0.30, 0.96, 0.05), 2):
        s = conf >= t
        rows.append({"threshold": float(t), "coverage": float(s.mean()),
                     "accuracy_on_valid": float((pred[s] == y[s]).mean()) if s.any() else None,
                     "macro_f1_on_valid": float(f1_score(y[s], pred[s], average="macro", labels=[0, 1, 2, 3],
                                                         zero_division=0)) if s.any() else None})
    return rows
