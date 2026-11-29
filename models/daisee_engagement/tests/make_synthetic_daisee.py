"""Tiny fake DAiSEE tree with the real layout, for pipeline tests only (numbers mean nothing).

DataSet/{Train,Validation,Test}/<subject>/<clip>/<clip>.avi  +  Labels/*Labels.csv
Each clip shows a real face (scikit-image 'astronaut') moving over noise; the engagement label
changes the colour tint so a working pipeline can learn it. Includes no-face clips, a label row
without a video and a video without a label.
"""
from __future__ import annotations

import argparse
from pathlib import Path

import cv2
import numpy as np
import pandas as pd
from skimage import data

FACE = cv2.cvtColor(data.astronaut(), cv2.COLOR_RGB2BGR)[30:300, 120:360]   # head and shoulders
TINT = {0: (0.7, 0.7, 1.3), 1: (0.85, 0.85, 1.15), 2: (1.15, 0.9, 0.85), 3: (1.3, 0.8, 0.7)}


def write_clip(path: Path, label: int | None, rng, n=30, size=(320, 240)):
    path.parent.mkdir(parents=True, exist_ok=True)
    vw = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*"MJPG"), 10, size)
    fw = int(rng.integers(130, 170))
    face = cv2.resize(FACE, (fw, int(fw * FACE.shape[0] / FACE.shape[1])))
    if label is not None:
        face = np.clip(face * np.array(TINT[label]), 0, 255).astype(np.uint8)
    x0, y0 = int(rng.integers(10, size[0] - fw - 10)), 5
    for t in range(n):
        frame = rng.integers(60, 120, (size[1], size[0], 3), dtype=np.uint8)
        if label is not None:
            dx = int(4 * np.sin(t / 4))
            h = min(face.shape[0], size[1] - y0)
            frame[y0:y0 + h, x0 + dx:x0 + dx + fw] = face[:h]
        vw.write(frame)
    vw.release()


def make(root: Path, seed=0, clips_per_subject=6):
    rng = np.random.default_rng(seed)
    plan = {"Train": range(110001, 110009), "Validation": range(400001, 400004), "Test": range(500001, 500004)}
    probs = [0.08, 0.17, 0.4, 0.35]
    for split, subjects in plan.items():
        rows = []
        for s in subjects:
            for c in range(clips_per_subject):
                clip = f"{s}{c + 1001:04d}"
                lab = int(rng.choice(4, p=probs))
                noface = rng.random() < 0.08
                write_clip(root / "DataSet" / split / str(s) / clip / f"{clip}.avi", None if noface else lab, rng)
                rows.append({"ClipID": f"{clip}.avi", "Boredom": int(rng.integers(4)), "Engagement": lab,
                             "Confusion": int(rng.integers(4)), "Frustration ": int(rng.integers(4))})
        rows.append({"ClipID": f"{subjects[0]}9999.avi", "Boredom": 0, "Engagement": 2, "Confusion": 0,
                     "Frustration ": 0})   # label without video
        write_clip(root / "DataSet" / split / str(subjects[0]) / f"{subjects[0]}8888" / f"{subjects[0]}8888.avi",
                   2, rng)                 # video without label
        (root / "Labels").mkdir(parents=True, exist_ok=True)
        pd.DataFrame(rows).to_csv(root / "Labels" / f"{split}Labels.csv", index=False)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--root", default="data/DAiSEE_synthetic")
    ap.add_argument("--clips", type=int, default=6)
    a = ap.parse_args()
    make(Path(__file__).resolve().parents[1] / a.root, clips_per_subject=a.clips)
    print("written", a.root)
