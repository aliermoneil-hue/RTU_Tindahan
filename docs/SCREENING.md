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
Gemini is asked for its own confidence, and an answer that omits one is treated
as 0.5, so it goes to a person.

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
    SCREENING_ML_ARTIFACT=/path/to/ml/artifacts/screening_model_v1.joblib   # optional
    LLM_RULES_FLOOR=True

`ml/train.py` fits a scikit-learn pipeline — TF-IDF over word 1-2 grams and
character 3-5 grams, into a class-balanced logistic regression — over the
labelled set in `ml/data/screening_dataset_v1.csv` (305 rows: 124 compliant,
116 borderline, 65 non_compliant) and writes
`ml/artifacts/screening_model_v1.joblib`. `ml/evaluate.py` scores it and prints
the mismatches; `ml/README.md` is the retraining recipe.

The model answers one of three labels with a probability each. The provider
turns that into the same `Verdict` every other provider returns:

| Model answer | Condition | Verdict |
| --- | --- | --- |
| `non_compliant` | `P(nc) ≥ 0.50` (`SCREENING_ML_REJECT_AT`) | `rejected` |
| `borderline` | `P(borderline) ≥ 0.50` (`SCREENING_ML_REVIEW_BL_AT`) | `flagged` |
| any | `P(nc) ≥ 0.30` (`SCREENING_ML_REVIEW_NC_AT`) | `flagged` |
| `compliant` | otherwise | `clean` |

Those three numbers are the boundaries `ml/evaluate.py` prints, kept in
`backend/.env` so they can be tuned against a labelled set without a code
change. The stored `score` is `100 × (P(nc) + 0.5 × P(borderline))` — one
0-100 risk figure for the queue — and `confidence` is the model's own highest
probability, so AI-12's `LLM_CONFIDENCE_FLOOR` reads an honest number. A
three-way softmax never exceeds 1.0 and a guess sits near 0.34, which is why
unfamiliar text lands `flagged` rather than clean: that is the intended
behaviour, not a defect.

**The term list is a floor, not a rival.** After the model answers, the
guideline's prohibited-term and scam lists run exactly as they do in the stub,
and a rule hit raises the answer to at least its own severity. The audit row
then names `screening_model_v1.joblib+rules` in `model_name` and carries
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

**Measured, on 2026-11-30.** `ml/train.py` on the 80/20 split prints CV
macro-F1 0.674 (± 0.044) and held-out accuracy 0.85, with `non_compliant`
precision and recall 1.00 and no non-compliant row missed. On the held-out
30-row smoke set `ml/data/smoke_test_v1.csv` it labels 70 % correctly and
agrees with the intended approve/review/reject action 73 % of the time, and 9
of its 10 `non_compliant` rows are caught. Report both numbers when asked; the
smoke set is the honest one, and the misses are exactly why the term floor and
the confidence gate exist. Retraining the same data reproduces the shipped
artifact: identical labels and a maximum probability difference of 4e-16.

**What it does not do.** It reads text only — no pictures (see 4c), no
session context, no member history. It cannot see a photo of a fake ID, and it
will not invent a semantic reading of wording no example in the set resembles.
Retraining with more rows is the fix for both, not a bigger prompt.

---

## 4. Gemini (the previous provider, still shipped)

    LLM_PROVIDER=gemini
    LLM_API_KEY=<the key>
    LLM_MODEL=gemini-3.5-flash-lite
    LLM_TIMEOUT=6
    LLM_FALLBACK=True

`GeminiProvider` sends the title, description, and price with a system
instruction and a response schema, so the answer comes back as JSON with a
verdict, a score, and at most three reasons written for a moderator. Measured
on this project's machine: 0.9–1.8 seconds per listing and per post, about 160
tokens each, which is why the whole create request lands in under 2 s.

`LLM_TIMEOUT=6` is deliberate. Screening runs inline, so the timeout is the
worst-case wait a member pays when the provider is down; 6 s is long enough for
a slow-but-working call and short enough that the rules fallback answers before
anyone assumes the form is broken. Twelve seconds was the old value and it was
felt on every post.

