"""Losses for noisy, imbalanced, ordinal engagement labels, plus logits -> 4-class probabilities.

All losses return one value per sample, so class weights and per-clip weights (from clean_labels.py)
can be applied the same way.
  ce     cross-entropy (+ label smoothing)
  focal  focal loss (Lin et al., 2017)
  gce    generalised cross-entropy, robust to label noise (Zhang & Sabuncu, 2018)
  sce    symmetric cross-entropy, CE + reverse CE (Wang et al., 2019)
  corn   ordinal CORN loss (Shi et al., 2023): K-1 conditional binary tasks P(y>k | y>k-1);
         used with model.head=corn (3 outputs instead of 4)
"""
from __future__ import annotations

import torch
import torch.nn as nn
import torch.nn.functional as F

K = 4


def num_outputs(head: str) -> int:
    return K - 1 if head == "corn" else K


def probs_from_logits(logits: torch.Tensor, head: str = "softmax") -> torch.Tensor:
    if head != "corn":
        return torch.softmax(logits, -1)
    cum = torch.cumprod(torch.sigmoid(logits), -1)                  # P(y > k), k = 0..K-2
    ones = torch.ones_like(cum[..., :1])
    zeros = torch.zeros_like(cum[..., :1])
    upper = torch.cat([ones, cum], -1)                               # P(y > k-1)
    lower = torch.cat([cum, zeros], -1)                              # P(y > k)
    p = (upper - lower).clamp(min=1e-7)
    return p / p.sum(-1, keepdim=True)


def corn_per_sample(logits, y):
    losses = torch.zeros(len(y), device=logits.device)
    counts = torch.zeros(len(y), device=logits.device)
    for k in range(K - 1):
        sel = y >= k                     # task k only sees samples that passed threshold k-1
        if sel.any():
            target = (y[sel] > k).float()
            losses[sel] += F.binary_cross_entropy_with_logits(logits[sel, k], target, reduction="none")
            counts[sel] += 1
    return losses / counts.clamp(min=1)


class EngagementLoss(nn.Module):
    def __init__(self, kind="ce", class_weight=None, label_smoothing=0.0, focal_gamma=2.0, gce_q=0.7,
                 sce_alpha=0.5, sce_beta=1.0, head="softmax"):
        super().__init__()
        if head == "corn" and kind != "corn":
            kind = "corn"
        if kind == "corn" and head != "corn":
            raise ValueError("train.loss=corn needs model.head=corn")
        self.kind, self.ls, self.g, self.q, self.a, self.b = kind, label_smoothing, focal_gamma, gce_q, sce_alpha, sce_beta
        self.register_buffer("w", class_weight if class_weight is not None else torch.ones(K))

    def forward(self, logits, y, sample_weight=None):
        k = self.kind
        if k == "corn":
            per = corn_per_sample(logits.float(), y)
        else:
            logp = F.log_softmax(logits.float(), -1)
            if k == "ce":
                per = F.cross_entropy(logits.float(), y, reduction="none", label_smoothing=self.ls)
            elif k == "focal":
                ce = F.cross_entropy(logits.float(), y, reduction="none", label_smoothing=self.ls)
                pt = logp.gather(1, y[:, None]).squeeze(1).exp()
                per = (1 - pt) ** self.g * ce
            elif k == "gce":
                pt = logp.gather(1, y[:, None]).squeeze(1).exp().clamp(min=1e-7)
                per = (1 - pt ** self.q) / self.q
            elif k == "sce":
                ce = F.cross_entropy(logits.float(), y, reduction="none", label_smoothing=self.ls)
                p = logp.exp().clamp(1e-7, 1.0)
                onehot = F.one_hot(y, K).float().clamp(min=1e-4)
                rce = -(p * onehot.log()).sum(1)
                per = self.a * ce + self.b * rce
            else:
                raise ValueError(f"unknown loss {k}")
        w = self.w[y]
        if sample_weight is not None:
            w = w * sample_weight
        return (per * w).sum() / w.sum().clamp(min=1e-8)
