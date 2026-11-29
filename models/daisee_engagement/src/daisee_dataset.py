"""Clip dataset over extracted face crops.

Segment sampling (TSN-style): the E extracted frames are split into T equal segments; training takes a
random frame from each segment, evaluation takes the centre frame. T=4 matches the app (4 frames per 10 s).
One random augmentation is drawn per clip and applied to all its frames (temporal consistency).
"""
from __future__ import annotations

import random
from pathlib import Path

import numpy as np
import pandas as pd
import torch
import torchvision.transforms.v2 as T
import torchvision.transforms.v2.functional as TF
from PIL import Image
from torch.utils.data import Dataset

MEAN, STD = [0.485, 0.456, 0.406], [0.229, 0.224, 0.225]   # ImageNet


def segment_indices(n_avail: int, t: int, train: bool) -> list[int]:
    edges = np.linspace(0, n_avail, t + 1)
    out = []
    for a, b in zip(edges[:-1], edges[1:]):
        lo, hi = int(np.floor(a)), max(int(np.ceil(b)) - 1, int(np.floor(a)))
        out.append(random.randint(lo, hi) if train else (lo + hi) // 2)
    return out


class ClipAugment:
    """Draws one set of parameters, applies them to every frame."""

    def __init__(self, cfg: dict, size: int):
        self.c, self.size = cfg, size

    def __call__(self, frames: list[torch.Tensor]) -> list[torch.Tensor]:
        c = self.c
        i, j, h, w = T.RandomResizedCrop.get_params(frames[0], scale=tuple(c["crop_scale"]), ratio=(0.9, 1.1))
        flip = random.random() < c["hflip"]
        ang = random.uniform(-c["rotation"], c["rotation"])
        b = random.uniform(1 - c["brightness"], 1 + c["brightness"])
        ct = random.uniform(1 - c["contrast"], 1 + c["contrast"])
        s = random.uniform(1 - c["saturation"], 1 + c["saturation"])
        out = []
        for f in frames:
            f = TF.resized_crop(f, i, j, h, w, [self.size, self.size], antialias=True)
            if flip:
                f = TF.horizontal_flip(f)
            f = TF.rotate(f, ang)
            f = TF.adjust_brightness(f, b)
            f = TF.adjust_contrast(f, ct)
            f = TF.adjust_saturation(f, s)
            out.append(f)
        return out


class DAiSEEClips(Dataset):
    def __init__(self, manifest: pd.DataFrame, frames_dir: str | Path, num_frames: int, image_size: int,
                 train: bool, augment: dict | None = None, extract_frames: int = 16,
                 weights: dict[str, float] | None = None):
        self.df = manifest.reset_index(drop=True)
        self.w = weights or {}
        self.dir = Path(frames_dir)
        self.t, self.size, self.train, self.E = num_frames, image_size, train, extract_frames
        self.aug = ClipAugment(augment, image_size) if (train and augment) else None

    def __len__(self):
        return len(self.df)

    def __getitem__(self, i):
        r = self.df.iloc[i]
        d = self.dir / str(r.clip_id)
        files = sorted(d.glob("f*.jpg"))
        idx = segment_indices(len(files), self.t, self.train)
        frames = [TF.to_image(Image.open(files[k]).convert("RGB")) for k in idx]
        frames = [TF.to_dtype(f, torch.float32, scale=True) for f in frames]
        if self.aug:
            frames = self.aug(frames)
        else:
            frames = [TF.resize(f, [self.size, self.size], antialias=True) for f in frames]
        x = torch.stack([TF.normalize(f, MEAN, STD) for f in frames])     # [T,3,H,W]
        return x, int(r.label), float(self.w.get(str(r.clip_id), 1.0))


def load_split(cfg: dict, root: Path, split: str, for_training: bool) -> pd.DataFrame:
    """Rows of one official split; training drops unreadable and no-face clips, evaluation keeps them."""
    m = pd.read_csv(root / cfg["data"]["manifest"], dtype={"clip_id": str, "subject_id": str})
    
    # --- ADD THIS LINE HERE ---
    m["label"] = m["label"].apply(lambda x: 0 if x <= 1 else 1)
    # --------------------------

    m = m[m["split"] == split]
    if "n_frames" in m:
        m = m[m["n_frames"].fillna(0) > 0]
    if for_training and cfg["data"].get("drop_noface_train", True) and "face_ratio" in m:
        m = m[m["face_ratio"] >= cfg["data"]["min_face_ratio"]]
    return m