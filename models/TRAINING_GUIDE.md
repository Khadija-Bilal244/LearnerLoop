---
title: "LearnerLoop: Model Training Guide"
subtitle: "DKT on ASSISTments 2009–2010 and engagement recognition on DAiSEE"
---

# LearnerLoop: Model Training Guide

This guide takes you from an empty machine to two trained, evaluated models that run inside LearnerLoop,
with the result files you need for the FYP-II report. Follow it in order. Every command in it has been
run end to end on synthetic copies of both datasets; only the real data and the GPU are new.

**Paths.** Everything below lives in the `models/` folder of the project
(`LearnerLoop/models/` in `LearnerLoop_full_project.zip`). The backend is `LearnerLoop/backend/`.
Unless a step says otherwise, run commands from inside the model's own folder:
`models/assistments_dkt/` or `models/daisee_engagement/`.

**The one rule that matters most.** The *test* split is opened exactly once per model, by `evaluate.py`,
after every choice (settings, epochs, threshold, ensemble members) has been fixed on *validation* data.
If you look at test results and then change something, the test result is no longer valid. The code is
built to make this easy: training and tuning never read the test split.

---

## 0. Overview and time plan

| | DKT (knowledge tracing) | Engagement (webcam) |
|---|---|---|
| Data | ASSISTments 2009–2010 skill builder, one CSV file | DAiSEE, 9,068 ten-second clips of 112 people (~15 GB) |
| Access | Free download, no form | Request form, research use only |
| Hardware | CPU is enough; a GPU makes it minutes | GPU needed (T4 / P100 or better) |
| Your hands-on time | ~1 hour | ~1 day spread over 1–2 weeks |
| Machine time | < 1 h on GPU (tuning: a few hours) | Frames 1–3 h + about 15–25 GPU-hours for the full recipe |
| Output for the app | `checkpoints/dkt_best.pt` | `checkpoints/engagement_ensemble_final.pt` |

Suggested order, which fits weeks 1–6 of the FYP-II plan in Chapter 10 of the report:

1. **Week 1.** Request DAiSEE on day 1, because approval can take a week. Download ASSISTments.
   Set up the environment and run the smoke test (Section 2).
2. **Week 1–2.** Train, tune and evaluate DKT (Section 3). It is quick and teaches you the workflow.
3. **Week 2–4.** DAiSEE: preprocess, extract frames, baseline, ablation, strong recipe, evaluate once (Section 4).
4. **Week 5.** Connect both services to the backend, register the model cards, re-run the acceptance
   tests (Section 5).
5. **Week 6.** Fill the report tables (Section 6). Then lock the protocol.

Time estimates are rough. Time your first epoch and your first full run, then plan from your own numbers.

---

## 1. Get the data

### 1.1 ASSISTments 2009–2010 skill builder (for DKT)

1. Open the official page:
   <https://sites.google.com/site/assistmentsdata/home/2009-2010-assistment-data/skill-builder-data-2009-2010>
2. Download the **corrected** version (the page links it under "A corrected version can be found here").
   The original file has duplicated rows. You want `skill_builder_data_corrected.csv`. If your file has a
   slightly different name, rename it or pass `--csv path/to/file.csv`.
3. Put it at `models/assistments_dkt/data/raw/skill_builder_data_corrected.csv`.
4. In the report, cite the dataset with the exact URL above, as the page asks.

### 1.2 DAiSEE (for engagement)

1. Open <https://people.iith.ac.in/vineethnb/resources/daisee/> and fill in the download form. By
   submitting it you agree to use the data for research only, not to pass the videos on to anyone, and to
   cite the two DAiSEE papers. Questions go to `daisee-dataset@iith.ac.in` (they ask for up to a week).
2. Download the archive (~15 GB) and extract it so that this structure exists:

