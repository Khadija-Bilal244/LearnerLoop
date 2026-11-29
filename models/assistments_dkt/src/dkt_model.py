"""Deep Knowledge Tracing (Piech et al., 2015) with the DKT+ regularisers (Yeung & Yeung, 2018)."""
from __future__ import annotations

import torch
import torch.nn as nn
import torch.nn.functional as F


class DKT(nn.Module):
    """Input: x[B,T] in {-1 (pad), 0..2N-1}. Output: logits[B,T,N] = P(correct on each skill at t+1)."""

    def __init__(self, num_skills: int, hidden_size: int = 128, num_layers: int = 1, dropout: float = 0.2,
                 cell: str = "lstm", embed: str = "onehot", embed_dim: int = 64):
        super().__init__()
        self.N = num_skills
        self.embed_kind = embed
        if embed == "onehot":
            in_dim = 2 * num_skills
            self.emb = None
        else:
            in_dim = embed_dim
            self.emb = nn.Embedding(2 * num_skills + 1, embed_dim, padding_idx=2 * num_skills)
        rnn = nn.LSTM if cell == "lstm" else nn.GRU
        self.rnn = rnn(in_dim, hidden_size, num_layers=num_layers, batch_first=True,
                       dropout=dropout if num_layers > 1 else 0.0)
        self.drop = nn.Dropout(dropout)
        self.out = nn.Linear(hidden_size, num_skills)

    def encode(self, x: torch.Tensor) -> torch.Tensor:
        if self.emb is None:
            valid = (x >= 0).unsqueeze(-1).float()
            return F.one_hot(x.clamp(min=0), 2 * self.N).float() * valid
        return self.emb(torch.where(x >= 0, x, torch.full_like(x, 2 * self.N)))

    def forward(self, x: torch.Tensor, state=None):
        h, state = self.rnn(self.encode(x), state)
        return self.out(self.drop(h)), state

    @torch.no_grad()
    def mastery(self, q: list[int], a: list[int]) -> torch.Tensor:
        """Probability of a correct answer on every skill after the given history (oldest first).

        With an empty history the model sees no input; the output bias alone gives the prior.
        """
        self.eval()
        dev = next(self.parameters()).device
        if not q:
            return torch.sigmoid(self.out.bias).cpu()
        x = torch.tensor([[qi + self.N * ai for qi, ai in zip(q, a)]], device=dev)
        logits, _ = self.forward(x)
        return torch.sigmoid(logits[0, -1].float()).cpu()


def dkt_loss(logits, batch, N: int, lambda_r=0.0, lambda_w1=0.0, lambda_w2=0.0):
    """Masked BCE on the next skill; optional DKT+ terms. Returns (loss, next-step logits)."""
    m = batch["mask"]
    nxt = logits.gather(-1, batch["q_next"].unsqueeze(-1)).squeeze(-1)
    bce = F.binary_cross_entropy_with_logits(nxt.float(), batch["a_next"], reduction="none")
    loss = (bce * m).sum() / m.sum().clamp(min=1)
    if lambda_r:
        cur = logits.gather(-1, batch["q_cur"].unsqueeze(-1)).squeeze(-1)
        r = F.binary_cross_entropy_with_logits(cur.float(), batch["a_cur"], reduction="none")
        loss = loss + lambda_r * (r * m).sum() / m.sum().clamp(min=1)
    if lambda_w1 or lambda_w2:
        p = torch.sigmoid(logits.float())
        diff = (p[:, 1:] - p[:, :-1])
        mm = (m[:, 1:] * m[:, :-1]).unsqueeze(-1)
        denom = mm.sum().clamp(min=1) * N
        loss = loss + lambda_w1 * (diff.abs() * mm).sum() / denom + lambda_w2 * (diff.pow(2) * mm).sum() / denom
    return loss, nxt


def build_model(cfg: dict, num_skills: int) -> DKT:
    m = cfg["model"]
    return DKT(num_skills, m["hidden_size"], m["num_layers"], m["dropout"], m.get("cell", "lstm"),
               m.get("embed", "onehot"), m.get("embed_dim", 64))
