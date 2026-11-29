# LearnerLoop — complete project (FAST-NUCES FYP F26-179)

Engagement-aware adaptive learning platform.

```
LearnerLoop/
├── frontend/   React + Vite + TypeScript web app            → frontend/README.md
├── backend/    Express + MongoDB API (TypeScript)            → backend/README.md
└── models/     Python: DKT (ASSISTments) + engagement (DAiSEE) training and FastAPI services
                                                              → models/README.md
```

| Part | Port | Needs |
|---|---|---|
| Frontend | 5173 | Node 20+ |
| Backend API | 4000 | Node 20+, MongoDB 6+ |
| DKT service | 8001 | Python 3.10+, a trained `dkt_best.pt` |
| Engagement service | 8002 | Python 3.10+, a trained `engagement_*_final.pt` |

The app works without the two model services. Mastery then uses a clearly labelled fallback
("heuristic-fallback (not DKT)"), and webcam engagement is switched off until a service is running.

---

## Option A: demo in 2 minutes (frontend only, no database)

```bash
cd frontend
npm install
npm run dev:mock          # open http://localhost:5173
```
Runs entirely in the browser against a built-in demo API with the real 798-question bank.

---

## Option B: full app (frontend + backend + MongoDB)

### 1. MongoDB (pick one)
* **Local install:** MongoDB Community Server (https://www.mongodb.com/try/download/community), then
  `MONGO_URL=mongodb://127.0.0.1:27017/learnerloop`
* **Free cloud:** MongoDB Atlas free cluster; copy its connection string into `MONGO_URL`
* **Docker:** `cd backend && SEED_ARGS=--demo JWT_SECRET=dev-secret-change-me docker compose up -d --build`
  starts MongoDB + API + seed together. Skip step 2, then do step 3.

### 2. Backend (terminal 1)
```bash
cd backend
npm install
cp .env.example .env            # Windows: copy .env.example .env
# edit .env: set JWT_SECRET (any long random text) and MONGO_URL
npm run seed -- --demo          # curriculum, 28 skills, 798 questions, study protocol, demo accounts
npm run dev                     # API at http://localhost:4000/api/v1
```

### 3. Frontend (terminal 2)
```bash
cd frontend
npm install
cp .env.example .env            # VITE_USE_MOCK=false, proxies /api to http://localhost:4000
npm run dev                     # open http://localhost:5173
```

### Demo accounts (password `demo1234`)
| Email | Role |
|---|---|
| student@demo.test | student |
| study@demo.test | student in the study (invite code `LOOP-2026`) |

In the study the webcam is required: consent includes it, and the camera starts with the study session and cannot be paused. In everyday practice the webcam stays optional (Privacy and settings).
| teacher@demo.test | teacher |
| researcher@demo.test | researcher |
| admin@demo.test | admin (Admin → System health shows the API, database, DKT, engagement and tutor status) |

### AI tutor (free API key)
Get a free key at https://aistudio.google.com/apikey, then in `backend/.env`:
```
TUTOR_PROVIDER=gemini
TUTOR_API_KEY=your-key
```
Groq (https://console.groq.com/keys, `TUTOR_PROVIDER=groq`) also works. Restart `npm run dev` after
editing `.env`. With no key, the tutor uses built-in scripted replies.

---

## Option C: add the ML models

Step-by-step training instructions: `models/TRAINING_GUIDE.md` (also as PDF). In short:

```bash
cd models
python -m venv .venv
source .venv/bin/activate                 # Windows: .venv\Scripts\activate
pip install torch torchvision --index-url https://download.pytorch.org/whl/cu121   # match your CUDA
pip install -r daisee_engagement/requirements.txt
bash scripts/smoke_test.sh                # checks everything works (synthetic data, ~3 min)
```

**Datasets (not included):**
* ASSISTments 2009–2010 skill builder: `skill_builder_data_corrected.csv` → `models/assistments_dkt/data/raw/`
* DAiSEE (licence request to IIT Hyderabad) → extract to `models/daisee_engagement/data/DAiSEE/`

**Train (on a GPU: university lab, Colab or Kaggle):**
```bash
cd models/assistments_dkt
python -m src.preprocess_assistments && python train.py && python evaluate.py

cd ../daisee_engagement
python -m src.preprocess_daisee
python -m src.extract_frames --workers 8
bash scripts/ablation.sh                 # validation ablation table for the report
bash scripts/run_strong.sh               # final model/ensemble, test evaluated once
```

**Run the services and connect them (terminals 3 and 4):**
```bash
cd models/assistments_dkt
DKT_CHECKPOINT=checkpoints/dkt_best.pt uvicorn service.app:app --port 8001

cd models/daisee_engagement
ENGAGEMENT_CHECKPOINT=checkpoints/engagement_ensemble_final.pt uvicorn service.app:app --port 8002
```
Windows (PowerShell): `$env:DKT_CHECKPOINT="checkpoints/dkt_best.pt"; uvicorn service.app:app --port 8001`

Then in `backend/.env`:
```
DKT_URL=http://localhost:8001
ENGAGEMENT_URL=http://localhost:8002
```
Restart the backend. Admin → System health should now show both models as *up*.
The trained `.pt` files can be copied to any machine; the services run on CPU too.

---

## Tests
```bash
cd frontend && npm test               # 40 tests
cd backend  && npm test               # 48 tests
cd models/assistments_dkt && pytest -q tests
cd models/daisee_engagement && pytest -q tests
```

## Troubleshooting
| Problem | Fix |
|---|---|
| `MongoServerSelectionError` / ECONNREFUSED 27017 | MongoDB isn't running or `MONGO_URL` is wrong. |
| Login fails right after setup | Run `npm run seed -- --demo` in `backend/`. |
| Frontend shows network errors | The backend must be on port 4000, and `frontend/.env` must have `VITE_USE_MOCK=false`. |
| CORS error | `CORS_ORIGINS` in `backend/.env` must include `http://localhost:5173`. |
| Tutor gives scripted replies | `TUTOR_API_KEY` is empty or invalid; check Admin → System health. |
| Mastery labelled "heuristic-fallback (not DKT)" | The DKT service isn't running, or `DKT_URL` isn't set. |
| Webcam windows unavailable | The engagement service isn't running, or `ENGAGEMENT_URL` isn't set. |
| `uvicorn` health returns 503 | Wrong checkpoint path: train first, then set `DKT_CHECKPOINT` / `ENGAGEMENT_CHECKPOINT`. |
| `npm install` errors | Use Node 20 or newer (`node -v`). |
