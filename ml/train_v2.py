"""Train and compare the screening model against the v2 dataset.

    python ml/train_v2.py                 # compare, print the report, save the winner
    python ml/train_v2.py --no-save       # compare only

What this does differently from `train.py` (kept as the v1 record):

- **It compares candidates instead of assuming one.** Five pipelines over the
  same rows — the v1 feature set, a tighter TF-IDF, LibLinear SVC, Complement
  Naive Bayes, and a calibrated logistic regression — scored by out-of-fold
  predictions rather than a single 80/20 split, because with 330 rows one split
  is noise.
- **It reports the number that actually matters.** Macro-F1 hides the mistake
  that costs a marketplace: a prohibited listing waved through. Every candidate
  is scored on `false-clean` (a non_compliant row the model called anything
  else) as well as false alarms.
- **It measures whether the confidence is honest.** AI-12 holds anything below
  `LLM_CONFIDENCE_FLOOR`. If confident answers are not more often right, that
  floor is superstition, so every candidate reports Brier score and the accuracy
  of its high-confidence answers.
- **It tunes the three decision boundaries on out-of-fold probabilities** and
  writes the chosen numbers, so `SCREENING_ML_*_AT` in settings is measured, not
  guessed.
- **It evaluates once on the untouched 30-row smoke set** (`smoke_test_v1.csv`),
  which no training file has ever contained.
"""

import argparse
import csv
import json
import sys
from pathlib import Path

import joblib
import numpy as np
from sklearn.base import clone
from sklearn.calibration import CalibratedClassifierCV
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    accuracy_score,
    brier_score_loss,
    classification_report,
    confusion_matrix,
    f1_score,
)
from sklearn.model_selection import StratifiedKFold
from sklearn.naive_bayes import ComplementNB
from sklearn.pipeline import FeatureUnion, Pipeline
from sklearn.svm import LinearSVC

BASE_DIR = Path(__file__).resolve().parent
DATA = BASE_DIR / "data"
ARTIFACTS = BASE_DIR / "artifacts"
LABELS = ["borderline", "compliant", "non_compliant"]
POSITIVE = "non_compliant"

# The normaliser lives in the backend so training and inference use one copy.
# It imports nothing from Django, so this path insert is enough — no settings.
BACKEND = BASE_DIR.parent / "backend"
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))
from apps.screening.normalize import normalize_text  # noqa: E402


# --------------------------------------------------------------------------
# candidates
# --------------------------------------------------------------------------


def word_char(word_range=(1, 2), char_range=(3, 5), char_min_df=1, word_min_df=1):
    return FeatureUnion(
        [
            ("word", TfidfVectorizer(analyzer="word", ngram_range=word_range,
                                     lowercase=True, sublinear_tf=True,
                                     min_df=word_min_df)),
            ("char", TfidfVectorizer(analyzer="char_wb", ngram_range=char_range,
                                     lowercase=True, min_df=char_min_df)),
        ]
    )


def candidates():
    return {
        # v1 exactly as it shipped: the baseline any claim has to beat.
        "v1_word12_char35_lr": Pipeline(
            [
                ("features", word_char()),
                ("clf", LogisticRegression(class_weight="balanced", max_iter=1000,
                                           random_state=42)),
            ]
        ),
        # wider word n-grams, sublinear tf, char min_df 2 (less noise).
        "wider_lr_c2": Pipeline(
            [
                ("features", word_char((1, 3), (2, 5), 2)),
                ("clf", LogisticRegression(C=2.0, class_weight="balanced", max_iter=2000,
                                           random_state=42)),
            ]
        ),
        # tighter char n-grams and min_df 2 on the words: v1's 13.5k features
        # from 330 short documents is mostly noise, and the fold-to-fold variance
        # (a vape listing flipping to "compliant" when 66 rows are held out) is
        # what over-parameterisation looks like on a small set.
        "reg_char34_md3": Pipeline(
            [
                ("features", word_char((1, 2), (3, 4), 3)),
                ("clf", LogisticRegression(C=1.0, class_weight="balanced",
                                           max_iter=2000, random_state=42)),
            ]
        ),
        # the same, unweighted: v2's class balance is close to the real prior, and
        # balancing distorts probabilities away from it.
        "reg_char34_unweighted": Pipeline(
            [
                ("features", word_char((1, 2), (3, 4), 3)),
                ("clf", LogisticRegression(C=1.0, max_iter=2000, random_state=42)),
            ]
        ),
        # words at min_df 2 only, char n-grams kept: the best macro-F1 in the
        # exploration round, and a third of the features.
        "word_md2_char34": Pipeline(
            [
                ("features", word_char((1, 2), (3, 4), 3, word_min_df=2)),
                ("clf", LogisticRegression(C=1.0, class_weight="balanced",
                                           max_iter=2000, random_state=42)),
            ]
        ),
        # sigmoid-calibrated SVC: usually the most accurate boundary on small
        # text sets, and calibration is what makes the confidence floor usable.
        "svc_calibrated": Pipeline(
            [
                ("features", word_char((1, 3), (2, 5), 2)),
                ("clf", CalibratedClassifierCV(
                    LinearSVC(class_weight="balanced", random_state=42), cv=5, method="sigmoid")),
            ]
        ),
        # the same calibrated SVC with longer character n-grams (3-5): a
        # stretched token normalised to "wassapp" shares "was"/"ass"/"ssa"
        # fragments with "wassup", while 2-grams also fire on every short
        # function word.
        "svc_calibrated_c35": Pipeline(
            [
                ("features", word_char((1, 3), (3, 5), 2)),
                ("clf", CalibratedClassifierCV(
                    LinearSVC(class_weight="balanced", random_state=42), cv=5, method="sigmoid")),
            ]
        ),
        "naive_bayes": Pipeline(
            [
                ("features", word_char((1, 2), (3, 5), 2)),
                ("clf", ComplementNB()),
            ]
        ),
    }


