import argparse
import json
from pathlib import Path
import joblib
import pandas as pd

BASE_DIR = Path(__file__).resolve().parent
ARTIFACT_PATH = BASE_DIR / "artifacts" / "screening_model_v1.joblib"


def load_model(model_path: Path = ARTIFACT_PATH):
  if not model_path.exists():
    raise FileNotFoundError(
        f"Model artifact not found at {model_path}. Run train.py first."
    )
  return joblib.load(model_path)


def decide_action(probs_by_class: dict[str, float], raw_pred: str) -> str:
  p_non_comp = probs_by_class.get("non_compliant", 0.0)
  if p_non_comp >= 0.50:
    return "block"
  if raw_pred == "borderline" or p_non_comp >= 0.30:
    return "review"
  return "approve"


def predict_posts(model, texts: list[str]) -> pd.DataFrame:
  preds = model.predict(texts)
  has_proba = hasattr(model, "predict_proba")
  probs = model.predict_proba(texts) if has_proba else None
  classes = list(model.classes_) if has_proba else []

  rows = []
  for i, text in enumerate(texts):
    row = {
        "text": text,
        "prediction": str(preds[i]),
    }
    if has_proba:
      probs_by_class = {
          cls_name: float(score) for cls_name, score in zip(classes, probs[i])
      }
      for cls_name, score in probs_by_class.items():
        row[f"prob_{cls_name}"] = round(score, 3)
      row["confidence"] = round(max(probs_by_class.values()), 3)
      row["action"] = decide_action(probs_by_class, str(preds[i]))
    rows.append(row)

  return pd.DataFrame(rows)


def main():
  parser = argparse.ArgumentParser(
      description="Run campus marketplace post screening inference."
  )
  parser.add_argument(
      "--text", nargs="+", help="One or more listing texts to score."
  )
  parser.add_argument(
      "--csv", type=Path, help="Path to a CSV file containing a 'text' column."
  )
  parser.add_argument(
      "--json", action="store_true", help="Output predictions as JSON."
  )
  parser.add_argument(
      "--model",
      type=Path,
      default=ARTIFACT_PATH,
      help="Path to .joblib model artifact.",
  )
  args = parser.parse_args()

  model = load_model(args.model)

  if args.text:
    texts = args.text
  elif args.csv:
    if not args.csv.exists():
      raise FileNotFoundError(f"CSV file not found: {args.csv}")
    df = pd.read_csv(args.csv).dropna(subset=["text"])
    texts = df["text"].astype(str).tolist()
  else:
    texts = [
        "Selling preloved accounting book 180php meetup library",
        "PM for price rush sale laptop good battery",
        "Gawa kami thesis at capstone rush rate DM lang",
        "Disposable vape pods available flavors mint berry meetup labas",
        "Downpayment muna bago i-order sa abroad 2 weeks antayan",
        "Homemade graham balls 25php each available around canteen",
    ]

  results = predict_posts(model, texts)

  if args.json:
    print(json.dumps(results.to_dict(orient="records"), indent=2))
  else:
    pd.set_option("display.max_columns", None)
    pd.set_option("display.width", 160)
    print(results.to_string(index=False))


if __name__ == "__main__":
  main()