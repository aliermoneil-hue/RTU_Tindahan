"""Order rules.

Everything that decides whether a request may exist, or may move, lives here so
the HTTP layer stays thin and the tests can call the rules directly.
"""

from datetime import timedelta

from django.conf import settings
from django.core.exceptions import ValidationError
from django.db import IntegrityError, transaction
from django.utils import timezone

from apps.catalog.models import Listing, validate_image_size
from apps.notifications.services import notify

from .models import Order, OrderLine

# Who may move an order, and where to. Buyer actions and seller actions are
# separated so a seller can never play the buyer and vice versa.
SELLER_TRANSITIONS = {
    Order.Status.REQUESTED: {Order.Status.ACCEPTED, Order.Status.DECLINED},
    Order.Status.ACCEPTED: {Order.Status.COMPLETED},
}
BUYER_TRANSITIONS = {
    Order.Status.REQUESTED: {Order.Status.CANCELLED},
    Order.Status.ACCEPTED: {Order.Status.CANCELLED},
}
SELLER_ACTIONS = {
    Order.Status.ACCEPTED,
    Order.Status.DECLINED,
    Order.Status.COMPLETED,
}


def _hold_stock(order, now):
    """Take the units out of their listings when the seller accepts.

    Accepting used to promise nothing: the stock only left the listing when both
    sides confirmed the handover, so a seller with one laptop could accept three
    buyers and only discover the problem at the meet-up. The quantity moves now,
    at the moment the promise is made, and `stock_held_at` records that it did.

    Raises when the units are gone — a second acceptance of the last one is a
    refusal the seller can act on (decline, or apologise), not a silent oversell.
    """
    for line in order.lines.select_related("listing"):
        listing = Listing.objects.select_for_update().get(pk=line.listing_id)
        if listing.quantity < line.quantity:
            raise ValidationError(
                f"Only {listing.quantity} of {listing.title} left, so this "
                f"order cannot be accepted."
            )
        listing.quantity -= line.quantity
        if listing.quantity == 0:
            listing.availability_status = Listing.AvailabilityStatus.SOLD
        listing.save(update_fields=["quantity", "availability_status"])
    order.stock_held_at = now


def _release_stock(order):
    """Put held units back — on a decline, or a cancel after acceptance."""
    for line in order.lines.select_related("listing"):
        listing = Listing.objects.select_for_update().get(pk=line.listing_id)
        listing.quantity = (listing.quantity or 0) + line.quantity
        if (
            listing.availability_status == Listing.AvailabilityStatus.SOLD
            and listing.quantity > 0
        ):
            listing.availability_status = Listing.AvailabilityStatus.AVAILABLE
        listing.save(update_fields=["quantity", "availability_status"])
    order.stock_held_at = None


def _next_reference(day):
    """The next free number for the day.

    Counting the rows and adding one was wrong twice over: a deleted order handed
    its number to the next writer, and two orders created at the same moment read
    the same count and collided on the unique reference — which surfaced as a 500
    for one of them under load. Taking the highest number in use makes the sequence
    stable across deletions; `place_order` still retries, because two writers can
    read the same highest number at the same instant and only the retry can settle
    that.
    """
    prefix = f"ORD-{day:%y%m%d}-"
    latest = (
        Order.objects.filter(reference__startswith=prefix)
        .order_by("-reference")
        .values_list("reference", flat=True)
        .first()
    )
    number = 1
    if latest:
        try:
            number = int(latest.rsplit("-", 1)[1]) + 1
        except (IndexError, ValueError):  # a hand-edited reference: start after it
            number = Order.objects.filter(reference__startswith=prefix).count() + 1
    return f"{prefix}{number:03d}"


def _expiry_for(moment):
    """OT-12: when a request stops waiting. 0 hours switches the clock off."""
    hours = getattr(settings, "ORDER_REQUEST_TTL_HOURS", 0) or 0
    if hours <= 0:
        return None
    return moment + timedelta(hours=hours)


