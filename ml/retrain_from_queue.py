"""Refit the text model on the moderators' own decisions, and only keep it if it is better.

The curated dataset is what the team could think of. The moderation queue is what
the campus actually posts, labelled by people who had to make a call. This script
folds the second into the first and refuses to ship a regression.

    python ml/retrain_from_queue.py                  # dry run: print the comparison
    python ml/retrain_from_queue.py --promote        # install it if it passes
    python ml/retrain_from_queue.py --promote --force  # install it regardless

The gate, and why each half exists:

* **Accuracy on the smoke set may not drop by more than 1 point.** The smoke set
  has never been trained on by anyone, so it is the only measurement that can
  catch a retrain that memorised the new rows.
* **Prohibited items approved by mistake may not increase.** A retrain that
  gains two points of accuracy by letting one answer key through is a worse model
  for this product, whatever the average says.

Promotion is a copy: the current artifact is kept beside it as `.prev`, so
`--restore` puts it back in one command.
"""

from __future__ import annotations

import argparse
import csv
import json
import shutil
from datetime import datetime, timezone
from pathlib import Path

import joblib

import train_v2 as base

DATA = Path(__file__).resolve().parent / "data"
ARTIFACTS = Path(__file__).resolve().parent / "artifacts"

CURATED = "screening_dataset_v2.csv"
HARVESTED = "harvested_from_queue.csv"
SMOKE = "smoke_test_v1.csv"
TARGET = ARTIFACTS / "screening_model_v2.joblib"

ACCURACY_TOLERANCE = 0.01


