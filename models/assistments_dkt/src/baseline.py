"""Logistic-regression baseline (a PFA-style model): features are, per skill, the student's prior
correct and incorrect counts on the target skill plus a one-hot skill intercept. Fit on train,
threshold-free metrics reported on val and test. This is the floor DKT must clear.
"""
from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
import pandas as pd
from scipy import sparse
from sklearn.linear_model import LogisticRegression

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from src.metrics import binary_report  # noqa: E402


def features(df: pd.DataFrame, N: int):
    """Row t uses only interactions before t (no look-ahead)."""
    df = df.sort_values(["user_id", "order_id"], kind="mergesort")
    rows, cols, vals, y = [], [], [], []
    r = 0
    for _, g in df.groupby("user_id", sort=True):
        wins = np.zeros(N)
        fails = np.zeros(N)
        for t, (k, c) in enumerate(zip(g["skill_idx"].to_numpy(), g["correct"].to_numpy())):
            if t == 0:  # DKT never scores a student's first answer, so the baseline doesn't either
                wins[k] += c
                fails[k] += 1 - c
                continue
            rows += [r, r, r]
            cols += [k, N + k, 2 * N + k]
            vals += [1.0, np.log1p(wins[k]), np.log1p(fails[k])]
            y.append(c)
            wins[k] += c
            fails[k] += 1 - c
            r += 1
    X = sparse.csr_matrix((vals, (rows, cols)), shape=(r, 3 * N))
    return X, np.array(y)


def run(processed_dir: Path, N: int, splits=("val", "test")) -> dict:
    tr = pd.read_csv(processed_dir / "train.csv")
    X, y = features(tr, N)
    clf = LogisticRegression(max_iter=2000, C=1.0).fit(X, y)
    out = {}
    for s in splits:
        Xs, ys = features(pd.read_csv(processed_dir / f"{s}.csv"), N)
        out[s] = binary_report(ys, clf.predict_proba(Xs)[:, 1])
        out[s].pop("calibration")
    return out
