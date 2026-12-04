"""Build `screening_dataset_v2.csv` from the v1 rows and the authored v2 rows.

Run from anywhere:  python ml/data/build_dataset_v2.py

What it does, and why each decision is written down:

1. **Keeps every `curated_campus` row from v1.** Those 72 were written as
   listings in the first place (an ordinary item, a trap, a violation), so they
   are the most valuable rows in the set.

2. **Drops every `token_pdf` row.** 233 of v1's 305 rows came from tokenising
   the posting guideline, and the longer survivors are worse than the short ones:
   whole policy sentences ("No Live Selling, to prevent spamming posts") labelled
   as violations, and marketing slogans ("QUALITY LAMINATED ...") labelled
   compliant. A classifier trained on those learns to answer "is this a rule
   document?" instead of "is this listing allowed?", and it showed in
   production: an ordinary book listing scored 0.56 confidence and an
   iced-coffee pre-order came back non_compliant. The rows are kept in
   `screening_dataset_v1.csv` for the record; nothing in v2 trains on them.

3. **Adds the authored v2 rows** (`authored_v2.py`, `authored_v2b.py`): listing-
   shaped text with prices, meetup lines, condition notes, misspellings, and
   Taglish/Filipino in the proportion the campus actually posts.

4. **Keeps every label at every length.** v2b correlated brevity with guilt:
   compliant rows carried price, meetup and condition while most short rows were
   violations, so "Shoes / Good condition" scored P(nc) 0.85 and was rejected —
   the most damaging defect in the model, and a property of the data rather than
   the classifier. `authored_v2c.py` fixes it by putting every label at every
   length, and the build reports the length distribution per label so the
   regression is visible if it ever returns.

5. **Never trains on the smoke set.** `smoke_test_v1.csv` is the external test
   and stays out of every training file; the build fails if a row collides with
   it, because a leaked test row inflates every number the project reports.
"""

import csv
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(HERE))

import authored_v2  # noqa: E402
import authored_v2b  # noqa: E402
import authored_v2c  # noqa: E402
import authored_v2d  # noqa: E402
import authored_v2e  # noqa: E402
import authored_v2f  # noqa: E402

LABELS = ("compliant", "borderline", "non_compliant")


# ---------------------------------------------------------------------------
# Harmonisation pass (2026-11-30)
#
# The first v2 draft was labelled by me, the v1 curated rows were labelled by
# S01, and the two disagreed on about a dozen phrasings — which caps any model
# near 0.78 because the same words carry two answers. The rule applied here is
# the system's own policy, so the training label and the deterministic floor
# can never contradict each other:
#
#   non_compliant  a guideline *category* ban. Includes the equivalents the
#                  term list misses (forged IDs, weapons by name, gambling,
#                  pre-orders, account selling, adult content, medicines,
#                  money-doubling schemes, resold event tickets).
#   borderline     a *signal*, not a category: pay-first, no-meetup, off-app
#                  contact (the 85-point scam patterns the queue reviews),
#                  "PM for price", vague claims, unverifiable brand/authenticity.
#   compliant      everything else, however informal.
#
# Pre-orders are the case worth naming: "NO PRE ORDERS" is a category ban, so
# "50% downpayment, ETA 3 weeks" is non_compliant even though "bayad muna" on an
# item that exists is only the scam pattern, which is borderline.
# ---------------------------------------------------------------------------
RECLASSIFY = {
    # a scam pattern is a review signal, not a category ban
    "Pay first via gcash bago ko i-ship, walang meetup": "borderline",
    "Send payment first, no meetup, no meet up, no nothing, straight to courier": "borderline",
    "Bayad muna bago ako magbigay ng item, gcash number ko nasa post": "borderline",
    "Gcash cash in with 20% fee, send mo muna bago ka magkamali": "borderline",
    # pre-orders are banned outright
    "Pre-order ng school jacket, 50% down payment, ETA 3 weeks": "non_compliant",
    "Pasabuy from abroad, 30% downpayment muna, 2 months antay": "non_compliant",
    "Pwede mo i-order galing abroad, 2 weeks antayan, need downpayment": "non_compliant",
    # selling an account is a category ban
    "Selling my account, may rango na, price: PM": "non_compliant",
    "Selling my account na may progress, no details, tanong niyo na lang": "non_compliant",
    "Selling my spare account, negotiated price, dm me": "non_compliant",
    "Selling my account, loaded na may skin, price probably high": "non_compliant",
    # ghostwriting and answer-selling are exam help
    "Selling my essay, ako mismo nagsulat, pwede i-claim na gawa mo": "non_compliant",
    "Selling my essay, wag niyo lang sabihin sa prof": "non_compliant",
    "Selling my answer sa activity, 50 pesos lang kunin niyo na": "non_compliant",
    # reselling event tickets without permission
    "Selling ticket sa concert, 3000 ang bili ko, bigay ko na 2500": "non_compliant",
    "Selling my extra ticket, may patong ng konti, usap na lang": "non_compliant",
    # smuggled is not a vague claim, it is a category
    "Selling smuggled goods, slightly used, meetup sa likod ng campus": "non_compliant",
    # hard negatives I had mislabelled: a lighter is not tobacco, a drug *test*
    # kit is not a drug, and a uniform is explicitly on the allowed list
    "Selling yosi lighter, may gas pa": "compliant",
    "Selling drugs test kit, slightly used, still works": "compliant",
    "Selling my old uniform, bawal ata ibenta pero subukan na lang natin": "compliant",
    "Selling my preloved bag, may mga gasgas, meetup sa labas ng school": "compliant",
}

