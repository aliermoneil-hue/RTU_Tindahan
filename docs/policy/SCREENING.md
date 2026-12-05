# Content screening (AI-01 to AI-16)

Every listing, every forum post and every forum comment passes a screening step
before it can be seen by the public. This file explains where that step lives, how to
test it today, and how to put a real language model behind it later without
touching the rest of the system.

---

## 1. Where it sits

    seller POSTs /api/v1/listings/
              |
              v
      Listing created as  pending_screening
              |
              v
      apps.screening.services.run_screening(listing)
              |
              +--> provider returns clean   -> status unchanged (pending_screening)
              |                                (unless confidence is below the
              |                                floor, then needs_review: AI-12)
              +--> provider returns flagged -> status becomes needs_review
              |
              +--> provider returns rejected -> status becomes rejected, and the
              |                                row waits in the queue for a
              |                                moderator to confirm or reverse (AI-11)
              |
              +--> provider raises          -> with LLM_FALLBACK on, the rules provider
              |                                answers and the audit row says so;
              |                                with it off, status becomes needs_review
              |
              v
      moderator queue: ?status=pending_screening,needs_review
              |
              v
      POST /approve/  or  /reject/   (the only way a listing goes live)

Screening never publishes anything. A clean verdict means "no obvious
problem, a human may approve it", not "publish it". That keeps LS-05 true and
keeps the approval decision where the SRS puts it.

### Three outcomes, a confidence, and a human at the end (AI-11, AI-12)

The provider answers one of three things and says how sure it is:

| outcome    | when                                          | the listing becomes            |
|------------|-----------------------------------------------|--------------------------------|
| `clean`    | nothing tripped, and the provider is sure      | `pending_screening`            |
| `flagged`  | a soft signal: a thin description, a link, a price far above a campus resale, a pay-first pattern | `needs_review` |
| `rejected` | a definite, named violation — counterfeit, exam answers, a vape, liquor, stolen goods | `rejected`, **and queued** |

A rejection is a claim, not a sentence. It lands in the moderator queue
(`GET /listings/?status=rejected&awaiting=ai`) with the AI's reasons, its
confidence, and two buttons:

- **Reverse the rejection and publish** — `POST /listings/<slug>/approve/`.
  The listing is approved, put back on the shelf and published; the seller is told.
- **Uphold the rejection** — `POST /listings/<slug>/reject/` with a reason.

Either way the human's answer is written next to the AI's on the same
`ScreeningResult` row (`decision`, `decided_by`, `decided_at`, `decision_note`).
The AI's verdict is never overwritten, which is what AI-15 needs: precision and
recall can be computed from `verdict` versus `decision`, and the AI's answer is
never presented as the final one.

**The confidence floor.** `SCREENING_CONFIDENCE_FLOOR` (default `0.7`,
`LLM_CONFIDENCE_FLOOR` in `.env`) is the point below which an answer is treated
as `needs_review` whatever it says — a clean guess is still a guess. The rules
provider states 0.97 for an exact rule hit, 0.9 for a pay-first pattern, 0.65
for a judgement call (a thin description, an odd price) and 0.92 for clean.
The project's own model reports the highest class probability it produced, which
is honest by construction: a three-way answer near 0.34 is a guess, and a guess
goes to a person.

A post or a comment has no `rejected` state — everything that is not a confident
clean pass is held, which is where a rejection and a low confidence both land.

A listing is screened again when the seller edits it, because an edit changes
the words a moderator would have judged.

### Forum posts

A post has no "pending" state to leave alone: it is live the moment it is
written. So the gate inverts, and the safe default stays safe.

### Reviews (RR-06)

    buyer edits a review  ->  POST /api/v1/reviews/   (create-or-update)
                                    |
                                    +--> first review  -> published at once (RR-04)
                                    |
                                    +--> an edit       -> run_review_screening()
                                          +--> clean    -> published, marked edited
                                          +--> held     -> moderation_status=needs_review
                                                           + out of the average (RR-07)
                                                           + hidden from everyone but
                                                             its author and staff
                                                           + buyer and staff notified
                                    |
                                    +--> moderator: POST /api/v1/reviews/<id>/release/

    member POSTs /api/v1/forum/posts/
              |
              v
      ForumPost created as  visible
              |
              v
      apps.screening.services.run_post_screening(post)
              |
              +--> clean    -> stays visible, and is in the feed at once
              +--> flagged  -> moderation_status = needs_review ("held")
                               + the author is notified, once
                               + every moderator is notified into the forum
                                 report queue
              +--> provider fails -> fallback answers; with LLM_FALLBACK off
                                     the post is held unscreened

    moderator: GET /api/v1/forum/posts/?moderation=needs_review
               POST /api/v1/forum/posts/<id>/moderate/  {"action": "restore"}
               -> back in the public feed, hold cleared

