# LearnerLoop API

Express + MongoDB backend for LearnerLoop (FAST-NUCES FYP F26-179). It implements the full API
contract the React frontend uses: authentication, everyday adaptive practice, the study workflow
(consent, pre-test, assignment, study session, post-test), the AI tutor, webcam engagement windows,
the research workspace, content management and administration.

- Node 22, Express 4, TypeScript (ESM), Mongoose 8, Zod
- Cookie sessions (JWT in an httpOnly cookie), server-side role checks, CSRF header check
- 798-item question bank, 28 ASSISTments skills and the study protocol seeded from `src/seed`
- DKT and engagement models run as separate FastAPI services; the API talks to them over HTTP

## Quick start

```bash
npm install
cp .env.example .env            # set JWT_SECRET; MONGO_URL points at your MongoDB
npm run seed -- --demo          # content + demo accounts (password demo1234)
npm run dev                     # http://localhost:4000/api/v1
```

Frontend (in `learnerloop-frontend`):

```bash
VITE_USE_MOCK=false VITE_API_PROXY_TARGET=http://localhost:4000 npm run dev   # http://localhost:5173
```

The Vite dev server proxies `/api` to the API, so the browser sees one origin and the session cookie
just works.

Demo accounts created by `--demo`: `student@demo.test`, `study@demo.test` (joins the study with
code `LOOP-2026`), `teacher@demo.test`, `researcher@demo.test`, `admin@demo.test`. The seed refuses
`--demo` when `NODE_ENV=production`; create a real admin with
`ADMIN_EMAIL=... ADMIN_PASSWORD=... npm run seed`.

### Docker

```bash
echo "JWT_SECRET=$(node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))")" > .env
SEED_ARGS=--demo docker compose up -d --build
```

This starts MongoDB 7, runs the seed once (idempotent) and starts the API on port 4000.

## Scripts

| Script                                                | Purpose                                 |
| ----------------------------------------------------- | --------------------------------------- |
| `npm run dev`                                         | API with reload (tsx)                   |
| `npm run build` / `npm start`                         | Compile to `dist/` and run it           |
| `npm run seed` / `npm run seed:prod`                  | Seed from source / from `dist/`         |
| `npm test`                                            | Unit and API tests (vitest + supertest) |
| `npm run typecheck`, `npm run lint`, `npm run format` | Quality checks                          |

API tests need a MongoDB-compatible server. They use `TEST_MONGO_URL`
(default `mongodb://127.0.0.1:27017/learnerloop_test`) and **drop that database first**. Without a
database the API tests return early and only the unit tests run.

## Project layout

```
src/
  app.ts, server.ts         Express app (security middleware, routers) and process entry
  config/env.ts             Validated environment
  models/index.ts           Mongoose collections
  middleware/               auth (cookie JWT, roles), CSRF header, error shape
  services/
    engine.ts               Adaptive next-item rules R0-R4 + cool-down, fixed sequence (pure)
    learning.ts             Session lifecycle, limits, decision logging, summaries
    mastery.ts              DKT client + labelled heuristic fallback
    engagement.ts           Engagement client, validity rule, outcome summary
    tutor.ts                Tutor prompt, scripted / Anthropic providers, answer-leak filter
    assignment.ts           Stratified (minimisation) and simple random assignment
    grading.ts, platform.ts, audit.ts
  routes/                   auth, me, assessments, sessions (+practice, tutor, engagement),
                            learn, research, teach, content (+study), admin (+models, audit)
  seed/                     seed-data.ts, seed.ts, question_bank.json (798 items)
test/                       unit.test.ts, api.test.ts
```

## API

Base path `/api/v1`. All non-GET requests must send `X-Requested-With: XMLHttpRequest`. Errors are
always `{ message, code, fields? }`.

