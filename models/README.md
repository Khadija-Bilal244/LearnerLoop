# LearnerLoop-Models

> **Step-by-step instructions for training both models are in [TRAINING_GUIDE.md](TRAINING_GUIDE.md).**

Training, evaluation and serving code for LearnerLoop's two models:

| Model | Data | Task | Served at | Backend env var |
|---|---|---|---|---|
| **DKT** (LSTM/GRU, DKT+ regularisers optional) | ASSISTments 2009–2010 skill builder, 28 report skills | P(correct) per skill → mastery | `:8001` | `DKT_URL` |
| **ResNet18 + TCN** (GRU / mean variants) | DAiSEE, official splits | 4-class **engagement** only | `:8002` | `ENGAGEMENT_URL` |

Both services follow the contracts already used by `learnerloop-backend` (`src/services/mastery.ts`,
`src/services/engagement.ts`) and expose `/predict` and `/health`.

> **What has and has not been run.** Every script here has been run end to end, and its tests pass, on
> *synthetic* data that copies the real file layouts (ASSISTments columns; DAiSEE folders and label CSVs)
> on CPU. Neither real dataset nor a GPU was available while building this, so **no real results are
> included**. The numbers you report must come from running the commands below on the real data.

```
LearnerLoop-Models/
├── shared/                   reproducibility.py (seeds, device, AMP), utils.py (config, JSON, plots)
├── assistments_dkt/
│   ├── configs/              config.yaml, report_skills.json (28 skills from the report table)
│   ├── src/                  preprocess_assistments, dkt_dataset, dkt_model, train_dkt, evaluate_dkt,
│   │                         baseline (logistic/PFA), metrics, inference, tune_dkt (Optuna)
│   ├── service/app.py        FastAPI  POST /predict  GET /health
│   ├── tests/                pytest + synthetic data generator
│   ├── data/ checkpoints/ results/
│   └── train.py evaluate.py requirements.txt
├── daisee_engagement/
│   ├── configs/config.yaml
│   ├── src/                  preprocess_daisee, extract_frames, face_detection, daisee_dataset,
│   │                         engagement_model, train_engagement, evaluate_engagement, metrics,
│   │                         inference, tune_engagement (Optuna)
│   ├── service/app.py        FastAPI  POST /predict (multipart frames[])  GET /health
│   ├── src/losses.py         ce / focal / gce / sce / corn (ordinal) + per-clip weights
│   ├── src/clean_labels.py   confident learning on TRAINING labels only
│   ├── src/compare_runs.py   validation ablation table
│   ├── scripts/              get_face_weights.py, ablation.sh, run_strong.sh
│   ├── pretrained/           hsemotion_enet_b0.pt (AffectNet face-expression weights, Apache-2.0)
│   ├── tests/
│   └── train.py evaluate.py requirements.txt
├── scripts/smoke_test.sh     both pipelines on synthetic data in ~2 min (CPU)
└── docs/REPORT_TEMPLATE.md   methodology text + empty results tables for the report
```

---

## 1. Setup

```bash
python -m venv .venv && source .venv/bin/activate          # Windows: .venv\Scripts\activate
# PyTorch for YOUR CUDA version - check with `nvidia-smi` (top-right "CUDA Version")
pip install torch torchvision --index-url https://download.pytorch.org/whl/cu121
pip install -r daisee_engagement/requirements.txt          # superset of the DKT requirements
python -c "import torch; print(torch.cuda.is_available(), torch.cuda.get_device_name(0))"
bash scripts/smoke_test.sh                                  # must finish without errors
```
All commands below are run **from inside the model's folder** (`cd assistments_dkt` or `cd daisee_engagement`).
Any config value can be overridden on the command line as `section.key=value`.

**GPU notes.** AMP is on by default (bfloat16 on Ampere or newer, float16 + GradScaler on older cards).
Out of memory → lower `train.batch_size`. Lab machine without admin rights → use the venv above.
Several GPUs → `CUDA_VISIBLE_DEVICES=1 python train.py`. Run long jobs in `tmux`/`screen` or with `nohup`.

---

## 2. DKT on ASSISTments 2009–2010

### Data
Download **skill builder data 2009–2010** from the ASSISTments data site (the *corrected* version,
`skill_builder_data_corrected.csv`, not the "collapsed" one) and put it in `assistments_dkt/data/raw/`.

