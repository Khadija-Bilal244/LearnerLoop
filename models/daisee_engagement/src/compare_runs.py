"""Collect the best VALIDATION metrics of every run under results/<dir>/*/train_history.json
into one table (CSV + Markdown) - the ablation table for the report. No test data involved.
Usage:  python -m src.compare_runs results/ablation
"""
import json
import sys
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
base = ROOT / (sys.argv[1] if len(sys.argv) > 1 else "results/ablation")
rows = []
for f in sorted(base.glob("*/train_history.json")):
    h = json.loads(f.read_text())
    m, c = h.get("best_val_metrics", {}), h["config"]
    rows.append({"run": f.parent.name, "backbone": c["model"].get("backbone", "resnet18"),
                 "temporal": c["model"]["temporal"], "loss": c["train"]["loss"],
                 "label_weights": bool(c["train"].get("label_weights")), "ema": bool(c["train"].get("ema_decay")),
                 "best_epoch": h["best_epoch"], **{f"val_{k}": round(v, 4) for k, v in m.items()}})
if not rows:
    sys.exit(f"no runs under {base}")
df = pd.DataFrame(rows)
df.to_csv(base / "ablation_val.csv", index=False)
(base / "ablation_val.md").write_text(df.to_markdown(index=False) if hasattr(df, "to_markdown") else df.to_string())
print(df.to_string(index=False))
