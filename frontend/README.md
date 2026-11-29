# LearnerLoop — Frontend

React + Vite + TypeScript + Tailwind frontend for **LearnerLoop**, a DKT-based adaptive learning and webcam-engagement research platform (FAST-NUCES Lahore FYP).

LearnerLoop is one system with two modes:

- **Normal mode (default):** a learning platform. Every student gets all **6 topics and 28 ASSISTments skills**, open-ended adaptive practice by topic, by skill or mixed, a skill map, session summaries and an AI tutor.
- **Study mode:** a student who joins a study with an invite code gets the research flow (consent, pre-test, one session in their randomly assigned condition, post-test). When they finish or withdraw they drop back into normal mode with their skill estimates intact.

Both run at the same time on the same codebase. Study participation is per student, not a global switch.

| Role | What's here |
|---|---|
| **Student** | Home with suggested next skill and skill map across 6 topics; topic pages with per-skill estimates and prerequisites; adaptive practice workspace (tutor, optional webcam, step-down after errors) with end-of-session summary; progress; privacy and settings. If enrolled in a study: consent with camera check, timed pre/post-tests, the study session, withdrawal |
| **Teacher** | Class insights (class skill map across 28 skills, skills needing attention, learners) built from everyday practice only; content management for practice items, skills and prerequisites. No access to study data, pre/post-test items or platform settings |
| **Researcher** | Everything a teacher has, plus pre/post-test items and the study: results overview (RQ1 learning gain, RQ2 engagement, RQ3 correlation, with preliminary Welch t-tests/Cohen's d), participants with audited condition changes, sessions, adaptive decision log, content management (course → topic → skill → question, prerequisite editor with cycle prevention, versioned question editor), model evaluation cards (metrics, per-class table, confusion matrix), de-identified export, audit log, protocol locking |
| **Administrator** | Users and roles, platform configuration (thresholds, step-down rule, practice length, minimum items per difficulty, study session limits, engagement inference settings, tutor limits) with deviation logging once locked, service health, model registry, system logs |

## Quick start

```bash
npm install

# Option A — run standalone against the in-browser demo API (no backend needed)
npm run dev:mock
# Accounts (password demo1234):
#   student@demo.test     learner in normal mode, with some earlier practice
#   study@demo.test       enrolled in the demo study (fractions topic), at consent
#   teacher@demo.test     teacher (class insights, practice content)
#   researcher@demo.test  researcher (study data, test items)
#   admin@demo.test       administrator
# Study invite code for new accounts: LOOP-2026

# Option B — run against the Express API
cp .env.example .env        # set VITE_API_PROXY_TARGET to your Express server
npm run dev
```

Other scripts: `npm run build`, `npm run preview`, `npm test`, `npm run lint`, `npm run typecheck`, `npm run format`.

### Demo mode

`VITE_USE_MOCK=true` swaps the HTTP adapter for an in-browser router (`src/mock/adapter.ts`) seeded with the **full 798-item question bank** and **synthetic participants**. A banner is shown on every page while it's active. Mastery values in demo mode come from a toy update rule, not a trained DKT model; engagement predictions are random; model metrics are illustrative. The mock is code-split and never loaded in a normal build. "Reset demo data" in the banner clears it.

## Content: 6 topics, 28 skills

| Topic | Skills (ASSISTments ID) |
|---|---|
| Fractions, decimals and percentages | Conversion of Fraction Decimals Percents (47), Ordering Fractions (50), Addition and Subtraction Fractions (280), Multiplication Fractions (67), Ordering Positive Decimals (49), Percent Of (70), Finding Percents (77) |
| Integers and number sense | Addition and Subtraction Integers (277), Multiplication and Division Integers (279), Ordering Integers (51), Absolute Value (85) |
| Ratios and proportional reasoning | Proportion (79), Unit Rate (81), Calculations with Similar Figures (46) |
| Algebra and patterns | Equation Solving Two or Fewer Steps (311), Equation Solving More Than Two Steps (312), Exponents (86), Pattern Finding (92) |
| Geometry and measurement | Pythagorean Theorem (27), Circumference (40), Area Circle (39), Complementary and Supplementary Angles (25), Area Trapezoid (297) |
| Data analysis and probability | Table (10), Mean (12), Median (13), Box and Whisker (1), Probability of a Single Event (18) |

Prerequisites are defined in `src/mock/content.ts` and editable on the Content page. The question bank (`src/mock/question_bank.json`, 798 items) follows the report's Table 5.3: 10/8/6 practice items per skill (easy/medium/hard), 5/4/3 study practice items per study skill, and parallel 21-item pre- and post-tests (one item per study skill at each difficulty). Every answer key was re-checked by an independent solver.

## Roles and permissions

Defined once in `src/lib/access.ts` and used by routes, navigation and editors. The backend must enforce the same rules; hiding UI is not protection.

| Permission | Student | Teacher | Researcher | Admin |
|---|---|---|---|---|
| Learn, practise, join a study | ✓ | | | |
| Class insights (practice data) | | ✓ | ✓ | ✓ |
| **Content** tab: curriculum and everyday practice, Topics 1–6 | | ✓ | | |
| **Study content** tab: the study topic's own bank, pre/post-tests, skill map | | | ✓ | |
| Study data: participants, sessions, decisions, models, export | | | ✓ | |
| Study results overview, audit log (read) | | | ✓ | ✓ |
| Users, roles, configuration, health, model registry | | | | ✓ |

Teachers can't see study test items at all, to avoid teaching to the test.

### Two separate content areas

The teacher and the researcher each have their own content tab, and nothing in them is shared.

- **Content** (teachers, `/teach/content`): all six topics for normal mode: courses, topics, skills, prerequisites and the everyday `practice` bank.
- **Study content** (researchers, `/research/content`): only the study's topic (Topic 1). It is the study's own copy:
  - its own question bank (`study_practice`), separate from the teacher's Topic 1 practice questions;
  - the `pretest` and `posttest` forms;
  - its own prerequisite map (`StudyProtocol.skills`), copied from the curriculum when the study was set up.

Study sessions read only the study bank and the study's prerequisite map, so a teacher editing Topic 1 never changes what participants see, and a researcher's edits never reach normal practice. Study content is frozen once the protocol is locked.

## Adaptive engine rules

Decided server-side; the demo API implements them as a reference, and every decision is logged with its rule, estimate, reason and config version.

| Rule | When |
|---|---|
| R0 Step down after error | Last answer wrong → same skill, one difficulty lower (unless R1 applies). Switchable in config. |
| R1 Prerequisite review | Target skill low and a prerequisite also low → review the prerequisite. |
| R2 Easier item | Target skill low (< 0.50) → easiest available item. |
| R3 Continue practice | Target skill medium (0.50–0.75) → standard item. |
| R4 Increase difficulty | Target skill high (> 0.75) → harder item. |
| Cool-down | 3 wrong in a row on one skill → move to another skill; the UI suggests the tutor after 2. |

The target skill is the weakest in scope whose prerequisites are ready. The fixed-sequence study condition never uses these rules.

## Keeping study data clean

- Every answer, decision and engagement window carries a context: `practice` or `study`. Research results and exports use study-tagged records only; class insights use practice only.
- While enrolled, practice on the study's topics is paused until the post-test. Earlier practice on those topics is flagged per participant.
- DKT sees a student's full history (that is their real knowledge state); the analysis separates by context.

## Project structure

```
src/
  types/            Domain types = the API contract
  services/         One module per API area (auth, study, session, research, content, admin)
  lib/              api client, metrics (gain, normalised gain, engagement summary), stats (Welch t, Pearson), graph, formatting
  hooks/            useWebcamEngagement, useCountdown, useEnrollment, useResearch
  context/          Auth (cookie session via /auth/me), toasts
  components/
    ui/             Buttons, fields, panels, modal, tabs, states
    layout/         App shell, route guards, logo, demo banner
    learning/       QuestionView, MasteryTrace, TutorPanel, CameraWidget, StudyStepper
    research/       QuestionEditor, condition/stage badges
  pages/            public / student / researcher / admin
  mock/             Demo API (dev only)
  test/             Vitest + Testing Library
```

## Design decisions that matter for the study

- **Blinding.** The participant UI never shows their condition, and adaptive decision reasons are researcher-only. Both conditions use the same workspace, tutor, camera widget and limits; only the server's activity selection differs.
- **No live engagement feedback.** During the session the participant sees camera status and image-quality hints only, never the estimate, so feedback can't change the behaviour being measured. Their own summary appears after the study is complete.
- **Missing ≠ zero.** `summarizeEngagement` counts only `valid` windows; no-face, poor-quality, low-confidence and interrupted windows are excluded and reported. With no valid windows the outcome is `null`.
- **Privacy.** Frames are captured to an in-memory canvas (centre square crop, 224 px JPEG), sent as one short multipart window, then dropped. Nothing is recorded or stored client-side. Camera stops immediately on pause, session end, consent withdrawal or unmount.
- **Auditability.** Condition changes require a reason; config changes after protocol lock require a deviation reason; question edits create new versions; exports are logged.
- **Tutor doesn't touch DKT.** Tutor requests go through the backend with a per-session quota; only assessed answers update mastery.
- **Normalised gain** is `null` when the pre-test is 100% and counted separately.

## API contract (Express backend)

Base URL `VITE_API_BASE_URL` (default `/api/v1`). JWT in an httpOnly cookie; the client sends `withCredentials`. Errors: `{ message, code, fields? }`. A 401 outside `/auth/*` signs the user out client-side.

| Method & path | Body → Response |
|---|---|
| `GET /auth/me` · `POST /auth/login` · `POST /auth/register` · `POST /auth/logout` | → `User` |
| `GET /me/enrollment` | → `Enrollment` (current or most recent study; 404 if never enrolled; no condition field) |
| `POST /me/enrollment` | `{ inviteCode }` → `Enrollment` |
| `GET /me/settings` · `PATCH /me/settings` | `{ practiceWebcam }` |
| `GET /learn/overview` | → `LearnOverview` (topics, recommendation, recent sessions, mastery) |
| `POST /practice` | `{ topicId? , skillId? }` → `SessionState` (mode `practice`; resumes an open session with the same scope) |
| `POST /sessions/:id/end` · `GET /sessions/:id/summary` | → `SessionSummary` |
| `GET /teach/insights` | → `ClassInsights` (practice data only) |
| `PATCH /research/study` | `{ enrollmentOpen }` → `StudyProtocol` |
| `GET /content/coverage` | → `BankCoverage[]` (teacher only; everyday practice items per difficulty) |
| `GET /study/content` | → `StudyContent` (researcher only; study topic, its skill map, study-bank coverage) |
| `PATCH /study/skills/:id` | `{ prerequisites }` → `StudySkill` (study's own map; study-topic skills only) |
| `GET /study/questions` | `?pool=study_practice\|pretest\|posttest&skillId&page` → `Paginated<Question>` |
| `POST /study/questions` · `PATCH /study/questions/:id` | → `Question` (refused once the protocol is locked) |
| `GET /me/consent/protocol` | → `{ version, title, sections[], contact }` |
| `POST /me/consent` | `{ protocolVersion, study, webcam, rawVideoRetention }` → `Enrollment` |
| `PATCH /me/consent/webcam` | `{ webcam }` → `Enrollment` |
| `POST /me/withdraw` | `{ reason? }` → `Enrollment` |
| `GET /assessments/:kind` | `kind = pretest \| posttest` → `Assessment` (no answers/explanations) |
| `POST /assessments/:kind/submit` | `{ answers: AssessmentAnswer[] }` → `Enrollment` (server assigns condition after pre-test) |
| `GET /me/progress` | → `StudentProgress` |
| `POST /sessions` | start or resume → `SessionState` (includes protocol-fixed `settings`) |
| `GET /sessions/:id` | → `SessionState` |
| `POST /sessions/:id/answers` | `{ activityId, questionId, answer, responseTimeMs }` → `AnswerFeedback` |
| `POST /sessions/:id/next` | → `SessionState` (adaptive engine or fixed sequence, server-side) |
| `GET /sessions/:id/tutor` | → `{ messages, quota }` |
| `POST /sessions/:id/tutor` | `{ intent, message, questionId? }` → `{ reply, quota }` (429 when quota used) |
| `POST /sessions/:id/engagement/windows` | multipart `frames[]`, `capturedAt` → `EngagementPrediction` |
| `POST /sessions/:id/engagement/events` | `{ type: interrupted\|declined\|unavailable\|resumed\|paused, at }` |
| `GET /research/summary` | → `{ protocol, participants: ParticipantRow[] }` |
| `POST /research/participants/:pid/condition` | `{ to, reason, from }` → `ParticipantRow` |
| `POST /research/protocol/lock` | → `StudyProtocol` |
| `GET /research/sessions` · `GET /research/decisions?participantId=` | → `ExperimentSession[]` · `DecisionLogEntry[]` |
| `POST /research/export` | `{ dataset, format }` → file blob |
| `GET /models` · `PATCH /models/:id` | → `ModelCard[]` · `{ status }` → `ModelCard` |
| `GET /audit?category=&level=` | → `AuditEntry[]` |
| `GET /content/tree` | → `{ courses, topics, skills }` |
| `POST /content/courses\|topics\|skills` · `PATCH /content/skills/:id` | create / update (teacher only) |
| `GET /content/questions?skillId&pool&status&search&page&pageSize` | → `Paginated<Question>` |
| `POST /content/questions` · `PATCH /content/questions/:id` | → `Question` (teacher only, `practice` pool only; PATCH bumps version) |
| `GET /admin/users` · `PATCH /admin/users/:id` | `{ role?, active? }` |
| `GET /admin/config` · `PUT /admin/config` | `{ config, reason? }` (reason required after lock) |
| `GET /admin/health` | → `ServiceHealth[]` |

Full shapes are in `src/types/index.ts`; `src/mock/adapter.ts` is a working reference implementation of every endpoint.

## Tests

`npm test` runs Vitest (40 tests): the adaptive engine rules in `src/lib/engine.ts`, the 28-skill content model and question bank (prerequisites valid, 10/8/6 and 5/4/3 items per difficulty, 21-item tests, test items separate from practice, well-formed questions, fixed sequence order), learning gain / normalised gain edge cases, engagement summary exclusion and missing-data rules, mastery bands, Welch t-test and t-distribution p-values against reference values, prerequisite cycle detection, and component tests for `QuestionView` and `MasteryTrace`.

## Simulation experiments

`npm run simulate -- results.json` runs the engine on 1,000 simulated learners with the real study bank and compares the fixed sequence, the engine with the demonstration estimator, the engine with a pre-test warm start, and the engine with true mastery; it also tests bank depth and writes the samples used to check the statistics module. The learner model is an assumption, so the results describe engine behaviour, not learning.

## Notes

- Requires a secure context (HTTPS or localhost) for webcam access.
- Fonts: Bricolage Grotesque (headings) and Atkinson Hyperlegible (body), loaded from Google Fonts.
- React Router v6; the v7 future-flag warnings in the dev console are expected.
