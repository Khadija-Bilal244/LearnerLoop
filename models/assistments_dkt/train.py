"""Entry point: preprocess (if needed) + train.  python train.py [--config configs/config.yaml] [key=value ...]"""
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))
from src.train_dkt import main  # noqa: E402

if __name__ == "__main__":
    if not (ROOT / "data/processed/train.csv").exists():
        sys.exit("No processed data. Run first:  python -m src.preprocess_assistments")
    main()