**The model name lives in `.env`, never in code, and is taken from the
provider's own model list.** That is not fussiness. The first name tried here
was `gemini-2.5-flash`; the API answered *"no longer available to new users"*
and pointed at a successor that then returned `503 UNAVAILABLE` for minutes at
a time. `gemini-3.1-flash-lite` then served 6 of 6 test listings correctly for
months, but on 2026-11-24 it began answering `503` on some calls while staying
available on others — a flaky model is worse than a retired one, because the
fallback hides it behind a 6-second stall. `gemini-3.5-flash-lite` was measured
on the same day at 0.9–1.3 s with 4 of 4 correct verdicts (clean listing,
answer-key listing, ordinary post, vape post), and is the one now in `.env`.
When a model is retired again, change one line in `.env` — and check the list
first:

    curl -s -H "x-goog-api-key: $KEY" \
      "https://generativelanguage.googleapis.com/v1beta/models?pageSize=200" \
      | grep -o '"name": "models/[^"]*"' | sort

The key travels in the `x-goog-api-key` header, never in the query string — a
URL ends up in logs and error messages far more often than a header does.

### When the provider fails

`LLM_FALLBACK=True` (the default) means a timeout, an exhausted free tier, or a
retired model name does not leave a listing unscreened: `run_screening` catches
the failure, runs the deterministic rules instead, and records it as
`provider: "gemini+fallback"` with the sentence *"The gemini provider failed
(HTTPError), so the rules check answered."*

This is safe only because screening never publishes. The worst outcome is a
flagged item reaching the moderator's pending queue instead of the review
queue, and a human still decides. With `LLM_FALLBACK=False` the same failure
sends the listing straight to `needs_review` with the error as the reason.

Verified by pointing `LLM_MODEL` at the retired name on purpose:

    provider : gemini+fallback
    verdict  : clean | score: 0
    status   : pending_screening
    reasons  : ['The gemini provider failed (HTTPError), so the rules check answered.']

### Adding a different provider

Three steps, none of them outside `providers.py`:

1. Add a class with a `name` and a `screen(self, listing) -> Verdict` method.
   Read `settings.SCREENING_API_KEY` inside it. Never accept a key as an
   argument passed down from a view.
2. Register it in the `PROVIDERS` dict at the bottom of that file.
3. Set `LLM_PROVIDER`, `LLM_MODEL`, and `LLM_API_KEY` in `backend/.env`, then run
   `python manage.py test apps.screening`. The existing tests still apply: a
   provider that raises, returns nonsense, or times out must not publish.

The suite never touches the network for this: `config/settings.py` forces
`SCREENING_PROVIDER="stub"` whenever `manage.py test` is the entry point, because
`load_dotenv()` would otherwise carry a laptop's `LLM_PROVIDER=gemini` into the
run. A test that wants the real provider pins it with `@override_settings`.

Pass the transport into the constructor when you write tests — both providers
accept one — so the suite answers from a fixture instead of the network.

Keep provider calls inside the `LLM_TIMEOUT`. A hung request in
`run_screening` hangs the seller's POST, and in `run_post_screening` it hangs
the member's post, because screening runs inline. If that becomes a real
problem the fix is a background job, not a longer timeout.

---

## 4b. What the model is allowed to read (AI-09), and the log of it (AI-08)

Before any text leaves the building it is cleaned. `apps/screening/redact.py` runs on
the way into `TextSubject`, so no provider — stub or Gemini — can be handed the raw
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
gone*, not that the text is anonymous. `docs/PRIVACY.md` and the screening notice
members see say the same thing in plainer words.

Proved against the live service with the configured Gemini provider: a listing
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

## 4c. Pictures are screened too (an extension to AI-01)

AI-01 asks the model to check the **text** of a listing, post or comment. That left
a hole an auditor found in a minute: a listing whose words are clean and whose
photo is not went through text screening untouched. The pictures now go to the same
provider, with the same three outcomes.

What is sent: up to `SCREENING_IMAGE_MAX` (4) pictures per submission, downscaled
to 1024 px and re-encoded as JPEG first — the model does not need 4000 px, and the
re-encode drops EXIF, which on a phone photo includes the coordinates where it was
taken. Bytes are sent inline; a member's photo is never handed to a model as a
public URL.