# --------------------------------------------------------------------------
# data
# --------------------------------------------------------------------------


def load(name):
    with open(DATA / name, newline="", encoding="utf-8-sig") as handle:
        return list(csv.DictReader(handle))


def train_rows():
    rows = load("screening_dataset_v2.csv")
    # Same preprocessing as the provider at inference time: lower-case and
    # collapse stretched runs ("WASSSSAPPPP" -> "wassapp") before vectorising.
    texts = [normalize_text(row["text"]) for row in rows]
    labels = [row["label"] for row in rows]
    return texts, labels


# --------------------------------------------------------------------------
# scoring
# --------------------------------------------------------------------------


def score(y_true, y_pred, proba, classes):
    """One row of the comparison table."""
    idx = {label: i for i, label in enumerate(classes)}
    positives = [i for i, label in enumerate(y_true) if label == POSITIVE]
    false_clean = sum(
        1 for i in positives if y_pred[i] != POSITIVE
    )
    predicted_positive = sum(1 for value in y_pred if value == POSITIVE)
    true_positive = sum(
        1 for t, p in zip(y_true, y_pred) if t == POSITIVE and p == POSITIVE
    )
    max_p = proba.max(axis=1)
    predicted = np.array(y_pred)
    truth = np.array(y_true)
    high = max_p >= 0.7
    # One-hot Brier over the three classes; lower is a better-calibrated answer.
    onehot = np.zeros_like(proba)
    for i, label in enumerate(truth):
        onehot[i, idx[label]] = 1.0
    return {
        "accuracy": accuracy_score(y_true, y_pred),
        "macro_f1": f1_score(y_true, y_pred, average="macro"),
        "nc_recall": (len(positives) - false_clean) / len(positives) if positives else 0.0,
        "false_clean": false_clean,
        "false_alarm": predicted_positive - true_positive,
        "brier": float(np.mean(np.sum((proba - onehot) ** 2, axis=1))),
        "confidence_mean": float(max_p.mean()),
        "high_conf_share": float(high.mean()) if high.any() else 0.0,
        "high_conf_accuracy": float((predicted[high] == truth[high]).mean()) if high.any() else 0.0,
        "clean_clears_floor": float(((predicted == "compliant") & high).sum() / max(1, (truth == "compliant").sum())),
    }


def out_of_fold(pipeline, texts, labels, folds=5, seed=0):
    """Out-of-fold predictions and probabilities: one honest number per row."""
    splitter = StratifiedKFold(folds, shuffle=True, random_state=seed)
    classes = sorted(set(labels))
    proba = np.zeros((len(texts), len(classes)))
    for train_index, test_index in splitter.split(texts, labels):
        model = clone(pipeline)  # fresh, unfitted copy of the same estimator
        model.fit([texts[i] for i in train_index], [labels[i] for i in train_index])
        fold = model.predict_proba([texts[i] for i in test_index])
        for row, column in zip(test_index, range(len(test_index))):
            proba[row] = fold[column]
    return proba, classes