### Commands
```bash
cd assistments_dkt
python -m src.preprocess_assistments            # clean, dedupe, check skill names, student-level split
python train.py                                 # select by validation AUC, early stopping
python -m src.tune_dkt --trials 40              # optional: Optuna on validation only
python train.py --config configs/config_best.yaml
python evaluate.py                              # ONCE, at the end: test metrics + baseline + per-skill
DKT_CHECKPOINT=checkpoints/dkt_best.pt uvicorn service.app:app --port 8001
pytest -q tests                                 # alignment, masking, causality, leakage, API contract
```

### What preprocessing does (and why)
* **Skill check.** For each of the 28 report skills, the ID is looked up in the CSV and its `skill_name`
  is compared with the report. If any disagree, preprocessing **stops** and prints them, so a wrong ID
  can't quietly train the wrong skill. See the per-skill counts in `results/preprocess_report.json`.
* **Duplicates.** In this dataset a problem tagged with several skills appears once per skill (Xiong et
  al., 2016). That inflates DKT AUC, because the model sees the same answer twice. The default
  `multi_skill: first` keeps one row per attempt (`user_id`, `order_id`); exact duplicate rows are also dropped.
* **Order.** There is no timestamp, so each student's sequence is sorted by `order_id`.
* **Split.** 70/15/15 **by student** with a fixed seed; the test asserts no student is in two splits.
* **Windows.** Sequences longer than 200 are cut into windows of 200; consecutive windows share one
  interaction, so every next-step target except a student's first answer is scored exactly once.
  Padding is masked out of the loss and the metrics.

### Model and training
Input `x_t = q_t + N·a_t` (one-hot of size 2N = 56, or a learned embedding); LSTM/GRU; linear layer
with N sigmoid outputs; masked BCE on the **next** skill only. Adam, weight decay, gradient clipping,
ReduceLROnPlateau, early stopping on validation AUC, AMP. Optional DKT+ terms (`lambda_r`, `lambda_w1`,
`lambda_w2`) reduce the known flip-flopping of DKT predictions.
Baseline: logistic regression on per-skill prior-success/failure counts (PFA-style), with the same
student split and the same targets. **Report DKT next to this baseline**; if DKT doesn't beat it, say so.

### Outputs
`checkpoints/dkt_best.pt` (weights + config + skill mapping), `results/train_history.json`,
`training_curves.png`, `metrics_test.json` (AUC, PR-AUC, accuracy, log loss, Brier, ECE, confusion
matrix, reliability table, baseline), `per_skill_test.csv`, `calibration_test.png`, `optuna_trials.csv`.

---

## 3. Engagement on DAiSEE

### Data
Request DAiSEE from its authors (IIT Hyderabad; licence form) and extract it so that
`daisee_engagement/data/DAiSEE/DataSet/{Train,Validation,Test}/...` and `.../Labels/*.csv` exist.

### Commands
```bash
cd daisee_engagement
python -m src.preprocess_daisee                 # manifest from OFFICIAL splits + subject-independence check
python -m src.extract_frames --workers 8        # 16 frames/clip, face crop 224px, quality metadata (~1-3 h)
python train.py                                 # stage 1 frozen -> stage 2 layer3+4, select by val macro-F1
python -m src.tune_engagement --trials 20 --epochs 3 6     # optional
python train.py --config configs/config_best.yaml
python evaluate.py                              # temperature on val; test ONCE at 4 and 16 frames
# comparison model (Table B): ResNet18+GRU, saved and evaluated separately
python train.py model.temporal=gru output.checkpoint_name=engagement_gru.pt
python evaluate.py --checkpoint checkpoints/engagement_gru.pt output.results_dir=results/gru   # -> engagement_gru_final.pt
ENGAGEMENT_CHECKPOINT=checkpoints/engagement_final.pt uvicorn service.app:app --port 8002
pytest -q tests
```
Try `python -m src.extract_frames --limit 50` first and look at a few crops in `data/frames/`.

### Accuracy improvements (strong recipe)
`configs/config_strong.yaml` switches on everything below. `scripts/ablation.sh` measures each step
**on validation only** (report table), and `scripts/run_strong.sh` trains and evaluates the final model.