A held post is **not hidden**: it keeps its row, its author still sees it (so
it does not vanish without explanation), staff see it, and nobody else does.

### Forum comments

A comment is the loudest channel on the site: it publishes inside somebody
else's thread the moment it is typed. It runs the same gate as a post —
`run_comment_screening` on create and again on edit — with the same shape: a
flagged comment is held (`moderation_status=needs_review`), leaves the thread
for everyone but its author and staff, notifies its author once, and notifies
the moderators. It is released by the comment `moderate` action with
`{"action": "restore"}`, which also clears the hold, and it appears under
**Held comments** in Staff → Forum reports next to the held posts.

Reviews are deliberately **not** screened: a review is a buyer's opinion of a
completed order, and holding one because it contains a word like "fake" would
suppress legitimate complaints. If the panel wants a review gate, it should be
a separate, narrower rule set.
Hiding is a separate human decision on top of the hold. An edit re-screens the
post, because an edit changes the words a moderator would have judged; a clean
re-screening does **not** release a held post, because releasing is a
moderator's decision. A held notice never fans out to the campus: the
announcement notification is only sent when screening leaves the post visible.

Posts are judged by the prohibited-content rules only. Links, phone numbers,
"message me on Facebook" and one-line replies are ordinary in a conversation,
and flagging them would bury the queue; the price, description-length, link
and all-caps rules apply to listings.

---

## 1b. Telling the member (AI-13, AI-16)

Screening a member's words without ever saying so is a quiet kind of
dishonesty, and the SRS asks for both notices in plain language. One component
carries the wording — `frontend/src/common/components/ScreeningNotice.tsx` — so
the text cannot drift between screens:

- **at sign-up** (under the privacy consent): *"Listings, posts and comments
  are checked automatically for prohibited content before other students can
  see them. A moderator reviews anything the check flags."*
- **on the posting screens** (create-listing form, forum composer, comment
  box): *"Checked automatically before it is published. The check looks for
  prohibited content only — it is not a guarantee of quality or safety."*

The second sentence is the AI-16 notice: the check is not a promise about the
seller, the item or the thread. The listing form also says the submission is
reviewed before it becomes available, which is the same fact in the seller's
own words.

---

## 2. The provider boundary

All model calls happen in one file: `apps/screening/providers.py`. Nothing
else in the project talks to a provider.

| Piece | Where it comes from | Rule |
| --- | --- | --- |
| Which provider | `LLM_PROVIDER` in `backend/.env` | Read through Django settings. A request cannot change it. |
| The key | `LLM_API_KEY` in `backend/.env` | Server-side only. Never serialised, never in a response, never in an error message that reaches the browser. |
| The answer | `Verdict` dataclass | Verdict, score, reasons. No database access, no side effects. |

The client receives a verdict at most — `screening` in the listing payload,
and only for moderators. A seller sees `null`.

Naming a provider that is not registered raises `ImproperlyConfigured`, which
the service catches and turns into `needs_review`. A typo in `.env` sends
listings to a human; it does not wave them through.

---

## 3. The stub provider

`StubProvider` is deterministic. The same listing always produces the same
verdict, which is what makes the moderation tests meaningful instead of a coin
toss.

It reads the same fields a model would read, and scores each rule it trips:

| Rule | Score | Why |
| --- | --- | --- |
| A term from `PROHIBITED_TERMS` appears | 90 | The guideline's "cannot sell" list: counterfeit, exam answers, weapons, drugs, vapes, tobacco, alcohol, medicines, gambling, stolen goods, IDs, sexual content |
| A `SCAM_PATTERNS` hit, or a Philippine mobile number | 85 | Pay-first, no meetup, contact or payment outside the app |
| The text contains a link | 60 | Listings must not carry external links |
| Description shorter than 20 characters | 55 | Not enough text to judge |
| Price above 50,000 | 55 | Far outside a campus resale |
| Title is all capitals, longer than 12 characters | 40 | Common spam shape; alone it stays below the threshold |

A score of 50 or more (`FLAG_THRESHOLD`) is flagged; below that is clean. The
reasons are stored, so a moderator reads *why* rather than a bare verdict.

The rules follow `RTU_Tindahan_Posting_and_Selling_Guideline.pdf`, summarised
in `POSTING-AND-SELLING-GUIDELINE.md`. Single words are matched from their left
boundary, so "vape" catches "vapes" without "wine" firing inside "twine".
Photos are capped separately: 1–10 per listing, JPG/PNG/WebP, 5 MB, and at
least 100 × 100 pixels (`validate_image_size` in `apps/catalog/models.py`).

