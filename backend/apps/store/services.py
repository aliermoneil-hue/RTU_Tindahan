from datetime import timedelta

from django.core.exceptions import ValidationError
from django.conf import settings
from django.db import transaction
from django.db.models import F, Sum
from django.utils import timezone

from apps.accounts.models import User
from apps.catalog.models import Listing, ListingVariant
from apps.notifications.services import notify

from .models import (
    DailyCount,
    EmailOutbox,
    OfficialTicket,
    StockMovement,
    StoreSetting,
    TicketItem,
    TicketStatusHistory,
)

OPEN_STATUSES = [
    OfficialTicket.Status.REQUEST_RECEIVED,
    OfficialTicket.Status.CONFIRMED,
    OfficialTicket.Status.ON_HOLD,
    OfficialTicket.Status.READY_FOR_PICKUP,
]

TRANSITIONS = {
    OfficialTicket.Status.REQUEST_RECEIVED: {
        OfficialTicket.Status.CONFIRMED,
        OfficialTicket.Status.ON_HOLD,
        OfficialTicket.Status.CANCELLED,
    },
    OfficialTicket.Status.CONFIRMED: {
        OfficialTicket.Status.READY_FOR_PICKUP,
        OfficialTicket.Status.ON_HOLD,
        OfficialTicket.Status.CANCELLED,
    },
    OfficialTicket.Status.ON_HOLD: {
        OfficialTicket.Status.CONFIRMED,
        OfficialTicket.Status.READY_FOR_PICKUP,
        OfficialTicket.Status.CANCELLED,
    },
    OfficialTicket.Status.READY_FOR_PICKUP: {
        OfficialTicket.Status.CLAIMED,
        OfficialTicket.Status.ON_HOLD,
        OfficialTicket.Status.CANCELLED,
    },
    OfficialTicket.Status.CLAIMED: set(),
    OfficialTicket.Status.CANCELLED: set(),
}

REASON_REQUIRED = {
    OfficialTicket.Status.ON_HOLD,
    OfficialTicket.Status.CANCELLED,
}


def _next_business_pickup_date():
    pickup_date = timezone.localdate() + timedelta(days=1)
    while pickup_date.weekday() >= 5:
        pickup_date += timedelta(days=1)
    return pickup_date


def apply_movement(
    variant: ListingVariant,
    kind: str,
    quantity: int,
    *,
    ticket=None,
    daily_count=None,
    by=None,
    reason="",
):
    """Apply one ledger entry to a locked variant. Call inside transaction.atomic()."""
    if quantity == 0:
        raise ValidationError("Quantity must not be zero.")

    on_hand = variant.on_hand
    available = variant.available

    if kind == StockMovement.Kind.STOCK_IN:
        on_hand += quantity
        available += quantity
    elif kind == StockMovement.Kind.RESERVED:
        available -= quantity
    elif kind == StockMovement.Kind.RELEASED:
        available += quantity
    elif kind == StockMovement.Kind.ISSUED:
        on_hand -= quantity
    elif kind == StockMovement.Kind.SOLD:
        on_hand -= quantity
        available -= quantity
    elif kind == StockMovement.Kind.ADJUSTMENT:
        on_hand += quantity
        available += quantity
    else:
        raise ValidationError("Unknown stock movement type.")

    if on_hand < 0 or available < 0:
        raise ValidationError(
            f"{variant}: not enough stock. On hand {variant.on_hand}, "
            f"available {variant.available}."
        )
    if available > on_hand:
        raise ValidationError(f"{variant}: cannot release more units than are reserved.")

    variant.on_hand = on_hand
    variant.available = available
    variant.save(update_fields=["on_hand", "available", "updated_at"])

    movement = StockMovement.objects.create(
        variant=variant,
        ticket=ticket,
        daily_count=daily_count,
        kind=kind,
        quantity=quantity,
        reason=reason,
        created_by=by,
        on_hand_after=on_hand,
        available_after=available,
    )

    # EM-01 and EM-04: a size that has just fallen to or below the threshold is
    # worth telling the office about. Only the movement that crosses the line
    # writes a message, so a busy day does not fill the outbox with the same
    # warning; a restock clears the condition for the next crossing.
    if kind in {StockMovement.Kind.SOLD, StockMovement.Kind.ISSUED}:
        previous = on_hand + quantity
        from .mail import prepare_low_stock_email

        threshold = int(StoreSetting.get_solo().low_stock_threshold or 0)
        if threshold and on_hand <= threshold < previous:
            prepare_low_stock_email(variant)
    return movement


