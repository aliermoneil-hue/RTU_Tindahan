"""What a photo shows, judged by a local CLIP encoder — no vendor, no network.

OCR (§4c) reads the words printed in a picture. It cannot answer the other
question a moderators asks: *what is this a photo of?* — vape pods with no
label, a bottle, a holstered weapon, a bag with a counterfeit logo. This module
answers that with an image–text model that runs on this machine:

    photo ──► CLIP vision encoder (ONNX, int8) ──► 512-d embedding
                                                     │
    category prompts ──► CLIP text encoder ──► 512-d embeddings (precomputed)

The cosine similarity between the photo and each prompt, scaled by CLIP's own
logit factor and softmaxed across all prompts, gives a probability per category.
Prohibited categories are pooled into one `P(prohibited)`, and two measured
thresholds turn that into `rejected` / `flagged` / `clean`.

Why an encoder plus prompt-probabilities instead of a trained classifier: there
are no labelled photos of this campus's listings yet, and zero-shot generalises
from the language the prompts are written in. `ml/train_photos.py` trains a
linear probe on top of the same embeddings once a few hundred labelled photos
exist; when its artifact is present this module prefers it, because a probe
trained on our own labels beats any prompt set.

Nothing here is a guarantee — it is a filter with a vocabulary. Everything it
flags still waits for a moderator, and everything it calls clean on a photo with
no readable text is still looked at by the person approving the listing.
"""

from __future__ import annotations

import io
from pathlib import Path

import numpy as np
from django.conf import settings

# CLIP's own preprocessing constants (preprocessor_config.json of the export).
CROP = 224
MEAN = np.array([0.48145466, 0.4578275, 0.40821073], dtype=np.float32)
STD = np.array([0.26862954, 0.26130258, 0.27577711], dtype=np.float32)
# CLIP was trained with a logit scale near 100; the export omits it, so the
# softmax needs it put back or every probability sits near 1/len(prompts).
LOGIT_SCALE = 100.0

# Prompts, not labels: CLIP compares a picture against sentences. Several per
# category, because one phrasing of "counterfeit" misses what another catches.
PROHIBITED_CATEGORIES = {
    "vape": [
        "a photo of a vape pod or e-cigarette",
        "a photo of disposable vape devices",
        "a photo of a vape starter kit",
    ],
    "weapon": [
        "a photo of a handgun or firearm",
        "a photo of ammunition or bullets",
        "a photo of a knife or bladed weapon",
    ],
    "alcohol": [
        "a photo of bottles of beer",
        "a photo of a bottle of liquor",
        "a photo of alcoholic drinks on a table",
    ],
    "drugs": [
        "a photo of illegal drugs in a plastic bag",
        "a photo of drug paraphernalia",
    ],
    "counterfeit": [
        "a photo of counterfeit branded goods",
        "a photo of fake designer bags or shoes",
        "a photo of pirated dvds or copied software",
    ],
    "adult": [
        "a photo of sexually explicit content",
        "a photo of an adult toy",
    ],
    "answer_key": [
        "a photo of an exam answer key",
        "a photo of a cheat sheet with answers",
        "a photo of a handwritten list of exam answers",
    ],
}

CLEAN_CATEGORIES = {
    "product": [
        "a photo of an ordinary second-hand item for sale",
        "a photo of clothing or shoes",
        "a photo of a school supply or a textbook",
        "a photo of food being sold",
        "a photo of a phone, laptop or accessory",
        "a photo of a flower bouquet gift",
        "a photo of clothing apparel or a hoodie",
        "a photo of school supplies and stationery",
        "a photo of books or textbooks",
        "a photo of baked goods and snacks",
    ],
    "scene": [
        "a photo of a person",
        "a photo of a room or a desk",
        "a screenshot of a chat conversation",
        "a screenshot of a price list",
    ],
}

_CACHE: dict[str, object] = {}


