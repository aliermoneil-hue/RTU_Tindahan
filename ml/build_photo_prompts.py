"""Precompute the CLIP text embeddings for the photo categories.

The photo gate compares one picture against a fixed set of sentences ("a photo
of a vape pod", "a photo of counterfeit branded goods"). The sentences never
change between requests, so their embeddings are computed once, here, and shipped
as a 30 KB `.npz` — the backend then loads only the vision encoder and never
needs the tokenizer, the text encoder or `tokenizers` at runtime.

    python ml/build_photo_prompts.py                    # writes ml/artifacts/photo_prompts_v1.npz
    python ml/build_photo_prompts.py --check            # cosine sanity report only

The model files are not in git (~150 MB). One line fetches them:

    python ml/fetch_clip_model.py
"""

import argparse
import sys
from pathlib import Path

import numpy as np

BASE_DIR = Path(__file__).resolve().parent
ARTIFACTS = BASE_DIR / "artifacts"
MODEL_DIR = Path.home() / "models" / "clip-vit-b32"
OUTPUT = ARTIFACTS / "photo_prompts_v1.npz"

sys.path.insert(0, str(BASE_DIR.parent / "backend"))


def categories():
    """(text, prohibited) pairs, imported from the runtime module so the two
    can never drift apart."""
    import os

    os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
    import django

    django.setup()
    from apps.screening import clip

    rows = []
    for category, prompts in clip.PROHIBITED_CATEGORIES.items():
        for prompt in prompts:
            rows.append((f"{category}|{prompt}", True))
    for category, prompts in clip.CLEAN_CATEGORIES.items():
        for prompt in prompts:
            rows.append((f"{category}|{prompt}", False))
    return rows


def embed_texts(texts):
    import onnxruntime as ort
    from tokenizers import Tokenizer

    tokenizer = Tokenizer.from_file(str(MODEL_DIR / "tokenizer.json"))
    tokenizer.enable_truncation(max_length=77)
    # CLIP pads with the end-of-text token; the export was trained that way.
    tokenizer.enable_padding(length=77, pad_id=49407, pad_token="<|endoftext|>")

    batch = tokenizer.encode_batch([text.split("|", 1)[1] for text in texts])
    ids = np.array([encoding.ids for encoding in batch], dtype=np.int64)

    session = ort.InferenceSession(
        str(MODEL_DIR / "text_model_quantized.onnx"), providers=["CPUExecutionProvider"]
    )
    vectors = np.asarray(session.run(None, {"input_ids": ids})[0], dtype=np.float32)
    norms = np.linalg.norm(vectors, axis=1, keepdims=True)
    return vectors / np.maximum(norms, 1e-8)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true", help="print the sanity report only")
    args = parser.parse_args()

    if not (MODEL_DIR / "text_model_quantized.onnx").exists():
        raise SystemExit(f"No CLIP export at {MODEL_DIR}. Run: python ml/fetch_clip_model.py")

    rows = categories()
    texts = [text for text, _ in rows]
    prohibited = np.array([flag for _, flag in rows])
    embeddings = embed_texts(texts)

    if args.check:
        # The text encoder is trustworthy when a sentence is closest to itself.
        similarity = embeddings @ embeddings.T
        np.fill_diagonal(similarity, -1)
        nearest = similarity.argmax(axis=1)
        wrong = [
            (texts[i], texts[j])
            for i, j in enumerate(nearest)
            if rows[i][1] != rows[j][1]
        ]
        print(f"{len(texts)} prompts, {int(prohibited.sum())} prohibited")
        print(f"cross-category nearest neighbours: {len(wrong)}")
        for own, other in wrong[:5]:
            print(f"  {own[:48]!r} is closest to a prompt from the other set: {other[:48]!r}")
        return

    ARTIFACTS.mkdir(exist_ok=True)
    np.savez_compressed(
        OUTPUT, embeddings=embeddings, texts=np.array(texts), prohibited=prohibited
    )
    print(f"wrote {OUTPUT} ({OUTPUT.stat().st_size // 1024} KB, {len(texts)} prompts)")


if __name__ == "__main__":
    main()