| Switch | What it does | Config |
|---|---|---|
| Face-expression backbone | EfficientNet-B0 trained on AffectNet emotions (HSEmotion) instead of ImageNet ResNet18 | `model.backbone=enet_b0_affectnet` |
| Label cleaning | Confident learning flags training clips whose label the cross-validated model strongly disputes (grouped by subject; max 10%; very low never flagged); their loss weight drops to 0.3 | `python -m src.clean_labels`, then `train.label_weights=data/label_weights.csv` |
| Noise-robust loss | Symmetric CE (default in the recipe) or generalised CE | `train.loss=sce` / `gce` |
| Ordinal loss | CORN: mistakes become "one level off" rather than random | `train.loss=corn model.head=corn` |
| EMA weights | Moving average of weights in stage 2; the averaged model is validated and saved | `train.ema_decay=0.999` |
| Ensemble | 3 TCN seeds + 1 GRU; members kept only if **validation** macro-F1 improves | `evaluate.py --checkpoint a b c d --select` |
| Mirror TTA | Average each clip with its mirror image; `auto` keeps it only if validation improves | `--tta auto` |
| Selective accuracy | Accuracy and coverage of the windows the app accepts (confidence ≥ 0.55, frozen) | always reported; `coverage_accuracy.png` |

```bash
cd daisee_engagement
python scripts/get_face_weights.py         # only if pretrained/hsemotion_enet_b0.pt is missing
bash scripts/ablation.sh                   # ~9 trainings; results/ablation/ablation_val.md
python -m src.tune_engagement --config configs/config_strong.yaml --trials 20 --epochs 3 6   # optional
bash scripts/run_strong.sh                 # uses configs/config_best.yaml if Optuna produced one
ENGAGEMENT_CHECKPOINT=checkpoints/engagement_ensemble_final.pt uvicorn service.app:app --port 8002
```
Only training labels are ever weighted; validation and test labels are untouched (the code refuses
label weights for any non-training clip). If an ablation step doesn't improve validation macro-F1, leave it
out of the final model and say so in the report. That is a result too.

### Design decisions
* **Engagement only.** The label CSVs have four columns; only `Engagement` is read.
* **Official splits, subject-independent.** Train/Validation/Test are kept as distributed. The subject
  ID (the folder above each clip) is checked to appear in one split only; the result is in
  `results/data_report.json`. No re-shuffling, so no person's face is in both training and test.
* **4 frames, matching the app.** The app sends 4 frames per 10-second window (report §5.7), and DAiSEE
  clips are 10 s long. Training uses 4 frames: one random frame from each quarter of the 16 extracted
  (one at the centre of each quarter for evaluation). Test results are also reported at 16 frames,
  for comparison with papers.
* **Faces.** OpenCV Haar detector by default (no download); `face.backend=yunet` is more accurate.
  A frame without a detection borrows the nearest frame's box. A clip with a face in fewer than half of
  its frames is a *no-face* clip: it is left out of training and reported separately at test time.
  Live windows like this return `faceDetected:false`, which the backend stores as `no_face` and
  **never as low engagement**.
* **Imbalance.** Very low has very few clips (about 34 train / 4 test in the literature counts).
  Default: class weights ∝ 1/√count from the **training** labels plus light label smoothing. Optuna can also
  try focal loss and a balanced sampler. Selection is on **validation macro-F1**, not accuracy: the
  majority class alone already gets roughly half of test right.
* **Fine-tuning.** Stage 1 trains the projection, temporal model and head with the ImageNet ResNet18
  frozen. Stage 2 reloads the best stage-1 weights, unfreezes `layer3`+`layer4` with a 10× lower
  learning rate (AdamW, warm-up + cosine) and stops early. Backbone BatchNorm statistics stay fixed.
* **Augmentation (train only).** One crop/flip/rotation/colour draw per clip, applied to all its frames.
* **Confidence.** A temperature is fitted on **validation** (it doesn't change predictions, only
  confidence). The **0.55 threshold is frozen**: `results/threshold_val.csv` and the test report show
  its coverage (share of windows that are valid) and accuracy on valid windows. It is never tuned on test.