def next_queue_number() -> str:
    """OS-12: the next number for today, padded as the settings ask.

    The count is per day and per prefix, so a new morning starts at one and a
    ticket printed yesterday cannot collide with today's.
    """
    setting = StoreSetting.get_solo()
    prefix = (setting.queue_prefix or "").strip()
    width = max(int(setting.queue_number_width or 0), 1)
    today = timezone.localdate()
    pattern = f"{prefix}-{today.isoformat()}-"
    used = OfficialTicket.objects.filter(
        queue_number__startswith=pattern
    ).values_list("queue_number", flat=True)
    highest = 0
    for value in used:
        tail = value[len(pattern):]
        if tail.isdigit():
            highest = max(highest, int(tail))
    return f"{pattern}{highest + 1:0{width}d}"


def record_stock_in(variant, quantity, *, by=None, reason="New stock received"):
    quantity = int(quantity)
    if quantity < 1:
        raise ValidationError("Stock in must be at least 1.")
    with transaction.atomic():
        locked = ListingVariant.objects.select_for_update().get(pk=variant.pk)
        return apply_movement(
            locked,
            StockMovement.Kind.STOCK_IN,
            quantity,
            by=by,
            reason=reason,
        )


def place_official_order(
    *,
    buyer,
    items,
    pickup_date=None,
    claim_notes="",
    created_by=None,
):
    """Create a ticket and reserve stock. items = [{listing, variant, quantity}]."""
    if not buyer.is_verified:
        raise ValidationError("Verify your RTU email before ordering.")
    # The System Administrator operates the platform: administrator accounts
    # never place orders, campus or official. Office Staff run the Official
    # RTU Store and are the seller side of every official listing, so they
    # cannot order it for themselves either; walk-in requests stay working
    # because their effective buyer is the student named in buyer_email.
    if buyer.is_administrator:
        raise ValidationError("Administrator accounts cannot place orders.")
    # Moderators review content, reports, and appeals; placing an order is not
    # their lane, so the Official Store refuses them exactly like the campus
    # marketplace does.
    if buyer.role == User.Role.MODERATOR:
        raise ValidationError("Moderator accounts cannot place orders.")
    if buyer.is_office_staff:
        raise ValidationError("You cannot place an order for your own listing.")
    if not items:
        raise ValidationError("Add at least one item.")

    setting = StoreSetting.get_solo()

    if setting.ordering_window_enabled:
        now = timezone.localtime().time()
        if (
            setting.ordering_window_start
            and setting.ordering_window_end
            and not (setting.ordering_window_start <= now <= setting.ordering_window_end)
        ):
            raise ValidationError("The Official Store is closed right now.")

    total_quantity = sum(int(row["quantity"]) for row in items)
    if (
        setting.max_quantity_per_ticket
        and total_quantity > setting.max_quantity_per_ticket
    ):
        raise ValidationError(
            f"At most {setting.max_quantity_per_ticket} units per ticket."
        )

    if setting.max_quantity_per_student:
        existing = (
            TicketItem.objects.filter(
                ticket__buyer=buyer, ticket__status__in=OPEN_STATUSES
            ).aggregate(total=Sum("quantity"))["total"]
            or 0
        )
        if existing + total_quantity > setting.max_quantity_per_student:
            raise ValidationError(
                f"At most {setting.max_quantity_per_student} units per student "
                "across open tickets."
            )

    with transaction.atomic():
        ticket = OfficialTicket.objects.create(
            buyer=buyer,
            pickup_date=pickup_date,
            claim_notes=claim_notes,
            time_window=setting.pickup_window,
        )

        for row in items:
            listing = row["listing"]
            variant = row.get("variant")
            quantity = int(row["quantity"])

            if not listing.is_official:
                raise ValidationError("Only official items can be ordered here.")

            # A listing without active variants is a single-SKU item. Older
            # listings may still have inactive rows left behind after a seller
            # disables variations; those rows must not turn an ordinary item
            # into a variation picker at checkout.
            active_variants = list(
                listing.variants.filter(is_active=True).order_by("sort_order", "id")[:2]
            )
            if not active_variants:
                variant = None
            elif variant is None:
                # A product with one size has nothing to choose, so the line may
                # omit it and the only variant is used. A product with several
                # must say which: silently taking the first one would hand a
                # student a Small when they ordered a Large.
                if len(active_variants) != 1:
                    raise ValidationError(
                        f"Choose a size or type for {listing.title}."
                    )
                variant = active_variants[0]

            if quantity < 1:
                raise ValidationError("Quantity must be at least 1.")

            if variant is None:
                # Listing.quantity is the on-hand total for items without
                # variations. Open tickets reserve part of that total without
                # changing the listing row; cancellation therefore releases it
                # naturally when the ticket leaves OPEN_STATUSES.
                locked_listing = Listing.objects.select_for_update().get(pk=listing.pk)
                already_reserved = (
                    TicketItem.objects.filter(
                        listing=locked_listing,
                        ticket__status__in=OPEN_STATUSES,
                    ).aggregate(total=Sum("quantity"))["total"]
                    or 0
                )
                available = locked_listing.quantity - already_reserved
                if quantity > available:
                    raise ValidationError(
                        f"Only {max(available, 0)} of {listing.title} left."
                    )
                TicketItem.objects.create(
                    ticket=ticket,
                    listing=locked_listing,
                    variant=None,
                    quantity=quantity,
                    unit_price=locked_listing.price,
                )
                continue

            locked = (
                ListingVariant.objects.select_for_update()
                .select_related("listing")
                .get(pk=variant.pk)
            )
            if locked.listing_id != listing.id:
                raise ValidationError("That variant does not belong to the listing.")
            if not locked.is_active:
                raise ValidationError(f"{locked} is not available.")

            TicketItem.objects.create(
                ticket=ticket,
                listing=listing,
                variant=locked,
                quantity=quantity,
                unit_price=locked.unit_price,
            )
            apply_movement(
                locked,
                StockMovement.Kind.RESERVED,
                quantity,
                ticket=ticket,
                by=created_by,
                reason="Student request received",
            )

        TicketStatusHistory.objects.create(
            ticket=ticket,
            from_status="",
            to_status=OfficialTicket.Status.REQUEST_RECEIVED,
            changed_by=created_by,
            note="Ticket created",
        )

    # Office staff work the counter queue, and the Moderator triages the
    # incoming requests from Admin | RTU Shop; the request has to reach them
    # even when it was placed from a student's phone.
    for staff in User.objects.filter(
        role__in=[
            User.Role.OFFICE_STAFF,
            User.Role.MODERATOR,
            User.Role.ADMINISTRATOR,
        ],
        is_active=True,
    ):
        notify(
            staff,
            f"{buyer.display_name} requested {ticket.reference} from the Official Store.",
            kind="ticket",
            link_kind="baoorders",
            link_id=ticket.reference,
            actor=buyer,
        )
    return ticket


