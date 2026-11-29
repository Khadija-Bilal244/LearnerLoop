"""Engagement FastAPI service. Contract matches learnerloop-backend/src/services/engagement.ts.

  POST /predict  multipart frames[] (JPEG/PNG, max 12, max 2 MB each)
       -> {"modelVersion","faceDetected","quality":"ok"|"poor","probabilities":{very_low,low,high,very_high}}
  GET  /health -> {"status":"ok","modelVersion","threshold"}     (503 if no model is loaded)

Frames are decoded in memory and discarded after the request; nothing is logged or written to disk.
The validity rule (face, quality, confidence >= 0.55) is applied by the backend, not here.
Run:  ENGAGEMENT_CHECKPOINT=checkpoints/engagement_final.pt uvicorn service.app:app --port 8002
"""
from __future__ import annotations

import os
import sys
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.responses import RedirectResponse

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from src.inference import EngagementPredictor  # noqa: E402

MAX_FRAMES, MAX_BYTES = 12, 2 * 1024 * 1024
_state: dict = {}


def predictor() -> EngagementPredictor | None:
    if "p" not in _state:
        path = os.environ.get("ENGAGEMENT_CHECKPOINT", str(ROOT / "checkpoints" / "engagement_final.pt"))
        _state["p"] = EngagementPredictor(path) if Path(path).exists() else None
    return _state["p"]


@asynccontextmanager
async def lifespan(_app):
    predictor()
    yield


app = FastAPI(title="LearnerLoop engagement service", lifespan=lifespan)


@app.get("/", include_in_schema=False)
def root():
    return RedirectResponse(url="/docs")


@app.get("/health")
def health():
    p = predictor()
    if p is None:
        raise HTTPException(503, detail={"status": "model_unavailable"})
    return {"status": "ok", "modelVersion": p.version, "threshold": p.threshold}


@app.post("/predict")
async def predict(frames: list[UploadFile] = File(...)):
    p = predictor()
    if p is None:
        raise HTTPException(503, detail="no engagement checkpoint loaded")
    if len(frames) > MAX_FRAMES:
        raise HTTPException(413, detail=f"at most {MAX_FRAMES} frames")
    blobs = []
    for f in frames:
        b = await f.read(MAX_BYTES + 1)
        if len(b) > MAX_BYTES:
            raise HTTPException(413, detail="frame too large")
        blobs.append(b)
    imgs = p.decode(blobs)
    del blobs
    if not imgs:
        raise HTTPException(400, detail="no decodable image frames")
    out = p.predict(imgs)
    del imgs
    if out.get("probabilities") is None:  # backend's rule reads faceDetected/quality first
       out["probabilities"] = {c: 0.0 for c in ("disengaged", "engaged")}
    return out