### Outputs
`checkpoints/engagement_best.pt`, `engagement_final.pt` (+ temperature + threshold, used by the
service), `results/data_report.json`, `train_history.json`, `training_curves.png`, `metrics_test.json`
(accuracy, macro-F1, weighted-F1, balanced accuracy, quadratic kappa, NLL, ECE, per-class P/R/F1,
confusion matrix, engaged-vs-disengaged view, coverage at 0.55), `confusion_matrix_test.png`,
`per_class_test.csv`, `threshold_val.csv`.

---

## 4. Connect to the backend
```bash
# terminal 1
cd assistments_dkt && DKT_CHECKPOINT=checkpoints/dkt_best.pt uvicorn service.app:app --port 8001
# terminal 2
cd daisee_engagement && ENGAGEMENT_CHECKPOINT=checkpoints/engagement_final.pt uvicorn service.app:app --port 8002
# learnerloop-backend/.env
DKT_URL=http://localhost:8001
ENGAGEMENT_URL=http://localhost:8002
```
Admin → System health should then show both services *up* with their model versions. If a service
is down, the backend's documented fallbacks apply (heuristic mastery, no engagement windows).
The engagement service decodes frames in memory and stores or logs nothing.

---

## 5. What results to expect

Treat these as rough ranges from the literature, not targets you're guaranteed to hit.
* **DKT.** Published AUCs on ASSISTments 2009 range widely (about 0.73 to 0.86) depending mostly on how
  duplicate rows are handled; with duplicates removed, as here, expect the lower part of that range.
  Restricting to 28 skills changes the numbers again. What matters is DKT vs. the logistic baseline
  under identical splits.
* **DAiSEE engagement (4-class, subject-independent test).** Published clip-level accuracies sit
  around 50–64%; ResNet+TCN reported about 63.9%. The strong recipe aims for the top of that range
  (a realistic hope is mid-60s; nothing guarantees it). On the windows the app actually accepts
  (confidence ≥ 0.55), accuracy is typically clearly higher. Report it together with its coverage. Majority-class accuracy is about 49%, so
  **always report macro-F1 and balanced accuracy too**. Macro-F1 is usually low, because very low has
  only a handful of test clips. Figures near or above 90% for 4-class DAiSEE engagement usually come
  from random clip-level splits (the same person in train and test) or from collapsing classes. They are not
  comparable and should not be claimed.

---

## 6. Troubleshooting
| Symptom | Cause / fix |
|---|---|
| `Skill names disagree with the report` | Your CSV version names a skill differently. Check the printed pairs; fix `configs/report_skills.json` (and the report table) or, after checking, `data.allow_name_mismatch=true`. |
| `UnicodeDecodeError` reading the CSV | Keep `data.encoding: latin-1`. |
| DKT validation AUC stuck near 0.5 | Too few optimizer steps: lower `train.batch_size` or raise `train.lr`; check `preprocess_report.json` shows thousands of students. |
| `cannot load haarcascade...` | OpenCV 5 dropped the cascades: `pip install "opencv-python-headless<5"`. |
| Many no-face clips | Look at crops; try `face.backend=yunet face.yunet_model=/path/face_detection_yunet_2023mar.onnx`, or lower `face.min_size`. |
| ResNet weights won't download | Download `resnet18-f37072fd.pth` elsewhere into `~/.cache/torch/hub/checkpoints/`. |
| CUDA out of memory | `train.batch_size=8`; frames use 4×224² per clip, so 16 clips ≈ 64 images. |
| DataLoader hangs on Windows | `train.num_workers=0`. |
| Service `/health` returns 503 | Checkpoint path wrong: set `DKT_CHECKPOINT` / `ENGAGEMENT_CHECKPOINT`. |
| `hsemotion_enet_b0.pt not found` | `python scripts/get_face_weights.py` (falls back to git if direct download is blocked). |
| Ensemble worse than one model | Use `--select` (and `--tta auto`): members/TTA are kept only when validation improves. |
| Very low class never predicted | Expected with ~34 training clips; try `train.class_weights=inv`, `train.loss=focal` or `train.sampler=balanced` and compare **validation** macro-F1. |

## 7. Rules followed (for the viva)
No hyper-parameter, threshold, temperature or checkpoint is chosen using test data; test is evaluated
once by `evaluate.py`. Splits are by student (DKT) and by subject (DAiSEE). Duplicates are removed
before splitting. Seeds, configs and library/GPU versions are saved with every result.
