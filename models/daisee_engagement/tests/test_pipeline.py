"""DAiSEE pipeline checks. Run from daisee_engagement/:  pytest -q tests"""
from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest
import torch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT.parent))
sys.path.insert(0, str(ROOT))
from src.daisee_dataset import ClipAugment, segment_indices  # noqa: E402
from src.engagement_model import EngagementNet  # noqa: E402
from src.face_detection import fill_missing_boxes  # noqa: E402
from src.metrics import report, threshold_table  # noqa: E402

MAN = ROOT / "data/manifest.csv"


def test_segment_sampling():
    assert segment_indices(16, 4, train=False) == [1, 5, 9, 13]
    for _ in range(50):
        idx = segment_indices(16, 4, train=True)
        assert [i // 4 for i in idx] == [0, 1, 2, 3]   # one frame from each quarter of the clip


def test_fill_missing_boxes():
    b = (1, 1, 50, 50)
    assert fill_missing_boxes([None, b, None]) == [b, b, b]
    assert fill_missing_boxes([None, None]) == [None, None]


def test_augment_same_for_every_frame():
    torch.manual_seed(0)
    f = torch.rand(3, 64, 64)
    aug = ClipAugment({"hflip": 1.0, "crop_scale": [0.8, 1.0], "brightness": 0.3, "contrast": 0.3,
                       "saturation": 0.2, "rotation": 10}, 48)
    out = aug([f, f.clone(), f.clone()])
    assert torch.allclose(out[0], out[1]) and torch.allclose(out[1], out[2])


@pytest.mark.parametrize("temporal", ["tcn", "gru", "mean"])
@pytest.mark.parametrize("frames", [4, 16])
def test_model_shapes(temporal, frames):
    m = EngagementNet(temporal, pretrained=False, feat_dim=32, tcn_channels=(32, 32), gru_hidden=16).eval()
    assert m(torch.randn(2, frames, 3, 64, 64)).shape == (2, 4)


def test_freeze_and_unfreeze():
    m = EngagementNet("tcn", pretrained=False, feat_dim=32, tcn_channels=(32,))
    m.freeze_backbone()
    assert not any(p.requires_grad for p in m.backbone.parameters())
    m.unfreeze(("layer4",))
    names = {n.split(".")[0] for n, p in m.backbone.named_parameters() if p.requires_grad}
    assert names == {"layer4"}
    assert len(m.param_groups(1e-3, 1e-4, 0)) == 2


def test_metrics_and_threshold_table():
    y = np.array([0, 1, 2, 3])
    p = np.eye(4) * 0.7 + 0.075
    r = report(y, p)
    assert r["accuracy"] == 1.0 and r["macro_f1"] == 1.0
    t = threshold_table(y, p, [0.5, 0.9])
    assert t[0]["coverage"] == 1.0 and t[1]["coverage"] == 0.0


@pytest.mark.skipif(not MAN.exists(), reason="run preprocess_daisee first")
def test_official_splits_subject_independent():
    m = pd.read_csv(MAN, dtype={"clip_id": str, "subject_id": str})
    assert (m.groupby("subject_id")["split"].nunique() == 1).all()
    assert not m["clip_id"].duplicated().any()
    assert m["label"].between(0, 3).all()


@pytest.mark.skipif(not MAN.exists(), reason="run preprocess_daisee first")
def test_training_excludes_noface_but_eval_keeps_them():
    from shared.utils import load_config
    from src.daisee_dataset import load_split
    cfg = load_config(ROOT / "configs/config.yaml")
    m = pd.read_csv(MAN, dtype={"clip_id": str})
    if "face_ratio" not in m:
        pytest.skip("run extract_frames first")
    tr = load_split(cfg, ROOT, "train", for_training=True)
    te = load_split(cfg, ROOT, "test", for_training=False)
    assert (tr["face_ratio"] >= cfg["data"]["min_face_ratio"]).all()
    assert len(te) == int(((m["split"] == "test") & (m["n_frames"] > 0)).sum())


# ---- improvements: losses, ordinal head, label cleaning ---------------------------------------
from src.losses import EngagementLoss, probs_from_logits  # noqa: E402


def test_corn_probabilities_valid_and_ordered():
    lg = torch.tensor([[5.0, 5.0, 5.0], [-5.0, -5.0, -5.0], [5.0, -5.0, -5.0]])
    p = probs_from_logits(lg, "corn")
    assert torch.allclose(p.sum(1), torch.ones(3), atol=1e-5)
    assert p.argmax(1).tolist() == [3, 0, 1]


@pytest.mark.parametrize("kind", ["ce", "focal", "gce", "sce", "corn"])
def test_losses_learn_and_respect_weights(kind):
    torch.manual_seed(0)
    head = "corn" if kind == "corn" else "softmax"
    k = 3 if head == "corn" else 4
    y = torch.tensor([0, 1, 2, 3] * 8)
    lin = torch.nn.Linear(4, k)
    x = torch.nn.functional.one_hot(y, 4).float()
    crit = EngagementLoss(kind, head=head)
    opt = torch.optim.Adam(lin.parameters(), lr=0.1)
    first = crit(lin(x), y).item()
    for _ in range(150):
        opt.zero_grad()
        crit(lin(x), y).backward()
        opt.step()
    assert crit(lin(x), y).item() < first
    assert (probs_from_logits(lin(x), head).argmax(1) == y).float().mean() == 1.0
    # weight 0 removes a sample from the loss
    w = torch.ones(len(y))
    w[0] = 0
    full = crit(lin(x), y, w)
    assert torch.isclose(full, crit(lin(x)[1:], y[1:]), atol=1e-6)


def test_confident_learning_flags_obvious_errors_only():
    from src.clean_labels import confident_learning
    rng = np.random.default_rng(0)
    y = np.repeat([0, 1, 2, 3], 50)
    p = np.full((200, 4), 0.02)
    p[np.arange(200), y] = 0.94
    wrong = rng.choice(np.arange(50, 200), 10, replace=False)   # 10 clips whose model favours another class
    for i in wrong:
        p[i] = 0.02
        p[i, (y[i] + 1) % 4] = 0.94
    flagged, _ = confident_learning(p, y, max_fraction=0.2, protect=[0])
    assert set(np.where(flagged)[0]) == set(wrong)
    flagged, _ = confident_learning(p, y, max_fraction=0.02, protect=[0])
    assert flagged.sum() == 4                                    # cap respected


def test_label_weights_cannot_touch_val_or_test(tmp_path, monkeypatch):
    from src import train_engagement as te
    pd.DataFrame({"clip_id": ["a", "zzz"], "weight": [0.3, 0.3]}).to_csv(tmp_path / "w.csv", index=False)
    monkeypatch.setattr(te, "ROOT", tmp_path)
    with pytest.raises(SystemExit):
        te.label_weights({"train": {"label_weights": "w.csv"}}, {"a", "b"})


def test_ema_checkpoint_and_ensemble_inference(tmp_path):
    """Service checkpoint with two members (softmax + corn) loads and gives valid probabilities."""
    import cv2
    from skimage import data
    from shared.utils import load_config
    from src.engagement_model import build_model
    from src.inference import EngagementPredictor
    cfg = load_config(ROOT / "configs/config.yaml",
                      ["model.pretrained=false", "model.feat_dim=32", "model.tcn_channels=[32]", "data.image_size=64"])
    members = []
    for head in ("softmax", "corn"):
        c = load_config(ROOT / "configs/config.yaml", ["model.pretrained=false", "model.feat_dim=32",
                                                       "model.tcn_channels=[32]", "data.image_size=64",
                                                       f"model.head={head}"])
        members.append({"state_dict": build_model(c).state_dict(), "config": c, "temperature": 1.3})
    torch.save({"members": members, "tta": True, "confidence_threshold": 0.55, "model_version": "t-ens2"},
               tmp_path / "ens.pt")
    p = EngagementPredictor(tmp_path / "ens.pt")
    face = cv2.cvtColor(data.astronaut(), cv2.COLOR_RGB2BGR)[30:300, 120:360]
    out = p.predict([face] * 4)
    assert out["faceDetected"] and abs(sum(out["probabilities"].values()) - 1) < 1e-4
    assert cfg["model"]["head"] == "softmax"
