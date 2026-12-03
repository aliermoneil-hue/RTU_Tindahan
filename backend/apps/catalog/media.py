"""Who may look at a photograph.

Listing photos are served straight from `MEDIA_ROOT` — there is no CDN and no web
server in front of Django on the funnel — which means the URL was the only thing
between a photograph and the internet. For an approved listing that is correct:
the photo *is* the advertisement. For everything else it is wrong. A rejected ad,
an item still waiting for a moderator, a listing pulled after a report: those
photos are evidence, and evidence should not be readable by anyone who was ever
shown the link.

So the rule is short:

* **approved listing** → public, cached for a week (unchanged behaviour, and the
  reason `next/image` still works);
* **anything else** → the requester must prove they are the seller, a moderator,
  or an administrator, and the response is `private, no-store`.

Credentials arrive either as the usual `Authorization: Token …` header (fetch,
`curl`) or as `?token=…` on the URL, because an `<img src>` cannot send a header
and the moderator queue has to render the picture somehow. A query-string token is
a real trade-off: it lands in browser history and referrer headers. It is limited
to this one endpoint, it grants nothing on its own (the view still checks the
relationship), and the alternative — the queue showing only text — means a
moderator judging a photograph they cannot see.
"""

from __future__ import annotations

import mimetypes
from pathlib import Path

from django.conf import settings
from django.core import signing
from django.http import FileResponse, Http404
from django.utils._os import safe_join
from django.views.decorators.cache import cache_control
from django.views.decorators.http import require_GET
from rest_framework.authtoken.models import Token

from apps.accounts.models import User
from apps.catalog.models import ListingPhoto
from apps.catalog.renditions import ensure_rendition, parse_width

PUBLIC_STATUSES = {"approved"}

# How long a signed photo link stays good. Long enough to read a page and scroll
# back to it, short enough that a URL copied out of devtools stops working before
# it is worth passing around.
SIGNED_URL_MAX_AGE = 60 * 60
SIGNING_SALT = "rtu-tindahan.media"


def signed_path(path: str, max_age: int = SIGNED_URL_MAX_AGE) -> str:
    """A tamper-proof, expiring handle for one photo path.

    The serializer hands these to viewers who are allowed to see a photo that is
    not public, so the frontend needs no change at all: `<img src>` keeps working
    because the permission travels in the URL instead of in a header.
    """
    return signing.dumps({"p": path}, salt=SIGNING_SALT)


def _signature_ok(path: str, value: str) -> bool:
    try:
        payload = signing.loads(value, salt=SIGNING_SALT, max_age=SIGNED_URL_MAX_AGE)
    except signing.BadSignature:
        return False
    except signing.SignatureExpired:
        return False
    return isinstance(payload, dict) and payload.get("p") == path


def _viewer(request):
    """The user behind the request, from the header or from the query string."""
    key = ""
    header = request.META.get("HTTP_AUTHORIZATION", "")
    if header.startswith("Token "):
        key = header[6:].strip()
    if not key:
        key = (request.GET.get("token") or "").strip()
    if not key:
        return None
    token = Token.objects.select_related("user").filter(key=key).first()
    if token is None or not token.user.is_active:
        return None
    # AV-06: an expired token is no token. The API enforces this on requests; the
    # media path has to enforce it too, or a stale link keeps working.
    ttl_days = getattr(settings, "AUTH_TOKEN_TTL_DAYS", 0)
    if ttl_days:
        from datetime import timedelta

        from django.utils import timezone

        from apps.accounts.models import TokenActivity

        seen = (
            TokenActivity.objects.filter(token=token)
            .values_list("last_seen", flat=True)
            .first()
        )
        if seen and timezone.now() - seen > timedelta(days=ttl_days):
            return None
    return token.user


def may_see(listing, user) -> bool:
    if listing is None:
        return False
    if listing.moderation_status in PUBLIC_STATUSES:
        return True
    if user is None:
        return False
    if user.id == listing.seller_id:
        return True
    return user.role in {User.Role.MODERATOR, User.Role.ADMINISTRATOR} or user.is_staff


def forum_post_for(path: str):
    """The forum post that owns `path`, or None.

    `ForumPost.images` is a JSON list, and Django's JSON containment lookup is
    not available on SQLite, so this walks the posts that carry photos. That set
    is small — one entry per post with an attachment — and the alternative is a
    side table and a migration for a lookup the ORM cannot express here.
    """
    from apps.forum.models import ForumPost

    candidates = ForumPost.objects.exclude(images=[]).only(
        "id", "images", "moderation_status", "hidden_at", "author"
    )
    for post in candidates:
        if path in (post.images or []):
            return post
    return None


def post_is_public(post) -> bool:
    """A post's photo is public while the post itself is."""
    return bool(
        post is not None
        and post.moderation_status == "visible"
        and getattr(post, "hidden_at", None) is None
    )


def may_see_post(post, user) -> bool:
    if post_is_public(post):
        return True
    if post is None or user is None:
        return False
    if user.id == post.author_id:
        return True
    return user.role in {User.Role.MODERATOR, User.Role.ADMINISTRATOR} or user.is_staff


