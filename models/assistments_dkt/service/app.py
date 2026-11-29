"""DKT FastAPI service. Contract matches learnerloop-backend/src/services/mastery.ts.

  POST /predict  {"skills":[{"skillId","assistmentsId"}], "history":[{"skillId","assistmentsId","correct"}]}
             ->  {"modelVersion", "estimates":[{"skillId","probability"}], "unsupportedSkills":[...]}
  GET  /health -> {"status":"ok","modelVersion"}      (503 if no model is loaded)

Run:  DKT_CHECKPOINT=checkpoints/dkt_best.pt uvicorn service.app:app --port 8001
"""
from __future__ import annotations

import os
import sys
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, Field

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from src.inference import MasteryPredictor  # noqa: E402

MAX_HISTORY = int(os.environ.get("DKT_MAX_HISTORY", "2000"))


class SkillRef(BaseModel):
    skillId: str
    assistmentsId: int | None = None


class Interaction(SkillRef):
    correct: bool


class PredictIn(BaseModel):
    skills: list[SkillRef] = Field(default_factory=list)
    history: list[Interaction] = Field(default_factory=list)


_state: dict = {}


def predictor() -> MasteryPredictor | None:
    if "p" not in _state:
        path = os.environ.get("DKT_CHECKPOINT", str(ROOT / "checkpoints" / "dkt_best.pt"))
        _state["p"] = MasteryPredictor(path) if Path(path).exists() else None
    return _state["p"]


@asynccontextmanager
async def lifespan(_app):  # load once at start-up (report Section 6)
    predictor()
    yield


app = FastAPI(title="LearnerLoop DKT service", lifespan=lifespan)


@app.get("/", include_in_schema=False)
def root():
    return RedirectResponse(url="/docs")


@app.get("/health")
def health():
    p = predictor()
    if p is None:
        raise HTTPException(503, detail={"status": "model_unavailable"})
    return {"status": "ok", "modelVersion": p.version}


@app.post("/predict")
def predict(body: PredictIn):
    p = predictor()
    if p is None:
        raise HTTPException(503, detail="no DKT checkpoint loaded")
    hist = body.history[-MAX_HISTORY:]
    probs = p.predict([(h.assistmentsId, h.correct) for h in hist if h.assistmentsId is not None],
                      [s.assistmentsId for s in body.skills if s.assistmentsId is not None])
    est, unsupported = [], []
    for s in body.skills:
        if s.assistmentsId is not None and s.assistmentsId in probs:
            est.append({"skillId": s.skillId, "probability": round(probs[s.assistmentsId], 6)})
        else:
            unsupported.append(s.skillId)
    return {"modelVersion": p.version, "estimates": est, "unsupportedSkills": unsupported}
