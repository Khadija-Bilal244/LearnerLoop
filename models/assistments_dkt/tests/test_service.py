"""Contract test for the DKT FastAPI service against learnerloop-backend/src/services/mastery.ts."""
from __future__ import annotations

import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import os
CK = Path(os.environ.get("DKT_CHECKPOINT", ROOT / "checkpoints/dkt_best.pt"))
pytestmark = pytest.mark.skipif(not CK.exists(), reason="train a checkpoint first")


@pytest.fixture(scope="module")
def client():
    from fastapi.testclient import TestClient
    from service.app import app
    return TestClient(app)


def test_root_redirects_to_docs(client):
    r = client.get("/", follow_redirects=False)
    assert r.status_code == 307
    assert r.headers["location"] == "/docs"


def test_health(client):
    r = client.get("/health")
    assert r.status_code == 200
    assert r.json()["status"] == "ok" and r.json()["modelVersion"]


def test_predict_contract(client):
    body = {
        "skills": [{"skillId": "sk47", "assistmentsId": 47}, {"skillId": "sk50", "assistmentsId": 50},
                   {"skillId": "skX", "assistmentsId": 123456}],
        "history": [{"skillId": "sk47", "assistmentsId": 47, "correct": True}] * 4
                   + [{"skillId": "skX", "assistmentsId": 123456, "correct": False}],
    }
    r = client.post("/predict", json=body)
    assert r.status_code == 200
    j = r.json()
    est = {e["skillId"]: e["probability"] for e in j["estimates"]}
    assert set(est) == {"sk47", "sk50"}
    assert j["unsupportedSkills"] == ["skX"]
    assert all(0 <= p <= 1 for p in est.values())


def test_correct_answers_raise_mastery(client):
    def p(hist):
        r = client.post("/predict", json={"skills": [{"skillId": "sk47", "assistmentsId": 47}], "history": hist})
        return r.json()["estimates"][0]["probability"]
    right = [{"skillId": "sk47", "assistmentsId": 47, "correct": True}] * 5
    wrong = [{"skillId": "sk47", "assistmentsId": 47, "correct": False}] * 5
    assert p(right) > p(wrong)


def test_empty_request(client):
    r = client.post("/predict", json={"skills": [], "history": []})
    assert r.status_code == 200 and r.json()["estimates"] == []
