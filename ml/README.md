# The screening model

The AI in RTU Tindahan is trained here. It is a scikit-learn pipeline — TF-IDF
over word 1-2 grams and character 3-5 grams into a class-balanced logistic
regression — that reads a listing's text and answers one of three labels:

| Label | Meaning |
| --- | --- |
| `compliant` | an ordinary campus listing (second-hand goods, food, uniforms, supplies) |
| `borderline` | a person should look at it: vague pricing, a rush-sale shape, an off-app hint that is not yet a scam |
| `non_compliant` | a named violation from the posting guideline: counterfeit, exam help, weapon, drug, vape, alcohol, stolen goods, forged ID, a scam pattern |

The backend serves it directly (`LLM_PROVIDER=local` in `backend/.env`, provider
in `backend/apps/screening/providers.py`). Nothing leaves the machine: no key,
no network, no vendor.

## Files

    ml/train.py                       fit the pipeline, print the report, save the artifact
    ml/evaluate.py                    score a text, a CSV, or the built-in samples
    ml/data/screening_dataset_v1.csv  305 labelled rows (id, text, label, lang, source, labeled_by, notes)
    ml/data/smoke_test_v1.csv         30 labelled rows held back from training, used as the honest test
    ml/artifacts/screening_model_v1.joblib   what the backend loads

## Retraining

    python -m venv .venv
    .venv/bin/pip install -r ml/requirements.txt          # Windows: .venv\Scripts\pip
    .venv/bin/python ml/train.py

`train.py` writes `ml/artifacts/screening_model_v1.joblib` over the old one. The
backend reloads the file when its timestamp changes, so there is no restart and
no redeploy: the next listing screened uses the new weights.

Pin the versions in `ml/requirements.txt` and `backend/requirements.txt` to the
ones that trained the artifact. A scikit-learn pickle carries its version; a
mismatch still loads but prints an `InconsistentVersionWarning` and can shift
the coefficients.

## Checking one text

    .venv/bin/python ml/evaluate.py --text "Selling preloved accounting book 180php meetup library"
    .venv/bin/python ml/evaluate.py --csv ml/data/smoke_test_v1.csv --json
    .venv/bin/python ml/evaluate.py            # six built-in samples

## What it is not

Text only. It cannot read a photo, a member's history, or the same item posted
twice. It will not catch wording that no row in the dataset resembles — the
"Fake school ID and COR printing service" case in `docs/SCREENING.md` §3b is
the worked example. The deterministic prohibited-term and scam lists run beside
it as a floor for exactly that reason, and everything it flags still waits for a
moderator.

Adding rows is the only real improvement: label more of the wording students
actually type, keep `smoke_test_v1.csv` out of training, and re-run `train.py`.