```
models/daisee_engagement/data/DAiSEE/
├── DataSet/
│   ├── Train/<subject>/<clip>/<clip>.avi
│   ├── Validation/<subject>/<clip>/<clip>.avi
│   └── Test/<subject>/<clip>/<clip>.avi
└── Labels/
    ├── TrainLabels.csv        (ClipID, Boredom, Engagement, Confusion, Frustration)
    ├── ValidationLabels.csv
    └── TestLabels.csv
```

If your copy is elsewhere, don't move it: pass `data.root=/path/to/DAiSEE` to every engagement command.

> **Licence.** If you train on Kaggle or Colab, keep the DAiSEE upload **private**. Never put clips or
> face crops in the report except as the licence allows, and never commit them to GitHub. The
> `.gitignore` already excludes `data/`.

---

## 2. Set up and check the environment

### 2.1 Where to train

| Option | Good for | Limits |
|---|---|---|
| **Your own or the lab's NVIDIA GPU** | Everything; simplest | Needs CUDA drivers |
| **Kaggle Notebooks** (recommended free option) | Engagement training | Weekly GPU quota (commonly about 30 h, shown in your account) and a session limit (about 9–12 h); phone verification needed for internet |
| **Google Colab (free)** | DKT; short engagement runs | GPU not guaranteed, disconnects when idle |
| **CPU only** | DKT, frame extraction, tests | Too slow for engagement training |

DKT trains fine anywhere. For engagement, use a local GPU if you have one; otherwise Kaggle, set up as
in Section 4.10.

### 2.2 Install

```bash
cd LearnerLoop/models
python -m venv .venv
source .venv/bin/activate                 # Windows: .venv\Scripts\activate
# 1) PyTorch built for YOUR CUDA version. Check it with `nvidia-smi` (top-right "CUDA Version").
#    Pick the matching command at https://pytorch.org/get-started/locally/, for example:
pip install torch torchvision --index-url https://download.pytorch.org/whl/cu121
# 2) Everything else (the engagement file is a superset of the DKT one)
pip install -r daisee_engagement/requirements.txt scipy
# 3) Confirm the GPU is visible
python -c "import torch; print(torch.__version__, torch.cuda.is_available())"
```

Python 3.10–3.13 all work. On Kaggle and Colab, PyTorch is already installed: skip step 1.

### 2.3 Smoke test (do not skip)

```bash
bash scripts/smoke_test.sh        # from models/, about 3 minutes on CPU
```

It builds tiny synthetic versions of both datasets and runs every stage: preprocess, train, evaluate,
label cleaning, ensemble. It must end with `Smoke test finished.` If it fails here, it would fail on the
real data too, and it is far cheaper to fix now. Its numbers mean nothing about real performance.
It writes only into `*_synthetic` folders, which you can delete afterwards.

Also run the unit tests once:

```bash
cd assistments_dkt && pytest -q tests && cd ..
cd daisee_engagement && pytest -q tests && cd ..
```

Expected: 11 DKT tests and 27 engagement tests pass.

### 2.4 How commands work

* Settings live in `configs/config.yaml` (and `configs/config_strong.yaml` for the improved engagement recipe).
* Any setting can be overridden on the command line as `section.key=value`, for example
  `train.batch_size=32` or `model.cell=gru`. Overrides go **after** the other arguments.
* Seeds are fixed (`seed: 42`), and every result file records the config, library versions and GPU.
* Long jobs: run them in `tmux` or `screen`, or as `nohup python train.py > train.log 2>&1 &`,
  so that a closed terminal doesn't kill them.

---

## 3. DKT on ASSISTments

All commands from `models/assistments_dkt/`.

### 3.1 Preprocess

```bash
python -m src.preprocess_assistments
```

What it does:

* **Checks the 28 skills.** Each of LearnerLoop's 28 skills (`configs/report_skills.json`) is matched to
  an ASSISTments skill ID, and the skill name in the CSV is compared with the name in the report. If any
  disagree, it **stops** and prints the pairs, so a wrong ID can't silently train the wrong skill.
