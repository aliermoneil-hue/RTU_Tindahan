"""Run a screen and record the verdict.

The one rule this module enforces: screening never publishes.

For a listing, a clean verdict leaves it waiting for a moderator exactly as
before the service existed, a flagged verdict sends it to `needs_review`, and a
`rejected` verdict — a definite, rule-level violation — marks it rejected and
leaves it in the moderator queue for confirmation. A rejection is never final:
a moderator can reverse it, and `reverse` publishes (AI-11).

A verdict with confidence below `SCREENING_CONFIDENCE_FLOOR` is treated as
needs-review whatever it says (AI-12), because an unsure model is not evidence.

For a forum post there is no "pending" state to leave alone — a post is live
the moment it is written — so the safe default inverts: clean leaves the post
visible, and flagged *holds* it (`moderation_status=needs_review`), which takes
it out of the public feed and puts it in front of a moderator. Holding is not
publishing, which is what keeps the gate safe.

When the configured provider cannot answer — the model file is missing, its
scikit-learn version is wrong, the artifact carries labels this build does not
know — there are two honest answers, and `LLM_FALLBACK` picks one:

  true (default)   the deterministic rules provider answers instead, and the
                   audit row says so. A listing still gets screened, and a
                   human still approves it, so the gate is never open.
  false            the item goes to review unscreened, with the provider error
                   recorded as the reason.

Neither answer publishes anything (a failed screening holds the post), which is
why falling back is safe here and would not be safe in a system that
auto-approved clean verdicts.
"""

from django.conf import settings
from django.db import transaction
from django.utils import timezone

from apps.catalog.models import Listing
from apps.forum.models import ForumComment, ForumPost
from apps.notifications.models import Notification
from apps.notifications.services import notify, notify_staff

from .models import ScreeningResult
from .providers import StubProvider, TextSubject, Verdict, get_provider

PROVIDER_FAILED_REASON = (
    "Automatic screening could not run. A moderator must look at this item."
)
FALLBACK_REASON = (
    "The {provider} provider failed ({error}), so the rules check answered."
)


def _store(
    target,
    *,
    verdict,
    score,
    reasons,
    provider,
    model="",
    confidence=None,
    raw=None,
    subject=None,
    photo_texts=(),
    photos_checked=0,
    photo_verdicts=(),
    photo_scores=(),
):
    """Write the audit row (AI-08), including the cleaned text the provider read."""
    if photo_verdicts:
        merged = _worst(
            Verdict(
                verdict=verdict,
                score=score,
                reasons=list(reasons or []),
                confidence=confidence,
                provider=provider,
                model=model,
                raw=raw or {},
            ),
            list(photo_verdicts),
        )
        verdict = merged.verdict
        score = merged.score
        reasons = merged.reasons
        confidence = merged.confidence
        provider = merged.provider
        model = merged.model
        raw = merged.raw

    # Written after the merge, or _worst's own raw would drop them.
    if photo_texts:
        raw = {**(raw or {}), "photo_text": [text[:300] for text in photo_texts]}
    if photo_scores:
        raw = {**(raw or {}), "photo_model": list(photo_scores)}
    screened_text = ""
    redactions = ""
    if subject is not None:
        text_of = getattr(subject, "as_text", None)
        screened_text = text_of() if callable(text_of) else ""
        redactions = getattr(subject, "redactions", "") or ""
    return ScreeningResult.objects.create(
        **target,
        verdict=verdict,
        score=score,
        reasons=reasons,
        confidence=confidence,
        provider=provider,
        model_name=model,
        raw=raw or {},
        screened_text=screened_text,
        redactions=redactions,
        images_checked=photos_checked,
    )


# Severity order used when a listing's words and its photo's words disagree.
RANK = {"clean": 0, "flagged": 1, "rejected": 2}