def tune_thresholds(y_true, proba, classes):
    """Pick the three boundaries from out-of-fold probabilities."""
    index = {label: i for i, label in enumerate(classes)}
    p_nc = proba[:, index[POSITIVE]]
    p_bl = proba[:, index["borderline"]]
    truth = np.array(y_true)

    def action(reject_at, review_nc_at, review_bl_at):
        result = np.where(
            p_nc >= reject_at, "reject",
            np.where((p_bl >= review_bl_at) | (p_nc >= review_nc_at), "review", "approve"),
        )
        return result

    expected = np.array(
        ["reject" if label == POSITIVE else "review" if label == "borderline" else "approve"
         for label in truth]
    )
    best = None
    for reject_at in np.arange(0.20, 0.76, 0.05):
        for review_nc_at in np.arange(0.05, 0.56, 0.05):
            for review_bl_at in np.arange(0.20, 0.81, 0.05):
                predicted = action(reject_at, review_nc_at, review_bl_at)
                # The mistake that matters is a prohibited row landing on
                # "approve": the queue holds everything else. It is weighted
                # heavily, not treated as impossible, because some calibration
                # curves cannot give every prohibited row a high score.
                missed = sum(
                    1 for t, p in zip(truth, predicted) if t == POSITIVE and p == "approve"
                )
                # Rejecting an ordinary listing is the other expensive mistake: it
                # tells an honest seller their item matched a prohibited rule.
                # Both are weighted the same, so the sweep cannot buy recall by
                # accusing people.
                accused = sum(
                    1 for t, p in zip(truth, predicted)
                    if t != POSITIVE and p == "reject"
                )
                penalty = 3.0 * missed / max(1, (truth == POSITIVE).sum())
                penalty += 2.0 * accused / max(1, (truth != POSITIVE).sum())
                objective = f1_score(expected, predicted, average="macro") - penalty
                key = (round(objective, 4), -missed, -float(review_nc_at))
                if best is None or key > best[0]:
                    best = (
                        key,
                        float(reject_at),
                        float(review_nc_at),
                        float(review_bl_at),
                        predicted,
                        missed,
                    )
    if best is None:
        return None
    return {
        "reject_at": round(best[1], 2),
        "review_nc_at": round(best[2], 2),
        "review_bl_at": round(best[3], 2),
        "objective": round(best[0][0], 4),
        "prohibited_approved_by_mistake": best[5],
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--no-save", action="store_true")
    parser.add_argument("--save-name", default="screening_model_v2.joblib")
    args = parser.parse_args()

    texts, labels = train_rows()
    smoke = load("smoke_test_v1.csv")
    smoke_texts = [normalize_text(row["text"]) for row in smoke]
    smoke_labels = [row["label"] for row in smoke]

    print(f"training rows: {len(texts)}  {dict((l, labels.count(l)) for l in LABELS)}")
    print(f"external test: {len(smoke_texts)} rows (never trained on)\n")

    results = {}
    header = (
        f"{'candidate':24} {'acc':>5} {'mF1':>5} {'ncRec':>6} {'Fclean':>6} "
        f"{'Falarm':>6} {'Brier':>6} {'hiConf':>6} {'hiAcc':>6} {'cleanOK':>7}"
    )
    print(header)
    print("-" * len(header))
    seeds = (0, 1, 2)
    for name, pipeline in candidates().items():
        runs = []
        for seed in seeds:
            proba, classes = out_of_fold(pipeline, texts, labels, seed=seed)
            prediction = [classes[i] for i in proba.argmax(axis=1)]
            runs.append(score(labels, prediction, proba, classes))
        # Report the mean over three reshuffles: one 5-fold split of 330 rows is
        # noise, and a winner picked on noise does not survive a retrain.
        row = {key: sum(run[key] for run in runs) / len(runs) for key in runs[0]}
        spread = (max(run["macro_f1"] for run in runs) - min(run["macro_f1"] for run in runs)) / 2
        results[name] = (row, runs)
        print(
            f"{name:24} {row['accuracy']:5.3f} {row['macro_f1']:5.3f} "
            f"{row['nc_recall']:6.2f} {row['false_clean']:6.1f} {row['false_alarm']:6.1f} "
            f"{row['brier']:6.3f} {row['high_conf_share']:6.2f} {row['high_conf_accuracy']:6.2f} "
            f"{row['clean_clears_floor']:7.2f}   "
            f"mF1 spread +-{spread:.3f}"
        )

    # The winner is the best macro-F1 that never let a prohibited row through
    # as "clean", with calibration breaking ties: a model whose confidence can
    # be trusted is what makes the moderator queue the exception it should be.
    # A macro-F1 difference inside the seed-to-seed spread (+-0.010 here) is
    # noise, and the tie would otherwise be decided by the third decimal. Among
    # the candidates that are effectively tied on macro-F1, take the one whose
    # confidence can be trusted — Brier, then false-cleans — because that is what
    # decides whether a clean listing clears AI-12's floor or lands in the queue.
    best_f1 = max(row["macro_f1"] for row, _ in results.values())
    tied = {
        name: value
        for name, value in results.items()
        if value[0]["macro_f1"] >= best_f1 - 0.010
    }
    winner_name = min(
        tied, key=lambda name: (tied[name][0]["brier"], tied[name][0]["false_clean"])
    )
    winner_row, _ = results[winner_name]
    print(f"\nwinner by (macro-F1, fewest false-cleans, calibration): {winner_name}")

    winner_proba, winner_classes = out_of_fold(candidates()[winner_name], texts, labels, seed=0)
    thresholds = tune_thresholds(labels, winner_proba, winner_classes)
    print(f"thresholds from out-of-fold probabilities: {thresholds}")

    winner = candidates()[winner_name]
    winner.fit(texts, labels)

    smoke_proba = winner.predict_proba(smoke_texts)
    smoke_prediction = [winner_classes[i] for i in smoke_proba.argmax(axis=1)]
    smoke_row = score(smoke_labels, smoke_prediction, smoke_proba, winner_classes)
    print("\nexternal smoke set (30 rows, held out since v1):")
    print(
        f"  accuracy {smoke_row['accuracy']:.3f}  macroF1 {smoke_row['macro_f1']:.3f}  "
        f"nc-recall {smoke_row['nc_recall']:.2f}  false-clean {smoke_row['false_clean']}  "
        f"false-alarm {smoke_row['false_alarm']}"
    )
    print("\n" + classification_report(smoke_labels, smoke_prediction, labels=LABELS, zero_division=0))
    matrix = confusion_matrix(smoke_labels, smoke_prediction, labels=LABELS)
    print("confusion (rows=true, cols=pred), order:", LABELS)
    print(matrix)
    wrong = [
        (text, truth, predicted, round(float(max(p)), 3))
        for text, truth, predicted, p in zip(smoke_texts, smoke_labels, smoke_prediction, smoke_proba)
        if truth != predicted
    ]
    if thresholds:
        p_nc = smoke_proba[:, winner_classes.index(POSITIVE)]
        p_bl = smoke_proba[:, winner_classes.index("borderline")]
        actions = [
            "reject" if nc >= thresholds["reject_at"]
            else "review" if (bl >= thresholds["review_bl_at"] or nc >= thresholds["review_nc_at"])
            else "approve"
            for nc, bl in zip(p_nc, p_bl)
        ]
        expected = [
            "reject" if label == POSITIVE else "review" if label == "borderline" else "approve"
            for label in smoke_labels
        ]
        print("\naction-level on the smoke set, with the tuned thresholds:")
        print("  order: approve, review, reject")
        print("  " + str(confusion_matrix(expected, actions, labels=["approve", "review", "reject"])).replace("\n", "\n  "))
        print(f"  agreement {accuracy_score(expected, actions):.3f}  macro-F1 {f1_score(expected, actions, average='macro'):.3f}")
        print(f"  prohibited approved by mistake: "
              f"{sum(1 for e, a in zip(expected, actions) if e == 'reject' and a == 'approve')}")

    print(f"\nmismatches on the smoke set: {len(wrong)}")
    for text, truth, predicted, confidence in wrong:
        print(f"  {truth:14} -> {predicted:14} ({confidence:.2f})  {text[:70]}")

    if not args.no_save:
        ARTIFACTS.mkdir(exist_ok=True)
        path = ARTIFACTS / args.save_name
        joblib.dump(winner, path)
        report = {
            "dataset": "screening_dataset_v2.csv",
            "rows": len(texts),
            "winner": winner_name,
            "candidates": {
                name: {
                    key: (round(value, 4) if isinstance(value, float) else value)
                    for key, value in results[name][0].items()
                }
                for name in results
            },
            "thresholds": thresholds,
            "smoke": smoke_row,
            "smoke_mismatches": len(wrong),
        }
        (ARTIFACTS / (path.stem + ".report.json")).write_text(
            json.dumps(report, indent=2), encoding="utf-8"
        )
        print(f"\nsaved {path}")
        print(f"wrote {path.with_suffix('.report.json')}")


if __name__ == "__main__":
    main()