* **Removes duplicates.** A problem tagged with several skills appears once per skill in this dataset,
  which inflates DKT results (Xiong et al., 2016). It keeps one row per attempt (`multi_skill: first`) and
  drops exact duplicates.
* **Orders and filters.** Sorts each student's attempts by `order_id` (there are no timestamps) and drops
  students with fewer than 3 attempts on the 28 skills.
* **Splits by student, 70/15/15.** No student appears in two splits.
* **Cuts windows** of 200 attempts; padding is masked out of the loss and the metrics.

**Check before going on.** Open `results/preprocess_report.json`:

* all 28 skills have a matched ID and a sensible number of attempts;
* thousands of students in total, roughly 70/15/15 across the splits;
* the number of duplicate rows removed (you will quote it in the report).

If a skill name disagrees, read the printed pairs. If the skill really is the same with a different
wording, correct `configs/report_skills.json` (and the report table). Only as a last resort, after
checking, use `data.allow_name_mismatch=true`.

### 3.2 Train with the default settings

```bash
python train.py
```

LSTM, 128 hidden units, one-hot input of size 56, Adam, early stopping on **validation AUC**
(patience 6, up to 50 epochs). Each epoch prints training loss and validation AUC.

Outputs: `checkpoints/dkt_best.pt`, `results/train_history.json`, `results/training_curves.png`.

**Check.** Validation AUC should rise during the first epochs and then flatten. If it stays near 0.5,
see Troubleshooting (Section 7).

Keep a copy of this checkpoint before tuning, because the report compares the default and the tuned model:

```bash
cp checkpoints/dkt_best.pt checkpoints/dkt_default.pt
```

### 3.3 Tune (optional, recommended)

```bash
python -m src.tune_dkt --trials 40 --storage sqlite:///results/optuna.db
```

Optuna searches hidden size, layers, dropout, cell type (LSTM/GRU), input encoding, learning rate,
batch size, weight decay and the DKT+ reconstruction and smoothness terms, using **validation AUC only**. `--storage` lets you stop and
resume. It writes `results/optuna_trials.csv`, `results/best_params.yaml` and `configs/config_best.yaml`.

Then train the final model with the best settings:

```bash
python train.py --config configs/config_best.yaml
```

### 3.4 Evaluate on the test split (once)

```bash
python evaluate.py --config configs/config_best.yaml          # tuned model -> results/
python -m src.evaluate_dkt --checkpoint checkpoints/dkt_default.pt output.results_dir=results/default
```

(If you skipped tuning, run only `python evaluate.py`.) Both models were fixed before either test run,
so evaluating both is allowed; what is not allowed is changing either afterwards.

Outputs in `results/`:

| File | Contents |
|---|---|
| `metrics_test.json` | AUC, PR-AUC, accuracy, log loss, Brier score, ECE, confusion matrix, reliability table, and the same metrics for the **logistic baseline** on the same students |
| `per_skill_test.csv` | AUC and accuracy for each of the 28 skills |
| `calibration_test.png` | Reliability diagram |

**Report DKT next to the logistic baseline.** If DKT does not beat it, say so plainly. That is a valid
finding, and Chapter 9 of the report already explains why the engine still works with honest estimates.

What to expect: published AUCs on this dataset range from about 0.73 to 0.86, mainly depending on how
duplicates are handled. With duplicates removed and only 28 skills, expect the lower part of that range.

### 3.5 Serve

```bash
DKT_CHECKPOINT=checkpoints/dkt_best.pt uvicorn service.app:app --port 8001
curl http://localhost:8001/health          # {"status":"ok","modelVersion":"dkt-1.0.0", ...}
```

On Windows PowerShell: `$env:DKT_CHECKPOINT="checkpoints/dkt_best.pt"; uvicorn service.app:app --port 8001`.

---

## 4. Engagement on DAiSEE

All commands from `models/daisee_engagement/`.

The model predicts DAiSEE's **engagement** label only (0 very low, 1 low, 2 high, 3 very high), from
**4 face frames per 10-second clip**, because that is what the app sends during a study session.