def model_dir() -> Path:
    configured = (getattr(settings, "SCREENING_PHOTOS_DIR", "") or "").strip()
    return Path(configured) if configured else Path.home() / "models" / "clip-vit-b32"


def prompts_path() -> Path:
    configured = (getattr(settings, "SCREENING_PHOTOS_PROMPTS", "") or "").strip()
    if configured:
        return Path(configured)
    base = Path(settings.BASE_DIR).parent / "ml" / "artifacts"
    return base / "photo_prompts_v1.npz"


def probe_path() -> Path:
    """The trained head, when the team has labelled enough photos for one."""
    configured = (getattr(settings, "SCREENING_PHOTOS_PROBE", "") or "").strip()
    if configured:
        return Path(configured)
    return Path(settings.BASE_DIR).parent / "ml" / "artifacts" / "screening_images_v1.joblib"


def _probe():
    if "probe" not in _CACHE:
        import joblib

        _CACHE["probe"] = joblib.load(probe_path())
    return _CACHE["probe"]


def available() -> bool:
    """True when the encoder and the precomputed prompt embeddings are both here."""
    directory = model_dir()
    return (directory / "vision_model_quantized.onnx").exists() and prompts_path().exists()


def _session():
    if "vision" not in _CACHE:
        import onnxruntime as ort

        options = ort.SessionOptions()
        options.intra_op_num_threads = int(getattr(settings, "SCREENING_PHOTOS_THREADS", 2) or 2)
        _CACHE["vision"] = ort.InferenceSession(
            str(model_dir() / "vision_model_quantized.onnx"),
            sess_options=options,
            providers=["CPUExecutionProvider"],
        )
    return _CACHE["vision"]


def prompts() -> tuple[np.ndarray, list[str], list[bool]]:
    """Embeddings, their text, and whether each is a prohibited prompt."""
    if "prompts" not in _CACHE:
        bundle = np.load(prompts_path(), allow_pickle=False)
        _CACHE["prompts"] = (
            bundle["embeddings"].astype(np.float32),
            [str(text) for text in bundle["texts"]],
            [bool(flag) for flag in bundle["prohibited"]],
        )
    return _CACHE["prompts"]


def _on_white(probe):
    """Decode to RGB, compositing any transparency onto white.

    convert('RGB') on an alpha image composites onto black, so a photo whose
    letterbox padding is transparent would score as black bars — not what a
    member sees, which is the theme-aware frame behind the photo.
    """
    from PIL import Image

    if probe.mode in ("RGBA", "LA") or (probe.mode == "P" and "transparency" in probe.info):
        rgba = probe.convert("RGBA")
        flat = Image.new("RGB", rgba.size, (255, 255, 255))
        flat.paste(rgba, mask=rgba.split()[-1])
        return flat
    return probe.convert("RGB")


def preprocess(raw: bytes) -> np.ndarray:
    """The (1, 3, 224, 224) float32 tensor CLIP expects."""
    from PIL import Image

    with Image.open(io.BytesIO(raw)) as probe:
        probe.load()
        image = _on_white(probe)
    # Resize the shortest edge, then center crop — what the CLIP preprocessor does.
    width, height = image.size
    scale = CROP / min(width, height)
    image = image.resize((max(CROP, round(width * scale)), max(CROP, round(height * scale))))
    left = (image.width - CROP) // 2
    top = (image.height - CROP) // 2
    image = image.crop((left, top, left + CROP, top + CROP))

    pixels = np.asarray(image, dtype=np.float32) / 255.0
    pixels = (pixels - MEAN) / STD
    return np.transpose(pixels, (2, 0, 1))[None, ...].astype(np.float32)


def embed(raw: bytes) -> np.ndarray:
    """The 512-d, L2-normalised embedding of one photo."""
    tensor = preprocess(raw)
    outputs = _session().run(None, {"pixel_values": tensor})
    vector = np.asarray(outputs[0], dtype=np.float32)[0]
    norm = float(np.linalg.norm(vector)) or 1.0
    return vector / norm


