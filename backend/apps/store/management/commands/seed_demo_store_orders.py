"""Seed 15 demo Official RTU Store tickets across all 6 statuses.

Run:

    python manage.py seed_demo_store_orders

Clean up (deletes only seeded demo tickets and their ledger rows):

    python manage.py seed_demo_store_orders --clear
"""

from datetime import timedelta
from decimal import Decimal

from django.core.management.base import BaseCommand, CommandError
from django.db import models, transaction
from django.utils import timezone

from apps.accounts.models import User
from apps.catalog.models import Category, Listing, ListingVariant
from apps.store.models import (
    EmailOutbox,
    OfficialTicket,
    StockMovement,
    TicketItem,
    TicketStatusHistory,
)
from apps.store.services import apply_movement, change_ticket_status, place_official_order

DEMO_MARKER = "[DEMO SEED]"

DEMO_PRODUCTS = [
    {
        "title": "RTU PE Uniform",
        "category": "Uniforms",
        "price": Decimal("350.00"),
        "description": "Official RTU physical education uniform.",
        "variants": {"Small": 20, "Medium": 20, "Large": 20},
    },
    {
        "title": "RTU Polo Uniform",
        "category": "Uniforms",
        "price": Decimal("550.00"),
        "description": "Official RTU polo uniform for students and staff.",
        "variants": {"Small": 15, "Medium": 15, "Large": 15},
    },
    {
        "title": "RTU Lanyard",
        "category": "Merchandise, Clothes, Accessories, and Gadgets",
        "price": Decimal("150.00"),
        "description": "Official RTU lanyard with ID holder.",
        "variants": {"Default": 50},
    },
    {
        "title": "Calculus 1 Lab Manual",
        "category": "School Supplies",
        "price": Decimal("450.00"),
        "description": "Laboratory manual for Calculus 1 course.",
        "variants": {"A4": 30},
    },
]

# (status, count, source_label, extra_note)
TICKET_PLAN = [
    (OfficialTicket.Status.REQUEST_RECEIVED, 3, "Online", ""),
    (OfficialTicket.Status.CONFIRMED, 3, "Online", ""),
    (OfficialTicket.Status.ON_HOLD, 2, "Online", "Awaiting payment confirmation."),
    (OfficialTicket.Status.READY_FOR_PICKUP, 2, "Online", ""),
    (OfficialTicket.Status.CLAIMED, 3, "Mixed", ""),
    (OfficialTicket.Status.CANCELLED, 2, "Online", "Student did not show up."),
]


