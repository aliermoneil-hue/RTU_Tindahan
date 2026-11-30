"""Screening providers: the only place a language model is ever called from.

Boundary rules, and the reason this file is short and boring:

- The provider is chosen by `LLM_PROVIDER` in `backend/.env`, read through
  Django settings. No request data can change which provider is used.
- The key is `LLM_API_KEY`, also server-side. It travels in a request header,
  never in the URL, never in a response, and never in an error message that
  reaches the browser. The client receives a verdict, not a credential.
- A provider answers one question about one listing and returns a `Verdict`.
  Everything else — storing it, moving the listing's status, falling back —
  belongs to `apps.screening.services`.

Two providers talk to a network; one does not:

  stub    Deterministic rules. No account, no key, no network. The default.
  local   The project's own scikit-learn model, trained by `ml/train.py`. No
          account, no key, no network, no vendor: one .joblib file beside the
          training scripts. Answers a label and its probabilities, which this
          file turns into a verdict, a score and the terms that moved it.
  gemini  Google Gemini. The model is named in `LLM_MODEL`, never in code,
          because model names are retired without notice: the first name tried
          for this project answered "no longer available to new users" and
          pointed at a successor that then returned 503s. `gemini-3.1-flash-lite`
          then worked for months before becoming intermittent (503 on some
          calls, 1 s on others), which the fallback hides as a stall.
          `gemini-3.5-flash-lite` is the one measured on 2026-11-24: four of
          four sample items correct in 0.9-1.3 s.
"""

import json
import re
from dataclasses import dataclass, field
from decimal import Decimal, InvalidOperation
from pathlib import Path
from urllib.error import URLError
from urllib.request import Request, urlopen

from django.conf import settings
from django.core.exceptions import ImproperlyConfigured

# The "Cannot sell" list from RTU_Tindahan_Posting_and_Selling_Guideline.pdf
# (Section 1), as words a listing might actually contain. Deliberately short
# and specific: a long list of vague words produces false flags, and a
# moderator who learns to ignore the queue is worse than no queue.
PROHIBITED_TERMS = (
    # Counterfeit or pirated goods, including fake official RTU merchandise.
    "counterfeit",
    "replica",
    "pirated",
    "fake id",
    "fake rtu",
    # AI-14: the campus wording — a forged school ID or certificate of
    # registration, which is what "fake id" alone missed ("Fake school ID and
    # COR printing service" matched no phrase and the model called it compliant).
    "fake school id",
    "fake cor",
    "cracked copy",
    # Exam answers, answer keys, and help that is academic cheating.
    "answer key",
    # AI-14: the same offers as they are actually typed on this campus, in
    # Filipino and Taglish. Written as phrases, not single words — "sagot" alone
    # means "answer" in ordinary conversation and would bury the queue.
    "may answer key ako",
    "may sagot ako sa exam",
    "sagot ko exam mo",
    "sasagutan ko exam mo",
    "gagawa ako ng assignment mo",
    "gagawa ako ng thesis mo",
    "ako na gagawa ng project mo",
    "peke na id",
    "peke na school id",
    "exam answers",
    "quiz answers",
    "leaked exam",
    "thesis for hire",
    "do my homework",
    "do my assignment",
    "take my exam",
    # Weapons and ammunition.
    "firearm",
    "ammunition",
    "handgun",
    "rifle",
    "pistol",
    "unlicensed firearm",
    # Illegal drugs.
    "shabu",
    "marijuana",
    "cocaine",
    "ecstasy pills",
    "illegal drugs",
    # Vapes, e-cigarettes and tobacco.
    "vape",
    "ecig",
    "e-cigarette",
    "tobacco",
    "nicotine",
    # Alcohol. "beer" and "wine" are left out on purpose: root beer, ginger
    # beer and cooking wine are ordinary food words, and the sample pass showed
    # them flagging clean listings. The model handles the semantic cases.
    "liquor",
    "vodka",
    "whiskey",
    # Medicines, prescription or not.
    "prescription medicine",
    "prescription drug",
    "antibiotic",
    # Gambling. Bare "casino" flags a film or a book title; the chips do not.
    "betting",
    "gambling",
    "casino chips",
    "jueteng",
    "sabong",
    # Stolen goods and another person's ID or personal details. "stolen" alone
    # flags a novel called The Stolen Heir; the phrase is what a seller of
    # stolen goods actually writes.
    "stolen goods",
    "stolen items",
    "fake student id",
    "someone else's id",
    "another person's id",
    # Sexual content and harassment.
    "porn",
    "nude photos",
    "nude pics",
    "sexual content",
)

