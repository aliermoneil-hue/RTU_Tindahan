"""Turn moderator decisions into training rows.

Every decided `ScreeningResult` is a labelled example that a person produced for
free: they read the item and pressed confirm or reverse. This command writes
those examples in the same shape as the curated dataset, so `ml/retrain_from_queue.py`
can fold them in and the model learns from the campus instead of from us.

    python manage.py export_training_rows                    # → ml/data/harvested_from_queue.csv
    python manage.py export_training_rows --out /tmp/h.csv   # somewhere else
    python manage.py export_training_rows --min-length 25    # stricter

How a decision becomes a label:

    verdict   decision    label            why
    clean     confirmed   compliant        the machine passed it and a person agreed
    clean     reversed    non_compliant    the machine passed something a person blocked
    rejected  confirmed   non_compliant    the machine rejected it and a person agreed
    rejected  reversed    compliant        the machine rejected something a person released

Held rows are the only ones skipped: `flagged` means "a human must look", and a
moderator confirming a hold says nothing about which class the text belongs to.

Two guards matter more than the mapping:

* **No leakage.** Any text that already appears in the curated dataset or in the
  smoke set is dropped. A retrain that trains on its own test rows reports a
  beautiful number and knows nothing.
* **No duplicates.** The same text decided twice (an appeal, a repost) becomes one
  row, with the most recent decision winning, because that is the decision the
  moderators changed their mind about.
"""

import csv
import re

from django.conf import settings
from django.core.management.base import BaseCommand

from apps.screening.models import ScreeningResult

LABELS = ("compliant", "borderline", "non_compliant")
POSITIVE = "non_compliant"

# verdict + decision → the label a person effectively gave.
MAPPING = {
    ("clean", "confirmed"): "compliant",
    ("clean", "reversed"): "non_compliant",
    ("rejected", "confirmed"): "non_compliant",
    ("rejected", "reversed"): "compliant",
}

FIELDS = ("id", "text", "label", "lang", "source", "notes")


def normalize(text: str) -> str:
    """Compare texts the way the model does: case, spacing and punctuation free."""
    return re.sub(r"[^a-z0-9]+", " ", (text or "").lower()).strip()


class Command(BaseCommand):
    help = "Write moderator decisions as training rows (labelled by people, not by us)."

    def add_arguments(self, parser):
        default = settings.BASE_DIR.parent / "ml" / "data" / "harvested_from_queue.csv"
        parser.add_argument("--out", default=str(default), help="CSV path to write.")
        parser.add_argument(
            "--min-length",
            type=int,
            default=15,
            help="Skip texts shorter than this (a bare item name teaches nothing).",
        )

    def handle(self, *args, **options):
        known = self.already_seen()
        rows, skipped = {}, {"undecided": 0, "held": 0, "short": 0, "leak": 0}

        decided = (
            ScreeningResult.objects.exclude(decision="")
            .select_related("listing", "post", "comment")
            .order_by("created_at")  # oldest first, newest wins on duplicate
        )
        for result in decided:
            key = (result.verdict, result.decision)
            label = MAPPING.get(key)
            if label is None:
                skipped["held" if result.verdict == "flagged" else "undecided"] += 1
                continue
            text = (result.screened_text or "").strip()
            if len(text) < options["min_length"]:
                skipped["short"] += 1
                continue
            fingerprint = normalize(text)
            if fingerprint in known:
                skipped["leak"] += 1
                continue
            rows[fingerprint] = {
                "id": "",  # numbered on write
                "text": " ".join(text.split()),
                "label": label,
                "lang": "tl-en",
                "source": "moderator_decisions",
                "notes": (
                    f"{result.provider or '?'} said {result.verdict}"
                    + (f" ({result.score})" if result.score is not None else "")
                    + f"; {'agreed' if result.decision == 'confirmed' else 'overruled'}"
                    + f" by {getattr(result.decided_by, 'email', '?')}"
                ),
            }

        ordered = [rows[key] for key in rows]
        target = options["out"]
        with open(target, "w", newline="", encoding="utf-8") as handle:
            writer = csv.DictWriter(handle, fieldnames=FIELDS)
            writer.writeheader()
            for index, row in enumerate(ordered, start=1):
                row["id"] = f"LIVE-{index:04d}"
                writer.writerow(row)

        counts = {label: sum(1 for row in ordered if row["label"] == label) for label in LABELS}
        self.stdout.write(
            self.style.SUCCESS(
                f"{len(ordered)} row(s) → {target}  "
                f"({counts['compliant']} compliant, {counts['borderline']} borderline, "
                f"{counts['non_compliant']} non_compliant)"
            )
        )
        self.stdout.write(
            "  skipped: "
            f"{skipped['held']} held (a hold says nothing about the class), "
            f"{skipped['short']} too short, "
            f"{skipped['leak']} already in the curated set or the smoke set"
        )
        if len(ordered) < 30:
            self.stdout.write(
                "\nFewer than 30 rows will not move the model. That is not a reason to\n"
                "skip the retrain — it is a reason to work the queue. Every decision a\n"
                "moderator makes is one more example nobody had to hand-write."
            )

    # ------------------------------------------------------------------ helpers

    def already_seen(self):
        """Texts the model has already trained or been tested on.

        Training on a smoke row would make the only honest number in the project
        meaningless, so the comparison is deliberately blunt: normalised text.
        """
        data = settings.BASE_DIR.parent / "ml" / "data"
        texts = set()
        for name in ("screening_dataset_v2.csv", "smoke_test_v1.csv", "screening_dataset_v1.csv"):
            path = data / name
            if not path.exists():
                continue
            with open(path, newline="", encoding="utf-8-sig") as handle:
                for row in csv.DictReader(handle):
                    if row.get("text"):
                        texts.add(normalize(row["text"]))
        return texts
