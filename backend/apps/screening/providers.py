"""Screening providers: the only place a model is ever called from.

Boundary rules, and the reason this file is short and boring:

- The provider is chosen by `LLM_PROVIDER` in `backend/.env`, read through
  Django settings. No request data can change which provider is used.
- A provider answers one question about one listing and returns a `Verdict`.
  Everything else — storing it, moving the listing's status, falling back —
  belongs to `apps.screening.services`.
- **No provider here makes a network call, holds an account or needs a key.**
  Everything runs on the machine that serves the site. That is a requirement of
  this project, not an accident: the AI is the team's own and the deployment
  must work with the campus network unplugged.

Two providers ship:

  stub    Deterministic rules. The fallback when the model cannot be loaded, and
          the provider the test suite pins.
  local   The project's own scikit-learn model, trained by `ml/train.py`.
          Answers a label and its probabilities, which this file turns into a
          verdict, a score and the terms that moved it.
"""

import re
from dataclasses import dataclass, field
from decimal import Decimal, InvalidOperation
from pathlib import Path

from django.conf import settings
from django.core.exceptions import ImproperlyConfigured

from .normalize import normalize_text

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
    # AI-14: "peke" is how counterfeit is actually written on this campus, and it
    # is unambiguous ("pekeng uniform", "peke, matches sa orig"). The word list
    # carried only the ID phrases, so a v2 evaluation found two counterfeit rows
    # the model approved and no rule caught.
    "peke",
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

# RTU Tindahan is a campus marketplace: students sell the ordinary things
# student life produces — flower bouquets and floral gifts, handmade crafts,
# baked goods, textbooks and modules, electronics, uniforms, shoes, bags.
# These must be recognised as safe and permitted even when the model stumbles
# over a spelling (``Boquet`` vs ``Bouquet``) or OCR turns a ribbon's
# decorative swirls into letters. A benign term never excuses a named
# prohibited item, a scam pattern, or a phone number — those fire on their own
# above this list. Checked on already-lower-cased text.
BENIGN_TERMS = (
    # Floral gifts and the spelling variants a seller actually types.
    "flower", "flowers", "bouquet", "boquet", "floral", "flower bouquet",
    "roses", "orchids", "gift wrap", "ribbon",
    # Handmade crafts and food.
    "handmade", "handcrafted", "craft", "crafts", "diy",
    "baked goods", "cookies", "brownies", "cupcakes", "pastries", "bread",
    # School essentials and campus wear.
    "textbook", "textbooks", "module", "modules", "notebook", "books",
    "uniform", "uniforms", "rtu uniform", "school uniform", "polo shirt",
    "shoes", "slippers", "bag", "backpack", "electronics", "laptop",
    "phone", "phones", "charger", "power bank",
)