def change_ticket_status(ticket, new_status, *, by=None, note=""):
    """Move a ticket through the allowed status graph and adjust stock."""
    with transaction.atomic():
        ticket = OfficialTicket.objects.select_for_update().get(pk=ticket.pk)

        # OS-12: the office may edit the graph and the reason list. The code's
        # own values stay the floor: a setting that names an unknown status is
        # refused by the serializer, and an empty setting means "unchanged".
        setting = StoreSetting.get_solo()
        transitions = {
            status: set(targets)
            for status, targets in (setting.allowed_transitions or {}).items()
        } or TRANSITIONS
        reason_required = set(setting.reason_required or []) or REASON_REQUIRED

        if new_status not in transitions.get(ticket.status, set()):
            raise ValidationError(
                f"Cannot change {ticket.get_status_display()} to {new_status}."
            )
        if new_status in reason_required and not note.strip():
            raise ValidationError("A reason is required for this status.")

        if new_status in {
            OfficialTicket.Status.CANCELLED,
            OfficialTicket.Status.CLAIMED,
        }:
            kind = (
                StockMovement.Kind.RELEASED
                if new_status == OfficialTicket.Status.CANCELLED
                else StockMovement.Kind.ISSUED
            )
            reason = (
                "Request cancelled"
                if new_status == OfficialTicket.Status.CANCELLED
                else "Claimed at the counter"
            )
            for item in ticket.items.select_related("variant").order_by("variant_id"):
                if item.variant_id:
                    locked = ListingVariant.objects.select_for_update().get(
                        pk=item.variant_id
                    )
                    apply_movement(
                        locked,
                        kind,
                        item.quantity,
                        ticket=ticket,
                        by=by,
                        reason=reason,
                    )
                elif new_status == OfficialTicket.Status.CLAIMED:
                    # Unvaried official listings keep stock on Listing.quantity.
                    # Their open tickets reserve that quantity logically, so the
                    # physical stock is decremented only when the ticket is
                    # actually claimed.
                    listing = Listing.objects.select_for_update().get(pk=item.listing_id)
                    if listing.quantity < item.quantity:
                        raise ValidationError(
                            f"Only {listing.quantity} of {listing.title} left."
                        )
                    listing.quantity -= item.quantity
                    if listing.quantity == 0:
                        listing.availability_status = Listing.AvailabilityStatus.SOLD
                    listing.save(update_fields=["quantity", "availability_status"])

            if new_status == OfficialTicket.Status.CLAIMED:
                # A claimed ticket is a completed sale, so the catalogue's
                # sales counter moves here. It feeds the "best-selling"
                # ordering; a cancelled ticket must not touch it, and a
                # claimed ticket has no way back out of that status.
                for item in ticket.items.all():
                    Listing.objects.filter(pk=item.listing_id).update(
                        sold_count=F("sold_count") + item.quantity
                    )

        TicketStatusHistory.objects.create(
            ticket=ticket,
            from_status=ticket.status,
            to_status=new_status,
            changed_by=by,
            note=note,
        )
        ticket.status = new_status
        ticket.processed_by = by or ticket.processed_by
        if new_status == OfficialTicket.Status.CANCELLED:
            ticket.cancelled_reason = note
        if new_status in {
            OfficialTicket.Status.CONFIRMED,
            OfficialTicket.Status.READY_FOR_PICKUP,
        }:
            if ticket.pickup_date is None:
                ticket.pickup_date = _next_business_pickup_date()
            if not ticket.time_window:
                ticket.time_window = setting.pickup_window
        ticket.save(
            update_fields=[
                "status",
                "processed_by",
                "cancelled_reason",
                "pickup_date",
                "time_window",
                "updated_at",
            ]
        )

    if by is None or by.pk != ticket.buyer_id:
        text = f"Store request {ticket.reference} is now {ticket.get_status_display().lower()}."
        # The reason is what the buyer acts on: "cancelled" alone leaves them
        # guessing whether to reorder or ask the office why.
        if note.strip() and new_status in {
            OfficialTicket.Status.CANCELLED,
            OfficialTicket.Status.ON_HOLD,
        }:
            text += f" Reason: {note.strip()}."
        notify(
            ticket.buyer,
            text,
            kind="ticket",
            actor=by,
        )

    # OS-12: the queue number is assigned once, when the office confirms the
    # request, from the prefix and width in the settings.
    if (
        new_status == OfficialTicket.Status.CONFIRMED
        and not ticket.queue_number
    ):
        ticket.queue_number = next_queue_number()
        ticket.save(update_fields=["queue_number"])

    # NT-02: every status the office can set leaves a message in the outbox.
    from .mail import prepare_ticket_email, ticket_event_label

    prepare_ticket_email(ticket, event=ticket_event_label(ticket, new_status))
    return ticket