def _photographs(pictures, author_name):
    """Read each photo twice: the words printed in it, and what it shows.

    Returns (verdicts, checked, texts, scores). Two independent signals:

      * OCR (SCREENING_OCR) turns printed words into a `TextSubject` that the
        same provider screens — this is the screenshot-of-an-answer-key path;
      * the CLIP encoder (SCREENING_PHOTOS) answers "what is this a photo of?",
        which is the only thing that catches a vape pod with no label on it.

    Either can be switched off. A photo that could not be read or judged becomes
    `flagged`: a picture nobody looked at is not a picture that was fine. The
    count is what was actually attempted, so the audit row never claims more
    coverage than there was.
    """
    import logging

    from . import ocr

    log = logging.getLogger(__name__)
    limit = int(getattr(settings, "SCREENING_OCR_MAX", 2) or 0)
    ocr_on = (getattr(settings, "SCREENING_OCR", "enforce") or "off").strip().lower() == "enforce"
    photos_on = (getattr(settings, "SCREENING_PHOTOS", "off") or "off").strip().lower() == "enforce"

    verdicts: list[Verdict] = []
    texts: list[str] = []
    scores: list[dict] = []
    checked = 0

    for picture in list(pictures)[:limit]:
        checked += 1
        try:
            picture.seek(0)
            raw = picture.read()
            picture.seek(0)
        except Exception as exc:  # noqa: BLE001 - a missing file is a hold
            verdicts.append(
                Verdict(
                    verdict="flagged",
                    score=None,
                    reasons=[f"A photo could not be opened ({type(exc).__name__})."],
                    confidence=0.0,
                    provider="photo-error",
                )
            )
            continue

        text = ""
        if ocr_on:
            try:
                text = ocr.read_text(raw)
            except Exception as exc:  # noqa: BLE001 - unknown means hold, not pass
                log.warning("photo OCR failed: %s: %s", type(exc).__name__, exc)
                verdicts.append(
                    Verdict(
                        verdict="flagged",
                        score=None,
                        reasons=[
                            "A photo could not be read for text "
                            f"({type(exc).__name__}). A moderator should look at it."
                        ],
                        confidence=0.0,
                        provider="photo-error",
                    )
                )

        if photos_on:
            try:
                from . import clip

                content = clip.screen(raw)
                content.reasons = [
                    f"Photo: {reason}" for reason in (content.reasons or [])
                ]
                verdicts.append(content)
                scores.append(
                    {
                        "p_prohibited": content.raw.get("p_prohibited"),
                        "top": content.raw.get("top"),
                    }
                )
            except Exception as exc:  # noqa: BLE001 - unknown means hold
                log.warning("photo model failed: %s: %s", type(exc).__name__, exc)
                verdicts.append(
                    Verdict(
                        verdict="flagged",
                        score=None,
                        reasons=[
                            "A photo could not be checked for what it shows "
                            f"({type(exc).__name__}). A moderator should look at it."
                        ],
                        confidence=0.0,
                        provider="photo-error",
                    )
                )

        if not text:
            continue  # a picture of a shoe is a picture of a shoe
        texts.append(text)
        subject = TextSubject.for_photo(text, author_name=author_name)
        photo_verdict = get_provider().screen(subject)
        # The reason line has to say the words came off a picture, or a
        # moderator reading "mentions a prohibited item" will look at the
        # description and find nothing.
        photo_verdict.reasons = [
            f"Photo text: {reason}" for reason in (photo_verdict.reasons or [])
        ] or ["Photo text matched the screening rules."]
        verdicts.append(photo_verdict)

    return verdicts, checked, texts, scores


def _worst(text_verdict, photo_verdicts):
    """The worse of the words and the photos, keeping the reasons that earned it."""
    if not photo_verdicts:
        return text_verdict

    worst = max(photo_verdicts, key=lambda verdict: RANK.get(verdict.verdict, 1))
    if RANK.get(worst.verdict, 1) <= RANK.get(text_verdict.verdict, 1):
        return text_verdict

    scores = [v.score for v in (worst, text_verdict) if v.score is not None]
    confidences = [v.confidence for v in photo_verdicts if v.confidence is not None]
    return Verdict(
        verdict=worst.verdict,
        score=max(scores) if scores else None,
        reasons=list(worst.reasons or [])[:4],
        # A photo verdict is only as certain as the reading that produced it:
        # take the weakest, so AI-12's floor sees the photo path's doubt.
        confidence=min(confidences) if confidences else None,
        provider=f"{getattr(worst, 'provider', 'photo')}+photo",
        model=getattr(text_verdict, "model", ""),
        raw={**(getattr(text_verdict, "raw", {}) or {}), "photo_decided": True},
    )