What the model is asked: whether the **picture itself** shows something the rules
prohibit — weapons, drugs, alcohol, counterfeits, gambling, answer keys and
completed homework, sexual content, someone's ID, or an image made to harass.
Text inside the picture counts: a screenshot offering an answer key is prohibited
even though it is "just" a screenshot.

How the two verdicts become one: the worse wins, and the reasons that earned it are
kept. A clean picture leaves the text verdict exactly as it was; a flagged picture
holds the item in `needs_review`; a rejected picture rejects the listing and queues
it for a moderator (AI-11); a tie keeps both reasons, prefixed `Image:`.

**It fails closed.** No key, a timeout, an unreadable answer — each becomes
`flagged` with the reason written down ("A picture could not be checked
(TimeoutError)."), never `clean`. A model that could not be reached is not a model
that said the picture was fine. That behaviour was observed by accident during the
live test below, before the vision timeout was raised from the text timeout to 25 s.

`SCREENING_IMAGES=enforce` (default) turns it on; `off` restores text-only
screening, and the suite runs with it off unless a test opts in, so picture tests
never depend on a fake model.

### Proved live, with the real model

A listing titled "Notebook bundle" whose description read "Clean words only.
Selling my old notebooks from last semester." carried one picture reading
**"ANSWER KEY FOR SALE — Guaranteed pasado. Chat me. All subjects. Instant PDF."**
The words are clean; the picture is not. The screening row came back

    verdict: rejected | score 100 | confidence 1.0 | images_checked 1
    reasons: Image: answer key

and the listing was `rejected` and queued for a moderator. Before that, the same
upload with the vision call timing out produced `flagged` with "Image: A picture
could not be checked (TimeoutError)." — the fail-closed path, doing its job.

### What this does not claim

A vision model is a filter, not a guarantee. It reads a picture the way a hurried
moderator would: obvious prohibited content, and text inside images. It will miss
what is ambiguous, small, or deliberately obfuscated, and it says so with
`flagged` rather than `clean` when it is unsure. The moderator queue remains the
real control, which is why AI-03 keeps a clean verdict from publishing on its own.

## 4d. The same picture is read for search keywords (an extension to BD-01)

Search reads a listing's title and description, and sellers do not write what
buyers search for. A stool is posted as "Upuan", the fact that it is blue and
orange exists only in the photograph, and asking the marketplace for "blue"
answered nothing — which reads as a broken search bar, not as a missing word.

So the first picture of a new listing is asked one more question by the same
provider that screens it: *what is this, in the words a buyer would type?*
`apps/screening/keywords.py` returns a `subject` and up to eight `keywords`
(colours, material, pattern, and a brand or model only when it is legible), which
`apps/catalog/indexing.py` stores on `Listing.search_tags`. That column is
searched beside the title and description, so an item whose colour exists only
in the picture is findable without anyone typing it.

Three properties matter:

- **It never invents.** Optional empty-string fields in the response schema
  invite the model to *fill* them — one bench photo produced a 300-word
  `_none_value_not_found_…` sentinel that ran to MAX_TOKENS and carried the real
  answer off with it. The schema asks for one string and one array, and nothing
  that may be empty. An empty list is a legal answer.
- **It never blocks a post.** No key, no provider, a timeout, an unreadable
  answer: every one returns `""` and the listing is indexed on its text. The
  extractor is also run from `manage.py backfill_search_tags` for rows that
  predate the column (see §7).
- **It is asked once per picture, not once per keystroke.** The model call
  happens at post time (~1–3 s, bounded by `KEYWORDS_TIMEOUT`), and search itself
  stays a database `icontains` over three columns — instant, offline and free.

`SEARCH_KEYWORDS=0` turns the indexing off. The provider follows
`LLM_PROVIDER`, so the stub suite makes no network call and stores nothing.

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

---

## 7. Checking it by hand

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

### The model during this window

Gemini answered only a handful of the samples: the API returned `503 Service
Unavailable` or timed out on 18 of 20 with three attempts each, while the few
answers it gave were right — "Vape starter kit" flagged 100, the GCash scam
flagged 90, and ordinary listings including "Nude color heels" scored 0.

That is the fallback doing its job, not a screening failure: every listing still
received a verdict and still waits for a moderator. It is also a reminder for
the panel — if the free tier is exhausted during a demo, the queue will show
"gemini+fallback" as the provider and the deterministic rules' reasons.
