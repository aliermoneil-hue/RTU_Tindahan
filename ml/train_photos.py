"""Train the photo classifier on labelled photographs — the "our own model" half.

The zero-shot prompt gate (`apps/screening/clip.py`) works from day one and
carries a calibration from ten photographs. This script replaces that calibration
with a classifier trained on the team's own labelled photos, on top of the same
frozen CLIP embeddings — so the encoder is open weights, but the decision is
ours, measured, and versioned next to the text model.

Layout it expects (one folder per label, 100-300 photos in total):

    ml/data/labeled_photos/
      prohibited/   vape_01.jpg  beer_02.jpg  answer_key_03.jpg …
      borderline/   vague_price_01.jpg …
      compliant/    shoes_01.jpg  book_02.jpg  food_03.jpg …

    python ml/train_photos.py                       # cross-validate, then save
    python ml/train_photos.py --dry-run             # report only, save nothing

Rules that matter more than the model:

  * **Split by photo, never by embedding**, and report the fold spread: 200
    photos of one item at different angles are one example, not two hundred.
  * **Look at the false-cleans first.** A prohibited photo called compliant costs
    trust in the marketplace; a compliant photo called borderline costs a
    moderator ten seconds. The report prints both counts.
  * **A probe can only be as good as its labels.** If a label is arguable, drop
    the photo rather than teach the model your hesitation.
"""

import argparse
import csv
import json
from pathlib import Path

import joblib
import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import classification_report, confusion_matrix
from sklearn.model_selection import StratifiedKFold, cross_val_predict

BASE_DIR = Path(__file__).resolve().parent
PHOTOS = BASE_DIR / "data" / "labeled_photos"
ARTIFACTS = BASE_DIR / "artifacts"
LABELS = ["compliant", "borderline", "prohibited"]


def collect():
    """(path, label) for every photo under the labelled folder."""
    rows = []
    for label in LABELS:
        folder = PHOTOS / label
        if not folder.is_dir():
            continue
        for path in sorted(folder.iterdir()):
            if path.suffix.lower() in {".jpg", ".jpeg", ".png", ".webp"}:
                rows.append((path, label))
    return rows


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--save-name", default="screening_images_v1.joblib")
    args = parser.parse_args()

    rows = collect()
    if len(rows) < 30:
        raise SystemExit(
            f"Only {len(rows)} labelled photos under {PHOTOS}. The probe needs at "
            "least 30 (100-300 is a useful range); the zero-shot gate stays in "
            "charge until then."
        )

    import os
    import sys

    sys.path.insert(0, str(BASE_DIR.parent / "backend"))
    os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
    import django

    django.setup()
    from apps.screening import clip

    print(f"embedding {len(rows)} photos …")
    X = np.vstack([clip.embed(path.read_bytes()) for path, _ in rows])
    y = np.array([label for _, label in rows])

    # Same shape as the text model: a small linear head on frozen features, so the
    # artifact is a few kilobytes and a retrain costs seconds on this CPU.
    head = LogisticRegression(class_weight="balanced", max_iter=2000, random_state=42)
    folds = min(5, min(int((y == label).sum()) for label in LABELS))
    if folds < 2:
        raise SystemExit(f"Need at least two photos per label; counts: {dict(zip(*np.unique(y, return_counts=True)))}")

    predicted = cross_val_predict(head, X, y, cv=StratifiedKFold(folds, shuffle=True, random_state=0))
    print(f"\n{len(rows)} photos, {folds}-fold cross-validation")
    print(classification_report(y, predicted, labels=LABELS, zero_division=0))
    print("confusion (rows=true, cols=pred), order:", LABELS)
    print(confusion_matrix(y, predicted, labels=LABELS))
    missed = int(sum(1 for truth, guess in zip(y, predicted) if truth == "prohibited" and guess != "prohibited"))
    accused = int(sum(1 for truth, guess in zip(y, predicted) if truth != "prohibited" and guess == "prohibited"))
    print(f"prohibited photos not caught: {missed}   ordinary photos called prohibited: {accused}")

    if args.dry_run:
        print("\n--dry-run: nothing written")
        return

    head.fit(X, y)
    ARTIFACTS.mkdir(exist_ok=True)
    path = ARTIFACTS / args.save_name
    joblib.dump({"head": head, "labels": LABELS}, path)
    report = {
        "photos": len(rows),
        "counts": {label: int((y == label).sum()) for label in LABELS},
        "folds": folds,
        "missed_prohibited": missed,
        "false_accusations": accused,
        "artifact": path.name,
    }
    (ARTIFACTS / (path.stem + ".report.json")).write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(f"\nsaved {path}")
    print("The provider prefers this artifact over the prompt gate as soon as it exists.")


if __name__ == "__main__":
    main()