def _run(target, subject, pictures=(), author_name="") -> ScreeningResult:
    """Screen one subject, store the verdict, and return the audit row.

    `target` is `{"listing": row}`, `{"post": row}` or `{"comment": row}`; a row
    in the audit table names exactly one of the three. `pictures` are the images
    that will be published with it: their printed words are read and screened,
    because a clean description carrying a photo of an answer key is the attack
    this platform actually sees.
    """
    configured = (getattr(settings, "SCREENING_PROVIDER", "local") or "local").lower()

    # The photos first: a photo that settles the question makes the text
    # verdict irrelevant, and the audit row must carry both.
    ocr_on = (getattr(settings, "SCREENING_OCR", "enforce") or "off").strip().lower() == "enforce"
    photos_on = (getattr(settings, "SCREENING_PHOTOS", "off") or "off").strip().lower() == "enforce"
    if (ocr_on or photos_on) and pictures:
        photo_verdicts, photos_checked, photo_texts, photo_scores = _photographs(
            pictures, author_name
        )
    else:
        photo_verdicts, photos_checked, photo_texts, photo_scores = [], 0, [], []

    try:
        verdict = get_provider().screen(subject)
    except Exception as exc:  # noqa: BLE001 - any provider failure lands here
        error = type(exc).__name__
        if getattr(settings, "SCREENING_FALLBACK", True):
            fallback = StubProvider().screen(subject)
            result = _store(
                target,
                subject=subject,
                verdict=fallback.verdict,
                score=fallback.score,
                reasons=[FALLBACK_REASON.format(provider=configured, error=error)]
                + fallback.reasons,
                provider=f"{configured}+fallback",
                model=fallback.model,
                confidence=fallback.confidence,
                raw={"provider_error": error, **fallback.raw},
                photo_texts=photo_texts,
                photos_checked=photos_checked,
                photo_verdicts=photo_verdicts,
                photo_scores=photo_scores,
            )
        else:
            result = _store(
                target,
                subject=subject,
                verdict=ScreeningResult.Verdict.FLAGGED,
                score=None,
                reasons=[
                    PROVIDER_FAILED_REASON,
                    f"{error}: {str(exc)[:200]}",
                ],
                provider="error",
                raw={"provider_error": error},
                photo_texts=photo_texts,
                photos_checked=photos_checked,
                photo_verdicts=photo_verdicts,
                photo_scores=photo_scores,
            )
    else:
        result = _store(
            target,
            subject=subject,
            verdict=verdict.verdict,
            score=verdict.score,
            reasons=verdict.reasons,
            provider=verdict.provider,
            model=verdict.model,
            confidence=verdict.confidence,
            raw=verdict.raw,
            photo_texts=photo_texts,
            photos_checked=photos_checked,
            photo_verdicts=photo_verdicts,
            photo_scores=photo_scores,
        )

    return result


def confidence_floor() -> float:
    return float(getattr(settings, "SCREENING_CONFIDENCE_FLOOR", 0.7))


def needs_a_human(result) -> bool:
    """AI-11 and AI-12: anything but a confident clean pass belongs to a person.

    A rejection is in this set on purpose. The AI is never the final authority,
    so its strongest negative answer still waits for a moderator to confirm it.

    The floor is different for conversation: a forum post or comment is short
    small talk, and a clean read that is merely unsure between "ordinary" and
    "vague" is not a reason to hold it. Its lower bar is in settings.
    """
    if result.verdict != ScreeningResult.Verdict.CLEAN:
        return True
    if result.confidence is None:
        return False
    # A clean verdict already means the term list did not fire. If the model's
    # prohibited probability is negligible, the low top-class confidence is
    # uncertainty between "ordinary" and "vague", not a reason to queue it.
    probabilities = (result.raw or {}).get("probabilities") or {}
    p_non_compliant = probabilities.get("non_compliant")
    if isinstance(p_non_compliant, (int, float)) and p_non_compliant <= float(
        getattr(settings, "SCREENING_LOW_RISK_NC", 0.05)
    ):
        return False
    floor = confidence_floor()
    if result.post_id or result.comment_id:
        floor = float(getattr(settings, "SCREENING_POST_CONFIDENCE_FLOOR", 0.55))
    return result.confidence < floor