### 4.1 Preprocess

```bash
python -m src.preprocess_daisee
```

It builds `data/manifest.csv` from the **official** Train/Validation/Test splits, reads only the
`Engagement` column and checks that no person (subject folder) appears in two splits.

**Check** `results/data_report.json`:

* `subject_independent: true` (if false, the IDs of the shared subjects are listed; stop and look);
* for each split: clips found, labels without a video, videos without a label, number of subjects and the
  class counts. Very low is tiny (a few dozen training clips), and high is the largest class. That is
  normal for DAiSEE. Note these numbers for the report.

### 4.2 Extract face frames

Try a small batch first and look at the crops:

```bash
python -m src.extract_frames --limit 50 --workers 4
```

Open a few folders in `data/frames/<clip_id>/`. Each should hold `f00.jpg` … `f15.jpg`: a face with a
little context, 224×224 pixels. Then run everything:

```bash
python -m src.extract_frames --workers 8          # 1–3 hours; CPU-bound, no GPU needed
```

* 16 frames are sampled evenly from each clip; the model later sees 4 of them.
* Faces are found with OpenCV's Haar detector. A frame without a face borrows the nearest frame's box.
* A clip with a face in fewer than half of its frames is a **no-face clip**. It is left out of training
  and reported separately at test time, exactly as the app treats a window without a face (stored as
  `no_face`, never as low engagement).
* Extraction **resumes**: a clip that already has `meta.json` is skipped, so you can stop and restart.

If many clips come out as no-face, switch to the more accurate YuNet detector (see Troubleshooting).

### 4.3 Baseline model

```bash
python train.py
```

ResNet18 (ImageNet) frame encoder → temporal convolution network (TCN) → 4 classes. Two stages:

1. **Stage 1** (up to 8 epochs): the backbone is frozen; only the new layers learn.
2. **Stage 2** (up to 15 epochs): the last backbone blocks are unfrozen with a 10× lower learning rate,
   with early stopping.

The model is chosen by **validation macro-F1**, not accuracy, because predicting "high" for every clip
already gets about half the test clips right.

Outputs: `checkpoints/engagement_best.pt`, `results/train_history.json`, `results/training_curves.png`.

Keep a copy, since the report shows the baseline next to the improved model:

```bash
cp checkpoints/engagement_best.pt checkpoints/engagement_baseline.pt
```

Note how long this run took. Every later run takes about the same.

### 4.4 Ablation: measure each improvement on validation

```bash
bash scripts/ablation.sh                      # 9 trainings + label cleaning
```

It adds one improvement at a time and records **validation** results only:

| Run | Change |
|---|---|
| A | ResNet18 (ImageNet), cross-entropy (the baseline) |
| B | EfficientNet-B0 (ImageNet) |
| C | EfficientNet-B0 pre-trained on facial expressions (AffectNet, HSEmotion) |
| D | C + symmetric cross-entropy (robust to noisy labels) |
| E | C + generalised cross-entropy |
| F | C + CORN ordinal loss |
| G | D + label cleaning (confident learning on **training** labels only) |
| H | G + weight averaging (EMA), i.e. `config_strong.yaml` |
| I | H with a GRU instead of the TCN |

Before the runs it prepares two things automatically:

* `pretrained/hsemotion_enet_b0.pt` (already included; `python scripts/get_face_weights.py` re-downloads it);
* `data/label_weights.csv`: training clips whose label a cross-validated model strongly disputes
  (at most 10%, very low never flagged) get loss weight 0.3. Validation and test labels are never touched;
  the code refuses label weights for any clip outside the training split.

Result: `results/ablation/ablation_val.md` (also printed). **Read it.** If a step does not raise
validation macro-F1, drop it from your final configuration (edit `configs/config_strong.yaml`) and say
so in the report. A step that doesn't help is a result too.

On a GPU with little memory, add an override to every run: `bash scripts/ablation.sh train.batch_size=8`.