| Area            | Endpoints                                                                                                                                                                                                    | Roles                                       |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------- |
| Auth            | `GET /auth/me`, `POST /auth/login`, `/auth/register`, `/auth/logout`                                                                                                                                         | public / signed in                          |
| Settings        | `GET,PATCH /me/settings`                                                                                                                                                                                     | student                                     |
| Study enrolment | `GET,POST /me/enrollment`, `GET /me/consent/protocol`, `POST /me/consent`, `PATCH /me/consent/webcam`, `POST /me/withdraw`                                                                                   | student                                     |
| Tests           | `GET /assessments/:kind`, `POST /assessments/:kind/submit` (`pretest`/`posttest`)                                                                                                                            | student                                     |
| Learning        | `GET /learn/overview`, `GET /me/progress`, `POST /practice`, `POST /sessions` (study)                                                                                                                        | student                                     |
| Sessions        | `GET /sessions/:id`, `POST /sessions/:id/answers`, `/next`, `/end`, `GET /sessions/:id/summary`                                                                                                              | student (own sessions)                      |
| Tutor           | `GET,POST /sessions/:id/tutor`                                                                                                                                                                               | student                                     |
| Engagement      | `POST /sessions/:id/engagement/windows` (multipart `frames`), `/engagement/events`                                                                                                                           | student                                     |
| Research        | `GET /research/summary`, `PATCH /research/study`, `POST /research/participants/:pid/condition`, `POST /research/protocol/lock`, `GET /research/sessions`, `GET /research/decisions`, `POST /research/export` | researcher, admin                           |
| Models, audit   | `GET /models`, `GET /audit` (researcher, admin); `PATCH /models/:id` (admin)                                                                                                                                 |                                             |
| Teacher         | `GET /teach/insights` (teacher, researcher, admin); `GET /content/tree` (any)                                                                                                                                |                                             |
| Curriculum      | `GET /content/coverage`, `POST /content/courses                                                                                                                                                              | topics                                      | skills`, `PATCH /content/skills/:id`, `GET,POST /content/questions`, `PATCH /content/questions/:id` | teacher |
| Study content   | `GET /study/content`, `PATCH /study/skills/:id`, `GET,POST /study/questions`, `PATCH /study/questions/:id`                                                                                                   | researcher                                  |
| Admin           | `GET /admin/users`, `PATCH /admin/users/:id`, `GET,PUT /admin/config`, `GET /admin/health`                                                                                                                   | admin (config GET: teacher, researcher too) |

`GET /api/v1/health` is a public liveness probe.

## Behaviour worth knowing

**Study integrity.** One study runs at a time. Conditions are assigned after the pre-test by
stratified minimisation on pre-test score (low < 40 %, mid 40-69 %, high >= 70 %) with a seeded
tie-break, so the sequence is reproducible. The participant's own API responses never contain their
condition. The non-adaptive condition follows a fixed easiest-first sequence frozen when the session
starts and logs no engine decisions; the adaptive condition logs every decision (rule, reason, band,
probability, config version). Both conditions share the same limits (default 14 activities or
25 minutes), tutor and webcam settings. The webcam is required in the study: `POST /me/consent` without `webcam: true`
answers 400 `WEBCAM_REQUIRED`, a study session cannot start without it, and
`PATCH /me/consent/webcam {webcam:false}` answers 409 (withdrawing is the way to stop it). In everyday
practice the webcam stays optional (`PATCH /me/settings {practiceWebcam}`). A researcher can change a condition only before the study
session starts, with a reason of at least 10 characters (audited). Locking the protocol freezes the
study bank and skill map; config changes after the lock need a deviation reason and are audited as
`config.deviation`. Study topics are paused in everyday practice while a participant is enrolled.

**Data separation.** Practice and study data are tagged (`context`). The research workspace and
exports read study data only; the teacher view reads practice data only. Exports carry participant
IDs, never names or emails, and CSV cells are protected against formula injection.

**Mastery.** With `DKT_URL` set, every answer calls the DKT service:

```
POST {DKT_URL}/predict
  { "skills":  [{ "skillId": "sk47", "assistmentsId": 47 }, ...],
    "history": [{ "skillId": "sk47", "assistmentsId": 47, "correct": true }, ...] }   oldest first
-> { "modelVersion": "dkt-1.0.0", "estimates": [{ "skillId": "sk47", "probability": 0.62 }, ...] }
GET {DKT_URL}/health -> { "status": "ok", "modelVersion": "dkt-1.0.0" }
```

