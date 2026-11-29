"""Download HSEmotion's EfficientNet-B0 (AffectNet facial-expression model, Apache-2.0,
github.com/av-savchenko/face-emotion-recognition) and save its weights as a plain state dict at
pretrained/hsemotion_enet_b0.pt (the original pickled model only loads with old timm versions).

Usage:  python scripts/get_face_weights.py [--source path/to/enet_b0_8_best_afew.pt]
"""
from __future__ import annotations

import argparse
import shutil
import subprocess
import tempfile
import urllib.request
from pathlib import Path

import torch

ROOT = Path(__file__).resolve().parents[1]
REPO = "https://github.com/av-savchenko/face-emotion-recognition"
FILE = "models/affectnet_emotions/enet_b0_8_best_afew.pt"


def download(dst: Path) -> None:
    try:
        urllib.request.urlretrieve(f"{REPO}/raw/main/{FILE}", dst)
        return
    except Exception as e:  # some networks block raw downloads but allow git
        print(f"direct download failed ({e}); trying git sparse checkout")
    with tempfile.TemporaryDirectory() as tmp:
        subprocess.run(["git", "clone", "-q", "--depth", "1", "--filter=blob:none", "--no-checkout", REPO, tmp], check=True)
        subprocess.run(["git", "-C", tmp, "checkout", "HEAD", "--", FILE], check=True)
        shutil.copy(Path(tmp) / FILE, dst)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--source", default=None, help="already-downloaded enet_b0_8_best_afew.pt")
    a = ap.parse_args()
    out = ROOT / "pretrained/hsemotion_enet_b0.pt"
    out.parent.mkdir(exist_ok=True)
    src = Path(a.source) if a.source else out.parent / "enet_b0_8_best_afew.pt"
    if not src.exists():
        print("downloading", FILE)
        download(src)
    import timm  # noqa: F401  (needed to unpickle the original model)
    model = torch.load(src, map_location="cpu", weights_only=False)
    sd = {k: v for k, v in model.state_dict().items() if not k.startswith("classifier")}
    check = timm.create_model("efficientnet_b0", pretrained=False, num_classes=0)
    check.load_state_dict(sd, strict=True)
    torch.save(sd, out)
    print(f"saved {len(sd)} tensors -> {out}")


if __name__ == "__main__":
    main()