### 4.5 Tune (optional)

```bash
python -m src.tune_engagement --config configs/config_strong.yaml --trials 20 --epochs 3 6 \
  --storage sqlite:///results/optuna_eng.db
```

Short trials (3 + 6 epochs) on validation macro-F1. It writes `configs/config_best.yaml`, which the next
step uses automatically if it exists. Skip this if you are short of GPU time; the ablation matters more.

### 4.6 Final strong model and ensemble

```bash
bash scripts/run_strong.sh
```

It trains three TCN models (seeds 1–3) and one GRU model with the strong recipe, then evaluates:

* the single TCN model (`results/strong/single/`), for the report table;
* the **ensemble** (`results/strong/ensemble/`): members are added one at a time and kept only if
  validation macro-F1 improves (`--select`); mirror-image test-time augmentation is kept only if it helps
  on validation (`--tta auto`).

This is the **one** test evaluation of the final system. It writes the file the service loads:
`checkpoints/engagement_ensemble_final.pt` (weights, the temperature fitted on validation and the frozen
threshold).

### 4.7 Evaluate the baseline for comparison

The baseline was fixed before any test run, so its test result can be reported next to the final model:

```bash
python evaluate.py --checkpoint checkpoints/engagement_baseline.pt output.results_dir=results/baseline
```

### 4.8 What the evaluation reports

`metrics_test.json` holds, at both 4 frames (as in the app) and 16 frames (for comparison with papers),
for all clips and for face clips only:

* accuracy, **macro-F1**, weighted F1, **balanced accuracy**, quadratic weighted kappa, NLL, ECE;
* majority-class accuracy on the same clips (your floor);
* per-class precision, recall, F1 and support; the confusion matrix (also as `confusion_matrix_test.png`);
* an engaged-versus-not view (high/very high against low/very low);
* at the **frozen confidence threshold of 0.55**: coverage (the share of windows the app accepts) and
  accuracy on those windows. The threshold was fixed in the report before training and is never tuned.

**What to expect.** Subject-independent four-class results on DAiSEE in the literature sit around
50–64% accuracy; the improved recipe aims for the upper part of that range, with no guarantee.
Accuracy on the windows the app accepts is usually clearly higher; always give it together with its
coverage. Macro-F1 stays low because very low has only a handful of test clips. Claims near 90% for
four-class DAiSEE engagement come from splits that put the same person in training and test, or from
merged classes. They are not comparable, and the report should not claim anything similar.

### 4.9 Serve

```bash
ENGAGEMENT_CHECKPOINT=checkpoints/engagement_ensemble_final.pt uvicorn service.app:app --port 8002
curl http://localhost:8002/health
```

The service decodes the frames in memory and stores or logs nothing.

### 4.10 Running on Kaggle

1. **Upload the code.** Zip `LearnerLoop/models/` and create a *private* Kaggle dataset from it
   (for example `learnerloop-models`).
2. **Upload DAiSEE.** Create a *private* Kaggle dataset from the extracted `DAiSEE` folder (for example
   `daisee`). Do not make it public: the licence forbids passing the videos on.
3. **Create a notebook.** Settings → Accelerator: GPU (T4 ×2 or P100); Internet: on. Add both datasets
   as inputs.
4. **First cell** (Kaggle inputs are read-only, so copy the code to the working folder):

```bash
!cp -r /kaggle/input/learnerloop-models/models /kaggle/working/
%cd /kaggle/working/models/daisee_engagement
!pip install -q timm optuna tabulate "opencv-python-headless<5" python-multipart
D="data.root=/kaggle/input/daisee/DAiSEE"
```

5. **Session 1: frames.** Run preprocessing and extraction with `$D` added, then
   *Save Version → Save & Run All*. When the version finishes, its `/kaggle/working` output is kept.
   ```bash
   !python -m src.preprocess_daisee $D
   !python -m src.extract_frames --workers 4 $D
   ```
