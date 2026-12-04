"""Small copies of a photograph, made on first request and kept on disk.

Why this exists: the marketplace grid was downloading the originals. Fourteen
listings on the landing page came to **2.9 MB** of JPEG — 206 KB on average, the
worst 510 KB, every one of them 1050x1400 or larger — to fill cards about 340 px
wide. On the campus mobile network measured for PF-01 that is the difference
between a grid that appears and a grid that arrives in pieces, and the bundle work
that took the page from 553 KB to 341 KB was optimising the smaller half of the
load.

The rule is deliberately narrow:

* only four widths exist (`ALLOWED_WIDTHS`). An arbitrary `?w=` is a CPU
  amplifier: any anonymous visitor could ask for 12 different sizes of every photo
  and fill the disk. Anything not on the list is ignored and the original is
  served, which is what the page did before.
* a width at or above the original's is not a rendition — the original is served,
  because upscaling a photograph to save bytes is not a thing that works.
* the derivative is written next to the original under `MEDIA_ROOT/.renditions/`,
  keyed by width, so a second request is a file send. The directory is not
  servable: `serve_media` refuses any path with a dot-segment (see the guard
  there), which is also why nothing can link straight at a rendition of a photo
  the caller may not see.
* which photo may be rendered is decided **before** this module is called, by the
  same code that decides who may fetch the original. A rendition is a smaller
  copy of one file, not a way around the gate.
"""

from __future__ import annotations

import os
import tempfile
from pathlib import Path

from django.conf import settings

# 512 is not decoration: a two-up grid on a 390 px phone is ~169 CSS px per
# card, so a 3x screen needs ~507 device pixels — and with only 384 and 768 on
# offer the browser rounds up to 768 and pays 4x the bytes of 384.
ALLOWED_WIDTHS = (192, 384, 512, 768, 1280)

# Renditions are WebP: a 1050x1400 JPEG becomes a 384 px one at roughly 25 KB,
# and every browser that can run this app reads WebP.
RENDITION_SUFFIX = ".webp"
RENDITION_QUALITY = 80
RENDITION_DIR = ".renditions"

# A photograph the app itself accepted is at most 5 MB (it is re-encoded at upload
# anyway); anything far larger is not something to spend CPU on behind a request.
MAX_SOURCE_BYTES = 25 * 1024 * 1024

SOURCE_SUFFIXES = {".jpg", ".jpeg", ".png", ".webp"}


def parse_width(raw: str | None) -> int | None:
    """The requested width, or None when it is absent or not one we make."""
    if not raw:
        return None
    try:
        width = int(str(raw).strip())
    except (TypeError, ValueError):
        return None
    return width if width in ALLOWED_WIDTHS else None


def rendition_path(target: Path, width: int) -> Path:
    """Where the rendition of `target` at `width` lives, inside MEDIA_ROOT."""
    root = Path(settings.MEDIA_ROOT).resolve()
    try:
        relative = Path(target).resolve().relative_to(root)
    except ValueError:
        # Somewhere outside MEDIA_ROOT: no renditions there, ever.
        return Path(os.devnull)
    return (root / RENDITION_DIR / f"w{width}" / relative).with_suffix(RENDITION_SUFFIX)


def ensure_rendition(target: Path, width: int) -> Path | None:
    """Make (or find) a `width`-pixel copy of `target`.

    Returns the path to serve, or None when the original should be served
    instead — which is the answer for a non-image, a source that is already
    narrow enough, an unreadable file, or any failure at all. Never raises: a
    broken image must still serve its original rather than a 500.
    """
    target = Path(target)
    if target.suffix.lower() not in SOURCE_SUFFIXES:
        return None
    try:
        if not target.is_file() or target.stat().st_size > MAX_SOURCE_BYTES:
            return None
    except OSError:
        return None

    destination = rendition_path(target, width)
    try:
        if destination.is_file() and destination.stat().st_mtime >= target.stat().st_mtime:
            return destination
    except OSError:
        return None

    try:
        from PIL import Image, ImageOps
    except ImportError:  # pragma: no cover - Pillow is a hard dependency here
        return None

    try:
        with Image.open(target) as opened:
            image = ImageOps.exif_transpose(opened)
            # A width at or above the original's does not mean "give me the
            # original": most uploads are capped at 1100 px wide, so asking 1280
            # used to hand back a 510 KB JPEG. Re-encoding at the original's own
            # dimensions is strictly smaller and never upscales.
            if image.width <= width:
                width = image.width
            if image.mode in ("RGBA", "LA") or (
                image.mode == "P" and "transparency" in image.info
            ):
                # A source that carries transparency keeps it: the frame
                # behind a product photo is theme-aware (white in light
                # mode, black in dark), and WebP stores alpha natively, so
                # flattening here would repaint the padding one fixed color.
                if image.mode != "RGBA":
                    image = image.convert("RGBA")
            elif image.mode not in ("RGB", "L"):
                # Palette/other modes without real alpha: a flattened
                # duplicate is smaller and avoids a palette WebP that some
                # decoders handle badly.
                background = Image.new("RGB", image.size, (255, 255, 255))
                converted = image.convert("RGBA")
                background.paste(converted, mask=converted.split()[-1])
                image = background
            image.thumbnail((width, width * 4), Image.Resampling.LANCZOS)
            destination.parent.mkdir(parents=True, exist_ok=True)
            handle, temporary = tempfile.mkstemp(
                dir=str(destination.parent), prefix=".tmp-", suffix=RENDITION_SUFFIX
            )
            os.close(handle)
            try:
                image.save(temporary, "WEBP", quality=RENDITION_QUALITY, method=4)
                # Atomic: a half-written file must never be served, and two
                # requests racing for the same rendition must both end up serving
                # a complete one.
                os.replace(temporary, destination)
            except Exception:
                try:
                    os.unlink(temporary)
                except OSError:
                    pass
                raise
    except Exception:  # noqa: BLE001 - a bad image is a fallback, not a 500
        return None

    return destination if destination.is_file() else None


def forget_renditions(image_path: str) -> int:
    """Delete every rendition of one original. Returns how many were removed."""
    root = Path(settings.MEDIA_ROOT).resolve()
    removed = 0
    for width in ALLOWED_WIDTHS:
        candidate = renditions_root() / f"w{width}" / Path(image_path)
        candidate = candidate.with_suffix(RENDITION_SUFFIX)
        if root not in candidate.resolve().parents:
            continue
        try:
            candidate.unlink()
            removed += 1
        except OSError:
            continue
    return removed


def renditions_root() -> Path:
    return Path(settings.MEDIA_ROOT).resolve() / RENDITION_DIR
