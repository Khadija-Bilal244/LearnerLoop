"""Fast checks of the DKT pipeline. Run:  pytest -q tests  (from assistments_dkt/)."""
from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest
import torch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT.parent))
sys.path.insert(0, str(ROOT))
from src.dkt_dataset import DKTDataset, windows  # noqa: E402
from src.dkt_model import DKT, dkt_loss  # noqa: E402
from src.metrics import binary_report  # noqa: E402

PROC = ROOT / "data/processed"


def test_windows_cover_every_next_step():
    q = np.arange(450) % 28
    a = np.ones(450, dtype=int)
    ws = windows(q, a, max_len=200, stride=200)
    # each window predicts len-1 targets; together they predict every step except the first
    assert sum(len(w[0]) - 1 for w in ws) == 449
    assert all(len(w[0]) <= 201 for w in ws)


def test_input_target_alignment_and_mask():
    q = np.array([3, 5, 3, 7])
    a = np.array([1, 0, 0, 1])
    b = DKTDataset([(q, a)], num_skills=28, max_len=10)[0]
    assert b["x"][:3].tolist() == [3 + 28, 5, 3]          # x_t = q_t + N*a_t
    assert b["q_next"][:3].tolist() == [5, 3, 7]          # predicts the NEXT skill
    assert b["a_next"][:3].tolist() == [0, 0, 1]
    assert b["mask"].tolist() == [1, 1, 1] + [0] * 7
    assert (b["x"][3:] == -1).all()


def test_padding_does_not_change_loss():
    torch.manual_seed(0)
    m = DKT(28, 16)
    q, a = np.array([1, 2, 1, 4, 2]), np.array([1, 0, 1, 1, 0])
    short = {k: v.unsqueeze(0) for k, v in DKTDataset([(q, a)], 28, max_len=5)[0].items()}
    long = {k: v.unsqueeze(0) for k, v in DKTDataset([(q, a)], 28, max_len=30)[0].items()}
    m.eval()
    l1, _ = dkt_loss(m(short["x"])[0], short, 28)
    l2, _ = dkt_loss(m(long["x"])[0], long, 28)
    assert torch.allclose(l1, l2, atol=1e-6)


def test_model_is_causal():
    """Changing a later interaction must not change earlier predictions."""
    torch.manual_seed(0)
    m = DKT(28, 16).eval()
    x = torch.tensor([[1, 30, 2, 33, 4]])
    y = x.clone()
    y[0, 4] = 5
    assert torch.allclose(m(x)[0][0, :4], m(y)[0][0, :4])


def test_metrics_sane():
    r = binary_report([0, 1, 0, 1], [0.1, 0.9, 0.2, 0.8])
    assert r["auc"] == 1.0 and r["accuracy"] == 1.0


@pytest.mark.skipif(not (PROC / "train.csv").exists(), reason="run preprocessing first")
def test_no_student_in_two_splits():
    ids = {s: set(pd.read_csv(PROC / f"{s}.csv")["user_id"]) for s in ("train", "val", "test")}
    assert not ids["train"] & ids["val"]
    assert not ids["train"] & ids["test"]
    assert not ids["val"] & ids["test"]


@pytest.mark.skipif(not (PROC / "train.csv").exists(), reason="run preprocessing first")
def test_one_row_per_attempt_and_sorted():
    df = pd.read_csv(PROC / "train.csv")
    assert not df.duplicated(["user_id", "order_id"]).any()
    assert (df.groupby("user_id")["order_id"].diff().dropna() > 0).all()
    assert df["skill_idx"].between(0, 27).all()