def record_daily_count(variant, counted_quantity, *, by=None, reason="", counted_on=None):
    """Compare a physical count with On Hand and write the difference as an adjustment."""
    with transaction.atomic():
        locked = ListingVariant.objects.select_for_update().get(pk=variant.pk)
        expected = locked.on_hand
        difference = int(counted_quantity) - expected

        if difference != 0 and not reason.strip():
            raise ValidationError("A reason is required when the count differs.")

        count = DailyCount.objects.create(
            variant=locked,
            counted_on=counted_on or timezone.localdate(),
            expected_on_hand=expected,
            counted_quantity=int(counted_quantity),
            difference=difference,
            reason=reason,
            counted_by=by,
        )
        if difference:
            apply_movement(
                locked,
                StockMovement.Kind.ADJUSTMENT,
                difference,
                daily_count=count,
                by=by,
                reason=f"Daily count {count.pk}: {reason}",
            )
        return count


def prepare_email(*, ticket=None, kind, event, recipients, subject, body, note=""):
    """Write to the outbox. Nothing is sent."""
    return EmailOutbox.objects.create(
        ticket=ticket,
        kind=kind,
        event=event,
        recipients=recipients,
        subject=subject,
        body=body,
        note=note,
    )


def resolve_walk_in_buyer(identifier: str):
    """FF-02: the account behind an email or a student number, or None.

    A student number is the local part of the account's RTU address
    (`2024-200797@rtu.edu.ph`), which is how the campus issues them; anything with
    an `@` is treated as an address. Nothing here creates an account: a walk-in
    buyer without one is a person at the window, not a member.
    """
    text = (identifier or "").strip()
    if not text:
        return None
    if "@" in text:
        user = User.objects.filter(email__iexact=text).first()
    else:
        user = User.objects.filter(email__iexact=f"{text}@{settings.RTU_EMAIL_DOMAIN}").first()
        if user is None:
            user = User.objects.filter(email__iexact=text).first()
    if user is None:
        raise ValidationError(
            f"No RTU account matches {text!r}. Leave the field empty for a walk-in "
            "without an account."
        )
    if user.status != "active":
        raise ValidationError(
            f"{user.display_name}'s account is {user.get_status_display().lower()}, "
            "so the sale cannot be linked to it."
        )
    return user