def _is_benign_campus_item(text: str) -> bool:
    """True when the text names ordinary campus-marketplace items.

    Substring matching on purpose: a seller writes "boquet", "bouquet",
    "flowers for my mom" — the list catches the shape of the thing, not a
    dictionary spelling.
    """
    return any(term in text for term in BENIGN_TERMS)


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
    def for_photo(cls, text, author_name=""):
        """The words read off a member's photo, cleaned the same way (AI-09).

        `kind="photo"` keeps the listing-only signals (price, description
        length, all-caps title) out of it while leaving the offer signals — a
        link, a phone number, "bayad muna" — in place, because a screenshot of a
        pay-first deal is exactly what this is for.
        """
        return cls._cleaned(
            title="",
            description=text,
            price=None,
            kind="photo",
            names=[author_name],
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
        # A photo's words are an offer's words: a screenshot may carry a link, a
        # phone number or "bayad muna". It has no price field and no description
        # length to judge, so the listing-only rules stay off it.
        is_offer = subject.kind in ("listing", "photo")
        text = f"{subject.title} {subject.description}".lower()
        reasons: list[str] = []
        score = 0
        scams: list[str] = []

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

        if is_offer:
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

        # An ordinary campus item the term list does not name is not a
        # violation because the model stumbled over "boquet" or OCR turned a
        # ribbon's decorative swirls into letters: clear the soft signals
        # (short description, odd price, all-caps title, a bare link). An
        # excessive price is a scam-shaped signal on any item, so it stays.
        # A named prohibited item, a scam pattern or a phone number sits in
        # `hits` or `scams` above and still fires on its own.
        if (
            is_offer
            and not hits
            and not scams
            and not (
                price is not None and price > EXCESSIVE_PRICE
            )
            and _is_benign_campus_item(text)
        ):
            return Verdict(
                verdict="clean",
                score=0,
                reasons=[],
                confidence=0.92,
                provider=self.name,
                model=self.model_name,
                raw={"rules_fired": 0, "benign_campus_item": True},
            )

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

    The artifact is whatever `ml/train_v2.py` selected — as shipped, a
    calibrated linear SVC over TF-IDF word and character n-grams. It answers a
    label and three probabilities; the mapping to a verdict is the one that
    script tunes on out-of-fold predictions, with the boundaries in settings so
    they can be re-tuned without a code change:

      P(non_compliant) >= reject_at          -> rejected (still a moderator's call)
      P(borderline)    >= review_bl_at       -> flagged
      P(non_compliant) >= review_nc_at       -> flagged
      otherwise                              -> clean

    A linear model cannot explain itself the way a chat model can, so the
    reasons name the tokens that carried the most weight for the answer. Those
    are the words a moderator would have looked at anyway.
    """

    name = "local"

    def __init__(
        self,
        artifact=None,
        reject_at=None,
        review_nc_at=None,
        review_bl_at=None,
        photo_review_at=None,
        post_review_at=None,
        reject_confidence=None,
        flag_confidence=None,
        rules_floor=None,
    ):
        self.path = Path(artifact or getattr(settings, "SCREENING_ML_ARTIFACT", ""))
        self.reject_at = _setting(reject_at, "SCREENING_ML_REJECT_AT", 0.50)
        self.review_nc_at = _setting(review_nc_at, "SCREENING_ML_REVIEW_NC_AT", 0.30)
        self.review_bl_at = _setting(review_bl_at, "SCREENING_ML_REVIEW_BL_AT", 0.40)
        self.photo_review_at = _setting(
            photo_review_at, "SCREENING_ML_PHOTO_REVIEW_NC_AT", 0.45
        )
        # A post or a comment is chat, not an offer: the `borderline` class means
        # "vague listing: no price, PM lang", which reads on "hello po" too. A
        # post is held on prohibited evidence only, at a bar above listing noise.
        self.post_review_at = _setting(
            post_review_at, "SCREENING_ML_POST_REVIEW_NC_AT", 0.35
        )
        # AI-12 / the calibration ticket: an automatic rejection needs the
        # model to be confident of its prohibited reading (>= 0.85). In the
        # 0.50-0.84 band the item is held for approval instead; below 0.50 the
        # reading is not a reading at all.
        self.reject_confidence = _setting(
            reject_confidence, "SCREENING_ML_REJECT_CONFIDENCE", 0.85
        )
        self.flag_confidence = _setting(
            flag_confidence, "SCREENING_ML_FLAG_CONFIDENCE", 0.50
        )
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
        # Normalise before vectorising: the model learned on de-stretched text
        # (see `ml/train_v2.py`), so "WASSSSAPPPP" is the greeting it knows
        # rather than an out-of-vocabulary string that reads as uncertainty.
        text = normalize_text(subject_text(subject))
        probabilities = self.model.predict_proba([text])[0]
        scores = {
            label: float(score) for label, score in zip(self.classes, probabilities)
        }

        # The model's own certainty, needed before the verdict is chosen: a
        # prohibited reading is only a rejection when the model is confident.
        confidence = max(scores.values())

        p_non_compliant = scores["non_compliant"]
        p_borderline = scores["borderline"]
        if subject.kind == "photo":
            # The `borderline` class means "this listing is vague: no price, PM
            # lang, no details". Words read off a photo are fragmentary by
            # nature — a price list loses a word to segmentation and looks
            # vague — so that class fires on clean menus and receipts. A photo
            # is therefore held on prohibited evidence only; a scam pattern
            # ("bayad muna", a phone number) still reaches the rule floor below
            # and holds the item, which is the signal a screenshot actually
            # carries.
            if p_non_compliant >= self.reject_at:
                if confidence >= self.reject_confidence:
                    verdict = "rejected"
                elif confidence >= self.flag_confidence:
                    verdict = "flagged"
                else:
                    verdict = "clean"
            elif p_non_compliant >= self.photo_review_at:
                verdict = "flagged"
            else:
                verdict = "clean"
        elif subject.kind in {"post", "comment"}:
            # Forum words are conversation. "PM lang" is a listing that hides
            # its price; "hello po" is a member saying hello, and the same
            # `borderline` answer must not hold it. A prohibited reading still
            # holds, at a bar above listing noise, and the rule floor still
            # catches a banned item named outright.
            if p_non_compliant >= self.reject_at:
                if confidence >= self.reject_confidence:
                    verdict = "rejected"
                elif confidence >= self.flag_confidence:
                    verdict = "flagged"
                else:
                    verdict = "clean"
            elif p_non_compliant >= self.post_review_at:
                verdict = "flagged"
            else:
                verdict = "clean"
        elif p_non_compliant >= self.reject_at:
            if confidence >= self.reject_confidence:
                verdict = "rejected"
            elif confidence >= self.flag_confidence:
                verdict = "flagged"
            else:
                verdict = "clean"
        elif p_borderline >= self.review_bl_at or p_non_compliant >= self.review_nc_at:
            verdict = "flagged"
        else:
            verdict = "clean"

        # One 0-100 risk number for the queue: a borderline answer counts half,
        # because it is a request for a human rather than a violation.
        score = int(round(100 * (p_non_compliant + 0.5 * p_borderline)))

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
        # An ordinary campus item the term list does not name: the model's
        # uncertainty about "boquet" vs "bouquet" is not a violation, and
        # nothing in the text names a prohibited item, a scam pattern, or a
        # phone number (those would have made rules_verdict worse than clean).
        if (
            _is_benign_campus_item(
                f"{subject.title} {subject.description}".lower()
            )
            and rules_verdict.verdict == "clean"
            # The allowlist softens uncertainty; it does not erase a model
            # reading that is confident enough to reject on its own.
            and model_verdict.confidence < self.reject_confidence
        ):
            return Verdict(
                verdict="clean",
                score=0,
                reasons=["Recognised as an ordinary campus listing."],
                confidence=max(model_verdict.confidence, 0.90),
                provider=self.name,
                model=self.model_name,
                raw={**model_verdict.raw, "benign_campus_item": True},
            )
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
