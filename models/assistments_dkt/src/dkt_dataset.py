"""Sequences -> fixed-length windows with masks, for DKT training.

For a window of length L built from interactions (q_t, a_t):
  input  x_t  = q_t + N * a_t        for t = 0..L-2   (index into 2N one-hot / embedding)
  target q_{t+1}, a_{t+1}            for t = 0..L-2   (predict the NEXT answer on the NEXT skill)
  mask   1 where a real next interaction exists, 0 on padding.
"""
from __future__ import annotations

from pathlib import Path

import numpy as np
import pandas as pd
import torch
from torch.utils.data import Dataset

PAD = -1


def load_sequences(csv: str | Path) -> list[tuple[np.ndarray, np.ndarray]]:
    df = pd.read_csv(csv)
    df = df.sort_values(["user_id", "order_id"], kind="mergesort")
    out = []
    for _, g in df.groupby("user_id", sort=True):
        out.append((g["skill_idx"].to_numpy(np.int64), g["correct"].to_numpy(np.int64)))
    return out


def windows(q: np.ndarray, a: np.ndarray, max_len: int, stride: int):
    """Cut a long sequence into windows of max_len (+1 for the shifted target).

    Consecutive windows overlap by one interaction so no next-step prediction is lost.
    """
    n = len(q)
    if n < 2:
        return []
    if n <= max_len + 1:
        return [(q, a)]
    res, start = [], 0
    while start < n - 1:
        end = min(start + max_len + 1, n)
        res.append((q[start:end], a[start:end]))
        if end == n:
            break
        start += stride
    return res


class DKTDataset(Dataset):
    def __init__(self, sequences, num_skills: int, max_len: int = 200, stride: int | None = None):
        self.N = num_skills
        self.L = max_len
        self.items = []
        for q, a in sequences:
            self.items.extend(windows(q, a, max_len, stride or max_len))

    def __len__(self):
        return len(self.items)

    def __getitem__(self, i):
        q, a = self.items[i]
        L = self.L
        x = np.full(L, PAD, np.int64)
        tq = np.zeros(L, np.int64)
        ta = np.zeros(L, np.float32)
        m = np.zeros(L, np.float32)
        n = len(q) - 1
        x[:n] = q[:-1] + self.N * a[:-1]
        tq[:n] = q[1:]
        ta[:n] = a[1:]
        m[:n] = 1.0
        return {
            "x": torch.from_numpy(x), "q_next": torch.from_numpy(tq),
            "a_next": torch.from_numpy(ta), "mask": torch.from_numpy(m),
            # current step (for DKT+ reconstruction)
            "q_cur": torch.from_numpy(np.where(x >= 0, x % self.N, 0)),
            "a_cur": torch.from_numpy(np.where(x >= 0, x // self.N, 0).astype(np.float32)),
        }