def record_walk_in_sale(lines, *, by=None, reason="Walk-in sale", buyer=None):
    """Sell units at the window: one SOLD ledger row per line, no ticket.

    A walk-in buyer may not have an account, so there is no ticket to carry the
    sale. The ledger row and `sold_count` are the record: on-hand and available
    both drop by the quantity, which is exactly what the "Sold" movement means.
    Each line is applied to a locked variant, and a failure rolls the whole sale
    back, so a cashier cannot end up with half a sale.

    FF-02: when the office names the student, the ledger rows carry them and the
    per-student limit is checked — but the ordering window is not, because the
    student is standing at the counter and the window exists for online requests.
    """
    lines = list(lines)
    if not lines:
        raise ValidationError("Add at least one item to the sale.")

    if buyer is not None:
        setting = StoreSetting.get_solo()
        total_quantity = sum(int(quantity) for _variant, quantity in lines)
        if setting.max_quantity_per_ticket and total_quantity > setting.max_quantity_per_ticket:
            raise ValidationError(
                f"At most {setting.max_quantity_per_ticket} units per sale."
            )
        if setting.max_quantity_per_student:
            from apps.store.models import TicketItem

            reserved = (
                TicketItem.objects.filter(
                    ticket__buyer=buyer, ticket__status__in=OPEN_STATUSES
                ).aggregate(total=Sum("quantity"))["total"]
                or 0
            )
            bought_today = (
                StockMovement.objects.filter(
                    buyer=buyer,
                    kind=StockMovement.Kind.SOLD,
                    created_at__date=timezone.localdate(),
                ).aggregate(total=Sum("quantity"))["total"]
                or 0
            )
            if reserved + bought_today + total_quantity > setting.max_quantity_per_student:
                raise ValidationError(
                    f"At most {setting.max_quantity_per_student} units per student. "
                    f"{buyer.display_name} already has {reserved + bought_today} open or "
                    "bought today."
                )

    movements = []
    with transaction.atomic():
        seen = set()
        for variant, quantity in lines:
            key = variant.pk
            if key in seen:
                raise ValidationError(
                    "Each size may appear once per sale; combine the quantities."
                )
            seen.add(key)
            locked = ListingVariant.objects.select_for_update().get(pk=key)
            movement = apply_movement(
                locked,
                StockMovement.Kind.SOLD,
                quantity,
                by=by,
                reason=reason,
            )
            if buyer is not None:
                StockMovement.objects.filter(pk=movement.pk).update(buyer=buyer)
                movement.buyer = buyer
            Listing.objects.filter(pk=locked.listing_id).update(
                sold_count=F("sold_count") + quantity
            )
            movements.append(movement)
    return movements
