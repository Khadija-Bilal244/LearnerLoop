"""Load a trained DKT checkpoint and turn a LearnerLoop interaction history into mastery estimates."""
from __future__ import annotations

import sys
from pathlib import Path

import torch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from src.dkt_model import build_model  # noqa: E402


class MasteryPredictor:
    def __init__(self, checkpoint: str | Path, device: str = "cpu"):
        ck = torch.load(checkpoint, map_location=device, weights_only=False)
        self.model = build_model(ck["config"], ck["num_skills"]).to(device)
        self.model.load_state_dict(ck["state_dict"])
        self.model.eval()
        self.version = ck.get("model_version", "dkt-unknown")
        mapping = ck.get("skill_index")
        if mapping is None:  # fall back to the processed mapping saved next to the data
            import json
            p = ROOT / ck["config"]["data"]["processed_dir"] / "skill_mapping.json"
            mapping = json.loads(p.read_text())["skill_index"]
        self.index = {int(k): int(v) for k, v in mapping.items()}  # assistmentsId -> model index
        self.val_auc = ck.get("val_auc")

    def supported(self, assistments_id: int | None) -> bool:
        return assistments_id is not None and int(assistments_id) in self.index

    def predict(self, history: list[tuple[int, bool]], assistments_ids: list[int]) -> dict[int, float]:
        """history: [(assistmentsId, correct)] oldest first. Unknown skills in the history are skipped.
        Returns {assistmentsId: P(correct next time)} for the requested ids the model knows."""
        q, a = [], []
        for sid, c in history:
            if self.supported(sid):
                q.append(self.index[int(sid)])
                a.append(int(bool(c)))
        probs = self.model.mastery(q, a)
        return {int(s): float(probs[self.index[int(s)]]) for s in assistments_ids if self.supported(s)}
