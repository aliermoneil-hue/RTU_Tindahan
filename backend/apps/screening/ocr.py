"""Read the text out of a photograph, on this machine, with no model and no network.

Why this module exists: the attack this marketplace actually sees is *text inside
a picture* — a screenshot offering an answer key, a photo of a forged COR, a chat
naming a student, a price list promising a rush deal. Text screening cannot see
any of it, and the moderator is the only control left. Reading the letters off the
photo and handing them to the same provider answers that attack with 14 MB of
software instead of a vision model: measured on this box at 0.14-0.19 s for a
900 px photo, no GPU, ~40 MB resident.

Two rules carried over from the vision path this replaces:

  **It fails closed.** A missing binary, a timeout, a decoder error — each is
  raised to the caller, which turns "we could not read this photo" into a hold,
  never into a pass. A photo nobody looked at is not a photo that was fine.

  **A photo with no text is not evidence either way.** OCR returns whatever
  shapes it finds; noise photographs produce punctuation soup. `looks_like_text`
  throws that away, so a picture of a shoe is a picture of a shoe.

What it will not do, said plainly: it cannot see that the item *is* a vape, a
counterfeit, or a weapon when nothing is written on it. That is the CLIP/probe
step, and until then the moderator's eyes on the photo are that control.

Binary discovery, because the deployment has no root: `SCREENING_OCR_CMD` wins,
then `tesseract` on `PATH`, then the side-loaded copy under `~/opt/tesseract`
(this box has no passwordless sudo, so it was unpacked from .debs). When the
binary lives in a self-contained tree, its sibling `lib/` and `share/tesseract-ocr`
are used for `LD_LIBRARY_PATH` and `TESSDATA_PREFIX`, so nothing has to be
exported into the service environment.
"""

import io
import os
import re
import shutil
import subprocess
from pathlib import Path

from django.conf import settings

# A screenshot does not need 4000 px, and every extra pixel is latency on a
# four-core CPU. 1600 px wide keeps an 11 px font legible.
MAX_WIDTH = 1600
# Below this the picture is too small for OCR to read anything; it is scaled up
# first because phone screenshots of bank/GCash receipts arrive at 300-500 px.
MIN_WIDTH = 800

# Lines of pure punctuation are what OCR returns for texture. Keep a line only
# when it has at least this many letters.
MIN_LETTERS_PER_LINE = 3
# And keep the whole reading only when it carries this much usable text.
MIN_TEXT = 12
# A reading shorter than this is a fold, a ribbon curl or a shadow read as
# letters — decorative typography, not a sign. It is still kept when it names
# something prohibited: those keywords are definite signals whatever their
# shape.
MIN_OCR_TOKENS = 4


def binary() -> str:
    """The tesseract executable, or raise FileNotFoundError."""
    configured = (getattr(settings, "SCREENING_OCR_CMD", "") or "").strip()
    if configured:
        return configured
    found = shutil.which("tesseract")
    if found:
        return found
    side_loaded = Path.home() / "opt" / "tesseract" / "usr" / "bin" / "tesseract"
    if side_loaded.exists():
        return str(side_loaded)
    raise FileNotFoundError(
        "tesseract is not installed. `sudo apt install tesseract-ocr tesseract-ocr-eng`, "
        "or set SCREENING_OCR_CMD."
    )


def _environment(command: str) -> dict:
    """The child environment: the side-loaded tree's libs and language data.

    LD_LIBRARY_PATH cannot be changed for the running gunicorn, but it can be
    set per child, which is what this does — so the same code works with a
    system tesseract and with a self-contained one unpacked into $HOME.
    """
    env = dict(os.environ)
    root = Path(command).resolve().parent.parent
    libs = root / "lib" / "x86_64-linux-gnu"
    data = root / "share" / "tesseract-ocr" / "5" / "tessdata"
    configured_lib = (getattr(settings, "SCREENING_OCR_LIB", "") or "").strip()
    configured_data = (getattr(settings, "SCREENING_OCR_DATA", "") or "").strip()

    if configured_lib:
        env["LD_LIBRARY_PATH"] = configured_lib + (
            ":" + env["LD_LIBRARY_PATH"] if env.get("LD_LIBRARY_PATH") else ""
        )
    elif libs.is_dir():
        env["LD_LIBRARY_PATH"] = str(libs) + (
            ":" + env["LD_LIBRARY_PATH"] if env.get("LD_LIBRARY_PATH") else ""
        )

    if configured_data:
        env["TESSDATA_PREFIX"] = configured_data
    elif data.is_dir():
        env["TESSDATA_PREFIX"] = str(data)

    return env