Without it (or when it fails; a failure skips the service for 30 s), a documented heuristic keeps
learning going. Those snapshots are labelled `heuristic-fallback (not DKT)` and sessions report
`dktStatus` `model_unavailable` or `error`, so they can be excluded from analysis.

**Engagement.** Frames are held in memory, forwarded once and dropped; only the label is stored.

```
POST {ENGAGEMENT_URL}/predict   multipart frames[] (JPEG)
-> { "modelVersion": "eng-1.0.0", "faceDetected": true, "quality": "ok" | "poor",
     "probabilities": { "very_low": 0.05, "low": 0.15, "high": 0.5, "very_high": 0.3 } }
```

The API applies the frozen validity rule (face found, quality ok, top-class confidence >= threshold)
and stores `valid`, `no_face`, `poor_quality` or `low_confidence`; client interruptions are stored as
`interrupted`. Outcomes use valid windows only and are `null` (missing), never 0, when there are
none. Without `ENGAGEMENT_URL` the endpoint answers 503 and nothing is stored. Raw video retention is
forced off.

**Tutor.** The tutor uses a real language model through a free API. The default is Google
Gemini (`TUTOR_PROVIDER=gemini`, model `gemini-3.5-flash-lite`); Groq
(`TUTOR_PROVIDER=groq`, model `llama-3.3-70b-versatile`) is the second free option, and any
OpenAI-compatible endpoint (OpenRouter, a local Ollama) works with `TUTOR_PROVIDER=openai` and
`TUTOR_BASE_URL`. Get a free key and put it in `TUTOR_API_KEY`:

| Provider | Free key                           | Notes                                                                                     |
| -------- | ---------------------------------- | ----------------------------------------------------------------------------------------- |
| Gemini   | https://aistudio.google.com/apikey | Free-tier prompts may be used by Google to improve its products; per-project daily limits |
| Groq     | https://console.groq.com/keys      | Per-organisation minute and daily limits                                                  |

The key stays on the server. Only the active question's text, the skill name, a short mastery band
and the last few chat turns are sent, never names, emails or participant IDs. Every reply is checked
against the stored answer and replaced with a guiding reply if it gives the answer away
(`filtered: true`), and `tutor_messages.source` records which model wrote it. If the provider fails or
the free quota runs out (HTTP 429), the student gets a built-in scripted reply instead of an error and
the admin health page shows the tutor as degraded with the reason. Free tiers change: check model
availability and limits in the provider console, and set `TUTOR_MODEL` if the default is retired.
`TUTOR_PROVIDER=scripted` turns external calls off. The per-session request quota is taken atomically.

**Security.** bcrypt password hashes; JWT cookie `ll_session` (httpOnly, SameSite=Lax, Secure when
`COOKIE_SECURE=true`); tokens are revoked when an admin changes a user's role or access; rate limits
on login, registration and the tutor; helmet headers; CORS allow-list with credentials; Zod
validation on every body and query; request bodies capped at 200 kB and frame uploads at 2 MB each.

## Deploying

Serve the frontend and the API from the same site (for example `https://learnerloop.example/` and
`https://learnerloop.example/api/v1` behind one reverse proxy), set `COOKIE_SECURE=true`,
`NODE_ENV=production`, a long `JWT_SECRET` and `CORS_ORIGINS` to the frontend origin. Build the
frontend with `VITE_USE_MOCK=false` and `VITE_API_BASE_URL=/api/v1`.

## Model registry

The seed registers honest placeholder cards for the DKT and engagement models with status
`unavailable` and no metrics. After training, start the services, set `DKT_URL` / `ENGAGEMENT_URL`
and load each test report onto its card:

```bash
npm run register-model -- dkt        ../models/assistments_dkt/results/metrics_test.json
npm run register-model -- engagement ../models/daisee_engagement/results/strong/ensemble/metrics_test.json --version eng-1.0.0
```

This fills metrics, evaluation size, confusion matrix, per-class results and limitations and sets the card
to `staged`; add `--activate` (refused once the protocol is locked) or activate it in Admin → Models.
