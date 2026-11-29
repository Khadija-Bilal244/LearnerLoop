# Report template: model training (fill the [brackets] from `results/*.json`)

## Methodology: knowledge tracing
Interaction logs from the ASSISTments 2009–2010 skill builder dataset were restricted to the 28 skills
of the LearnerLoop curriculum, after checking that each skill ID carries the expected skill name. Rows
missing a skill or correctness value were removed. A problem tagged with several skills appears once per
skill in this dataset, which is known to inflate results (Xiong et al., 2016); only one row per attempt
was therefore kept, together with removal of exact duplicates. Each student's attempts were ordered by
`order_id`, since the data has no timestamps. Students with fewer than three attempts were dropped. Students,
not rows, were assigned to training (70%), validation (15%) and test (15%) sets with a fixed seed, so that no
student contributes to more than one set. Sequences were cut into windows of 200 attempts, padded, and masked.

The model is a Deep Knowledge Tracing network (Piech et al., 2015): each attempt is encoded as a one-hot
vector of length 2N = 56 (skill × correctness), passed through a [single-layer LSTM with H hidden units],
and mapped by a linear layer and sigmoid to the probability of answering each skill correctly at the next
step. The loss is binary cross-entropy on the skill actually attempted next, ignoring padding.
Training used Adam ([lr], weight decay [wd]), gradient clipping at 5, a learning-rate reduction on plateau,
and early stopping on validation AUC. Hyper-parameters were searched with Optuna ([n] trials, TPE sampler,
median pruning) using validation AUC only. A logistic-regression model on prior success and failure counts
per skill served as the baseline. The test set was evaluated once, after all choices were fixed.

## Methodology: engagement recognition
DAiSEE's official Train, Validation and Test partitions were used unchanged; it was verified that no
subject appears in more than one partition. Only the engagement label (very low, low, high, very high) was
used. From each 10-second clip, 16 frames were sampled uniformly; faces were detected with [OpenCV Haar /
YuNet], cropped with a 25% margin and resized to 224×224. Frames without a detection used the nearest
detected box. Clips with a face in fewer than half of their frames ([n] train, [n] test) were excluded from
training and reported separately. To match the application, which sends four frames per 10-second window,
the model received four frames, one from each quarter of the clip (randomly chosen in training, central
in evaluation).

The network encodes each frame with an ImageNet-pre-trained ResNet18, projects the 512-d features to
[256] dimensions and models the sequence with a [two-block dilated temporal convolutional network] (Abedi
& Khan, 2021), followed by temporal averaging and a four-way classifier. Class imbalance was addressed
with [inverse-square-root class weights] computed from training labels. Training proceeded in two stages:
[8] epochs with the backbone frozen, then up to [15] epochs with ResNet blocks 3–4 unfrozen at a ten-times
lower learning rate (AdamW, warm-up and cosine decay), with early stopping on validation macro-F1.
Augmentation (crop, flip, rotation, colour) was applied to training clips only, identically across a clip's
frames. A softmax temperature was fitted on validation data. The pre-registered confidence threshold of 0.55
was not changed; its coverage and accuracy are reported.

## Methodology: improvements (if used)
To reduce the effect of noisy crowd labels, five strategies were evaluated on the validation set, one at a
time: (i) a frame encoder pre-trained for facial-expression recognition on AffectNet (EfficientNet-B0,
Savchenko, 2022) instead of ImageNet; (ii) confident learning (Northcutt et al., 2021) on the training set,
using subject-grouped five-fold out-of-fold predictions from a linear probe to down-weight at most 10% of
training clips whose label was strongly contradicted (the very-low class was never down-weighted; validation
and test labels were not modified); (iii) noise-robust losses (symmetric cross-entropy, Wang et al., 2019;
generalised cross-entropy, Zhang & Sabuncu, 2018); (iv) an ordinal CORN loss (Shi et al., 2023); and
(v) an exponential moving average of the weights. The final system averages the temperature-scaled
probabilities of [k] models chosen by greedy forward selection on validation macro-F1[, with mirror
test-time augmentation]. Every choice used validation data only; the test set was evaluated once.

**Table E. Ablation on the validation set** (from `results/ablation/ablation_val.md`)

| Run | Change | Val accuracy | Val macro-F1 | Val balanced acc. |
|---|---|---|---|---|
| A | ResNet18 (ImageNet), CE | [ ] | [ ] | [ ] |
| B | EfficientNet-B0 (ImageNet), CE | [ ] | [ ] | [ ] |
| C | EfficientNet-B0 (AffectNet), CE | [ ] | [ ] | [ ] |
| D | C + symmetric CE | [ ] | [ ] | [ ] |
| E | C + generalised CE | [ ] | [ ] | [ ] |
| F | C + CORN ordinal | [ ] | [ ] | [ ] |
| G | D + label cleaning | [ ] | [ ] | [ ] |
| H | G + EMA | [ ] | [ ] | [ ] |
| I | H with GRU instead of TCN | [ ] | [ ] | [ ] |

**Table F. Final models on the DAiSEE test set (4 frames)**

| Model | Accuracy | Macro-F1 | Balanced acc. | Coverage at 0.55 | Accuracy on accepted windows |
|---|---|---|---|---|---|
| Baseline ResNet18+TCN | [ ] | [ ] | [ ] | [ ] | [ ] |
| Strong single model | [ ] | [ ] | [ ] | [ ] | [ ] |
| Strong ensemble | [ ] | [ ] | [ ] | [ ] | [ ] |

## Results tables

**Table A. Knowledge tracing on the held-out test students** (n = [interactions], [students] students)

| Model | AUC | PR-AUC | Accuracy | Log loss | ECE |
|---|---|---|---|---|---|
| Majority class | 0.500 | – | [ ] | – | – |
| Logistic regression (PFA-style) | [ ] | [ ] | [ ] | [ ] | [ ] |
| DKT (default config) | [ ] | [ ] | [ ] | [ ] | [ ] |
| DKT (Optuna-tuned) | [ ] | [ ] | [ ] | [ ] | [ ] |

**Table B. Engagement, DAiSEE official test set** (n = [clips], [subjects] subjects)

| Model / setting | Accuracy | Macro-F1 | Balanced acc. | QWK |
|---|---|---|---|---|
| Majority class (high) | [≈0.49] | [ ] | 0.25 | 0 |
| ResNet18+TCN, 4 frames, all clips | [ ] | [ ] | [ ] | [ ] |
| ResNet18+TCN, 4 frames, face clips | [ ] | [ ] | [ ] | [ ] |
| ResNet18+TCN, 16 frames, all clips | [ ] | [ ] | [ ] | [ ] |
| ResNet18+GRU, 4 frames, all clips | [ ] | [ ] | [ ] | [ ] |

**Table C. Per-class results (ResNet18+TCN, 4 frames)**: precision, recall, F1 and support for each of the four classes (from `per_class_test.csv`), plus the confusion matrix figure.

**Table D. Confidence threshold 0.55 (frozen)**: validation and test coverage, and accuracy on valid windows.

## Honest-reporting checklist
- [ ] Every number comes from `metrics_test.json`, produced once after tuning.
- [ ] Majority-class and logistic baselines are shown next to the models.
- [ ] Macro-F1 and balanced accuracy are reported, not accuracy alone.
- [ ] Number of no-face clips and their handling is stated.
- [ ] Comparisons with papers note differences in splits, duplicates and class definitions.