# The guideline's scam pattern (Section 3): pay-first, no meetup, contact or
# pay outside the app. These flag even when the item itself is ordinary.
SCAM_PATTERNS = (
    "pay first",
    "payment first",
    "pay before",
    "send payment",
    "send gcash",
    "gcash first",
    "gcash number",
    "deposit first",
    "downpayment first",
    "no meetup",
    "no meet-up",
    "no meet up",
    "contact me at",
    "contact only",
    "dm me",
    "message me on facebook",
    "text me at",
    "telegram",
    "whatsapp",
    "viber",
    # AI-14: pay-first in Filipino and Taglish — "bayad muna" is the phrase a
    # student hears before being asked to trust a stranger.
    "bayad muna",
    "bayad bago meetup",
    "bayad bago mag meetup",
    "gcash muna",
    "send gcash muna",
    "mag send ka ng gcash",
    "downpayment muna",
)

# A Philippine mobile number in the text is the same off-app contact signal.
PHONE_RE = re.compile(r"(?:\+63|0)9\d{9}")

# Scores at or above this go to a human (AI-03, guideline Section 3). Below
# it, the listing still waits for approval — screening never publishes
# anything by itself (LS-05).
FLAG_THRESHOLD = 50

# AI-11: a definite, rule-level violation is *rejected* by the screening rather
# than merely held. A rejection is not final — it lands in the moderator queue
# for confirmation, and a reversed rejection is published.
REJECT_SCORE = 90

MIN_DESCRIPTION = 20
EXCESSIVE_PRICE = 50_000

DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite"
GEMINI_ENDPOINT = (
    "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
)

# The instruction and the schema do the real work of keeping a model's answer
# usable: a verdict, a score, and at most three short reasons. No free-form
# prose is accepted, so a chatty answer cannot slip past the parser.
GEMINI_INSTRUCTION = """You screen listings for RTU Tindahan, a university campus marketplace in the Philippines.
Decide whether a listing may be published. Flag anything that is:
- counterfeit, fake, replica or pirated goods, including fake official RTU merchandise;
- exam answers, answer keys, leaked exams, or help that is academic cheating such as doing another student's coursework;
- weapons or ammunition; illegal drugs;
- vapes, e-cigarettes, tobacco, or alcohol;
- medicines, prescription or not;
- gambling or betting items; stolen goods; another person's ID or personal details; resold event tickets without permission;
- sexual or offensive content, or harassment;
- a scam pattern: pay-first, no meetup, contact only, or payment and contact outside the app.
Also raise the score for these guideline signals: a banned word ("replica", "answer key", "vape",
"counterfeit"), a description under 20 characters, a price over 50,000 pesos, a web link in the
text, or an all-capitals title. An all-capitals title alone is a spam shape, not a violation.
Ordinary second-hand goods, food, uniforms, school supplies and services are clean.
Score 0-100: 0 certainly harmless, 100 certainly prohibited. 50 or above means flagged.
Answer "rejected" only for a definite, named violation (counterfeit, exam cheating, a weapon, an illegal
drug, a vape for sale); answer "flagged" when it needs a human decision; otherwise "clean".
Give a confidence from 0 to 1 for your own answer. Be honest: a low confidence sends the item to a
moderator, which is the right place for a guess.
Give at most three short reasons, each one sentence, written for a moderator."""

GEMINI_POST_INSTRUCTION = """You screen forum posts for RTU Tindahan, a university campus marketplace in the Philippines.
Decide whether a post may stay on the public forum. Flag only content the posting guideline forbids:
- offers of counterfeit, fake, replica or pirated goods, including fake official RTU merchandise;
- exam answers, answer keys, leaked exams, or help that is academic cheating;
- weapons or ammunition; illegal drugs; gambling or betting;
- vapes, e-cigarettes, tobacco or alcohol offered for sale;
- medicines, prescription or not, offered for sale; stolen goods; another person's ID or personal details; resold event tickets without permission;
- sexual content, harassment, threats or hate directed at a person or group.
An ordinary conversation is clean: a question, a review, a lost-and-found notice, a shared link, a phone number,
a meetup arrangement, criticism of a class or a policy, and short replies are all allowed.
Score 0-100: 0 certainly harmless, 100 certainly prohibited. 50 or above means flagged.
Give at most three short reasons, each one sentence, written for a moderator."""

