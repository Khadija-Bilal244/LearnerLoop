"""Sample frames uniformly from each clip, detect and crop the face, save crops + per-clip metadata.

Output: <frames_dir>/<clip_id>/f00.jpg ... f15.jpg and meta.json
        {n, face: [bool...], brightness: [...], sharpness: [...], face_ratio}
Frames with no face get the box of the nearest frame that has one; a clip with no face at all is
saved as centre crops and marked face_ratio = 0 (excluded from training, reported separately).
Then the manifest gains columns n_frames, face_ratio, quality_ratio.

Usage:  python -m src.extract_frames [--workers 8] [--limit 50]
"""
from __future__ import annotations

import argparse
import json
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import cv2
import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT.parent))
sys.path.insert(0, str(ROOT))
from shared.utils import load_config  # noqa: E402
from src.face_detection import FaceDetector, crop, fill_missing_boxes, quality_ok  # noqa: E402

_DET: FaceDetector | None = None


def read_uniform(path: str, k: int) -> list[np.ndarray]:
    """Keep k evenly spaced frames. Header frame counts are not always right, so pass 1 counts frames
    with grab() (no decoding) and pass 2 decodes only the chosen ones (keeps memory small)."""
    cap = cv2.VideoCapture(path)
    n = 0
    while cap.grab():
        n += 1
    cap.release()
    if n == 0:
        return []
    want = set(np.linspace(0, n - 1, k).round().astype(int).tolist())
    cap = cv2.VideoCapture(path)
    keep = {}
    for i in range(n):
        if not cap.grab():
            break
        if i in want:
            ok, f = cap.retrieve()
            if ok:
                keep[i] = f
    cap.release()
    idx = np.linspace(0, n - 1, k).round().astype(int)
    last = None
    out = []
    for i in idx:  # repeated indices (very short clips) reuse the same frame
        last = keep.get(int(i), last)
        if last is not None:
            out.append(last)
    return out


def process(job):
    clip_id, video, out_dir, cfg = job
    global _DET
    if _DET is None:
        f = cfg["face"]
        _DET = FaceDetector(f["backend"], f.get("yunet_model"), f["min_size"], f["margin"])
    out = Path(out_dir) / clip_id
    if (out / "meta.json").exists():
        return clip_id, json.loads((out / "meta.json").read_text())
    frames = read_uniform(video, cfg["data"]["extract_frames"])
    if not frames:
        return clip_id, {"n": 0, "face_ratio": 0.0, "quality_ratio": 0.0, "error": "unreadable"}
    results = [_DET.analyse(f) for f in frames]
    boxes = fill_missing_boxes([r.box for r in results])
    out.mkdir(parents=True, exist_ok=True)
    size = cfg["data"]["image_size"]
    for i, (f, b) in enumerate(zip(frames, boxes)):
        cv2.imwrite(str(out / f"f{i:02d}.jpg"), crop(f, b, cfg["face"]["margin"], size), [cv2.IMWRITE_JPEG_QUALITY, 92])
    face = [r.box is not None for r in results]
    meta = {"n": len(frames), "face": face, "face_ratio": float(np.mean(face)),
            "brightness": [round(r.brightness, 1) for r in results],
            "sharpness": [round(r.sharpness, 1) for r in results],
            "quality_ratio": float(np.mean([quality_ok(r, cfg["face"]) for r in results]))}
    (out / "meta.json").write_text(json.dumps(meta))
    return clip_id, meta


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--config", default=str(ROOT / "configs/config.yaml"))
    ap.add_argument("--workers", type=int, default=4)
    ap.add_argument("--limit", type=int, default=None, help="process only the first N clips (smoke test)")
    ap.add_argument("overrides", nargs="*")
    a = ap.parse_args()
    cfg = load_config(a.config, a.overrides)
    man_path = ROOT / cfg["data"]["manifest"]
    man = pd.read_csv(man_path, dtype={"clip_id": str, "subject_id": str})
    todo = man if a.limit is None else man.head(a.limit)
    out_dir = ROOT / cfg["data"]["frames_dir"]
    jobs = [(r.clip_id, r.video_path, str(out_dir), cfg) for r in todo.itertuples()]
    metas = {}
    with ProcessPoolExecutor(max_workers=a.workers) as ex:
        for i, (cid, meta) in enumerate(ex.map(process, jobs, chunksize=4), 1):
            metas[cid] = meta
            if i % 200 == 0 or i == len(jobs):
                print(f"{i}/{len(jobs)} clips", flush=True)
    man["n_frames"] = man["clip_id"].map(lambda c: metas.get(c, {}).get("n"))
    man["face_ratio"] = man["clip_id"].map(lambda c: metas.get(c, {}).get("face_ratio"))
    man["quality_ratio"] = man["clip_id"].map(lambda c: metas.get(c, {}).get("quality_ratio"))
    man.to_csv(man_path, index=False)
    done = man.dropna(subset=["face_ratio"])
    thr = cfg["data"]["min_face_ratio"]
    print(done.groupby("split").apply(lambda g: pd.Series({
        "clips": len(g), "unreadable": int((g["n_frames"] == 0).sum()),
        "no_face_clips": int((g["face_ratio"] < thr).sum()), "mean_face_ratio": round(g["face_ratio"].mean(), 3)}),
        include_groups=False))


if __name__ == "__main__":
    main()