def read_rows(name: Path | str) -> list[dict]:
    path = DATA / name if isinstance(name, str) else name
    if not path.exists():
        return []
    with open(path, newline="", encoding="utf-8-sig") as handle:
        return [row for row in csv.DictReader(handle) if row.get("text")]


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--promote", action="store_true", help="Install the candidate if it passes.")
    parser.add_argument("--force", action="store_true", help="Install even if the gate fails.")
    parser.add_argument("--restore", action="store_true", help="Put the previous artifact back.")
    parser.add_argument(
        "--harvest",
        default=HARVESTED,
        help="CSV of decisions (write one with `manage.py export_training_rows`).",
    )
    parser.add_argument(
        "--target",
        default=str(TARGET),
        help="Artifact to write on promotion (default: the shipped v2 model).",
    )
    args = parser.parse_args()

    target = Path(args.target)

    if args.restore:
        previous = target.with_suffix(".joblib.prev")
        if not previous.exists():
            raise SystemExit(f"no previous artifact at {previous}")
        shutil.copy2(previous, target)
        print(f"restored {target.name} from {previous.name}")
        return

    curated = read_rows(CURATED)
    harvested = read_rows(args.harvest)
    # The smoke set is the referee: if any harvested row also sits there, the
    # comparison would be rigged. The management command already drops those, and
    # this is the second lock on the same door.
    smoke = read_rows(SMOKE)
    smoke_texts = {row["text"].strip().lower() for row in smoke}
    before = len(harvested)
    harvested = [row for row in harvested if row["text"].strip().lower() not in smoke_texts]
    if len(harvested) != before:
        print(f"dropped {before - len(harvested)} harvested row(s) that appear in the smoke set")

    if not harvested:
        print(
            "No harvested decisions yet, so there is nothing new to learn.\n"
            "Work the moderation queue, then:\n"
            "  cd backend && .venv/bin/python manage.py export_training_rows\n"
            "  .venv/bin/python ../ml/retrain_from_queue.py"
        )
        return

    curated_texts = {row["text"].strip().lower() for row in curated}
    fresh = [row for row in harvested if row["text"].strip().lower() not in curated_texts]

    texts = [row["text"] for row in curated] + [row["text"] for row in fresh]
    labels = [row["label"] for row in curated] + [row["label"] for row in fresh]
    smoke_texts_list = [row["text"] for row in smoke]
    smoke_labels = [row["label"] for row in smoke]

    print(f"curated rows   {len(curated)}")
    print(f"harvested rows {len(fresh)}  " + str({l: sum(1 for r in fresh if r['label'] == l) for l in base.LABELS}))
    print(f"training on    {len(texts)} rows; referee: {len(smoke)} smoke rows\n")

    candidate = base.candidates()["svc_calibrated"]
    candidate.fit(texts, labels)

    probability = candidate.predict_proba(smoke_texts_list)
    classes = list(candidate.classes_)
    predicted = [classes[i] for i in probability.argmax(axis=1)]
    scored = base.score(smoke_labels, predicted, probability, classes)

    # The comparison is always against the model in service, whatever --target says.
    baseline = {}
    shipped_report = ARTIFACTS / (TARGET.stem + ".report.json")
    if shipped_report.exists():
        baseline = json.loads(shipped_report.read_text(encoding="utf-8")).get("smoke", {})

    def line(name, value, previous=None):
        if previous is None:
            return f"  {name:22} {value:.3f}"
        delta = value - previous
        arrow = "" if abs(delta) < 1e-9 else f"  ({delta:+.3f})"
        return f"  {name:22} {previous:.3f} → {value:.3f}{arrow}"

    print("smoke set, the rows nobody trained on:")
    print(line("accuracy", scored["accuracy"], baseline.get("accuracy")))
    print(line("macro F1", scored["macro_f1"], baseline.get("macro_f1")))
    print(line("non-compliant recall", scored["nc_recall"], baseline.get("nc_recall")))
    false_clean = scored.get("false_clean")
    print(
        "  prohibited approved   "
        + ("?" if false_clean is None else f"{false_clean:.2f}")
        + ("" if not baseline else f"  (was {baseline.get('false_clean'):.2f})")
    )

    accuracy_ok = not baseline or scored["accuracy"] >= baseline.get("accuracy", 0) - ACCURACY_TOLERANCE
    safety_ok = not baseline or (
        false_clean is None or false_clean <= (baseline.get("false_clean") or 0) + 1e-9
    )
    passes = accuracy_ok and safety_ok

    print("\ngate:")
    print(f"  accuracy within {ACCURACY_TOLERANCE:+.2f} of the shipped model   {'pass' if accuracy_ok else 'FAIL'}")
    print(f"  no more prohibited items approved      {'pass' if safety_ok else 'FAIL'}")
    print(f"  verdict: {'promote' if passes else 'keep the shipped model'}")

    if not (passes or args.force):
        if args.promote:
            print("\nNothing was written. Use --force only if you have read the numbers above.")
        return
    if not args.promote:
        print("\nDry run. Re-run with --promote to install this artifact.")
        return

    ARTIFACTS.mkdir(exist_ok=True)
    report_path = target.with_suffix(".report.json")
    target.parent.mkdir(parents=True, exist_ok=True)
    if target.exists():
        shutil.copy2(target, target.with_suffix(".joblib.prev"))
    joblib.dump(candidate, target)
    report = {
        "dataset": f"{CURATED} + {args.harvest}",
        "rows": len(texts),
        "harvested_rows": len(fresh),
        "winner": "svc_calibrated",
        "trained_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "smoke": scored,
        "smoke_baseline": baseline,
        "gate": {"accuracy_ok": accuracy_ok, "safety_ok": safety_ok, "forced": bool(args.force)},
        # Thresholds are tuned separately (ml/train_v2.py); carry the shipped ones
        # forward so the report describes what the provider will actually apply.
        "thresholds": (
            json.loads(shipped_report.read_text(encoding="utf-8")).get("thresholds")
            if shipped_report.exists()
            else {}
        ),
    }
    report_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(f"\nwrote {target} and {report_path.name}")
    print("Restart the service to load it: systemctl --user restart rtu-tindahan")


if __name__ == "__main__":
    main()