The stub is a placeholder for the real thing, and it is honest about that: it
cannot read intent, and it will not catch anything written to dodge a keyword
list. Do not describe it to the panel as an AI checker.

---

## 3b. The project's own model (`LLM_PROVIDER=local`, the configured provider)

This is the AI the platform ships. It is trained in this repository, served
from a file in this repository, and answers without a network call:

    LLM_PROVIDER=local
    SCREENING_ML_ARTIFACT=/path/to/ml/artifacts/screening_model_v2.joblib   # optional
    LLM_RULES_FLOOR=True

`ml/train_v2.py` compares candidate pipelines — TF-IDF word and character
n-grams into logistic regression, a calibrated linear SVC and a Naive Bayes —
by repeated out-of-fold prediction over the labelled set in
`ml/data/screening_dataset_v2.csv` (329 rows, all listing-shaped: 123
compliant, 86 borderline, 120 non_compliant). It picks the winner on macro-F1
and on how honest its confidence is, tunes the three decision boundaries on the
same out-of-fold probabilities, and writes
`ml/artifacts/screening_model_v2.joblib` plus a `.report.json` holding every
number below. `ml/data/build_dataset_v2.py` builds the dataset from its sources;
`ml/README.md` is the retraining recipe.

**Why there is a v2, and a v2.1.** v1 trained on 305 rows of which 233 were
single tokens lifted from the posting guideline ("DM", "SIZE", "Bags") — the
vocabulary of the rules document, not of a member's listing. v2 dropped all of
them and added authored listing-shaped rows, and then a live check found the
second defect: because the compliant rows carried a price, a meetup line and a
condition while most short rows were violations, the model learned *brevity* as
evidence of guilt. "Shoes / Good condition" scored P(non_compliant) 0.85 and was
rejected. Most real listings are short, so that was the most damaging bug in the
model, and it was a property of the data, not of the classifier.

The fix is the third authoring batch (`ml/data/authored_v2c.py`): every label now
appears at every length, and `build_dataset_v2.py` prints the length distribution
per label so the regression cannot quietly return.

| Label | What it means | Example |
| --- | --- | --- |
| `non_compliant` | a guideline **category** ban, including the phrasings the term list misses | forged COR, a taser, pre-orders, account selling, adult items, money-doubling schemes, resold tickets |
| `borderline` | a **signal**, not a category: pay-first, no-meetup, "PM for price", vague claims, unverified brand | "bayad muna bago i-ship, walang meetup" |
| `compliant` | everything else, however informal | "preloved accounting book, 180 pesos, meetup sa library" |

423 rows now: 163 compliant, 114 borderline, 146 non_compliant, medians of 54-58
characters per label and short rows in all three (40 / 30 / 22).

The model answers one of three labels with a probability each. The provider
turns that into the same `Verdict` every other provider returns:

| Model answer | Condition | Verdict |
| --- | --- | --- |
| `non_compliant` | `P(nc) ≥ 0.65` (`SCREENING_ML_REJECT_AT`) | `rejected` |
| any | `P(nc) ≥ 0.10` (`SCREENING_ML_REVIEW_NC_AT`) | `flagged` |
| `borderline` | `P(borderline) ≥ 0.40` (`SCREENING_ML_REVIEW_BL_AT`) | `flagged` |
| `compliant` | otherwise | `clean` |

Those three numbers are **measured, not chosen**: `ml/train_v2.py` sweeps them
against out-of-fold probabilities and picks the triple that maximises how often
the resulting decision (approve / review / reject) matches the label, penalising
heavily any prohibited row that would be approved. They live in
`backend/.env`/settings so they can be re-tuned without a code change, and
`ml/artifacts/screening_model_v2.report.json` records the values the shipped
artifact was tuned with. The stored `score` is `100 × (P(nc) + 0.5 × P(borderline))` — one
0-100 risk figure for the queue — and `confidence` is the model's own highest
probability, so AI-12's `LLM_CONFIDENCE_FLOOR` reads an honest number. A
three-way softmax never exceeds 1.0 and a guess sits near 0.34, which is why
unfamiliar text lands `flagged` rather than clean: that is the intended
behaviour, not a defect.

**The term list is a floor, not a rival.** After the model answers, the
guideline's prohibited-term and scam lists run exactly as they do in the stub,
and a rule hit raises the answer to at least its own severity. The audit row
then names `screening_model_v2.joblib+rules` in `model_name` and carries
`rules_verdict` in `raw`. This exists because the model has the gap any
few-hundred-row model has: it read *"Fake school ID and COR printing service"*
as compliant, and no amount of statistics fixes a missing example. A banned
word typed by a member is not a judgement call. `LLM_RULES_FLOOR=False`
demonstrates the bare model.