def _prepared(raw: bytes) -> bytes:
    """Grayscale, sane width, autocontrast — the three things that moved the needle."""
    from PIL import Image, ImageOps

    with Image.open(io.BytesIO(raw)) as probe:
        probe.load()
        # convert('L') composites alpha onto black; a photo exported with
        # transparent letterbox padding would OCR a black frame. Flatten any
        # transparency onto white first — what the member actually sees.
        if probe.mode in ("RGBA", "LA") or (probe.mode == "P" and "transparency" in probe.info):
            rgba = probe.convert("RGBA")
            flat = Image.new("RGB", rgba.size, (255, 255, 255))
            flat.paste(rgba, mask=rgba.split()[-1])
            frame = flat.convert("L")
        else:
            frame = probe.convert("L")
    if frame.width < MIN_WIDTH:
        frame = frame.resize((MIN_WIDTH, int(frame.height * MIN_WIDTH / frame.width)))
    if frame.width > MAX_WIDTH:
        frame = frame.resize((MAX_WIDTH, int(frame.height * MAX_WIDTH / frame.width)))
    frame = ImageOps.autocontrast(frame)
    buffer = io.BytesIO()
    frame.save(buffer, format="PNG")
    return buffer.getvalue()


def _usable(line: str) -> bool:
    letters = sum(ch.isalpha() for ch in line)
    return letters >= MIN_LETTERS_PER_LINE


# Letters that can stand on their own in English/Tagalog. A word with none of
# them is almost always a fold, a stitch line or a shadow read as letters.
_VOWELS = set("aeiouyAEIOUY")


def wordlike(token: str) -> bool:
    """True for a token a person could have printed.

    Cloth, hair and background texture come back as letter runs like "sdfgklj"
    or "wwwhhh". Prices and model numbers ("670", "fx-991") are kept because
    they carry digits, which OCR rarely invents.
    """
    if not token:
        return False
    if any(ch.isdigit() for ch in token):
        return True
    letters = [ch for ch in token if ch.isalpha()]
    if not letters:
        return False
    if len(token) <= 2:
        return True  # "ID", "PE", "M", "XL"
    vowels = sum(1 for ch in letters if ch in _VOWELS)
    if vowels == 0:
        return False
    # One vowel in a long run ("sdfghjklm") is still noise.
    return len(letters) <= 6 or vowels >= 2


def clean_tokens(text: str) -> str:
    """Drop the tokens that are not words, keeping the order of the rest."""
    kept = [token for token in text.split() if wordlike(token)]
    return " ".join(kept)


def looks_like_text(text: str) -> bool:
    """True when OCR found words rather than the shapes of a photograph."""
    cleaned = " ".join(text.split())
    if len(cleaned) < MIN_TEXT:
        return False
    letters = sum(ch.isalpha() for ch in cleaned)
    # Texture photographs come back as punctuation and slashes; real text is
    # mostly letters. Half is a generous line and it still drops the noise.
    return letters >= len(cleaned) * 0.5


def _term_in_text(text: str, term: str) -> bool:
    """Phrase match: single words by whole token, multi-word phrases as written."""
    if " " in term or "-" in term:
        return term in text
    return term in text.split()


def _contains_prohibited(text: str) -> bool:
    """High-confidence OCR keywords: exam answers, vapes, weapons, explicit terms.

    These words are definite signals whatever their shape, so a short reading
    that carries one is still handed to the screener instead of being dropped
    as decorative noise.
    """
    from . import providers

    lowered = text.lower()
    return any(_term_in_text(lowered, term) for term in providers.PROHIBITED_TERMS)


def read_text(raw: bytes) -> str:
    """The words printed in `raw`, or "" when the picture holds none.

    Raises on a broken binary or a timeout: the caller decides that a photo we
    could not read is a hold, which is the same contract the vision path had.
    """
    command = binary()
    timeout = float(getattr(settings, "SCREENING_OCR_TIMEOUT", 5))
    language = (getattr(settings, "SCREENING_OCR_LANG", "eng") or "eng").strip()
    payload = _prepared(raw)

    finished = subprocess.run(
        [
            command,
            "stdin",
            "stdout",
            "-l",
            language,
            # PSM 6: one uniform block of text, which is what a screenshot is.
            "--psm",
            "6",
        ],
        input=payload,
        capture_output=True,
        timeout=timeout,
        env=_environment(command),
    )
    if finished.returncode != 0:
        raise RuntimeError(
            finished.stderr.decode("utf-8", "replace").strip()[:200]
            or f"tesseract exited {finished.returncode}"
        )

    text = finished.stdout.decode("utf-8", "replace")
    lines = [line.strip() for line in text.splitlines() if _usable(line)]
    joined = " ".join(lines)
    # Collapse the runs of spaces OCR leaves between words, then drop the
    # letter-shaped noise a jacket fold or a shadow produces.
    joined = re.sub(r"\s{2,}", " ", joined).strip()
    joined = clean_tokens(joined)
    if not joined:
        return ""
    # A short reading that names nothing prohibited is decorative swirls or an
    # isolated letter run: drop it before it can wake the model up. A
    # prohibited keyword is a definite signal whatever its shape, so a brief
    # reading that carries one is still screened.
    if not _contains_prohibited(joined) and len(joined.split()) < MIN_OCR_TOKENS:
        return ""
    return joined[:1200] if looks_like_text(joined) else ""
