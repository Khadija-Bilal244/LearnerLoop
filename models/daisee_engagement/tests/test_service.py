"""Contract test for the engagement service against learnerloop-backend/src/services/engagement.ts."""
from __future__ import annotations

import sys
from pathlib import Path

import cv2
import numpy as np
import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import os
CK = Path(os.environ.get("ENGAGEMENT_CHECKPOINT", ROOT / "checkpoints/engagement_final.pt"))
pytestmark = pytest.mark.skipif(not CK.exists(), reason="train and evaluate first")


def jpeg(img):
    return cv2.imencode(".jpg", img)[1].tobytes()


@pytest.fixture(scope="module")
def client():
    from fastapi.testclient import TestClient
    from service.app import app
    return TestClient(app)


def test_root_redirects_to_docs(client):
    r = client.get("/", follow_redirects=False)
    assert r.status_code == 307
    assert r.headers["location"] == "/docs"


@pytest.fixture(scope="module")
def face_frames():
    from skimage import data
    face = cv2.cvtColor(data.astronaut(), cv2.COLOR_RGB2BGR)[30:300, 120:360]
    out = []
    for dx in (0, 3, 6, 3):
        f = np.full((240, 320, 3), 90, np.uint8)
        f[5:245, 40 + dx:280 + dx] = cv2.resize(face, (240, 240))[:235]
        out.append(jpeg(f))
    return out


def test_health(client):
    j = client.get("/health").json()
    assert j["status"] == "ok" and j["threshold"] == 0.55


def test_face_window(client, face_frames):
    r = client.post("/predict", files=[("frames", (f"f{i}.jpg", b, "image/jpeg")) for i, b in enumerate(face_frames)])
    assert r.status_code == 200
    j = r.json()
    assert j["faceDetected"] is True and j["quality"] in ("ok", "poor")
    assert set(j["probabilities"]) == {"very_low", "low", "high", "very_high"}
    assert abs(sum(j["probabilities"].values()) - 1) < 1e-4


def test_no_face_window(client):
    noise = [jpeg(np.random.default_rng(i).integers(0, 255, (240, 320, 3), dtype=np.uint8)) for i in range(4)]
    j = client.post("/predict", files=[("frames", ("n.jpg", b, "image/jpeg")) for b in noise]).json()
    assert j["faceDetected"] is False   # backend turns this into 'no_face', never into low engagement


def test_rejects_garbage_and_too_many(client, face_frames):
    assert client.post("/predict", files=[("frames", ("x.jpg", b"not an image", "image/jpeg"))]).status_code == 400
    many = [("frames", ("f.jpg", face_frames[0], "image/jpeg"))] * 13
    assert client.post("/predict", files=many).status_code == 413


def test_backend_validity_rule_mirror(client, face_frames):
    """Mirror of applyValidityRule in engagement.ts with the frozen 0.55 threshold."""
    j = client.post("/predict", files=[("frames", ("f.jpg", b, "image/jpeg")) for b in face_frames]).json()
    conf = max(j["probabilities"].values())
    verdict = ("no_face" if not j["faceDetected"] else "poor_quality" if j["quality"] == "poor"
               else "valid" if conf >= 0.55 else "low_confidence")
    assert verdict in {"valid", "low_confidence", "poor_quality"}
