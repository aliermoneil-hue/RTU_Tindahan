from pathlib import Path
import joblib
import pandas as pd
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import classification_report, confusion_matrix
from sklearn.model_selection import cross_val_score, train_test_split
from sklearn.pipeline import FeatureUnion, Pipeline

features = FeatureUnion([
    (
        "word_1_2",
        TfidfVectorizer(analyzer="word", ngram_range=(1, 2), lowercase=True),
    ),
    (
        "char_3_5",
        TfidfVectorizer(
            analyzer="char_wb", ngram_range=(3, 5), lowercase=True
        ),
    ),
])

model = Pipeline([
    ("features", features),
    (
        "clf",
        LogisticRegression(
            class_weight="balanced", max_iter=1000, random_state=42
        ),
    ),
])

# Loading the DATA
# Initializing the dataset file path
BASE_DIR = Path(__file__).resolve().parent
CSV_PATH = BASE_DIR / "data" / "screening_dataset_v1.csv"

# Guard against an empty or missing CSV file
if not CSV_PATH.exists() or CSV_PATH.stat().st_size == 0:
  raise SystemExit("Dataset is missing or empty - Still waiting for data")

# Importing the CSV file and cleaning missing/duplicate text rows
df = pd.read_csv(CSV_PATH)
df = (
    df.dropna(subset=["text", "label"])
    .drop_duplicates(subset=["text"])
    .reset_index(drop=True)
)

# Separating features (x) and target labels (y)
x = df["text"]
y = df["label"]

# Splitting into train and test sets (80% train / 20% test, stratified)
x_train, x_test, y_train, y_test = train_test_split(
    x,
    y,
    test_size=0.2,
    random_state=42,
    stratify=y,
)

# Cross-validation on the training split
min_class_count = int(y_train.value_counts().min())
cv_splits = max(2, min(5, min_class_count))

cv_scores = cross_val_score(
    model, x_train, y_train, cv=cv_splits, scoring="f1_macro"
)
print(
    f"CV f1_macro ({cv_splits}-fold): {cv_scores.mean():.3f} (+/-"
    f" {cv_scores.std():.3f})"
)

# Fitting the pipeline and evaluating on the held-out test set
model.fit(x_train, y_train)
y_pred = model.predict(x_test)

print("\nTest Set Classification Report:")
print(classification_report(y_test, y_pred, zero_division=0))

labels = ["compliant", "borderline", "non_compliant"]
print("Confusion Matrix (rows=true, cols=pred):")
print(f"Labels order: {labels}")
print(confusion_matrix(y_test, y_pred, labels=labels))

# Inspecting misclassifications and missed non_compliant rows
probs_test = model.predict_proba(x_test)
classes = list(model.classes_)

test_results = pd.DataFrame({
    "text": x_test.values,
    "true_label": y_test.values,
    "pred_label": y_pred,
})

for idx, cls_name in enumerate(classes):
  test_results[f"prob_{cls_name}"] = probs_test[:, idx].round(3)

pd.set_option("display.max_columns", None)
pd.set_option("display.width", 160)

mismatches = test_results[test_results["true_label"] != test_results["pred_label"]]
print("\nTest Set Mismatches:")
print(
    mismatches.to_string(index=False) if not mismatches.empty else "None"
)

non_comp_misses = test_results[
    (test_results["true_label"] == "non_compliant")
    & (test_results["pred_label"] != "non_compliant")
]
print("\nMissed non_compliant Test Rows:")
print(
    non_comp_misses.to_string(index=False)
    if not non_comp_misses.empty
    else "None"
)

# Saving the trained pipeline artifact for evaluation or backend inference
artifacts_dir = BASE_DIR / "artifacts"
artifacts_dir.mkdir(exist_ok=True)
artifact_path = artifacts_dir / "screening_model_v1.joblib"
joblib.dump(model, artifact_path)
print(f"\nSaved model artifact to: {artifact_path}")