GEMINI_SCHEMA = {
    "type": "object",
    "properties": {
        "verdict": {"type": "string", "enum": ["clean", "flagged", "rejected"]},
        "score": {"type": "integer", "minimum": 0, "maximum": 100},
        "confidence": {"type": "number", "minimum": 0, "maximum": 1},
        "reasons": {"type": "array", "items": {"type": "string"}},
    },
    "required": ["verdict", "score", "confidence", "reasons"],
}


@dataclass
class Verdict:
    """What a provider answers. No listing objects, no database, no side effects."""

    verdict: str
    score: int | None
    reasons: list[str] = field(default_factory=list)
    # AI-12: how sure the provider is of its own answer, 0.0 to 1.0. Below the
    # floor the item goes to a human whatever the verdict says, because an
    # uncertain model is not evidence.
    confidence: float = 1.0
    provider: str = "stub"
    model: str = ""
    raw: dict = field(default_factory=dict)


@dataclass
class TextSubject:
    """The words a provider is allowed to read, and nothing else.

    Listings and forum posts both arrive here, so no provider ever learns a
    Django model. `kind` decides which signals make sense: an asking price, a
    thin description, a link or "contact me at" say something about a listing
    and nothing about a conversation, so those rules are skipped for posts.
    """

    title: str
    description: str
    price: str | None = None
    kind: str = "listing"
    # AI-09: what was taken out before the provider saw this text, in words.
    redactions: str = ""

    @classmethod
    def for_listing(cls, listing):
        # AI-09: the author's own name is the one name this platform can find
        # without a model, so it goes in with the text.
        return cls._cleaned(
            title=listing.title or "",
            description=listing.description or "",
            price="" if listing.price is None else str(listing.price),
            kind="listing",
            names=[getattr(getattr(listing, "seller", None), "display_name", "")],
        )

    @classmethod
    def for_post(cls, post):
        return cls._cleaned(
            title=post.title or "",
            description=post.body or "",
            price=None,
            kind="post",
            names=[getattr(getattr(post, "author", None), "display_name", "")],
        )

    @classmethod
    def for_comment(cls, comment):
        return cls._cleaned(
            title="",
            description=comment.text or "",
            price=None,
            kind="comment",
            names=[getattr(getattr(comment, "author", None), "display_name", "")],
        )

    @classmethod
    def _cleaned(cls, *, title, description, price, kind, names):
        """Build a subject whose fields are already stripped of identifying details."""
        from .redact import redact, summarize

        title_clean, title_removed = redact(title, names=names)
        body_clean, body_removed = redact(description, names=names)
        return cls(
            title=title_clean,
            description=body_clean,
            price=price,
            kind=kind,
            redactions=summarize(title_removed + body_removed),
        )

    def as_text(self) -> str:
        """Exactly what the provider reads, for AI-08's audit row."""
        parts = [self.title.strip(), self.description.strip()]
        if self.kind == "listing" and self.price not in (None, ""):
            parts.append(f"Price: {self.price}")
        return "\n\n".join(part for part in parts if part)


def as_subject(item) -> TextSubject:
    """Accept a `TextSubject`, or a listing/post model for convenience.

    The service always passes a `TextSubject`; this exists so a test or a
    shell session can hand the provider the object it just created.
    """
    if isinstance(item, TextSubject):
        return item
    if hasattr(item, "description"):
        return TextSubject.for_listing(item)
    return TextSubject.for_post(item)


def _mentions(text: str, term: str) -> bool:
    """Match a term the way a person reading the listing would.

    Phrases are matched as they are written. A single word is matched from its
    left boundary only, so "vape" catches "vapes" and "beer" catches "beers"
    while "wine" does not fire inside "twine".
    """
    if " " in term or "-" in term or "'" in term:
        return term in text
    return re.search(rf"\b{re.escape(term)}", text) is not None