@require_GET
def serve_media(request, path):
    """Serve `media/<path>`, gating listing photos on the listing's status."""
    # A dot-segment is never a user-facing file. This is what keeps
    # `.renditions/` (the derivative cache) from being fetched directly: a
    # smaller copy of a held photo must not be readable just because the copy's
    # path is guessable — the gate below keys on `listings/…`, so it would not
    # recognise it.
    if any(part.startswith(".") for part in path.split("/") if part):
        raise Http404("Not found")

    root = Path(settings.MEDIA_ROOT).resolve()
    try:
        target = Path(safe_join(str(root), path)).resolve()
    except Exception:  # noqa: BLE001 - a traversal attempt is a 404, not a 500
        raise Http404("Not found")
    if root not in target.parents and target != root:
        raise Http404("Not found")
    if not target.is_file():
        raise Http404("Not found")

    # Only listing photos are gated. The forum directory and avatars keep their
    # old behaviour until they have a rule of their own.
    listing_photo = None
    if path.startswith("listings/"):
        listing_photo = (
            ListingPhoto.objects.select_related("listing")
            .filter(image=path)
            .first()
        )

    # A forum photo follows its post: visible post, public photo; held or hidden
    # post, the picture is evidence and only its author and the moderators see
    # it. Without this branch these files fell through to "public", so a post
    # taken down for review kept serving its picture to anyone with the link.
    if path.startswith("forum/"):
        post = forum_post_for(path)
        public = post_is_public(post)
        sig = (request.GET.get("sig") or "").strip()
        allowed = public or (_signature_ok(path, sig) if sig else False)
        if not allowed:
            allowed = may_see_post(post, _viewer(request))
        if not allowed:
            raise Http404("Not found")
        response = FileResponse(open(target, "rb"))
        response["Cache-Control"] = (
            "public, max-age=604800" if public else "private, no-store"
        )
        content_type, _ = mimetypes.guess_type(str(target))
        if content_type:
            response["Content-Type"] = content_type
        response["X-Content-Type-Options"] = "nosniff"
        return response

    # A handover photo is private to the two people in the trade. Without this
    # branch it would fall through to "anything not under listings/ is public",
    # which is exactly the file a dispute would turn on.
    if path.startswith("order-proofs/"):
        from apps.orders.models import Order

        proof_order = Order.objects.filter(proof_photo=path).first()
        # A signed, expiring link is how an <img src> gets in: it cannot send a
        # header, and without this the order screen requested a URL that could
        # only ever answer 404. The signature names this exact path and is only
        # minted for a viewer the API already decided may see the order.
        sig = (request.GET.get("sig") or "").strip()
        allowed = _signature_ok(path, sig) if sig else False
        if not allowed:
            viewer = _viewer(request)
            allowed = proof_order is not None and viewer is not None and (
                viewer.id in (proof_order.buyer_id, proof_order.seller_id)
                or viewer.role in {User.Role.MODERATOR, User.Role.ADMINISTRATOR}
                or viewer.is_staff
            )
        if not allowed:
            raise Http404("Not found")
        response = FileResponse(open(target, "rb"))
        response["Cache-Control"] = "private, no-store"
        content_type, _ = mimetypes.guess_type(str(target))
        if content_type:
            response["Content-Type"] = content_type
        response["X-Content-Type-Options"] = "nosniff"
        return response

    public = True
    if listing_photo is not None:
        listing = listing_photo.listing
        # A signature from the API (an <img src> cannot send a header), or a
        # credential from the caller — either is enough, and both are checked
        # against this exact path.
        sig = (request.GET.get("sig") or "").strip()
        allowed = _signature_ok(path, sig) if sig else False
        if not allowed:
            allowed = may_see(listing, _viewer(request))
        if not allowed:
            # 404 rather than 403: the API should not confirm that a held or
            # rejected listing exists to someone holding a guessed URL.
            raise Http404("Not found")
        public = listing.moderation_status in PUBLIC_STATUSES
    else:
        # An orphan file with no row (or a non-listing path): no reason to
        # publish it. Files are removed with their rows, so this is a leftover.
        if path.startswith("listings/"):
            raise Http404("Not found")

    # `?w=` asks for a smaller copy — the marketplace grid was downloading
    # 1050x1400 originals for cards a few hundred pixels wide. The permission
    # decision above is already made and is not re-made here: a rendition is a
    # smaller copy of one file, never a way around the gate.
    served = target
    width = parse_width(request.GET.get("w"))
    if width:
        rendition = ensure_rendition(target, width)
        if rendition is not None:
            served = rendition

    try:
        response = FileResponse(open(served, "rb"))
    except OSError:
        # The rendition went away between the check and the open (a delete, a
        # sweep): serve the original rather than a 500, or the listing's photo
        # would break until the next request regenerated it.
        served = target
        response = FileResponse(open(served, "rb"))
    response["Cache-Control"] = "public, max-age=604800" if public else "private, no-store"

    content_type, _ = mimetypes.guess_type(str(served))
    if content_type:
        response["Content-Type"] = content_type
    response["X-Content-Type-Options"] = "nosniff"
    return response
