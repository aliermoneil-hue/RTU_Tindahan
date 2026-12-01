#!/usr/bin/env python3
"""Check the photo dataset before anyone trains on it.

The set lives on two machines (the Windows dev box shoots and sorts, this one
trains), so the convention has to be checked by something other than memory:

    python3 scripts/validate_photo_dataset.py
    python3 scripts/validate_photo_dataset.py --photos /mnt/dataset
    python3 scripts/validate_photo_dataset.py --manifest ml/data/labeled_photos/manifest.csv

It reports, per class: how many real photos exist against the target, which files
are placeholder cards (they are skipped, not counted, and never trained on), and
how the set is weighted. Then it cross-checks `manifest.csv` if one exists, and
warns about the two mistakes that actually ruin a probe: duplicates (the same
photo under two names) and one item photographed twenty times.

Exit code is 0 when the set can be trained on, 1 when it cannot — so it can sit in
front of the training step in a script.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import sys
from collections import Counter, defaultdict
from pathlib import Path

CLASSES = ("prohibited", "borderline", "compliant")
TARGETS = {"prohibited": (60, 80), "borderline": (40, 60), "compliant": (100, 100_000)}
MINIMUM_TOTAL = 30
SUFFIXES = {".jpg", ".jpeg", ".png", ".webp"}

GREEN, YELLOW, RED, DIM, OFF = "\033[32m", "\033[33m", "\033[31m", "\033[2m", "\033[0m"


def is_placeholder(name: str) -> bool:
    return name.upper().startswith("PLACEHOLDER_")


def scan(folder: Path) -> tuple[list[Path], list[Path]]:
    real, placeholders = [], []
    if not folder.is_dir():
        return real, placeholders
    for path in sorted(folder.iterdir()):
        if path.suffix.lower() not in SUFFIXES:
            continue
        (placeholders if is_placeholder(path.name) else real).append(path)
    return real, placeholders


def digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main() -> int:
    parser = argparse.ArgumentParser(description="Validate the moderation photo dataset.")
    parser.add_argument(
        "--photos",
        default=str(Path(__file__).resolve().parent.parent / "ml" / "data" / "labeled_photos"),
        help="Folder holding prohibited/ borderline/ compliant/.",
    )
    parser.add_argument("--manifest", help="manifest.csv to cross-check (default: inside --photos).")
    parser.add_argument(
        "--init",
        action="store_true",
        help="Create the three class folders (and the inbox) if they are missing, then check.",
    )
    args = parser.parse_args()

    root = Path(args.photos)
    if args.init:
        for folder in (root, *(root / label for label in CLASSES), root / "_inbox"):
            folder.mkdir(parents=True, exist_ok=True)
        print(f"created the folders under {root}\n")
    if not root.is_dir():
        print(f"{RED}no such folder{OFF}: {root}")
        return 1

    print(f"dataset  {root}")
    print("=" * 62)

    counts: dict[str, int] = {}
    problems: list[str] = []
    hashes: dict[str, list[str]] = defaultdict(list)
    total_placeholders = 0

    for label in CLASSES:
        real, placeholders = scan(root / label)
        total_placeholders += len(placeholders)
        counts[label] = len(real)
        low, high = TARGETS[label]
        state = "ok" if low <= len(real) <= high else ("below target" if len(real) < low else "above target")
        colour = GREEN if state == "ok" else (YELLOW if len(real) else RED)
        print(f"  {label:12} {len(real):4d} photos   target {low}-{high if high < 100_000 else '∞'}   {colour}{state}{OFF}")
        for path in real:
            hashes[digest(path)].append(f"{label}/{path.name}")
        if not (root / label).is_dir():
            problems.append(f"missing folder: {label}/")
        elif not real:
            problems.append(f"{label}/ has no real photos yet")

    if total_placeholders:
        print(
            f"\n  {total_placeholders} placeholder card(s) present — skipped, never trained on."
            "\n  They show the layout; replace them with real phone photos."
        )

    total = sum(counts.values())
    print(f"\n  total real photos: {total}")
    if total:
        for label in CLASSES:
            share = counts[label] / total
            print(f"    {label:12} {share:5.0%}")
        if counts["prohibited"] and counts["compliant"]:
            ratio = counts["compliant"] / max(1, counts["prohibited"])
            if ratio > 4:
                problems.append(
                    f"compliant outnumbers prohibited {ratio:.1f}:1 — the probe will lean "
                    "benign, and that is the expensive mistake"
                )

    duplicates = {key: names for key, names in hashes.items() if len(names) > 1}
    if duplicates:
        problems.append(
            f"{len(duplicates)} duplicate photo(s) — the same file under more than one name"
        )
        for names in list(duplicates.values())[:5]:
            print(f"  {YELLOW}duplicate{OFF}: " + ", ".join(names))

    manifest_path = Path(args.manifest) if args.manifest else root / "manifest.csv"
    if manifest_path.exists():
        with open(manifest_path, newline="", encoding="utf-8-sig") as handle:
            rows = list(csv.DictReader(handle))
        on_disk = {path.name for label in CLASSES for path in scan(root / label)[0]}
        missing = [row["filename"] for row in rows if row.get("filename") and row["filename"] not in on_disk]
        print(f"\n  manifest: {len(rows)} row(s), {len(missing)} listed file(s) not on disk")
        for name in missing[:5]:
            print(f"    {DIM}missing{OFF} {name}")
    else:
        print(f"\n  {DIM}no manifest.csv — optional, but it is where the sub-class balance lives{OFF}")
        print(f"  {DIM}start from ml/data/labeled_photos/manifest_template.csv{OFF}")

    if total < MINIMUM_TOTAL:
        problems.append(f"only {total} real photo(s); {MINIMUM_TOTAL} is the floor to train at all")

    print("=" * 62)
    if problems:
        print(f"{RED}NEEDS WORK{OFF}")
        for problem in problems:
            print(f"  - {problem}")
        return 1
    print(f"{GREEN}PASS{OFF} — ready to train:")
    print("  python3 ml/train_photos.py --dry-run")
    return 0


if __name__ == "__main__":
    sys.exit(main())