def expire_overdue_requests(*, now=None):
    """Cancel every request whose clock has run out, and tell both sides.

    Run from cron so the database settles quietly, and again on every read of
    the orders list so a buyer never sees a request the seller can no longer
    answer. Each order is locked and re-checked, so a seller who accepts at the
    same moment as the sweep wins rather than being cancelled under their hand.
    """
    moment = now or timezone.now()
    overdue = Order.objects.filter(
        status=Order.Status.REQUESTED, expires_at__isnull=False, expires_at__lte=moment
    )
    expired = []
    for order in overdue.iterator():
        with transaction.atomic():
            locked = Order.objects.select_for_update().get(pk=order.pk)
            if locked.status != Order.Status.REQUESTED or locked.expires_at > moment:
                continue
            locked.status = Order.Status.CANCELLED
            locked.save(update_fields=["status", "updated_at"])
            notify(
                locked.buyer,
                (
                    f"Request {locked.reference} expired: the seller did not answer in time. "
                    "Send it again if you still want the item."
                ),
                kind="order",
                link_kind="order",
                link_id=locked.reference,
            )
            notify(
                locked.seller,
                (
                    f"Request {locked.reference} expired unanswered and was cancelled. "
                    "The item is back on your shelf."
                ),
                kind="order",
                link_kind="shop",
                link_id=locked.reference,
            )
            expired.append(locked.reference)
    return expired


def place_order(
    *,
    buyer,
    lines,
    fulfillment=Listing.Fulfillment.PICKUP,
    meetup_place="",
    meetup_date=None,
    meetup_time="",
    note="",
    payment_method=None,
):
    """lines = [{"listing": <Listing>, "quantity": int}], all from one seller."""
    if not getattr(buyer, "is_verified", False):
        raise ValidationError("Verify your RTU email before sending a request.")
    # The System Administrator operates the platform (and the Official RTU
    # Store): administrator accounts never place orders of any kind.
    if getattr(buyer, "is_administrator", False):
        raise ValidationError("Administrator accounts cannot place orders.")
    if not lines:
        raise ValidationError("Add at least one item.")

    sellers = {row["listing"].seller_id for row in lines}
    if len(sellers) != 1:
        raise ValidationError("Send one request per seller.")
    seller_id = sellers.pop()
    if seller_id == buyer.pk:
        raise ValidationError("You cannot place an order for your own listing.")

    for row in lines:
        listing = row["listing"]
        quantity = int(row["quantity"])
        if quantity < 1:
            raise ValidationError("Quantity must be at least 1.")
        if listing.moderation_status != Listing.ModerationStatus.APPROVED:
            raise ValidationError(f"{listing.title} is not available yet.")
        if listing.availability_status != Listing.AvailabilityStatus.AVAILABLE:
            raise ValidationError(f"{listing.title} is no longer available.")
        if listing.listing_type == Listing.Type.PRODUCT and quantity > listing.quantity:
            raise ValidationError(f"Only {listing.quantity} of {listing.title} left.")

    # Duplicate guard: a buyer double-clicking "Send order request" can fire the
    # same creation twice within a few seconds. Reject if an identical request
    # (same buyer, seller, meetup details, quantities, still REQUESTED) was
    # already placed recently — the first one stands, the second returns it.
    requested_quantities = {}
    for row in lines:
        listing_id = row["listing"].pk
        requested_quantities[listing_id] = (
            requested_quantities.get(listing_id, 0) + int(row["quantity"])
        )
    duplicate_candidates = (
        Order.objects.filter(
            buyer=buyer,
            seller_id=seller_id,
            status=Order.Status.REQUESTED,
            fulfillment=fulfillment,
            meetup_place=meetup_place[:200],
            meetup_date=meetup_date,
            meetup_time=meetup_time[:40],
            created_at__gte=timezone.now() - timedelta(seconds=10),
        )
        .select_related("buyer", "seller")
        .prefetch_related("lines")
    )
    duplicate = None
    for candidate in duplicate_candidates:
        existing_quantities = {}
        for line in candidate.lines.all():
            existing_quantities[line.listing_id] = (
                existing_quantities.get(line.listing_id, 0) + line.quantity
            )
        if existing_quantities == requested_quantities:
            duplicate = candidate
            break
    if duplicate:
        return duplicate

    # Two buyers can compute the same next number in the same instant. The loser
    # of that race gets a fresh number rather than a database error.
    order = None
    for attempt in range(5):
        try:
            with transaction.atomic():
                # Lock each listing row so concurrent requests for the last
                # unit can't both pass the stock check and oversell inventory.
                locked_listings = []
                for row in lines:
                    listing = Listing.objects.select_for_update().get(pk=row["listing"].pk)
                    quantity = int(row["quantity"])
                    if listing.listing_type == Listing.Type.PRODUCT and quantity > listing.quantity:
                        raise ValidationError(
                            f"This item is no longer available in the requested quantity."
                        )
                    locked_listings.append((listing, quantity))

                order = Order.objects.create(
                    reference=_next_reference(timezone.localdate()),
                    buyer=buyer,
                    seller_id=seller_id,
                    fulfillment=fulfillment,
                    meetup_place=meetup_place[:200],
                    meetup_date=meetup_date,
                    meetup_time=meetup_time[:40],
                    note=note,
                    payment_method=payment_method or Order.Payment.DIRECT,
                    payment_set_by=buyer,
                    expires_at=_expiry_for(timezone.now()),
                    stock_held_at=timezone.now(),
                )
                for listing, quantity in locked_listings:
                    OrderLine.objects.create(
                        order=order,
                        listing=listing,
                        title=listing.title,
                        quantity=quantity,
                        unit_price=listing.price,
                    )
                    # Decrement available stock for the reserved units.
                    if listing.listing_type == Listing.Type.PRODUCT:
                        listing.quantity = listing.quantity - quantity
                        if listing.quantity == 0:
                            listing.availability_status = Listing.AvailabilityStatus.SOLD
                        listing.save(
                            update_fields=["quantity", "availability_status", "updated_at"]
                        )
            break
        except IntegrityError as exc:
            if "reference" not in str(exc).lower() or attempt == 4:
                raise
            order = None
            continue
    if order is None:  # five collisions in a row: a real problem, not a race
        raise ValidationError("Could not allocate a reference for the request. Try again.")
    first = order.lines.first()
    notify(
        order.seller,
        f"{buyer.display_name} requested {first.title if first else 'an item'}. Open My shop to accept or decline.",
        kind="order",
        link_kind="shop",
        link_id=order.reference,
        actor=buyer,
    )
    return order