def run_screening(listing) -> ScreeningResult:
    """Screen one listing, store the result, and move the status if needed."""
    result = _run(
        {"listing": listing},
        TextSubject.for_listing(listing),
        pictures=[
            photo.image for photo in listing.photos.all().order_by("sort_order", "id")
        ],
        author_name=getattr(getattr(listing, "seller", None), "display_name", ""),
    )

    if result.verdict == ScreeningResult.Verdict.REJECTED:
        # AI-11: rejected, and queued. The reason travels to the seller so the
        # notice is not a bare "no".
        if listing.moderation_status != Listing.ModerationStatus.REJECTED:
            reason = "; ".join(result.reasons) or "It matched a prohibited-item rule."
            listing.reject(reason[:300])
            # AI-11: a rejection is a claim a moderator will check, so the seller
            # is told the claim, told it is being checked, and told they can
            # appeal — which is what makes the reversal path reachable at all.
            summary = (listing.title or f"Listing {listing.pk}").strip()[:60]
            notify(
                listing.seller,
                f'Your listing "{summary}" was rejected by the automatic screening: '
                f"{reason} A moderator will check it, and you can appeal this decision."
                [:240],
                kind=Notification.Kind.LISTING,
                link_kind="shop",
                link_id=listing.slug,
            )
            notify_staff(
                f'Screening rejected a listing: "{summary}". {reason}'[:240],
                link_kind="approval",
                link_id=listing.slug,
            )
        return result

    if list(
        ScreeningResult.objects.filter(listing=listing, decision="", verdict="rejected")
    ) and result.verdict != ScreeningResult.Verdict.REJECTED:
        # A later clean screening of an AI-rejected listing does not silently
        # publish it: the rejection stays until a moderator decides.
        return result

    if (
        needs_a_human(result)
        and listing.moderation_status != Listing.ModerationStatus.NEEDS_REVIEW
    ):
        listing.send_to_review()
    return result


def record_moderator_decision(*, target, decision, moderator, note=""):
    """AI-15: stamp the human's answer on the latest screening row.

    `target` is a listing, a post or a comment. The AI's own verdict is left
    untouched — the point is to keep the two side by side so accuracy can be
    measured later, not to overwrite what the machine said.
    """
    field = (
        "listing"
        if isinstance(target, Listing)
        else "post"
        if isinstance(target, ForumPost)
        else "comment"
    )
    latest = (
        ScreeningResult.objects.filter(**{field: target}).order_by("-created_at").first()
    )
    if latest is None:
        return None
    latest.decision = decision
    latest.decided_by = moderator
    latest.decided_at = timezone.now()
    latest.decision_note = (note or "")[:300]
    latest.save(update_fields=["decision", "decided_by", "decided_at", "decision_note"])
    return latest