class Command(BaseCommand):
    help = "Seed 15 demo Official RTU Store tickets across all 6 statuses."

    def add_arguments(self, parser):
        parser.add_argument(
            "--clear",
            action="store_true",
            help="Delete only seeded demo tickets and their ledger rows.",
        )

    def handle(self, *args, **options):
        if options["clear"]:
            self.clear_demo()
            return
        self.seed()

    # ------------------------------------------------------------------ clear

    def clear_demo(self):
        demo_tickets = OfficialTicket.objects.filter(
            models.Q(claim_notes__startswith=DEMO_MARKER)
            | models.Q(cancelled_reason__startswith=DEMO_MARKER)
        )
        demo_ids = list(demo_tickets.values_list("id", flat=True))

        # Restore stock before removing rows.
        for ticket in demo_tickets.prefetch_related("items__variant"):
            if ticket.status == OfficialTicket.Status.CLAIMED:
                # Stock was issued (on_hand decreased) — add it back.
                for item in ticket.items.all():
                    if item.variant_id:
                        apply_movement(
                            item.variant,
                            StockMovement.Kind.STOCK_IN,
                            item.quantity,
                            ticket=ticket,
                            reason="Demo seed clear: restoring issued stock",
                        )
            elif ticket.status != OfficialTicket.Status.CANCELLED:
                # Stock is reserved — release it.
                for item in ticket.items.all():
                    if item.variant_id:
                        apply_movement(
                            item.variant,
                            StockMovement.Kind.RELEASED,
                            item.quantity,
                            ticket=ticket,
                            reason="Demo seed clear: releasing reservation",
                        )

        # Remove all stock movements linked to demo tickets (original + clearing).
        StockMovement.objects.filter(ticket_id__in=demo_ids).delete()

        count = demo_tickets.count()
        demo_tickets.delete()

        self.stdout.write(
            self.style.SUCCESS(
                f"Cleared {count} demo ticket(s) and restored stock."
            )
        )

    # ------------------------------------------------------------------ seed

    def seed(self):
        staff = (
            User.objects.filter(role=User.Role.OFFICE_STAFF, is_active=True).first()
            or User.objects.filter(role=User.Role.ADMINISTRATOR, is_active=True).first()
        )
        if not staff:
            raise CommandError("No active office staff or administrator found.")

        buyers = list(
            User.objects.filter(role="user", verified_at__isnull=False)
        )
        if not buyers:
            raise CommandError("No verified student buyers found.")

        self.ensure_settings()
        listings = self.ensure_official_listings(staff)

        # Allowed multi-step paths through the status graph.
        PATHS = {
            OfficialTicket.Status.REQUEST_RECEIVED: [
                OfficialTicket.Status.REQUEST_RECEIVED,
            ],
            OfficialTicket.Status.CONFIRMED: [
                OfficialTicket.Status.CONFIRMED,
            ],
            OfficialTicket.Status.ON_HOLD: [
                OfficialTicket.Status.ON_HOLD,
            ],
            OfficialTicket.Status.READY_FOR_PICKUP: [
                OfficialTicket.Status.CONFIRMED,
                OfficialTicket.Status.READY_FOR_PICKUP,
            ],
            OfficialTicket.Status.CLAIMED: [
                OfficialTicket.Status.CONFIRMED,
                OfficialTicket.Status.READY_FOR_PICKUP,
                OfficialTicket.Status.CLAIMED,
            ],
            OfficialTicket.Status.CANCELLED: [
                OfficialTicket.Status.CANCELLED,
            ],
        }

        # Notes for each transition step.
        STEP_NOTES = {
            OfficialTicket.Status.CONFIRMED: "Confirmed by office staff.",
            OfficialTicket.Status.ON_HOLD: "Awaiting payment confirmation.",
            OfficialTicket.Status.READY_FOR_PICKUP: "Ready for pickup at OSA counter.",
            OfficialTicket.Status.CLAIMED: "Claimed at the counter.",
            OfficialTicket.Status.CANCELLED: "Student did not show up.",
        }

        ticket_count = 0
        buyer_idx = 0

        for target_status, count, source, extra in TICKET_PLAN:
            path = PATHS[target_status]
            for _ in range(count):
                buyer = buyers[buyer_idx % len(buyers)]
                buyer_idx += 1

                listing = listings[ticket_count % len(listings)]
                variant = (
                    listing.variants.filter(is_active=True)
                    .order_by("sort_order", "id")
                    .first()
                )
                if not variant:
                    continue

                qty = (ticket_count % 3) + 1
                pickup_date = None
                claim_notes = f"{DEMO_MARKER} {source}"

                # Pickup date for any ticket that gets past REQUEST_RECEIVED.
                if len(path) > 1 or path[0] != OfficialTicket.Status.REQUEST_RECEIVED:
                    pickup_date = (
                        timezone.localdate() + timedelta(days=ticket_count + 1)
                    )

                if target_status == OfficialTicket.Status.ON_HOLD:
                    claim_notes += f"; {extra or 'On hold by office staff.'}"

                # Mark one Claimed ticket as Face to face.
                is_f2f = (
                    target_status == OfficialTicket.Status.CLAIMED
                    and ticket_count % 5 == 0
                )
                if is_f2f:
                    claim_notes += " (Face to face at OSA counter)"

                try:
                    with transaction.atomic():
                        ticket = place_official_order(
                            buyer=buyer,
                            items=[
                                {
                                    "listing": listing,
                                    "variant": variant,
                                    "quantity": qty,
                                }
                            ],
                            pickup_date=pickup_date,
                            claim_notes=claim_notes,
                            created_by=staff,
                        )

                        # Walk through the transition path.
                        # place_official_order already creates REQUEST_RECEIVED,
                        # so skip that first step if it's the only step.
                        steps = path
                        if (
                            len(steps) == 1
                            and steps[0] == OfficialTicket.Status.REQUEST_RECEIVED
                        ):
                            steps = []
                        for step_status in steps:
                            note = STEP_NOTES.get(step_status, "")
                            if step_status == OfficialTicket.Status.CANCELLED:
                                note = extra or "Cancelled by student."
                            ticket = change_ticket_status(
                                ticket, step_status, by=staff, note=note
                            )

                        ticket_count += 1
                        src = "Face to face" if is_f2f else source
                        self.stdout.write(
                            f"  {ticket.reference}: {target_status} ({src}) - "
                            f"{listing.title} x{qty} by {buyer.email}"
                        )
                except Exception as exc:  # noqa: BLE001
                    self.stdout.write(self.style.WARNING(f"  Skipped: {exc}"))

        self.stdout.write(
            self.style.SUCCESS(f"\nSeeded {ticket_count} demo ticket(s).")
        )

    # ------------------------------------------------------------------ helpers

    def ensure_settings(self):
        from apps.store.models import StoreSetting

        StoreSetting.get_solo()

    def ensure_official_listings(self, staff):
        """Create demo official listings with variants and stock if none exist."""
        existing = Listing.objects.filter(is_official=True)
        if existing.exists():
            return list(existing)

        uniforms_cat, _ = Category.objects.get_or_create(
            name="Uniforms",
            defaults={
                "parent": None,
                "sort_order": 10,
                "is_active": True,
            },
        )
        merch_cat, _ = Category.objects.get_or_create(
            name="Merchandise, Clothes, Accessories, and Gadgets",
            defaults={
                "parent": None,
                "sort_order": 20,
                "is_active": True,
            },
        )
        supplies_cat, _ = Category.objects.get_or_create(
            name="School Supplies",
            defaults={
                "parent": None,
                "sort_order": 30,
                "is_active": True,
            },
        )

        category_map = {
            "Uniforms": uniforms_cat,
            "Merchandise, Clothes, Accessories, and Gadgets": merch_cat,
            "School Supplies": supplies_cat,
        }

        created = []
        for item in DEMO_PRODUCTS:
            category = category_map[item["category"]]
            listing = Listing.objects.create(
                seller=staff,
                category=category,
                title=item["title"],
                description=item["description"],
                listing_type=Listing.Type.PRODUCT,
                condition=Listing.Condition.NEW,
                price=item["price"],
                quantity=1,
                meetup_place="OSA Office",
                is_official=True,
                moderation_status=Listing.ModerationStatus.APPROVED,
                availability_status=Listing.AvailabilityStatus.AVAILABLE,
                published_at=timezone.now(),
            )

            for order_idx, (name, opening) in enumerate(item["variants"].items(), start=1):
                variant = ListingVariant.objects.create(
                    listing=listing,
                    name=name,
                    sort_order=order_idx,
                    is_active=True,
                    on_hand=opening,
                    available=opening,
                )
                from apps.store.services import record_stock_in

                record_stock_in(
                    variant,
                    opening,
                    by=staff,
                    reason="Opening stock for demo seed",
                )

            created.append(listing)
            self.stdout.write(
                f"  Created listing: {listing.title} (id {listing.pk})"
            )

        return created
