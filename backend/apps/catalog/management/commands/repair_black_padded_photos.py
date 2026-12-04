"""Crop solid-black letterbox bars off stored listing photos.

Before the photo pipeline kept alpha, the Adjust crop exported its letterbox
padding transparent and ``clean_photo``'s ``convert("RGB")`` composited that
alpha onto black — so every adjusted photo carries pure-black side or top
bars baked into its JPEG. The pixels of the actual photo are untouched; the
bars are uniform (0, 0, 0) padding, so cropping them restores the photo
exactly. A real photograph essentially never has a full edge strip of pure
black (sensor noise alone prevents it), so a strict per-column/per-row
maximum is a safe test. Renditions of a repaired file are deleted so the
next request re-encodes from the cropped original.
"""

import io
import os

from django.core.management.base import BaseCommand
from PIL import Image

from apps.catalog.models import ListingPhoto
from apps.catalog.renditions import forget_renditions

# A padding pixel is (0, 0, 0) after the flatten; JPEG ringing keeps the
# strip within a few code values of that. Real photo edges never do.
BAR_MAX = 8
# Padding never covers more than ~40% of a side; anything wider is a photo
# with a genuinely dark edge and must not be touched.
MAX_CROP_FRACTION = 0.4


def _bar_widths(image):
    """How many columns/rows at each edge are uniformly near-black."""
    grayscale = image.convert("L")
    pixels = grayscale.load()
    width, height = grayscale.size
    columns = [max(pixels[x, y] for y in range(height)) for x in range(width)]
    rows = [max(pixels[x, y] for x in range(width)) for y in range(height)]

    def run(values, reverse=False):
        count = 0
        for value in (reversed(values) if reverse else values):
            if value > BAR_MAX:
                break
            count += 1
        return count

    return {
        "left": run(columns),
        "right": run(columns, reverse=True),
        "top": run(rows),
        "bottom": run(rows, reverse=True),
    }


class Command(BaseCommand):
    help = "Crop pure-black letterbox bars baked into stored listing photos."

    def add_arguments(self, parser):
        parser.add_argument(
            "--dry-run", action="store_true", help="Report what would change without saving."
        )
        parser.add_argument(
            "--photo-id", type=int, action="append", help="Repair only these ListingPhoto ids."
        )

    def handle(self, *args, **options):
        dry_run = options["dry_run"]
        only_ids = options["photo_id"] or None
        queryset = ListingPhoto.objects.all().order_by("id")
        if only_ids:
            queryset = queryset.filter(id__in=only_ids)

        repaired = skipped = 0
        for photo in queryset.iterator():
            try:
                with Image.open(photo.image.path) as opened:
                    opened.load()
                    bars = _bar_widths(opened)
                    left, right = bars["left"], bars["right"]
                    top, bottom = bars["top"], bars["bottom"]
                    width, height = opened.size
                    if max(left, right) > MAX_CROP_FRACTION * width or max(
                        top, bottom
                    ) > MAX_CROP_FRACTION * height:
                        self.stdout.write(
                            f"photo {photo.id}: bars too wide to trust "
                            f"(L{left} R{right} T{top} B{bottom} on {width}x{height}) - skipped"
                        )
                        skipped += 1
                        continue
                    box = (left, top, width - right, height - bottom)
                    if box == (0, 0, width, height):
                        continue
                    cropped = opened.crop(box)
                    if cropped.width < 50 or cropped.height < 50:
                        self.stdout.write(f"photo {photo.id}: crop too small - skipped")
                        skipped += 1
                        continue
                    buffer = io.BytesIO()
                    cropped.save(buffer, format="JPEG", quality=90, optimize=True)
                    payload = buffer.getvalue()
                    dimensions = f"{width}x{height} -> {cropped.width}x{cropped.height}"
            except (OSError, ValueError) as error:
                self.stdout.write(f"photo {photo.id}: unreadable ({error}) - skipped")
                skipped += 1
                continue

            if dry_run:
                self.stdout.write(f"photo {photo.id}: would crop {dimensions}")
            else:
                with open(photo.image.path, "wb") as target:
                    target.write(payload)
                forget_renditions(photo.image.name)
                self.stdout.write(f"photo {photo.id}: cropped {dimensions}")
            repaired += 1

        self.stdout.write(
            self.style.SUCCESS(
                f"{'would repair' if dry_run else 'repaired'} {repaired} photo(s), "
                f"skipped {skipped}."
            )
        )
