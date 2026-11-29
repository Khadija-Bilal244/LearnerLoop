"""Entry point: temperature on validation, then the one-time test evaluation.  python evaluate.py"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from src.evaluate_engagement import main  # noqa: E402

if __name__ == "__main__":
    main()