def set_payment_method(order, method, *, by):
    """OT-06: either party may agree how to pay, while the order is still open.

    The platform records the choice and nothing else — no wallet, no gateway, no
    card. A finished order keeps the method it was settled with, because a
    completed record is a record.
    """
    allowed = {Order.Payment.CASH, Order.Payment.P2P}
    if method not in allowed:
        raise ValidationError("Choose cash at the meet-up or a person-to-person transfer.")
    if by.pk not in (order.buyer_id, order.seller_id):
        raise ValidationError("This is not your order.")
    if not order.is_open:
        raise ValidationError("This order is closed, so the payment method stays as it was.")
    if order.payment_method == method:
        return order
    order.payment_method = method
    order.payment_set_by = by
    order.save(update_fields=["payment_method", "payment_set_by", "updated_at"])
    other = order.seller if by.pk == order.buyer_id else order.buyer
    notify(
        other,
        f"{by.display_name} set the payment method to {order.get_payment_method_display()} on {order.reference}.",
        kind="order",
        link_kind="order",
        link_id=order.reference,
        actor=by,
    )
    return order


def confirm_handover(order, *, by, proof=None):
    """OT-10: one side says the meet-up happened. It takes both to finish.

    Each party stamps its own half and the order stays Accepted until the other
    half arrives. Completing on one person's word would let either side close a
    trade the other never agreed to — a seller marking an order done to dodge a
    complaint, or a buyer doing it to unlock a review.
    """
    is_seller = by.pk == order.seller_id
    is_buyer = by.pk == order.buyer_id
    if not (is_seller or is_buyer):
        raise ValidationError("This is not your order.")
    if order.status == Order.Status.COMPLETED:
        raise ValidationError("This order is already completed.")
    if order.status not in {Order.Status.ACCEPTED}:
        raise ValidationError("Confirm the handover after the request is accepted.")

    if proof is not None:
        # Same rule as a listing photo: 5 MB, at least 100 x 100, and readable.
        # A handover photo nobody can open is worse than none, because the order
        # then claims to have evidence it does not have.
        validate_image_size(proof)

    with transaction.atomic():
        locked = Order.objects.select_for_update().get(pk=order.pk)
        now = timezone.now()
        if proof is not None:
            locked.proof_photo = proof
            locked.proof_uploaded_by = by
            locked.proof_at = now
        if is_seller:
            if locked.seller_confirmed_at is None:
                locked.seller_confirmed_at = now
        elif locked.buyer_confirmed_at is None:
            locked.buyer_confirmed_at = now

        both = bool(locked.seller_confirmed_at and locked.buyer_confirmed_at)
        if both:
            # The sale is real. The quantity normally left the listing when the
            # seller accepted; an order accepted before that rule existed still
            # has it, so take it here — but never twice.
            for line in locked.lines.select_related("listing"):
                listing = Listing.objects.select_for_update().get(pk=line.listing_id)
                if not locked.stock_held:
                    listing.quantity = max(0, listing.quantity - line.quantity)
                listing.sold_count = (listing.sold_count or 0) + line.quantity
                if listing.quantity == 0:
                    listing.availability_status = Listing.AvailabilityStatus.SOLD
                listing.save(
                    update_fields=["quantity", "sold_count", "availability_status"]
                )
            locked.status = Order.Status.COMPLETED
            locked.decided_at = now

        locked.save(
            update_fields=[
                "buyer_confirmed_at",
                "seller_confirmed_at",
                "status",
                "decided_at",
                "proof_photo",
                "proof_uploaded_by",
                "proof_at",
                "updated_at",
            ]
        )

    if both:
        notify(
            locked.buyer,
            f"Order {locked.reference} is completed. Both sides confirmed the meet-up.",
            kind="order",
            link_kind="order",
            link_id=locked.reference,
            actor=by,
        )
        notify(
            locked.seller,
            f"Order {locked.reference} is completed. Both sides confirmed the meet-up.",
            kind="order",
            link_kind="shop",
            link_id=locked.reference,
            actor=by,
        )
        return locked

    # Half a handover: tell the other side it is their turn.
    other = locked.buyer if is_seller else locked.seller
    notify(
        other,
        f"{by.display_name} confirmed the meet-up for {locked.reference}. "
        "Confirm it on your side to complete the order.",
        kind="order",
        link_kind="order" if is_seller else "shop",
        link_id=locked.reference,
        actor=by,
    )
    return locked