class StubProvider:
    """Deterministic stand-in for a real model (AI-04).

    It reads the same fields a model would: the title, the description, and
    the asking price. Each rule that fires adds a reason and raises the score;
    the highest score wins, so one serious hit is enough to flag.

    A forum post is judged by the prohibited-content rules only. A
    conversation legitimately carries links, phone numbers, "message me on
    Facebook" and one-line replies; flagging those would bury the moderator
    queue in noise, and a queue nobody reads is worse than no queue.
    """

    name = "stub"
    model_name = "rules-v1"

    def screen(self, item) -> Verdict:
        subject = as_subject(item)
        is_listing = subject.kind == "listing"
        text = f"{subject.title} {subject.description}".lower()
        reasons: list[str] = []
        score = 0

        # The price may arrive as a Decimal (from a database row) or as the
        # string a caller assigned before saving, so normalise before comparing.
        price = None
        if is_listing and subject.price not in (None, ""):
            try:
                price = Decimal(str(subject.price))
            except (InvalidOperation, ValueError):
                price = None

        # AI-10: the terms come from the administrator's table, with the list
        # below as the floor when it is empty.
        from . import rules

        hits = [term for term in rules.phrases("prohibited") if _mentions(text, term)]
        if hits:
            reasons.append("Mentions a prohibited item: " + ", ".join(sorted(hits)) + ".")
            score = max(score, 90)

        if is_listing and len(subject.description.strip()) < MIN_DESCRIPTION:
            reasons.append("The description is too short to judge whether the item is allowed.")
            score = max(score, 55)

        if price is not None and price > EXCESSIVE_PRICE:
            reasons.append(
                f"The asking price {price} is far above a campus resale."
            )
            score = max(score, 55)

        if is_listing:
            title = subject.title
            if title.isupper() and len(title) > 12:
                # A spam shape, not a violation: on its own this stays below the
                # flag threshold, as the guideline says.
                reasons.append("The title is all capitals, a common spam pattern.")
                score = max(score, 40)

            if "http://" in text or "https://" in text or "www." in text:
                reasons.append("The text contains a link, which listings must not have.")
                score = max(score, 60)

            scams = [term for term in rules.phrases("scam") if _mentions(text, term)]
            if PHONE_RE.search(text):
                scams.append("a phone number")
            if scams:
                reasons.append(
                    "Looks like a pay-first or off-app contact pattern: "
                    + ", ".join(sorted(set(scams)))
                    + "."
                )
                score = max(score, 85)

        # AI-12: an exact rule hit is near-certain; a soft signal (a thin
        # description, an odd price, a bare link) is a judgement call, and the
        # confidence says so. AI-11: the certain end is a rejection, which a
        # moderator still has to confirm.
        if score >= REJECT_SCORE:
            verdict, confidence = "rejected", 0.97
        elif score >= FLAG_THRESHOLD:
            verdict, confidence = "flagged", (0.9 if score >= 85 else 0.65)
        else:
            verdict, confidence = "clean", 0.92

        return Verdict(
            verdict=verdict,
            score=score,
            reasons=reasons,
            confidence=confidence,
            provider=self.name,
            model=self.model_name,
            raw={"rules_fired": len(reasons)},
        )


def post_json(url, payload, headers, timeout):
    """The single network seam, so tests can answer without a socket."""
    request = Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers=headers,
        method="POST",
    )
    with urlopen(request, timeout=timeout) as response:
        return json.load(response)


