"""Normalise text before the classifier reads it.

The model is a bag of word and character n-grams. A student who types
"WASSSSAPPPP" or "HALOLOLLOLOLOLOOLO" is writing a greeting, but those tokens are
not in the vocabulary of any corpus, so the model sees noise and answers
"uncertain" — which the confidence floor turns into a hold.

Collapsing a run of three or more identical characters to two keeps the playful
emphasis ("sooo" -> "soo", "WASSSSAPPPP" -> "wassapp") while leaving ordinary
doubles ("book", "sell") alone. Lower-casing happens here too, because the
vectorizers lower-case independently and the normalised form is also what the
explanation prints.

`ml/train_v2.py` imports this function (it puts `backend/` on the path) so
training and inference cannot drift."""

from __future__ import annotations

import re

# Any character repeated three or more times in a row, collapsed to two. The
# pattern runs after lower-casing, so "SSS" and "sss" are the same run.
_STRETCHED = re.compile(r"(.)\1{2,}", re.UNICODE)


def normalize_text(text: str | None) -> str:
    """Lower-case, de-stretch and whitespace-collapse one piece of text."""
    lowered = (text or "").lower()
    collapsed = _STRETCHED.sub(r"\1\1", lowered)
    return " ".join(collapsed.split())
