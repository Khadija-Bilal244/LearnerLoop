"""Clean ASSISTments 2009-2010 skill builder data and build student-level splits.

Steps (each step's row count goes into results/preprocess_report.json):
  1. read the CSV and check the expected columns are present;
  2. check every report skill ID against the skill_name in the data (stops if a name disagrees);
  3. drop rows with no skill_id / correct, keep correct in {0,1};
  4. handle multi-skill duplicates (config data.multi_skill);
  5. drop exact duplicate rows, sort each student by order_id (the data has no timestamp);
  6. keep only the 28 skills, drop students with too few interactions;
  7. split STUDENTS 70/15/15 with a fixed seed; check no student is in two splits.

Usage:  python -m src.preprocess_assistments --config configs/config.yaml
"""
from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT.parent))
from shared.utils import file_sha256, load_config, load_json, save_json  # noqa: E402

REQUIRED = ["order_id", "user_id", "problem_id", "correct", "skill_id"]


def _norm(s: str) -> str:
    return re.sub(r"[^a-z0-9]", "", str(s).lower())


def verify_skill_map(df: pd.DataFrame, skills: list[dict]) -> list[dict]:
    """Compare report names with the names the data uses for each skill_id."""
    report = []
    names = (
        df.dropna(subset=["skill_id", "skill_name"]).groupby("skill_id")["skill_name"].agg(lambda s: s.mode().iloc[0] if not s.mode().empty else "Unknown")
        if "skill_name" in df.columns else pd.Series(dtype=str)
    )
    counts = df["skill_id"].value_counts()
    for s in skills:
        sid = s["assistmentsId"]
        found = names.get(float(sid), names.get(sid))
        ok = found is not None and _norm(found) == _norm(s["assistmentsName"])
        report.append({
            "assistmentsId": sid, "expected": s["assistmentsName"], "found": found,
            "rows": int(counts.get(float(sid), counts.get(sid, 0))), "match": bool(ok),
        })
    return report


def preprocess(cfg: dict, csv_path: Path | None = None) -> dict:
    d = cfg["data"]
    csv_path = Path(csv_path or ROOT / d["raw_csv"])
    out_dir = ROOT / d["processed_dir"]
    out_dir.mkdir(parents=True, exist_ok=True)
    skills = load_json(ROOT / d["skill_map"])["skills"]
    rep: dict = {"source": str(csv_path.name), "sha256": file_sha256(csv_path), "steps": []}

    def step(name, frame):
        rep["steps"].append({"step": name, "rows": int(len(frame)), "students": int(frame["user_id"].nunique())})

    df = pd.read_csv(csv_path, encoding=d.get("encoding", "latin-1"), low_memory=False)
    missing = [c for c in REQUIRED if c not in df.columns]
    if missing:
        raise SystemExit(f"CSV is missing columns {missing}; is this the 2009-2010 skill builder file?")
    step("read", df)

    # 2. skill-name check against the report
    check = verify_skill_map(df, skills)
    rep["skill_check"] = check
    bad = [c for c in check if not c["match"]]
    if bad and "skill_name" in df.columns:
        for b in bad:
            print(f"  skill {b['assistmentsId']}: report says '{b['expected']}', data says '{b['found']}'")
        if not d.get("allow_name_mismatch", False):
            raise SystemExit("Skill names disagree with the report; fix configs/report_skills.json "
                             "or set data.allow_name_mismatch=true after checking.")

    # 3. basic cleaning
    df = df.dropna(subset=["skill_id", "correct", "user_id", "order_id"])
    df = df[df["correct"].isin([0, 1])].copy()
    df["skill_id"] = df["skill_id"].astype(int)
    df["correct"] = df["correct"].astype(int)
    if d.get("original_only") and "original" in df.columns:
        df = df[df["original"] == 1]
    step("clean", df)

    # 4. exact duplicates, then multi-skill duplicates
    df = df.drop_duplicates()
    step("drop_exact_duplicates", df)
    keep = {s["assistmentsId"] for s in skills}
    df = df[df["skill_id"].isin(keep)]
    step("keep_28_skills", df)
    if d.get("multi_skill", "first") == "first":
        # one row per attempt; if an attempt is tagged with two of our skills, the lower ID is kept
        df = df.sort_values(["user_id", "order_id", "skill_id"]).drop_duplicates(["user_id", "order_id"], keep="first")
        step("one_row_per_attempt", df)

    # 5./6. order and filter
    df = df.sort_values(["user_id", "order_id"], kind="mergesort")
    n = df.groupby("user_id")["order_id"].transform("size")
    df = df[n >= d.get("min_interactions", 3)]
    step("min_interactions", df)

    # 7. student-level split
    rng = np.random.default_rng(cfg["seed"])
    users = np.array(sorted(df["user_id"].unique()))
    rng.shuffle(users)
    sp = d["split"]
    n_tr, n_va = int(len(users) * sp["train"]), int(len(users) * sp["val"])
    groups = {"train": users[:n_tr], "val": users[n_tr:n_tr + n_va], "test": users[n_tr + n_va:]}
    a, b, c = (set(map(int, groups[k])) for k in ("train", "val", "test"))
    assert not (a & b or a & c or b & c), "a student appears in two splits"

    skill_index = {s["assistmentsId"]: i for i, s in enumerate(skills)}
    cols = ["user_id", "order_id", "problem_id", "skill_id", "correct"]
    for name, ids in groups.items():
        part = df[df["user_id"].isin(ids)][cols].copy()
        part["skill_idx"] = part["skill_id"].map(skill_index).astype(int)
        part.to_csv(out_dir / f"{name}.csv", index=False)
        rep[name] = {
            "students": int(part["user_id"].nunique()), "interactions": int(len(part)),
            "correct_rate": round(float(part["correct"].mean()), 4) if len(part) else None,
        }
    per_skill = df.groupby("skill_id")["correct"].agg(["size", "mean"]).reset_index()
    rep["per_skill"] = [{"skill_id": int(r.skill_id), "rows": int(r.size), "correct_rate": round(float(r.mean), 4)}
                        for r in per_skill.itertuples()]
    save_json({"skills": skills, "skill_index": {str(k): v for k, v in skill_index.items()}},
              out_dir / "skill_mapping.json")
    save_json(rep, ROOT / cfg["output"]["results_dir"] / "preprocess_report.json")
    return rep


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--config", default=str(ROOT / "configs/config.yaml"))
    ap.add_argument("--csv", default=None)
    ap.add_argument("overrides", nargs="*")
    a = ap.parse_args()
    cfg = load_config(a.config, a.overrides)
    rep = preprocess(cfg, a.csv)
    for s in rep["steps"]:
        print(f"{s['step']:<24} rows={s['rows']:>8}  students={s['students']:>6}")
    for k in ("train", "val", "test"):
        print(k, rep[k])


if __name__ == "__main__":
    main()