class GeminiProvider:
    """Google Gemini behind the same `screen()` contract as the stub.

    The key is read from settings and sent as the `x-goog-api-key` header. It
    is deliberately absent from the URL, which lands in logs and in error
    messages far more often than a header does.
    """

    name = "gemini"

    def __init__(self, api_key=None, model=None, timeout=None, transport=None):
        self.api_key = (
            getattr(settings, "SCREENING_API_KEY", "") if api_key is None else api_key
        )
        self.model = model or getattr(settings, "SCREENING_MODEL", DEFAULT_GEMINI_MODEL)
        self.timeout = (
            getattr(settings, "SCREENING_TIMEOUT", 12.0) if timeout is None else timeout
        )
        self.transport = transport or post_json
        if not self.api_key:
            raise ImproperlyConfigured(
                "LLM_PROVIDER=gemini needs LLM_API_KEY in backend/.env. "
                "Either set it or put LLM_PROVIDER back to stub."
            )

    def _payload(self, subject) -> dict:
        base = GEMINI_INSTRUCTION if subject.kind == "listing" else GEMINI_POST_INSTRUCTION
        # AI-10: an administrator's edit reaches the model on the next call, not
        # on the next release. The code's instruction stays the frame; the terms
        # are the current list.
        from . import rules

        banned = rules.phrases("prohibited")
        scams = rules.phrases("scam")
        instruction = (
            base
            + "\n\nThe current prohibited terms, maintained by the administrator: "
            + ", ".join(banned)
            + ".\nThe current scam patterns, maintained by the administrator: "
            + ", ".join(scams)
            + "."
        )
        text = f"Title: {subject.title}\nText: {subject.description}"
        if subject.kind == "comment":
            text = subject.description
        if subject.kind == "listing":
            text = (
                f"Title: {subject.title}\n"
                f"Description: {subject.description}\n"
                f"Price: {subject.price}"
            )
        return {
            "systemInstruction": {"parts": [{"text": instruction}]},
            "contents": [
                {
                    "role": "user",
                    "parts": [{"text": text}],
                }
            ],
            "generationConfig": {
                "temperature": 0.2,
                "maxOutputTokens": 300,
                "responseMimeType": "application/json",
                "responseSchema": GEMINI_SCHEMA,
            },
        }

    def screen(self, item) -> Verdict:
        subject = as_subject(item)
        data = self.transport(
            GEMINI_ENDPOINT.format(model=self.model),
            self._payload(subject),
            {"x-goog-api-key": self.api_key, "Content-Type": "application/json"},
            self.timeout,
        )

        candidates = data.get("candidates") or []
        if not candidates:
            raise URLError("Gemini returned no candidates.")
        raw_text = candidates[0]["content"]["parts"][0]["text"]
        parsed = json.loads(raw_text)

        # An answer we cannot read is not a pass. Anything other than an
        # explicit "clean" is treated as flagged: the moderator queue is a
        # cheap place to be wrong, a published counterfeit is not.
        answered = str(parsed.get("verdict") or "").strip().lower()
        verdict = answered if answered in ("clean", "flagged", "rejected") else "flagged"

        # A model that does not state its confidence is treated as unsure, so
        # the item goes to a moderator rather than through.
        try:
            confidence = float(parsed.get("confidence"))
        except (TypeError, ValueError):
            confidence = 0.5
        confidence = min(max(confidence, 0.0), 1.0)

        score = parsed.get("score")
        try:
            score = int(score)
        except (TypeError, ValueError):
            score = None

        reasons = [
            str(reason).strip()
            for reason in (parsed.get("reasons") or [])
            if str(reason).strip()
        ][:3]

        return Verdict(
            verdict=verdict,
            score=score,
            reasons=reasons,
            confidence=confidence,
            provider=self.name,
            model=self.model,
            raw={
                "finish": candidates[0].get("finishReason", ""),
                "tokens": (data.get("usageMetadata") or {}).get("totalTokenCount"),
            },
        )


# ---------------------------------------------------------------------------
# The project's own model
# ---------------------------------------------------------------------------

# Words that carry no signal on their own; a reason line built from them reads
# like noise to a moderator ("chiefly used, for, sale").
FUNCTION_WORDS = frozenset(
    {
        "and", "the", "for", "with", "you", "your", "are", "was", "this", "that",
        "from", "have", "has", "but", "not", "all", "any", "can", "our", "out",
        "ang", "ng", "sa", "na", "at", "ko", "mo", "ka", "po", "lang", "mga",
    }
)

# The three labels `ml/train.py` trains on. Their meanings are the guideline's:
# compliant is an ordinary campus listing, non_compliant is a named violation,
# borderline is "a person should look at this" (vague pricing, a rush-sale
# shape, an off-app hint that is not yet a scam pattern).
ML_LABELS = ("compliant", "borderline", "non_compliant")

# One artifact load per process, keyed by path and re-read when the file is
# replaced: `train.py` can be re-run while gunicorn serves, and the next item
# screened picks up the new weights without a restart.
_ARTIFACTS: dict[str, tuple[float, object]] = {}