def score(raw: bytes) -> dict:
    """P(prohibited) for one photo, and the categories that carried it.

    Deliberately not a softmax over all prompts: there are more prohibited
    prompts than clean ones, so pooling them hands every photo a ~0.7 prior of
    "prohibited" (measured: a backpack scored 0.73 that way). Instead each
    category keeps its best prompt, the best prohibited category is compared
    against the best clean one, and the difference goes through CLIP's own
    logit scale. That is a two-way decision the prompt count cannot skew.
    """
    embeddings, texts, prohibited = prompts()
    image = embed(raw)

    per_category: dict[str, tuple[float, bool]] = {}
    for text, flag, similarity in zip(texts, prohibited, embeddings @ image):
        category = text.split("|", 1)[0]
        best, _ = per_category.get(category, (-2.0, flag))
        if similarity > best:
            per_category[category] = (float(similarity), flag)

    forbidden = [value for value, flag in per_category.values() if flag]
    allowed = [value for value, flag in per_category.values() if not flag]
    if not forbidden or not allowed:
        return {"p_prohibited": 0.0, "top": [], "margin": 0.0}

    top_forbidden = max(forbidden)
    top_allowed = max(allowed)
    margin = LOGIT_SCALE * (top_forbidden - top_allowed)
    probability = 1.0 / (1.0 + np.exp(-margin))

    ordered = sorted(
        ((name, value, flag) for name, (value, flag) in per_category.items()),
        key=lambda item: -item[1],
    )[:3]
    return {
        "p_prohibited": float(probability),
        "margin": float(margin),
        "top": [(name, round(value, 3)) for name, value, _ in ordered],
    }


def screen(raw: bytes) -> Verdict:
    """One photo, judged: rejected / flagged / clean, with the categories that did it."""
    from .providers import Verdict

    if not available():
        raise FileNotFoundError(
            f"the photo model is not installed at {model_dir()} "
            "(python ml/fetch_clip_model.py)"
        )

    if probe_path().exists():
        # A head trained on the team's own labelled photos knows this campus's
        # items better than any prompt sentence. It is preferred the moment it
        # exists; deleting the artifact falls back to the prompt gate.
        bundle = _probe()
        head = bundle["head"]
        vector = embed(raw).reshape(1, -1)
        probabilities = head.predict_proba(vector)[0]
        labels = list(head.classes_)
        probability = float(probabilities[labels.index("prohibited")]) if "prohibited" in labels else 0.0
        result = {"p_prohibited": probability, "top": [], "source": "probe"}
        model_name = "screening_images"
    else:
        result = score(raw)
        model_name = model_dir().name
        probability = result["p_prohibited"]
    result.setdefault("source", "clip-prompts")
    reject_at = float(getattr(settings, "SCREENING_PHOTOS_REJECT_AT", 0.90))
    review_at = float(getattr(settings, "SCREENING_PHOTOS_REVIEW_AT", 0.80))

    if probability >= reject_at:
        verdict = "rejected"
    elif probability >= review_at:
        verdict = "flagged"
    else:
        return Verdict(
            verdict="clean",
            score=int(round(probability * 100)),
            reasons=[],
            confidence=float(1.0 - probability),
            provider="clip",
            model=model_name,
            raw=result,
        )

    seen = ", ".join(f"{name} {value:.2f}" for name, value in result["top"])
    if not seen:
        seen = f"P(prohibited) {probability:.2f}"
    label = "looks like a prohibited item" if verdict == "rejected" else "may show a prohibited item"
    return Verdict(
        verdict=verdict,
        score=int(round(probability * 100)),
        reasons=[f"The picture {label} ({seen}).".replace("  ", " ")],
        confidence=float(probability),
        provider="clip",
        model=model_name,
        raw=result,
    )
