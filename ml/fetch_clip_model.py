"""Fetch the CLIP export the photo gate runs on (~150 MB, not kept in git).

    python ml/fetch_clip_model.py                 # into ~/models/clip-vit-b32
    python ml/fetch_clip_model.py --dir /opt/clip # somewhere else

Only the quantised ONNX encoders are needed. The vision encoder runs on every
photo; the text encoder is used once here-ish, by `build_photo_prompts.py`, to
turn the category sentences into vectors. The tokenizer is needed only for that.

Source: https://huggingface.co/Xenova/clip-vit-base-patch32 (MIT-licensed
export of OpenAI's CLIP ViT-B/32 weights, converted to ONNX and quantised).
"""

import argparse
import sys
from pathlib import Path
from urllib.request import Request, urlopen

BASE = "https://huggingface.co/Xenova/clip-vit-base-patch32/resolve/main/"
FILES = [
    "onnx/vision_model_quantized.onnx",
    "onnx/text_model_quantized.onnx",
    "preprocessor_config.json",
    "tokenizer.json",
    "vocab.json",
    "merges.txt",
]


def download(name: str, target: Path) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    if target.exists() and target.stat().st_size > 1024:
        print(f"  {target.name}: already here ({target.stat().st_size // 1024} KB)")
        return
    request = Request(f"{BASE}{name}", headers={"User-Agent": "rtu-tindahan-fetch/1.0"})
    with urlopen(request, timeout=120) as response, open(target, "wb") as handle:
        while chunk := response.read(1 << 20):
            handle.write(chunk)
    print(f"  {target.name}: {target.stat().st_size // 1024} KB")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--dir", default=str(Path.home() / "models" / "clip-vit-b32"))
    args = parser.parse_args()
    target = Path(args.dir)
    print(f"fetching CLIP into {target}")
    for name in FILES:
        download(name, target / Path(name).name)
    print("done")


if __name__ == "__main__":
    sys.exit(main())
