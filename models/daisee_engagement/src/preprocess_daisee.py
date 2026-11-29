"""Build the DAiSEE manifest from the OFFICIAL splits and check it.

Expected layout (as distributed):
  <root>/DataSet/{Train,Validation,Test}/<subject>/<clip>/<clip>.avi|.mp4
  <root>/Labels/{TrainLabels,ValidationLabels,TestLabels}.csv   (ClipID,Boredom,Engagement,Confusion,Frustration)

Only the Engagement column is used. Checks written to results/data_report.json:
  * label file rows without a video, and videos without a label (both dropped and counted);
  * every subject appears in exactly one split (subject-independent evaluation);
  * no clip appears in two splits;
  * class counts per split.
Usage:  python -m src.preprocess_daisee [--root data/DAiSEE]
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT.parent))
from shared.utils import load_config, save_json  # noqa: E402

SPLITS = {"train": ("Train", "TrainLabels.csv"), "val": ("Validation", "ValidationLabels.csv"),
          "test": ("Test", "TestLabels.csv")}
CLASSES = ["very_low", "low", "high", "very_high"]
VIDEO_EXT = {".avi", ".mp4", ".mov", ".mkv"}


def find_videos(split_dir: Path) -> pd.DataFrame:
    rows = []
    for p in split_dir.rglob("*"):
        if p.suffix.lower() in VIDEO_EXT and p.is_file():
            # .../<subject>/<clip>/<clip>.avi ; fall back to the first 6 digits of the clip id
            subject = p.parent.parent.name if p.parent.parent != split_dir else p.stem[:6]
            rows.append({"clip_id": p.stem, "subject_id": str(subject), "video_path": str(p)})
    return pd.DataFrame(rows, columns=["clip_id", "subject_id", "video_path"])


def read_labels(csv: Path) -> pd.DataFrame:
    df = pd.read_csv(csv)
    df.columns = [c.strip() for c in df.columns]
    if "ClipID" not in df.columns or "Engagement" not in df.columns:
        raise SystemExit(f"{csv} has columns {list(df.columns)}; expected ClipID and Engagement")
    df["clip_id"] = df["ClipID"].astype(str).str.strip().str.replace(r"\.(avi|mp4|mov|mkv)$", "", regex=True)
    df = df[["clip_id", "Engagement"]].rename(columns={"Engagement": "label"})
    return df


def build(cfg: dict, root: Path | None = None) -> tuple[pd.DataFrame, dict]:
    root = Path(root or ROOT / cfg["data"]["root"])
    rep: dict = {"root": str(root), "splits": {}}
    parts = []
    for split, (folder, label_file) in SPLITS.items():
        vids = find_videos(root / "DataSet" / folder)
        labels = read_labels(root / "Labels" / label_file)
        dup = int(labels["clip_id"].duplicated().sum())
        labels = labels.drop_duplicates("clip_id")
        bad = ~labels["label"].isin([0, 1, 2, 3])
        m = labels[~bad].merge(vids, on="clip_id", how="inner")
        m["split"] = split
        m["label"] = m["label"].astype(int)
        rep["splits"][split] = {
            "label_rows": int(len(labels)), "duplicate_label_rows": dup, "invalid_label_rows": int(bad.sum()),
            "videos_found": int(len(vids)), "labels_without_video": int((~labels["clip_id"].isin(vids["clip_id"])).sum()),
            "videos_without_label": int((~vids["clip_id"].isin(labels["clip_id"])).sum()),
            "clips": int(len(m)), "subjects": int(m["subject_id"].nunique()),
            "class_counts": {CLASSES[k]: int((m["label"] == k).sum()) for k in range(4)},
        }
        parts.append(m)
    df = pd.concat(parts, ignore_index=True)

    subj = df.groupby("subject_id")["split"].nunique()
    shared = sorted(subj[subj > 1].index.tolist())
    clips = df.groupby("clip_id")["split"].nunique()
    rep["subjects_in_more_than_one_split"] = shared
    rep["clips_in_more_than_one_split"] = sorted(clips[clips > 1].index.tolist())
    rep["subject_independent"] = not shared and not rep["clips_in_more_than_one_split"]
    if not rep["subject_independent"]:
        print(f"WARNING: {len(shared)} subjects appear in more than one official split: {shared[:10]}")
    return df, rep


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--config", default=str(ROOT / "configs/config.yaml"))
    ap.add_argument("--root", default=None)
    ap.add_argument("overrides", nargs="*")
    a = ap.parse_args()
    cfg = load_config(a.config, a.overrides)
    df, rep = build(cfg, a.root)
    out = ROOT / cfg["data"]["manifest"]
    out.parent.mkdir(parents=True, exist_ok=True)
    df.to_csv(out, index=False)
    save_json(rep, ROOT / cfg["output"]["results_dir"] / "data_report.json")
    for s, r in rep["splits"].items():
        print(f"{s:<6} clips={r['clips']:>5} subjects={r['subjects']:>4} {r['class_counts']}  "
              f"(labels w/o video {r['labels_without_video']}, videos w/o label {r['videos_without_label']})")
    print("subject independent:", rep["subject_independent"])


if __name__ == "__main__":
    main()