6. **Later sessions: training.** Add session 1's output as an input, copy its `data/` folder into the
   working copy (`!cp -r /kaggle/input/<session-1-output>/models/daisee_engagement/data/* data/`), and
   run the training commands with `$D`. Run each long job as a committed version (*Save & Run All*),
   which keeps running after you close the browser.
7. **Fit into the session limit.** Training does not resume mid-run, so give each session whole
   trainings. Instead of `bash scripts/ablation.sh` in one go, run its lines a few at a time (copy them from
   the script); each writes `results/ablation/<run>/`. Collect all run folders into one
   `results/ablation/` and build the table with `python -m src.compare_runs results/ablation`.
   Likewise, the four trainings of `run_strong.sh` can be split across sessions, followed by its two
   evaluation commands in the last one.
8. **Download** `checkpoints/engagement_ensemble_final.pt` and the `results/` folder from the final
   version's output.

DKT can also run on Kaggle (CPU or GPU) the same way, with the ASSISTments CSV uploaded as a private dataset.

---

## 5. Connect the trained models to LearnerLoop

### 5.1 Start the services and point the backend at them

```bash
# terminal 1
cd models/assistments_dkt
DKT_CHECKPOINT=checkpoints/dkt_best.pt uvicorn service.app:app --port 8001
# terminal 2
cd models/daisee_engagement
ENGAGEMENT_CHECKPOINT=checkpoints/engagement_ensemble_final.pt uvicorn service.app:app --port 8002
```

In `backend/.env`:

```
DKT_URL=http://localhost:8001
ENGAGEMENT_URL=http://localhost:8002
```

Restart the backend. **Admin → System health** should show both services *up* with their model versions.
If a service is down, the backend falls back as documented: mastery from the labelled heuristic, no
engagement windows.

### 5.2 Register the results on the model cards

The seed creates two placeholder model cards marked *unavailable*. Load each test report onto its card:

```bash
cd backend
npm run register-model -- dkt        ../models/assistments_dkt/results/metrics_test.json
npm run register-model -- engagement ../models/daisee_engagement/results/strong/ensemble/metrics_test.json --version eng-1.0.0
```

This fills in the metrics, the test size, the confusion matrix and per-class table (engagement), honest
limitations (including whether DKT beat the baseline) and the training date, and sets the cards to
*staged*. Check them on **Researcher → Models**, then activate them, either with
**Admin → Models** or by adding `--activate` to the commands above. Activation is refused once the
study protocol is locked; changing a model after the lock must be recorded as a deviation.

### 5.3 Re-check the whole system

* Practise a few questions as a learner: the skills panel should no longer say "not DKT".
* Start a study session with the webcam: windows should arrive every 10 seconds with an engagement level
  and confidence.
* Re-run the 29 acceptance tests against the full system (Chapter 7 of the report) and the response-time
  measurement (Experiment 5), now with the trained models.

---

## 6. What goes into the report

`docs/REPORT_TEMPLATE.md` has methodology paragraphs and empty tables. Fill them **only** from these files:

| Report table | Source file |
|---|---|
| A. DKT vs baseline on test students | `assistments_dkt/results/metrics_test.json` (tuned) and `results/default/metrics_test.json` |
| Per-skill DKT results | `assistments_dkt/results/per_skill_test.csv` |
| Dataset description (both) | `assistments_dkt/results/preprocess_report.json`, `daisee_engagement/results/data_report.json` |
| B/C/D. Engagement test results, per class, threshold | `daisee_engagement/results/strong/ensemble/metrics_test.json`, `results/baseline/…`, `results/strong/single/…` |
| E. Ablation on validation | `daisee_engagement/results/ablation/ablation_val.md` |
| F. Final engagement models | the three engagement `metrics_test.json` files above |
| Figures | `training_curves.png`, `calibration_test.png`, `confusion_matrix_test.png`, `coverage_accuracy.png` |