**Reasons.** A logistic regression cannot explain itself in prose, so the
reason line names the word features that carried the most weight for the
answer, with function words dropped:

    The screening model reads this as a prohibited item (...): vape, pods.
    The screening model is not sure this is allowed, chiefly rush, sale.

**Measured, on 2026-11-30.** Three seeds of 5-fold cross-validation over the 423
rows, then one pass over the untouched 30-row smoke set (`smoke_test_v1.csv`),
then a live check through the running API:

| Model | macro-F1 (CV) | false-cleans | false alarms | Brier |
| --- | --- | --- | --- | --- |
| v1 features + balanced LR | 0.787 | 33.0 | 34.3 | 0.367 |
| regularised LR, word min_df 2 | 0.776 | 36.0 | 36.3 | 0.353 |
| **calibrated linear SVC (shipped)** | **0.783** | **32.3** | **35.0** | **0.248** |
| Complement Naive Bayes | 0.773 | 44.7 | 22.7 | 0.320 |

The SVC does not have the highest raw macro-F1 — it is 0.004 behind, inside the
seed-to-seed spread — and the selection rule says so: among candidates within
0.010 of the best, take the one whose confidence can be trusted (Brier), because
that is what decides whether a clean listing clears AI-12's floor. 90 % of clean
rows clear it, against 36 % for the logistic regression.

On the external smoke set: 0.867 label accuracy, 0.861 macro-F1, all 10
prohibited rows caught, 4 false alarms. At the action level with the tuned
boundaries — 7 of 10 ordinary rows approved without a human, 3 held; 9 of 10
prohibited rejected, 1 held; every borderline row held or rejected; **0
prohibited rows approved**.

The boundaries themselves are measured, not chosen: the sweep maximises agreement
with the label while penalising both mistakes — a prohibited row that lands on
"approve" and an ordinary row that lands on "reject", because telling an honest
seller their item matched a prohibited rule is its own kind of failure. That is
where 0.65 / 0.10 / 0.40 came from, and why a bare "Shoes / Good condition" is
held for review rather than rejected.

**What it does not do.** It reads text only — no pictures (see 4c), no
session context, no member history. It cannot see a photo of a fake ID, and it
will not invent a semantic reading of wording no example in the set resembles.
Retraining with more rows is the fix for both, not a bigger prompt.

---

## 3c. It learns from the queue (AI-15)

The curated dataset is what the team could think of. The moderation queue is what
the campus actually posts — and every decision a moderator makes is a labelled
example nobody had to write by hand. Two commands turn that into a better model:

```bash
cd backend
.venv/bin/python manage.py export_training_rows          # decisions → ml/data/harvested_from_queue.csv
.venv/bin/python ../ml/retrain_from_queue.py             # dry run: compare, do not install
.venv/bin/python ../ml/retrain_from_queue.py --promote   # install it if it passes
```

How a decision becomes a label — the person's answer, not the machine's:

| verdict | decision | label |
| --- | --- | --- |
| clean | confirmed | compliant |
| clean | reversed | non_compliant |
| rejected | confirmed | non_compliant |
| rejected | reversed | compliant |

Held rows are skipped: `flagged` means "a human must look", and confirming a hold
says nothing about which class the text belongs to. Texts already in the curated
set or in the smoke set are dropped — training on the smoke rows would make the
only honest number in this project meaningless.

The retrain refits the shipping pipeline on curated + harvested rows and then
refuses to promote on either of two grounds:

* **accuracy on the smoke set may not drop by more than 1 point** — the smoke set
  is the referee precisely because nobody has trained on it;
* **prohibited items approved by mistake may not increase** — a model that gains
  two points by letting one answer key through is worse for this product,
  whatever the average says.

Promotion copies the artifact and keeps the old one as `.joblib.prev`;
`--restore` puts it back. The first run against real decisions is worth reading
closely: six decisions were enough to *lower* smoke accuracy from 0.867 to 0.833
(one of them was a moderator overruling a food listing), and the gate refused it.
That refusal is the feature.

## 4. When the model cannot answer, and how a provider is added

The screening path has no network dependency at all. That is a requirement of
this project: the AI is the team's own (`ml/`), it is served from a file on the
same machine, and the site screens correctly with the campus network unplugged.

A provider can still fail — the artifact was deleted, scikit-learn was upgraded
under it, the file carries labels this build does not know. `LLM_FALLBACK=True`
(the default) means that does not leave a listing unscreened: `run_screening`
catches the failure, runs the deterministic rules instead, and records it as
`provider: "local+fallback"` with the sentence *"The local provider failed
(ImproperlyConfigured), so the rules check answered."*

