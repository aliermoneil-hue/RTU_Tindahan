"""What a stored photo is allowed to be (SE-04 and SE-06, by another route).

Two things are true of any photo a member uploads, and neither is caught by
checking the extension:

* a phone photo carries EXIF, and EXIF carries the coordinates where it was
  taken. Publishing that with a listing tells a stranger where the seller
  sleeps.
* a file can be a valid JPEG *and* a valid HTML document — a "polyglot" — which
  a browser served from our own origin may execute if it sniffs the type.

Decoding the pixels and writing a fresh JPEG throws both away. What is stored is
what the camera saw, and nothing else the file was carrying.
"""

import io
import uuid

from django.core.files.base import ContentFile


def _has_alpha(probe) -> bool:
    """Does this decoded image actually carry transparency?"""
    if probe.mode in ("RGBA", "LA", "PA"):
        return True
    return probe.mode == "P" and "transparency" in probe.info


def clean_photo(image) -> ContentFile:
    """Re-encode an uploaded photo with no metadata.

    Opaque photos stay JPEG. Sources that carry transparency — a cropped
    export whose letterbox padding the client left transparent, or a PNG
    with an alpha channel — are stored as WebP so the alpha survives:
    ``convert("RGB")`` composites alpha onto BLACK, which is how adjusted
    listing photos got their solid black side bars baked in. The frames
    behind product photos are theme-aware (white in light mode, black in
    dark), so transparent padding must reach the browser.
    """
    from PIL import Image

    image.seek(0)
    with Image.open(image) as probe:
        probe.load()
        if _has_alpha(probe):
            frame = probe.convert("RGBA")
        else:
            frame = probe.convert("RGB")
    buffer = io.BytesIO()
    if frame.mode == "RGBA":
        frame.save(buffer, format="WEBP", quality=88, method=4)
        name = f"{uuid.uuid4().hex}.webp"
    else:
        frame.save(buffer, format="JPEG", quality=88, optimize=True)
        name = f"{uuid.uuid4().hex}.jpg"
    image.seek(0)
    return ContentFile(buffer.getvalue(), name=name)
