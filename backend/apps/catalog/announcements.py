"""Forum announcements for the marketplace.

The Campus forum's "New listings" and "Notices" tabs are fed by ordinary forum
posts: `kind=listing` for a campus seller's item, `kind=notice` for Official
Store stock, each carrying a link back to the product page. One card per
listing, written when the listing becomes visible and hidden when it comes
down.

The card is created already visible: the listing it announces was screened on
its own way in, and re-screening a generated "New listing: X" line would only
add a second chance to hold the same words.
"""

from __future__ import annotations

from django.utils import timezone

from apps.forum.models import ForumPost

BUY_SELL_TOPIC = "Buy & sell tips"


def _peso(amount) -> str:
    try:
        return f"₱{amount:,.2f}"
    except (TypeError, ValueError):
        return ""


def _author_name(listing) -> str:
    seller = listing.seller
    if seller is None:
        return "An RTU seller"
    return seller.display_name or seller.email.split("@")[0]


def announcement_title(listing) -> str:
    return (listing.title or "")[:120]


def announcement_text(listing) -> str:
    """The card's body: what happened, then the seller's own description."""
    official = bool(listing.is_official)
    price = _peso(listing.price)
    if official:
        body = f"Now available at the RTU Official Store: {listing.title}"
    else:
        body = f"{_author_name(listing)} just listed {listing.title}"
    if price:
        body += f" for {price}"
    body += "."
    if listing.meetup_place:
        body += f" Meetup at {listing.meetup_place}."
    # The forum's product card prints this under the title, so carry the
    # description rather than only a template sentence.
    description = (listing.description or "").strip()
    if description:
        body += f" {description}"
    return body[:600]


def announce_listing(listing, *, by=None):
    """Publish (or re-publish) the forum card for one listing.

    Idempotent: approving the same listing twice, or editing it as staff,
    reuses the card that already exists. A card hidden by a moderation takedown
    is brought back when the listing is approved again.
    """
    existing = listing.forum_announcements.first()
    if existing is not None:
        changed = False
        if existing.hidden_at is not None or existing.hidden_by_id is not None:
            existing.hidden_at = None
            existing.hidden_by = None
            changed = True
        if existing.moderation_status != ForumPost.ModerationStatus.VISIBLE:
            existing.moderation_status = ForumPost.ModerationStatus.VISIBLE
            changed = True
        if changed:
            existing.save(
                update_fields=["hidden_at", "hidden_by", "moderation_status"]
            )
        return existing

    official = bool(listing.is_official)

    return ForumPost.objects.create(
        kind=ForumPost.Kind.NOTICE if official else ForumPost.Kind.LISTING,
        listing=listing,
        author=listing.seller,
        title=announcement_title(listing),
        body=announcement_text(listing),
        topic="" if official else BUY_SELL_TOPIC,
        moderation_status=ForumPost.ModerationStatus.VISIBLE,
    )


def retract_listing(listing, *, by=None):
    """Hide the listing's forum card when the listing is taken down."""
    for post in listing.forum_announcements.all():
        if post.hidden_at is not None:
            continue
        post.hidden_by = by
        post.hidden_at = timezone.now()
        post.save(update_fields=["hidden_by", "hidden_at"])