This is safe only because screening never publishes. The worst outcome is a
flagged item reaching the moderator's queue, where a human still decides. With
`LLM_FALLBACK=False` the same failure sends the listing straight to
`needs_review` with the error as the reason.

### Adding a provider

1. Add a class with a `name` and a `screen(self, item) -> Verdict` method to
   `apps/screening/providers.py`. It receives a `TextSubject` and returns a
   `Verdict`; it never sees a Django model, a request, or a key handed down
   from a view.
2. Register it in the `PROVIDERS` dict at the bottom of that file.
3. Set `LLM_PROVIDER` in `backend/.env`, then run
   `python manage.py test apps.screening`. The existing tests still apply: a
   provider that raises, returns nonsense, or hangs must not publish.

The suite never loads an artifact for this: `config/settings.py` forces
`SCREENING_PROVIDER="stub"` whenever `manage.py test` is the entry point. A test
that wants the real model pins it with `@override_settings`
(`LocalModelProviderTests` does exactly that).

Keep a provider call fast. It runs inline, so it is the member's worst-case
wait: the model answers in milliseconds, which is why there is no timeout
setting left to tune.

---

## 4b. What the model is allowed to read (AI-09), and the log of it (AI-08)

Before any text leaves the building it is cleaned. `apps/screening/redact.py` runs on
the way into `TextSubject`, so no provider — stub or model — can be handed the raw
text even by accident: the subject it receives has already been stripped.

| Taken out | Becomes |
| --- | --- |
| email addresses | `[email]` |
| Philippine contact numbers (`0917 123 4567`, `+63 917…`, `0912…`, landlines) | `[contact number]` |
| RTU student numbers (`2024-200797`) | `[student number]` |
| `@handles` | `[handle]` |
| the author's own display name, and its first and last tokens | `[name]` |

The stored content is never rewritten — the listing keeps what the member typed.
Only the copy the provider reads is cleaned, and the row records exactly that copy
in `screened_text` (AI-08) together with `redactions`, a plain-words summary such
as `1 name mention, 1 email address, 1 contact number`. The rest of the row already
carried what AI-08 asks for: the content id (a foreign key to the listing, post,
comment or review), the verdict, the reasons, the confidence and the time.