Before submitting, go through the honest-reporting checklist at the end of the template: majority and
logistic baselines shown, macro-F1 and balanced accuracy given, no-face clips counted, and differences
from published setups (splits, duplicates, merged classes) stated. Then re-run the engine simulation of
Experiment 2 with the trained DKT (FYP-II plan, Chapter 10).

---

## 7. Troubleshooting

| Problem | Fix |
|---|---|
| `Skill names disagree with the report` | Your CSV names a skill differently. Check the printed pairs; fix `configs/report_skills.json` (and the report), or after checking use `data.allow_name_mismatch=true`. |
| `UnicodeDecodeError` reading the CSV | Keep `data.encoding: latin-1`. |
| DKT validation AUC stuck near 0.5 | Too few updates: lower `train.batch_size` or raise `train.lr`; check `preprocess_report.json` shows thousands of students. |
| `torch.cuda.is_available()` is False | PyTorch was installed for the wrong CUDA version, or for CPU only. Reinstall with the command from pytorch.org matching `nvidia-smi`. |
| CUDA out of memory | `train.batch_size=8` (each clip is 4 images of 224×224). |
| `cannot load haarcascade…` | OpenCV 5 dropped the cascade files: `pip install "opencv-python-headless<5"`. |
| Many no-face clips | Look at the crops. Try `face.backend=yunet face.yunet_model=/path/face_detection_yunet_2023mar.onnx` (download the ONNX file from the OpenCV Zoo), or lower `face.min_size`. |
| ResNet weights won't download | Download `resnet18-f37072fd.pth` elsewhere into `~/.cache/torch/hub/checkpoints/`. |
| `hsemotion_enet_b0.pt not found` | `python scripts/get_face_weights.py`. |
| Data loader hangs on Windows | `train.num_workers=0`. |
| Very low is never predicted | Expected with so few clips. Try `train.class_weights=inv`, `train.loss=focal` or `train.sampler=balanced`, and keep it only if **validation** macro-F1 improves. |
| Ensemble worse than a single model | Use `--select` and `--tta auto` (as `run_strong.sh` does); members and TTA are kept only when validation improves. |
| Kaggle session ends mid-training | Run whole trainings per session (Section 4.10, step 7); frame extraction resumes by itself. |
| Service `/health` returns 503 | Wrong checkpoint path in `DKT_CHECKPOINT` / `ENGAGEMENT_CHECKPOINT`. |
| `register-model` says the card is missing | Run `npm run seed` in the backend first. |

---

## 8. Rules to be able to defend in the viva

* No setting, threshold, temperature, epoch count, checkpoint or ensemble member is chosen using test data;
  the test split is evaluated once per model, after everything is fixed.
* DKT splits are by student; DAiSEE splits are the official subject-independent ones. No person is in
  both training and test.
* Duplicate ASSISTments rows are removed **before** splitting.
* Only training labels are ever down-weighted; validation and test labels are untouched.
* The 0.55 confidence threshold was fixed in the report before training.
* Seeds, configs and library and GPU versions are saved with every result.

## 9. Checklist

- [ ] DAiSEE requested (day 1); ASSISTments corrected CSV downloaded
- [ ] Environment installed; GPU visible; smoke test and unit tests pass
- [ ] DKT: `preprocess_report.json` checked (28 skills matched)
- [ ] DKT: default trained and copied; tuned (optional); both evaluated once
- [ ] DAiSEE: `data_report.json` shows `subject_independent: true`
- [ ] DAiSEE: sample crops inspected; all frames extracted; no-face count noted
- [ ] Engagement: baseline trained and copied
- [ ] Engagement: ablation table read; unhelpful steps removed from the strong config
- [ ] Engagement: `run_strong.sh` finished; baseline evaluated
- [ ] Both services up; backend `.env` set; System health shows both *up*
- [ ] Model cards registered and activated; acceptance tests re-run
- [ ] Report tables filled from the result files; honest-reporting checklist ticked
- [ ] Protocol locked only after all of the above