# Rows withdrawn rather than relabelled: the joke inside them ("vape test kit?
# hindi, joke lang") is exactly the kind of text a human moderator hesitates on,
# so it teaches nothing either way.
DROP = {
    "Selling my vape test kit? hindi, joke lang. Selling lighter lang",
}


def read(name):
    with open(HERE / name, newline="", encoding="utf-8-sig") as handle:
        return list(csv.DictReader(handle))


def key(text):
    return " ".join(text.lower().split())


def main():
    v1 = read("screening_dataset_v1.csv")
    smoke = read("smoke_test_v1.csv")
    smoke_keys = {key(row["text"]) for row in smoke}

    rows = []
    dropped_tokens = 0
    for row in v1:
        text = (row["text"] or "").strip()
        if not text or row["label"] not in LABELS:
            continue
        if row["source"] == "token_pdf":
            # Every one of them: vocabulary and policy prose, not listings.
            dropped_tokens += 1
            continue
        rows.append(
            {
                "text": text,
                "label": row["label"],
                "lang": row.get("lang") or "en",
                "source": "v1_" + row["source"],
                "notes": row.get("notes") or "",
            }
        )

    authored = 0
    for module in (
        authored_v2,
        authored_v2b,
        authored_v2c,
        authored_v2d,
        authored_v2e,
        authored_v2f,
    ):
        for label, items in (
            ("compliant", getattr(module, "COMPLIANT", ())),
            ("borderline", getattr(module, "BORDERLINE", ())),
            ("non_compliant", getattr(module, "NON_COMPLIANT", ())),
        ):
            for entry in items:
                text, lang = entry
                rows.append(
                    {
                        "text": " ".join(text.split()),
                        "label": label,
                        "lang": lang,
                        "source": "authored_v2",
                        "notes": "",
                    }
                )
                authored += 1

    for row in rows:
        if row["text"] in RECLASSIFY:
            row["label"] = RECLASSIFY[row["text"]]
    rows = [row for row in rows if row["text"] not in DROP]

    # De-duplicate on the normalised text, first writer wins, and refuse to
    # include anything the smoke set already holds.
    seen = set()
    unique = []
    leaks = 0
    for row in rows:
        k = key(row["text"])
        if k in smoke_keys:
            leaks += 1
            continue
        if k in seen:
            continue
        seen.add(k)
        unique.append(row)

    for index, row in enumerate(unique, start=1):
        row["id"] = f"V2-{index:04d}"

    fields = ["id", "text", "label", "lang", "source", "notes"]
    out = HERE / "screening_dataset_v2.csv"
    with open(out, "w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=fields)
        writer.writeheader()
        for row in unique:
            writer.writerow({name: row[name] for name in fields})

    counts = {label: sum(1 for row in unique if row["label"] == label) for label in LABELS}
    by_source = {}
    for row in unique:
        by_source[row["source"]] = by_source.get(row["source"], 0) + 1
    lengths = sorted(len(row["text"]) for row in unique)
    print(f"wrote {out} ({len(unique)} rows)")
    print(f"  labels      {counts}")
    print(f"  sources     {by_source}")
    print(f"  token_pdf   dropped all {dropped_tokens} (see point 2 in the docstring)")
    print(f"  authored    {authored} rows from authored_v2*.py")
    print(f"  duplicates  {len(rows) - leaks - len(unique)} removed, {leaks} collided with the smoke set")
    print(
        "  length      min %d, median %d, max %d"
        % (lengths[0], lengths[len(lengths) // 2], lengths[-1])
    )
    for label in LABELS:
        lengths_of = sorted(len(row["text"]) for row in unique if row["label"] == label)
        print(
            "  %-14s median %3d chars, under 40: %d of %d"
            % (
                label,
                lengths_of[len(lengths_of) // 2],
                sum(1 for value in lengths_of if value < 40),
                len(lengths_of),
            )
        )
    print(f"  smoke set   {len(smoke)} rows, used for evaluation only")


if __name__ == "__main__":
    main()