def change_order_status(order, new_status, *, by):
    """Move an order along, refusing anything the caller's role may not do."""
    is_seller = by.pk == order.seller_id
    is_buyer = by.pk == order.buyer_id
    if not (is_seller or is_buyer):
        raise ValidationError("This is not your order.")

    # OT-10: completing is not a status one person sets. The seller's button is
    # their half of the handover, and the buyer confirms theirs.
    if new_status == Order.Status.COMPLETED:
        if not (is_seller or is_buyer):
            raise ValidationError("This is not your order.")
        return confirm_handover(order, by=by)

    if new_status in SELLER_ACTIONS:
        if not is_seller:
            raise ValidationError("Only the seller can accept, decline or complete an order.")
        allowed = SELLER_TRANSITIONS.get(order.status, set())
    else:
        if new_status != Order.Status.CANCELLED:
            raise ValidationError("That is not a status you can set.")
        if not (is_buyer or is_seller):
            raise ValidationError("You cannot cancel this order.")
        allowed = BUYER_TRANSITIONS.get(order.status, set())

    if new_status not in allowed:
        raise ValidationError(
            f"Cannot change {order.get_status_display().lower()} to {new_status}."
        )

    with transaction.atomic():
        locked = Order.objects.select_for_update().get(pk=order.pk)
        now = timezone.now()
        # Completing never reaches this block: it is confirm_handover's business,
        # because it takes both sides.
        if new_status == Order.Status.ACCEPTED and not locked.stock_held:
            # The promise is made now, so the units leave the listing now.
            _hold_stock(locked, now)
        elif new_status in {Order.Status.DECLINED, Order.Status.CANCELLED} and locked.stock_held:
            _release_stock(locked)
        locked.status = new_status
        if new_status in {Order.Status.ACCEPTED, Order.Status.DECLINED}:
            locked.decided_at = now
        locked.save(
            update_fields=["status", "decided_at", "updated_at", "stock_held_at"]
        )

    if is_seller:
        notify(
            locked.buyer,
            f"Your request {locked.reference} is now {locked.get_status_display().lower()}.",
            kind="order",
            link_kind="order",
            link_id=locked.reference,
            actor=by,
        )
    else:
        notify(
            locked.seller,
            f"{by.display_name} cancelled request {locked.reference}.",
            kind="order",
            link_kind="shop",
            link_id=locked.reference,
            actor=by,
        )
    return locked
