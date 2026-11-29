"""Entry point: two-stage training.  python train.py [--config configs/config.yaml] [key=value ...]"""
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))
from src.train_engagement import main  # noqa: E402

if __name__ == "__main__":
    if not (ROOT / "data/manifest.csv").exists():
        sys.exit("No manifest. Run first:  python -m src.preprocess_daisee  and  python -m src.extract_frames")
    main()