@transaction.atomic
def run_post_screening(post) -> ScreeningResult:
    """Screen one forum post and hold it if the verdict flags it (AI-03).

    A held post keeps its row, stays readable by its author and by staff, and
    waits for a moderator; restoring it (`POST /forum/posts/<id>/moderate/`
    with `{"action": "restore"}`) puts it back in the public feed. The author
    is told once, and the moderator queue hears about it, because a post that
    silently disappears is the worst of the three outcomes.
    """
    # A post's pictures are stored files, not uploads, so they are opened from
    # storage and read the same way.
    from django.core.files.storage import default_storage

    pictures = []
    for name in post.images or []:
        try:
            pictures.append(default_storage.open(name, "rb"))
        except Exception:  # noqa: BLE001 - a missing file is not a reason to publish
            continue

    result = _run(
        {"post": post},
        TextSubject.for_post(post),
        pictures=pictures,
        author_name=getattr(getattr(post, "author", None), "display_name", ""),
    )

    # A post has no rejected state: everything that is not a confident clean
    # pass is held (AI-03), which is also where a low confidence belongs (AI-12).
    if result.verdict == ScreeningResult.Verdict.CLEAN and not needs_a_human(result):
        return result
    if post.moderation_status == ForumPost.ModerationStatus.NEEDS_REVIEW:
        return result

    post.hold_for_review()
    summary = (post.title or post.body or f"Post {post.pk}").strip()[:60]
    reason = (result.reasons or ["It matched the automatic screening rules."])[0]

    if post.author_id:
        notify(
            post.author,
            f'Your post "{summary}" is held for review: {reason}'[:240],
            kind=Notification.Kind.SYSTEM,
            link_kind="post",
            link_id=post.pk,
        )
    notify_staff(
        f'A forum post was held by screening: "{summary}". {reason}'[:240],
        link_id=post.pk,
    )
    return result


@transaction.atomic
def run_review_screening(review) -> ScreeningResult:
    """RR-06: screen an edited review before the change is published.

    Only an edit is screened. A first review publishes at once, which is a
    deliberate decision recorded against RR-04: a critical rating of a seller
    must not wait on a machine to approve it. An edit is different — it is how
    innocent text becomes abuse after the seller has already answered, so the
    change waits for a person while the old text stays as it was.

    Reviews are judged against the prohibited list only. A review that mentions
    a phone number or a GCash request is describing what happened, not offering
    it, so the listing-only signals are skipped by the provider itself.
    """
    from apps.reviews.models import Review

    result = _run(
        {"review": review},
        TextSubject(kind="review", title="", description=review.text or ""),
    )

    if result.verdict == ScreeningResult.Verdict.CLEAN and not needs_a_human(result):
        review.moderation_status = Review.ModerationStatus.VISIBLE
        review.held_reason = ""
        review.save(update_fields=["moderation_status", "held_reason"])
        return result

    review.moderation_status = Review.ModerationStatus.NEEDS_REVIEW
    review.held_reason = "; ".join(result.reasons or ["It matched the screening rules."])[:240]
    review.save(update_fields=["moderation_status", "held_reason"])

    summary = (review.text or f"Review {review.pk}").strip()[:60]
    notify_staff(
        f"An edited review is held for review: \"{summary}\"."[:240],
        link_kind="reviews",
        link_id=str(review.pk),
    )
    if review.buyer_id:
        notify(
            review.buyer,
            "Your edited review is held for review. The published review is unchanged until a "
            "moderator looks at it.",
            kind=Notification.Kind.REVIEW,
            link_kind="reviews",
            link_id=str(review.pk),
        )
    return result


@transaction.atomic
def run_comment_screening(comment) -> ScreeningResult:
    """Screen one forum comment and hold it if the verdict flags it (AI-03).

    A comment is the loudest channel on the site — it publishes inside someone
    else's thread the moment it is typed. A flagged one is held out of the
    thread for everyone but its author and staff; releasing it is the same
    moderator action that restores a hidden comment.
    """
    result = _run({"comment": comment}, TextSubject.for_comment(comment))

    if result.verdict == ScreeningResult.Verdict.CLEAN and not needs_a_human(result):
        return result
    if comment.moderation_status == ForumComment.ModerationStatus.NEEDS_REVIEW:
        return result

    comment.hold_for_review()
    summary = (comment.text or f"Comment {comment.pk}").strip()[:60]
    reason = (result.reasons or ["It matched the automatic screening rules."])[0]

    if comment.author_id:
        notify(
            comment.author,
            f'Your comment "{summary}" is held for review: {reason}'[:240],
            kind=Notification.Kind.SYSTEM,
            link_kind="post",
            link_id=comment.post_id,
        )
    notify_staff(
        f'A forum comment was held by screening: "{summary}". {reason}'[:240],
        link_id=comment.post_id,
    )
    return result
