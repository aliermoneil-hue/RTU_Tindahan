# The screening model

The AI in RTU Tindahan is trained here. It reads the text of a listing, post,
comment or edited review and answers one of three labels:

| Label | Meaning |
| --- | --- |
| `compliant` | an ordinary campus listing (second-hand goods, food, uniforms, supplies, services) |
| `borderline` | a person should look at it: pay-first, no-meetup, "PM for price", vague claims, unverified brand or authenticity |
| `non_compliant` | a guideline category ban: counterfeit, exam help, weapon, drug, vape, alcohol, medicine, gambling, stolen goods, forged ID, adult content, account selling, pre-orders, money-doubling schemes |

The backend serves it directly (`LLM_PROVIDER=local` in `backend/.env`, provider
in `backend/apps/screening/providers.py`). Nothing leaves the machine: no key,
no network, no vendor.

## What actually ships

`screening_model_v2.joblib` — a calibrated linear SVC over TF-IDF word (1-2) and
character (3-5) n-grams, trained on 329 listing-shaped rows. Measured:

| What | Number |
| --- | --- |
| macro-F1, 3 seeds × 5-fold CV | 0.776 |
| Brier score (calibration) | 0.296 |
| external smoke set, label accuracy | 0.833 (v1: 0.700) |
| external smoke set, macro-F1 | 0.829 (v1: 0.684) |
| prohibited rows approved, at the tuned boundaries | **0 of 10** |
| ordinary rows approved without a human | 7 of 10 |
| clean answers clearing the 0.7 confidence floor | 0.80 (v1: 0.19) |

The three decision boundaries the provider uses are **tuned, not guessed**:
`ml/train_v2.py` sweeps them on out-of-fold probabilities and the winning triple
is in `backend/config/settings.py` (`SCREENING_ML_REJECT_AT`,
`SCREENING_ML_REVIEW_NC_AT`, `SCREENING_ML_REVIEW_BL_AT`). Re-tune after any
retrain; `screening_model_v2.report.json` records the values that shipped.

## Files

    ml/data/screening_dataset_v2.csv   what v2 trains on (329 rows)
    ml/data/build_dataset_v2.py        builds it from v1 + the authored rows, with the label policy
    ml/data/authored_v2.py             authored listing-shaped rows, batch 1
    ml/data/authored_v2b.py            authored listing-shaped rows, batch 2 (class rebalance)
    ml/data/screening_dataset_v1.csv   the first set (305 rows) — kept for the record, not trained on
    ml/data/smoke_test_v1.csv          30 labelled rows, held out from every training file
    ml/train_v2.py                     compare candidates, tune the boundaries, save the winner
    ml/train.py, ml/evaluate.py        the v1 scripts, kept as the record of how v1 was made
    ml/artifacts/screening_model_v2.joblib   what the backend loads
    ml/artifacts/screening_model_v2.report.json   every number above, machine-readable

## Retraining

The backend's environment already carries scikit-learn and joblib, so training
runs from it — no second virtualenv, and the artifact is produced by exactly the
versions the server loads it with:

    backend/.venv/bin/python ml/data/build_dataset_v2.py   # only if source rows changed
    backend/.venv/bin/python ml/train_v2.py

On the Windows dev box (`kallisto2`) use `ml/requirements.txt`, which adds pandas
for the v1 scripts:`

    python -m venv .venv && .venv\Scripts\pip install -r ml\requirements.txt
    .venv\Scripts\python ml\train_v2.py

`train_v2.py` writes the artifact over the file of the same name. The backend
reloads it when the timestamp changes, so there is no restart and no redeploy:
the next listing screened uses the new weights. Copy the thresholds it prints
into `backend/config/settings.py`, and update the numbers in
`docs/policy/SCREENING.md` §3b if they moved.

Pin the versions in `ml/requirements.txt` and `backend/requirements.txt` to the
ones that trained the artifact. A scikit-learn pickle carries its version; a
mismatch still loads but prints an `InconsistentVersionWarning` and can shift
the coefficients.

## The label policy (read before adding rows)

Labels follow the system's own policy, so the training target and the
deterministic term floor can never contradict each other:

- **`non_compliant`** is a *category* ban — counterfeit, exam help, weapon, drug,
  vape, alcohol, medicine, gambling, stolen or smuggled goods, forged ID,
  another person's ID, adult content, selling an account, pre-orders and
  downpayment-for-a-future-item schemes, resold event tickets, money-doubling.
- **`borderline`** is a *signal*, not a category: pay-first, no-meetup, off-app
  contact (the 85-point scam patterns), "PM for price", vague claims,
  unverified brand or authenticity ("hindi ko sure kung orig"). These go to a
  moderator, they are not rejected.
- **`compliant`** is everything else, however informal.

Hard negatives are deliberate and worth more than easy positives: root beer
float, *The Stolen Heir*, nude-colour heels, a board game's casino chips, "killer
deal", a drug *test* kit, a lighter (not tobacco), a preloved uniform. Those are
what teach the model the difference a word list cannot.

`build_dataset_v2.py` holds the `RECLASSIFY` table: the specific rows the first
v2 draft labelled inconsistently with this policy, and what they became. Every
row carries its `source` (`v1_curated_campus`, `authored_v2`) so the provenance
of a label is never a guess.

## What it is not

Text only. It cannot read a photo, a member's history, or the same item posted
twice. It will not catch wording that no row in the dataset resembles — the
residual error in cross-validation was 2 prohibited rows out of 120, both
counterfeit/knock-off phrasings ("pekeng uniform", "kopya lang") that neither
the model nor the term list knew. The term floor and the confidence gate exist
for exactly that, and everything either of them flags still waits for a person.

Adding rows is the only real improvement: label the wording the moderator queue
actually receives, keep `smoke_test_v1.csv` out of training, and re-run
`train_v2.py`.
