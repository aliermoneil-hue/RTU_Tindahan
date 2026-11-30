"""How often the screening agrees with the moderators who read the same queue.

This is AI-15's number, computed from the rows the system already writes: every
`ScreeningResult` stores both the machine's answer (`verdict`) and the human's
(`decision`, `decided_by`). Comparing them is the only accuracy claim that comes
from this campus rather than from a dataset someone wrote.

    python manage.py screening_accuracy
    python manage.py screening_accuracy --csv /tmp/screening_accuracy.csv
    python manage.py screening_accuracy --since 2026-11-01

What "agree" means here, stated plainly: the model said clean and the moderator
approved, or the model said rejected and the moderator rejected. Everything else
is a disagreement, and the command prints each one with the words that produced
it — a disagreement you can read is worth more than a percentage.
"""

import csv
from collections import Counter, defaultdict

from django.core.management.base import BaseCommand
from django.utils.dateparse import parse_date

from apps.screening.models import ScreeningResult

# The moderator's answer, in the audit row's own vocabulary: `confirmed` means
# they agreed with the machine's verdict, `reversed` means they overruled it.
AGREED = ScreeningResult.Decision.CONFIRMED
OVERRULED = ScreeningResult.Decision.REVERSED


class Command(BaseCommand):
    help = "Compare the screening verdict with the moderator's decision (AI-15)."

    def add_arguments(self, parser):
        parser.add_argument("--csv", help="Write the rows to this CSV path.")
        parser.add_argument("--since", help="Only rows created on/after this date (YYYY-MM-DD).")
        parser.add_argument(
            "--provider",
            help="Only rows from one provider (local, clip, stub, …).",
        )

    def handle(self, *args, **options):
        rows = (
            ScreeningResult.objects.exclude(decision="")
            .select_related("listing", "post", "comment")
            .order_by("-created_at")
        )
        if options["since"]:
            since = parse_date(options["since"])
            if since is None:
                raise SystemExit("--since expects YYYY-MM-DD")
            rows = rows.filter(created_at__date__gte=since)
        if options["provider"]:
            rows = rows.filter(provider__startswith=options["provider"])

        rows = list(rows)
        if not rows:
            self.stdout.write(
                "No screened item has a moderator decision yet, so there is nothing to\n"
                "compare. Work the moderation queue, then run this again — the number\n"
                "only exists once a person has answered the same question."
            )
            return

        per_provider = defaultdict(lambda: Counter())
        disagreements = []

        for row in rows:
            agreed = row.decision == AGREED
            bucket = per_provider[row.provider or "?"]
            bucket["rows"] += 1
            bucket["agree"] += int(agreed)
            bucket[row.verdict] += 1
            if agreed:
                bucket[row.verdict + "_agreed"] += 1
            else:
                disagreements.append(row)

        total = len(rows)
        agreed_total = sum(bucket["agree"] for bucket in per_provider.values())
        self.stdout.write(
            f"{total} decided screening row(s); {agreed_total} confirmed by a moderator "
            f"({agreed_total / total:.1%})\n"
        )

        self.stdout.write(
            f"{'provider':18} {'rows':>5} {'agree':>6} {'clean':>6} {'held':>5} {'rejected':>9}"
        )
        for provider, bucket in sorted(per_provider.items(), key=lambda item: -item[1]["rows"]):
            self.stdout.write(
                f"{provider:18} {bucket['rows']:5d} {bucket['agree'] / bucket['rows']:6.0%} "
                f"{bucket['clean']:6d} {bucket['flagged']:5d} {bucket['rejected']:9d}"
            )

        rejected_rows = [row for row in rows if row.verdict == "rejected"]
        clean_rows = [row for row in rows if row.verdict == "clean"]
        flagged_rows = [row for row in rows if row.verdict == "flagged"]

        if rejected_rows:
            kept = sum(1 for row in rejected_rows if row.decision == AGREED)
            self.stdout.write(
                f"\nautomatic rejections a moderator confirmed: {kept}/{len(rejected_rows)} "
                f"({kept / len(rejected_rows):.0%}) — the rest they overruled"
            )
        if clean_rows:
            passed = sum(1 for row in clean_rows if row.decision == AGREED)
            self.stdout.write(
                f"clean verdicts a moderator confirmed: {passed}/{len(clean_rows)} "
                f"({passed / len(clean_rows):.0%}) — the rest they blocked"
            )
        if flagged_rows:
            released = sum(1 for row in flagged_rows if row.decision == OVERRULED)
            self.stdout.write(
                f"held items a moderator released instead: {released}/{len(flagged_rows)}"
            )
        self.stdout.write(
            "\nWhat this is: the machine's answer against a person's answer on the same\n"
            "rows. What it is not: an accuracy figure for items nobody has read yet."
        )

        if disagreements:
            self.stdout.write(f"\nwhere they disagreed ({len(disagreements)}), newest first:")
            for row in disagreements[:20]:
                text = (row.screened_text or "").split("\n")[0][:70]
                reasons = "; ".join((row.reasons or [])[:1])[:80]
                self.stdout.write(
                    f"  #{row.id} {row.provider:12} {row.verdict:8} -> {row.decision:8} "
                    f"| {text!r}"
                )
                if reasons:
                    self.stdout.write(f"      {reasons}")

        if options["csv"]:
            with open(options["csv"], "w", newline="", encoding="utf-8") as handle:
                writer = csv.writer(handle)
                writer.writerow(
                    ["id", "created", "provider", "verdict", "confidence", "decision",
                     "decided_by", "screened_text"]
                )
                for row in rows:
                    writer.writerow(
                        [
                            row.id,
                            row.created_at.isoformat(),
                            row.provider,
                            row.verdict,
                            row.confidence,
                            row.decision,
                            getattr(row.decided_by, "email", ""),
                            (row.screened_text or "").replace("\n", " "),
                        ]
                    )
            self.stdout.write(f"\nwrote {options['csv']}")
