"""Write a small CSV with the real ASSISTments 2009-2010 skill builder columns, for testing only.

Students practise one skill in a run of 3-10 attempts (as in skill builders), following a simple BKT process (learn with probability p_learn per attempt, slip/guess),
so a correct pipeline must reach AUC well above 0.5. The numbers mean nothing about real data.
Also injects the quirks the cleaner must handle: multi-skill duplicate rows, exact duplicates,
NaN skill_id, a non-target skill, and rows out of order.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
import pandas as pd

COLS = ["order_id", "assignment_id", "user_id", "assistment_id", "problem_id", "original", "correct",
        "attempt_count", "ms_first_response", "tutor_mode", "answer_type", "sequence_id", "student_class_id",
        "position", "type", "base_sequence_id", "skill_id", "skill_name", "teacher_id", "school_id",
        "hint_count", "hint_total", "overlap_time", "template_id", "answer_id", "answer_text", "first_action",
        "bottom_hint", "opportunity", "opportunity_original"]


def make(path: Path, skills_json: Path, n_students=400, seed=0, mode="blocked"):
    rng = np.random.default_rng(seed)
    skills = json.loads(skills_json.read_text())["skills"]
    extra = {"assistmentsId": 999, "assistmentsName": "Some Other Skill"}
    pool = skills + [extra]
    rows, oid = [], 10_000
    for u in range(n_students):
        known = rng.random(len(pool)) < 0.25
        ability = rng.normal(0, 0.5)
        # blocked (skill-builder structure): runs of one skill (3-10 attempts), then another skill;
        # interleaved: every attempt picks a skill at random (long gaps between practice of a skill)
        plan = []
        target = rng.integers(5, 120)
        while len(plan) < target:
            run = int(rng.integers(3, 11)) if mode == "blocked" else 1
            plan += [int(rng.integers(len(pool)))] * run
        for k in plan:
            s = pool[k]
            p = (0.9 if known[k] else 0.25) + 0.05 * ability
            c = int(rng.random() < np.clip(p, 0.02, 0.98))
            if not known[k] and rng.random() < 0.18:
                known[k] = True
            oid += int(rng.integers(1, 5))
            base = dict.fromkeys(COLS, "")
            base.update(order_id=oid, user_id=70000 + u, problem_id=int(rng.integers(1, 5000)), original=1,
                        correct=c, skill_id=s["assistmentsId"], skill_name=s["assistmentsName"], attempt_count=1)
            rows.append(base)
            if rng.random() < 0.05:   # multi-skill problem: same order_id, second skill row
                t = pool[int(rng.integers(len(pool)))]
                rows.append({**base, "skill_id": t["assistmentsId"], "skill_name": t["assistmentsName"]})
            if rng.random() < 0.02:   # exact duplicate row
                rows.append(dict(base))
            if rng.random() < 0.01:   # missing skill
                rows.append({**base, "order_id": oid + 1, "skill_id": np.nan, "skill_name": ""})
    df = pd.DataFrame(rows, columns=COLS).sample(frac=1.0, random_state=seed)  # shuffled: order must come from order_id
    path.parent.mkdir(parents=True, exist_ok=True)
    df.to_csv(path, index=False, encoding="latin-1")
    return len(df)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="data/raw/synthetic_skill_builder.csv")
    ap.add_argument("--students", type=int, default=400)
    ap.add_argument("--mode", choices=["blocked", "interleaved"], default="blocked")
    ap.add_argument("--seed", type=int, default=0)
    a = ap.parse_args()
    root = Path(__file__).resolve().parents[1]
    print(make(root / a.out, root / "configs/report_skills.json", a.students, a.seed, a.mode), "rows")
