"""Face detection, cropping and image-quality checks, shared by offline extraction and the live service.

Backends: 'haar' (OpenCV bundled cascade, no download) or 'yunet' (OpenCV FaceDetectorYN, more
accurate; needs face_detection_yunet_2023mar.onnx from the opencv_zoo repository).
"""
from __future__ import annotations

from dataclasses import dataclass

import cv2
import numpy as np


@dataclass
class FaceResult:
    box: tuple[int, int, int, int] | None   # x, y, w, h of the largest face
    brightness: float
    sharpness: float


class FaceDetector:
    def __init__(self, backend: str = "haar", yunet_model: str | None = None, min_size: int = 40,
                 margin: float = 0.25):
        self.backend, self.min_size, self.margin = backend, min_size, margin
        if backend == "yunet":
            if not yunet_model:
                raise ValueError("face.yunet_model must point to the YuNet .onnx file")
            self.det = cv2.FaceDetectorYN.create(yunet_model, "", (320, 320), 0.7, 0.3, 5000)
        else:
            path = cv2.data.haarcascades + "haarcascade_frontalface_default.xml"
            self.det = cv2.CascadeClassifier(path)
            if self.det.empty():
                raise RuntimeError(f"cannot load {path}; install opencv-python-headless<5")

    def detect(self, bgr: np.ndarray) -> tuple[int, int, int, int] | None:
        if self.backend == "yunet":
            h, w = bgr.shape[:2]
            self.det.setInputSize((w, h))
            _, faces = self.det.detect(bgr)
            if faces is None or len(faces) == 0:
                return None
            x, y, fw, fh = max(faces, key=lambda f: f[2] * f[3])[:4]
            box = (int(x), int(y), int(fw), int(fh))
        else:
            gray = cv2.equalizeHist(cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY))
            faces = self.det.detectMultiScale(gray, 1.1, 5, minSize=(self.min_size, self.min_size))
            if len(faces) == 0:
                return None
            box = tuple(int(v) for v in max(faces, key=lambda f: f[2] * f[3]))
        return box if min(box[2], box[3]) >= self.min_size else None

    def analyse(self, bgr: np.ndarray) -> FaceResult:
        box = self.detect(bgr)
        region = crop(bgr, box, 0.0) if box else bgr
        gray = cv2.cvtColor(region, cv2.COLOR_BGR2GRAY)
        return FaceResult(box, float(gray.mean()), float(cv2.Laplacian(gray, cv2.CV_64F).var()))


def crop(bgr: np.ndarray, box, margin: float = 0.25, size: int | None = None) -> np.ndarray:
    """Square crop around the box with a margin; centre crop when box is None."""
    h, w = bgr.shape[:2]
    if box is None:
        s = min(h, w)
        x0, y0 = (w - s) // 2, (h - s) // 2
        out = bgr[y0:y0 + s, x0:x0 + s]
    else:
        x, y, bw, bh = box
        cx, cy = x + bw / 2, y + bh / 2
        s = max(bw, bh) * (1 + 2 * margin)
        x0, y0 = int(max(0, cx - s / 2)), int(max(0, cy - s / 2))
        x1, y1 = int(min(w, cx + s / 2)), int(min(h, cy + s / 2))
        out = bgr[y0:y1, x0:x1]
    return cv2.resize(out, (size, size), interpolation=cv2.INTER_AREA) if size else out


def fill_missing_boxes(boxes: list):
    """Frames with no detection borrow the box of the nearest frame that has one (faces move little in 10 s)."""
    idx = [i for i, b in enumerate(boxes) if b is not None]
    if not idx:
        return boxes
    return [b if b is not None else boxes[min(idx, key=lambda j: abs(j - i))] for i, b in enumerate(boxes)]


def quality_ok(r: FaceResult, cfg: dict) -> bool:
    return (cfg["min_brightness"] <= r.brightness <= cfg["max_brightness"]) and r.sharpness >= cfg["min_sharpness"]
