"""Put the queue's photos in a folder, sorted by what the machine guessed.

Labelling 200 photos should be sorting, not typing. This command copies every
photo the site has seen into a staging folder, one subfolder per *current guess*
(the screening verdict), with a manifest that carries the listing's words and the
model's reasons. Moving a file from `_inbox/clean/` to
`ml/data/labeled_photos/compliant/` is the whole labelling job; anything the
machine got wrong is already separated out by the guess being wrong.

    python manage.py export_photo_labels                    # default folders
    python manage.py export_photo_labels --dest /tmp/photos # somewhere else
    python manage.py export_photo_labels --only-rejected    # just the hard cases

Then:

    ml/data/labeled_photos/compliant/      → what you keep
    ml/data/labeled_photos/borderline/     → what you keep
    ml/data/labeled_photos/prohibited/     → what you keep
    backend/.venv/bin/python ml/train_photos.py

Duplicates are dropped by content hash: the stress dataset repeats the same
photograph across many listings, and a probe trained on 40 copies of one image
learns nothing. Files are named `<listing-id>-<slug>-<sha6>.<ext>` so two photos
of the same listing stay distinct and a re-export does not collide.
"""

import hashlib
import json
from pathlib import Path

from django.conf import settings
from django.core.management.base import BaseCommand

from apps.catalog.models import Listing

# verdict → the folder the photo is staged in, and the label it becomes if the
# moderator agrees. "clean" and "flagged" are the two a moderator confirms most
# often, so they are the useful negatives.
STAGE = {
    "clean": "clean",
    "flagged": "flagged",
    "rejected": "prohibited",
}


class Command(BaseCommand):
    help = "Export listing photos into staged folders for labelling."

    def add_arguments(self, parser):
        parser.add_argument(
            "--dest",
            default=str(Path(settings.BASE_DIR).parent / "ml" / "data" / "labeled_photos" / "_inbox"),
            help="Where to write the staged folders.",
        )
        parser.add_argument("--limit", type=int, default=0, help="Stop after this many photos.")
        parser.add_argument(
            "--only-rejected",
            action="store_true",
            help="Export only photos of listings the screening rejected (the hard cases).",
        )

    def handle(self, *args, **options):
        dest = Path(options["dest"])
        dest.mkdir(parents=True, exist_ok=True)

        listings = (
            Listing.objects.select_related("category")
            .prefetch_related("photos", "screening_results")
            .order_by("-created_at")
        )
        if options["only_rejected"]:
            listings = listings.filter(screening_results__verdict="rejected").distinct()

        seen: set[str] = set()
        manifest = []
        written = 0
        skipped_dupe = 0
        skipped_missing = 0

        for listing in listings:
            result = listing.screening_results.order_by("-id").first()
            guess = result.verdict if result else "unlabelled"
            stage = STAGE.get(guess, "unlabelled")
            folder = dest / stage
            for photo in listing.photos.all().order_by("sort_order", "id"):
                if options["limit"] and written >= options["limit"]:
                    break
                try:
                    photo.image.open("rb")
                    raw = photo.image.read()
                except Exception:  # noqa: BLE001 - a missing file is not an export failure
                    skipped_missing += 1
                    continue
                finally:
                    try:
                        photo.image.close()
                    except Exception:  # noqa: BLE001
                        pass

                digest = hashlib.sha256(raw).hexdigest()
                if digest in seen:
                    skipped_dupe += 1
                    continue
                seen.add(digest)

                folder.mkdir(parents=True, exist_ok=True)
                suffix = Path(photo.image.name).suffix or ".jpg"
                name = f"{listing.id}-{listing.slug[:40]}-{digest[:6]}{suffix}"
                (folder / name).write_bytes(raw)
                written += 1
                manifest.append(
                    {
                        "file": f"{stage}/{name}",
                        "guess": guess,
                        "verdict_score": result.score if result else None,
                        "provider": result.provider if result else "",
                        "reasons": (result.reasons if result else []) or [],
                        "title": listing.title,
                        "description": listing.description[:300],
                        "moderation_status": listing.moderation_status,
                        "duplicate_of_sha": digest[:12],
                    }
                )

        (dest / "manifest.json").write_text(
            json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8"
        )

        self.stdout.write(
            self.style.SUCCESS(
                f"exported {written} photo(s) into {dest} "
                f"(skipped {skipped_dupe} duplicate, {skipped_missing} unreadable)"
            )
        )
        for stage in sorted({row["file"].split("/", 1)[0] for row in manifest}):
            count = sum(1 for row in manifest if row["file"].startswith(stage + "/"))
            self.stdout.write(f"  {stage:12} {count}")
        self.stdout.write(
            "\nSort them by moving files into "
            f"{Path(settings.BASE_DIR).parent}/ml/data/labeled_photos/{{compliant,borderline,prohibited}}/, "
            "then run: backend/.venv/bin/python ml/train_photos.py"
        )
        if not manifest:
            self.stdout.write(
                "\nNo photos yet. Post a few listings with photographs, or run "
                "`manage.py seed_screening_demo` first — it attaches two."
            )
