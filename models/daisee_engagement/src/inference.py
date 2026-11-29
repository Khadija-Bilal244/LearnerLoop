"""Live inference on the frames of one webcam window (in memory; nothing is written to disk).

Steps: decode JPEGs -> detect face per frame -> quality checks -> face crops -> every ensemble member
(with its validation-fitted temperature, optional mirror TTA) -> averaged probabilities.
"""
from __future__ import annotations

import sys
from pathlib import Path

import cv2
import numpy as np
import torch
import torchvision.transforms.v2.functional as TF

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from src.daisee_dataset import MEAN, STD  # noqa: E402
from src.engagement_model import build_model  # noqa: E402
from src.face_detection import FaceDetector, crop, fill_missing_boxes, quality_ok  # noqa: E402
from src.losses import probs_from_logits  # noqa: E402
from src.metrics import CLASSES  # noqa: E402


class EngagementPredictor:
    def __init__(self, checkpoint: str | Path, device: str = "cpu"):
        ck = torch.load(checkpoint, map_location=device, weights_only=False)
        if "members" not in ck:   # single-model checkpoint from train_engagement.py
            ck = {"members": [{"state_dict": ck["state_dict"], "config": ck["config"],
                               "temperature": ck.get("temperature", 1.0)}],
                  "tta": False, "confidence_threshold": ck.get("confidence_threshold", 0.55),
                  "model_version": ck.get("model_version", "eng-unknown")}
        self.members = []
        for m in ck["members"]:
            model = build_model(m["config"], pretrained=False).to(device).eval()
            model.load_state_dict(m["state_dict"])
            self.members.append((model, float(m["temperature"]), m["config"]["model"].get("head", "softmax")))
        self.cfg = ck["members"][0]["config"]
        self.tta = bool(ck.get("tta", False))
        self.device = device
        self.version = ck.get("model_version", "eng-unknown")
        self.threshold = float(ck.get("confidence_threshold", 0.55))
        f = self.cfg["face"]
        self.det = FaceDetector(f["backend"], f.get("yunet_model"), f["min_size"], f["margin"])
        self.size = self.cfg["data"]["image_size"]
        self.T = self.cfg["data"]["num_frames"]

    @staticmethod
    def decode(blobs: list[bytes]) -> list[np.ndarray]:
        out = []
        for b in blobs:
            img = cv2.imdecode(np.frombuffer(b, np.uint8), cv2.IMREAD_COLOR)
            if img is not None:
                out.append(img)
        return out

    @torch.no_grad()
    def predict(self, frames_bgr: list[np.ndarray]) -> dict:
        base = {"modelVersion": self.version}
        if not frames_bgr:
            return {**base, "faceDetected": False, "quality": "poor", "probabilities": None, "reason": "no_frames"}
        res = [self.det.analyse(f) for f in frames_bgr]
        found = [r.box is not None for r in res]
        face_ratio = float(np.mean(found))
        if face_ratio < self.cfg["data"]["min_face_ratio"]:
            return {**base, "faceDetected": False, "quality": "poor", "probabilities": None, "faceRatio": face_ratio}
        good = [quality_ok(r, self.cfg["face"]) for r, f in zip(res, found) if f]
        quality = "ok" if np.mean(good) >= 0.5 else "poor"
        boxes = fill_missing_boxes([r.box for r in res])
        crops = [crop(f, b, self.cfg["face"]["margin"], self.size) for f, b in zip(frames_bgr, boxes)]
        idx = np.linspace(0, len(crops) - 1, self.T).round().astype(int)   # exactly T frames
        x = torch.stack([TF.normalize(TF.to_dtype(TF.to_image(cv2.cvtColor(crops[i], cv2.COLOR_BGR2RGB)),
                                                  torch.float32, scale=True), MEAN, STD) for i in idx])
        x = x.unsqueeze(0).to(self.device)
        probs = []
        for model, temp, head in self.members:
            lg = model(x).float()
            if self.tta:
                lg = (lg + model(torch.flip(x, dims=[-1])).float()) / 2
            probs.append(probs_from_logits(lg / temp, head)[0])
        p = torch.stack(probs).mean(0).cpu().numpy()
        return {**base, "faceDetected": True, "quality": quality, "faceRatio": face_ratio,
                "probabilities": {c: round(float(v), 6) for c, v in zip(CLASSES, p)}}