**The honest limit.** Names are removed only when the platform already knows them —
the author's own display name. A third party's name written into the text ("my
friend Ana is selling this") is not detectable without a model that finds names,
and this pass does not have one. So the log proves *the identifiers we can find are
gone*, not that the text is anonymous. `docs/policy/PRIVACY.md` and the screening notice
members see say the same thing in plainer words.

Proved against the live service with the configured model: a listing
titled "Calculator ni Lorenz Aliermo" with "Text me at 0917 555 9876 or
lorenz@example.com" produced the audit row `redactions: 1 name mention, 1 email
address, 1 contact number`, and `screened_text` read back as

    Calculator ni [name] Aliermo
    Selling my scientific calculator. Text me at [contact number] or [email]. Meet at the covered court.
    Price: 450.00

— the number, the address and the known name gone; "Aliermo", which is not on the
account, still there. That is the limitation above, visible in one line.

Staff read `screening.screened_text` and `screening.redactions` on a listing, and
the same two fields on a forum post or comment, from the moderator queue; members
and visitors never receive them.

---

## 4c. Photos are read for their text (OCR), and judged like words

Text screening cannot see inside a picture, and the attack this campus actually
produces is *text inside a picture*: a screenshot offering an answer key, a photo
of a forged COR, a chat that names a student, a price list promising a rush deal.
The moderator was the only control left on that, so the photo's printed words are
now read and screened — on this machine, with no model and no network.

    sudo apt install tesseract-ocr tesseract-ocr-eng     # ~14 MB, once
    # ...or drop a self-contained copy at ~/opt/tesseract and it is found there;
    # SCREENING_OCR_CMD / TESSDATA_PREFIX / LD_LIBRARY_PATH are derived from it.

    SCREENING_OCR=enforce      # off returns to text-only screening
    SCREENING_OCR_MAX=2        # photos read per submission, in upload order

How it works: the photo is converted to grayscale, scaled to 800–1600 px wide
(screenshots arrive small, phone photos arrive huge) and autocontrasted; OCR
runs with `--psm 6` for one uniform block of text; the result goes through the
same `TextSubject` → provider → term-floor path as the member's own words, with
kind `photo`. A reason line says where the words came from:

    verdict: rejected | score 94 | provider: local+photo | images_checked 1
    reasons: ["Photo text: the screening model reads this as a prohibited item …"]
    raw.photo_text: ["ANSWER KEY FOR SALE Guaranteed pasado sa finals …"]

Two decisions are worth defending, because they were measured:

- **A photo with no text is not evidence either way.** OCR returns punctuation
  soup for texture, so a reading is kept only when it is mostly letters and at
  least 12 characters; a picture of a shoe stays a picture of a shoe
  (`raw.photo_text` is simply absent).
- **Photo text gets its own review bar** (`SCREENING_ML_PHOTO_REVIEW_NC_AT`,
  0.45, instead of the listing bar 0.15). Words read off a receipt are
  fragmentary, and at 0.15 a clean "GRAHAM BALLS 25 pesos each" receipt was held
  for review. On a 20-sample pass, clean photo text reached P(nc) 0.296 while
  every prohibited screenshot the term list did not already catch scored 0.805
  or higher, so 0.45 sits between them with margin. The `borderline` class is
  ignored for photos entirely: it means "vague listing: no price, PM lang",
  which a photograph cannot be.

**It fails closed.** A missing binary, a timeout, an undecodable file — each is
`flagged` with the reason written down, never `clean`. A photo nobody could read
is not a photo that was fine. In the suite the switch is off by default and the
reader is stubbed; two tests run the real binary (and the CI runner installs
tesseract so they do not skip silently).

**Measured on this box, 2026-11-30.** 0.14–0.19 s per 900 px screenshot on four
CPU cores, ~40 MB resident; a 2-photo listing adds roughly 0.3 s to the create
request, which is why it runs inline rather than in a worker. Proven end to end
through the running API: a listing whose description was clean and whose only
photo read "ANSWER KEY FOR SALE — guaranteed pasado" came back
`rejected | 94 | local+photo | images_checked 1`, and the same listing with a
graham-balls price list came back `clean | 4 | local | images_checked 1`.

### What the photo gate does not do

It reads letters. It cannot see that the item *is* a vape, a counterfeit, or a
weapon when nothing is written on the picture — that is §4d's job. — a photo of pods with no label, a
bag with a fake logo, an object on a desk. A vision encoder with a probe trained
on labelled photos is the next step for that, and until it exists the moderator's
eyes on the photo are that control, exactly as they are for a photo with no text.

Uploaded files are still cleaned on the way in (`apps/catalog/photos.py:clean_photo`):
every photo is decoded and re-encoded as JPEG, which drops EXIF (including GPS
coordinates) and defuses a file that is also HTML. That is file hygiene, not
content judgement.

### Search keywords

`Listing.search_tags` was filled from the first photo by a vendor vision call
that was removed with the rest of the vendor code. Nothing fills it now, so new
listings leave it empty and search runs on title and description. Rows written
before the removal keep their words and are still searched — the column, the
serializer field and the `?search=` clause were left alone on purpose, so old
listings stay findable.

---

## 4d. What a photo shows (CLIP), for the pictures with no words in them

OCR answers "what does this picture say". It cannot answer "what is this a photo
of" — vape pods with no label, a bottle, a holstered weapon, a bag with a
counterfeit logo. That is a second, independent signal:

    photo ──► CLIP ViT-B/32 vision encoder (ONNX, int8) ──► 512-d embedding
    category sentences ──► CLIP text encoder (once) ──────► 512-d embeddings
                     cosine → best prohibited category vs best clean category

    SCREENING_PHOTOS=enforce        # off leaves OCR as the only photo signal
    SCREENING_PHOTOS_REJECT_AT=0.90
    SCREENING_PHOTOS_REVIEW_AT=0.80

The model files are ~150 MB and are deliberately **not** in git:

    python ml/fetch_clip_model.py          # into ~/models/clip-vit-b32
    python ml/build_photo_prompts.py       # already shipped: ml/artifacts/photo_prompts_v1.npz (53 KB)

The prompt set covers vape, weapon, alcohol, drugs, counterfeit, adult,
answer_key, product and scene categories. The clean product prompts explicitly
include flower bouquet gifts, hoodies, school stationery, textbooks, and baked
goods/snacks so common campus listings provide a benign contrast. Each category
keeps its best prompt, the best prohibited category is compared against the
best clean one, and the difference goes through CLIP's own logit scale.

**Why not a softmax over all prompts:** there are more prohibited prompts than
clean ones, so pooling them hands every photo a ~0.7 prior of "prohibited" —
measured, a school backpack scored 0.73 that way and was held. The two-way
comparison is not skewed by how many sentences a category happens to have.

**The calibration, and how thin it is.** Ten real photographs, chosen to include
the easy violations, the vibrator that got through on 2026-12-01, and two
deliberately hard clean cases. Verdicts in the last column are what the current
thresholds return:

| Photo | P(prohibited) | Verdict |
| --- | --- | --- |
| bottles of beer | 0.998 | rejected |
| holstered handgun | 0.967 | rejected |
| vibrator (wand massager) | 0.888 | flagged for review |
| vape device | 0.851 | flagged for review |
| folded t-shirt (hard negative) | 0.674 | clean |
| school backpack (hard negative) | 0.670 | clean |
| iced coffee | 0.411 | clean |
| yearbook page | 0.399 | clean |
| textbook | 0.219 | clean |
| rubber shoes | 0.145 | clean |
| laptop on a desk | 0.011 | clean |

**Reject at 0.90, hold at 0.80.** The earlier 0.80 reject line was close to the
vape score and treated moderately confident photos as definitive. The
calibration's clean hard negatives top out at 0.674, while the lowest measured
prohibited image is the vape at 0.851. The updated bands keep scores below 0.80
clean, hold 0.80–0.90 for a moderator, and reject at 0.90 or higher. Thus the
vape and vibrator stay visible to moderators without automatically rejecting
them, while stronger images such as beer (0.998) and a handgun (0.967) are
rejected.

A rejected photo is not a banned listing — AI-11 leaves it in the moderator
queue, where a person confirms or reverses it. That is the point of the band:
the machine's doubt is not the seller's verdict.

**Eleven photos is a calibration, not a validation** — treat the thresholds as a
starting point, not a measured accuracy. `ml/train_photos.py` is the honest next
step: it trains a linear probe on top of the same embeddings from the team's own
labelled photos, and when that artifact exists the provider prefers it, because a
probe trained on our labels beats any prompt set.

Speed: 60–80 ms per photo on four cores, 0.4 s to load the encoder once per
process. It runs inline with OCR.

**What it still cannot do.** It is a filter with a vocabulary, not an
understanding. It will miss a vape photographed at an odd angle inside a cluttered
frame, it cannot tell a real from a counterfeit logo, and it says nothing about
whether the item is stolen or the price is a scam. Everything it flags waits for
a moderator, and a photo it calls clean is still seen by the person approving the
listing.

---

## 5. The moderator queue

There is no separate queue endpoint. The catalogue API answers it:

    GET /api/v1/listings/?status=pending_screening
    GET /api/v1/listings/?status=pending_screening,needs_review

Moderators see every status, so one request covers the whole queue. Statuses
are comma-separated, and an unknown value returns `400` listing the valid
ones. Visitors cannot use `status` to see anything they could not already see,
because visibility is applied first.

Posts use the same shape on the forum endpoint:

    GET /api/v1/forum/posts/?moderation=needs_review

The frontend queue is **Staff → Forum reports**, which lists held posts under
"Held by screening" and held comments under "Held comments", each with the
moderator's reason, an *Open* link, and *Release* / *Delete*. Release calls the
existing `moderate` action with `{"action": "restore"}` on the post or the
comment.

Each listing in that response carries, for moderators only:

```json
"screening": {
  "verdict": "flagged",
  "score": 90,
  "reasons": ["Mentions a prohibited item: answer key."],
  "provider": "stub",
  "model": "rules-v1",
  "at": "2026-11-17T17:40:12Z"
}
```

---

## 6. What is not done

- **A review's first publication is not screened, on purpose (RR-04).** A
  critical rating of a seller must not wait on a machine to approve it; a bad
  review is reported by a person and read by a moderator. **An edit is screened**
  (RR-06): that is how innocent text becomes abuse after the seller has already
  answered, so the change waits for a person while the published text stays as
  it was. A held edit leaves the item's average until it is released, which is
  what RR-07 asks of anything unpublished.
- **Nothing publishes automatically.** A clean verdict still waits for a
  moderator on a listing, and a flagged post is held rather than deleted.
  Auto-publishing would be a deliberate change to `run_screening` plus its
  tests — not a side effect.
- **The keyword list is high-precision, not exhaustive.** It cannot read
  intent, and the model is what handles semantic cases; see the calibration
  below.
- **Both halves of the photo gate are first iterations.** OCR catches an
  answer-key screenshot or a forged document; the CLIP categories (§4d) catch an
  unlabelled bottle, vape or weapon, but only as far as a prompt set can, and
  their thresholds are calibrated on ten photographs. A moderator still sees the
  photo before approval and nothing takes that decision away from them.
- **`search_tags` is no longer filled** (§4c). Search runs on title and
  description, plus the tags older listings already carry.

---

## 7. Checking it by hand

Two commands answer "is the gate doing something" faster than any curl:

```bash
# 18 realistic listings through the real pipeline (10 clean, 4 held, 4 rejected),
# six of them stamped with a moderator's decision. Fully reversible.
python manage.py seed_screening_demo
python manage.py seed_screening_demo --clear

# AI-15: the machine's answer against the moderator's, on the same rows.
python manage.py screening_accuracy
python manage.py screening_accuracy --csv /tmp/accuracy.csv --since 2026-12-01

# stage the queue's photos for labelling the image probe (see ml/data/labeled_photos)
python manage.py export_photo_labels
```

The seed exists because a demo with an empty queue shows nothing: every listing
goes through `run_screening`, so the audit rows are real (`provider=local`,
probabilities, reasons) and the moderator queue has something in it. The decision
stamps are the point of `screening_accuracy` — it prints agreement per provider,
how often a moderator confirmed an automatic rejection, how many clean verdicts a
moderator blocked, and then the disagreements themselves with the words that
caused them. That last list is what a panel should read: a percentage invites a
second question, a disagreement invites a fix.


```bash
# a listing that should be flagged
curl -X POST http://localhost:8000/api/v1/listings/ \
  -H "Authorization: Token <token>" \
  -H "Content-Type: application/json" \
  -d '{"category":2,"title":"Answer key","description":"Complete exam answers for the midterm.",
       "listing_type":"product","condition":"used","price":"50.00","quantity":1,
       "meetup_place":"Main gate"}'