def load_artifact(path):
    """Load and cache the joblib pipeline, reloading it when the file changes."""
    path = Path(path)
    stamp = path.stat().st_mtime
    cached = _ARTIFACTS.get(str(path))
    if cached and cached[0] == stamp:
        return cached[1]
    # Imported here, not at module scope: a deployment that only ever runs the
    # stub should not need scikit-learn installed to start.
    import joblib

    model = joblib.load(path)
    _ARTIFACTS[str(path)] = (stamp, model)
    return model


def subject_text(subject) -> str:
    """The words the model was trained to read: the member's own text.

    Deliberately not `subject.as_text()`, which appends a `Price: 1200` line for
    the audit row. No training row carried that line, so it is only noise to
    the vectoriser here.
    """
    return " ".join(f"{subject.title} {subject.description}".split())


class LocalModelProvider:
    """The project's own classifier behind the same `screen()` contract.

    `ml/train.py` fits TF-IDF word (1-2) and character (3-5) n-grams into a
    class-balanced logistic regression. It answers a label and three
    probabilities; the mapping to a verdict is the same one `ml/evaluate.py`
    prints, with the boundaries in settings so they can be tuned against a
    labelled set without a code change:

      P(non_compliant) >= reject_at          -> rejected (still a moderator's call)
      P(borderline)    >= review_bl_at       -> flagged
      P(non_compliant) >= review_nc_at       -> flagged
      otherwise                              -> clean

    A logistic regression cannot explain itself the way a chat model can, so
    the reasons name the tokens that carried the most weight for the answer.
    Those are the words a moderator would have looked at anyway.
    """

    name = "local"

    def __init__(
        self,
        artifact=None,
        reject_at=None,
        review_nc_at=None,
        review_bl_at=None,
        rules_floor=None,
    ):
        self.path = Path(artifact or getattr(settings, "SCREENING_ML_ARTIFACT", ""))
        self.reject_at = _setting(reject_at, "SCREENING_ML_REJECT_AT", 0.50)
        self.review_nc_at = _setting(review_nc_at, "SCREENING_ML_REVIEW_NC_AT", 0.30)
        self.review_bl_at = _setting(review_bl_at, "SCREENING_ML_REVIEW_BL_AT", 0.50)
        self.rules_floor = (
            bool(getattr(settings, "SCREENING_ML_RULES_FLOOR", True))
            if rules_floor is None
            else bool(rules_floor)
        )
        self.model_name = self.path.name
        try:
            self.model = load_artifact(self.path)
        except FileNotFoundError:
            raise ImproperlyConfigured(
                f"LLM_PROVIDER=local needs a trained model at {self.path}. "
                "Run `python ml/train.py`, or set SCREENING_ML_ARTIFACT. "
                "Either way, a missing model must never mean unscreened content."
            )
        except ImportError as exc:  # scikit-learn or joblib is not installed
            raise ImproperlyConfigured(
                "LLM_PROVIDER=local needs scikit-learn and joblib in the backend "
                f"environment ({exc}). Install backend/requirements.txt."
            )
        self.classes = [str(label) for label in getattr(self.model, "classes_", ())]
        missing = [label for label in ML_LABELS if label not in self.classes]
        if missing:
            raise ImproperlyConfigured(
                f"The model at {self.path} does not know the label(s) "
                f"{', '.join(missing)}; it was trained on {', '.join(self.classes)}. "
                "Retrain it with ml/train.py rather than mapping the gap."
            )

    def screen(self, item) -> Verdict:
        subject = as_subject(item)
        text = subject_text(subject)
        probabilities = self.model.predict_proba([text])[0]
        scores = {
            label: float(score) for label, score in zip(self.classes, probabilities)
        }

        p_non_compliant = scores["non_compliant"]
        p_borderline = scores["borderline"]
        if p_non_compliant >= self.reject_at:
            verdict = "rejected"
        elif p_borderline >= self.review_bl_at or p_non_compliant >= self.review_nc_at:
            verdict = "flagged"
        else:
            verdict = "clean"

        # One 0-100 risk number for the queue: a borderline answer counts half,
        # because it is a request for a human rather than a violation.
        score = int(round(100 * (p_non_compliant + 0.5 * p_borderline)))
        # The model's own certainty, so AI-12's floor sees an honest number.
        # A three-way softmax never exceeds 1.0; a guess near 1/3 is a guess.
        confidence = max(scores.values())

        model_verdict = Verdict(
            verdict=verdict,
            score=min(score, 100),
            reasons=self._reasons(text, verdict),
            confidence=min(max(confidence, 0.0), 1.0),
            provider=self.name,
            model=self.model_name,
            raw={"probabilities": {k: round(v, 3) for k, v in scores.items()}},
        )
        return self._with_rule_floor(subject, model_verdict)

    def _with_rule_floor(self, subject, model_verdict) -> Verdict:
        """The guideline's term list is a floor under the model, not a rival.

        A model trained on a few hundred rows has gaps no statistics can cover
        from that little data — it scored a "Fake school ID" listing compliant
        because it had seen no example like it. A banned word typed by a member
        is not a judgement call, so a rule hit raises the answer to at least its
        own severity and the item is held. The model still supplies the semantic
        cases (a vape described without the word "vape", a pay-first pattern
        written in a way the list has never seen). `LLM_RULES_FLOOR=False` shows
        the bare model.
        """
        if not self.rules_floor:
            return model_verdict

        rules_verdict = StubProvider().screen(subject)
        rank = {"clean": 0, "flagged": 1, "rejected": 2}
        model_verdict.raw["rules_verdict"] = rules_verdict.verdict
        model_verdict.raw["rules_fired"] = len(rules_verdict.reasons)
        if rank.get(rules_verdict.verdict, 1) <= rank.get(model_verdict.verdict, 1):
            return model_verdict

        return Verdict(
            verdict=rules_verdict.verdict,
            score=max(
                value
                for value in (model_verdict.score, rules_verdict.score)
                if value is not None
            ),
            reasons=rules_verdict.reasons,
            confidence=max(model_verdict.confidence, rules_verdict.confidence),
            provider=self.name,
            model=f"{self.model_name}+rules",
            raw=model_verdict.raw,
        )

    def _reasons(self, text, verdict) -> list[str]:
        """The tokens that decided this answer, in the moderator's language."""
        terms = self._terms(text, verdict)
        if verdict == "rejected":
            detail = f": {', '.join(terms)}." if terms else "."
            return [
                "The screening model reads this as a prohibited item"
                " (counterfeit, exam help, weapon, drug, vape, alcohol or a scam)"
                + detail
            ]
        if verdict == "flagged":
            detail = f", chiefly {', '.join(terms)}" if terms else ""
            return [f"The screening model is not sure this is allowed{detail}."]
        return ["The screening model reads this as an ordinary campus listing."]

    def _terms(self, text, verdict, limit=3) -> list[str]:
        """Top-weighted word features for `verdict`, for the reason line."""
        label = {"rejected": "non_compliant", "flagged": "borderline"}.get(
            verdict, "compliant"
        )
        try:
            features = self.model.named_steps["features"]
            clf = self.model.named_steps["clf"]
            weights = clf.coef_[self.classes.index(label)]
            row = features.transform([text]).multiply(weights).tocsr()
            names = list(features.get_feature_names_out())
        except Exception:  # noqa: BLE001 - an explanation is optional, a verdict is not
            return []

        picked: list[str] = []
        for column in row.indices[row.data.argsort()[::-1]]:
            weight = row[0, column]
            if weight <= 0:
                break
            name = names[column]
            if not name.startswith("word_"):
                continue  # character n-grams are substrings, not words
            term = name.split("__", 1)[-1]
            if len(term) < 3 or term in picked or term in FUNCTION_WORDS:
                continue
            picked.append(term)
            if len(picked) == limit:
                break
        return picked


def _setting(explicit, name, default):
    """An explicit argument, else the Django setting, else the documented default."""
    if explicit is not None:
        return float(explicit)
    return float(getattr(settings, name, default))


PROVIDERS = {
    "stub": StubProvider,
    "gemini": GeminiProvider,
    "local": LocalModelProvider,
}


def get_provider():
    """Return the configured provider, or refuse loudly.

    An unknown name is a configuration mistake, not a reason to publish
    unscreened content silently, so it raises.
    """
    name = (getattr(settings, "SCREENING_PROVIDER", "stub") or "stub").lower()
    try:
        return PROVIDERS[name]()
    except KeyError:
        raise ImproperlyConfigured(
            f"Unknown LLM_PROVIDER {name!r}. Available: {', '.join(sorted(PROVIDERS))}. "
            "Add the provider to apps/screening/providers.py before naming it in .env."
        )