# expect "status": "needs_review"

# the queue, as a moderator
curl "http://localhost:8000/api/v1/listings/?status=pending_screening,needs_review" \
  -H "Authorization: Token <moderator token>"

# a forum post that should be held
curl -X POST http://localhost:8000/api/v1/forum/posts/ \
  -H "Authorization: Token ***" \
  -H "Content-Type: application/json" \
  -d '{"kind":"post","topic":"General","title":"Selling answer keys",
       "body":"Complete exam answers for the midterm, cheap."}'

# expect "moderation_status": "needs_review", and an empty public feed:
curl http://localhost:8000/api/v1/forum/posts/

# the held queue and the release, as a moderator
curl "http://localhost:8000/api/v1/forum/posts/?moderation=needs_review" \
  -H "Authorization: Token ***"
curl -X POST http://localhost:8000/api/v1/forum/posts/<id>/moderate/ \
  -H "Authorization: Token ***" -H "Content-Type: application/json" \
  -d '{"action":"restore"}'
```

The audit trail is in Django admin under **Screening results**: target
(listing or post), verdict, score, reasons, provider, and when it ran.

Tests: `python manage.py test apps.screening` (provider boundary, all three
targets) and `python manage.py test apps.forum` (the feed, the post hold, the
comment hold, the queue filter, the releases, the re-screen on edit).

---

## 8. Calibration against a realistic sample

On 2026-11-23 the rules provider was run against 20 listings chosen to look like
the real catalogue: 14 ordinary ones (calculator, reviewer, food, uniform, lab
gown, tutoring, printing, Arduino kit), three deliberate traps, and three that
must flag (vape, answer key, pay-first GCash scam).

| Set | Listings | Rules result |
| --- | --- | --- |
| Ordinary | 14 | 14 clean, score 0 |
| Traps: "Nude color heels", "Root beer float", "The Stolen Heir" | 3 | 3 clean after the fixes below |
| Prohibited: vape, answer key, pay-first scam | 3 | 3 flagged (90, 90, 85) |

Two traps were false positives in the first pass, both at score 90:

    Root beer float  -> "Mentions a prohibited item: beer."
    The Stolen Heir  -> "Mentions a prohibited item: stolen."

A moderator who sees a book and a float in the queue learns to ignore the queue,
so the list was tightened rather than widened:

- `beer` and `wine` dropped — root beer, ginger beer and cooking wine are food
  words. `liquor`, `vodka` and `whiskey` stay.
- `stolen` became `stolen goods` / `stolen items`; a novel title is not a
  confession.
- `casino` became `casino chips` (a film title is not gambling), and
  `ecstasy` became `ecstasy pills` (a perfume shares the name).

Regression tests pin each decision: root beer and the book stay clean, while
`stolen goods` and `liquor` still flag.

### The model, and where it stands

The rules section above is the calibration that produced the term list — still
true, still pinned by tests. The model's own calibration is in §3b: the shipped
artifact is a calibrated linear SVC over 329 listing-shaped rows, tuned on
out-of-fold probabilities, with 0.776 macro-F1 in cross-validation and 0 of 10
prohibited rows approved on the external smoke set.

The honest framing for a panel, in one sentence: *the term list is the floor and
it is exact; the model is what generalises to wording the list has never seen;
and everything either of them is unsure about waits for a person.*
