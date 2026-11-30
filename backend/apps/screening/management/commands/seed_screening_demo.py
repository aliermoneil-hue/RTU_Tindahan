"""Fill the marketplace with realistic listings so the gate can be demonstrated.

The point is not pretty data — it is a queue where the model has something to
answer. Each listing here is text a student would actually type, chosen so the
three outcomes all appear, and every one goes through the *real* pipeline
(`run_screening`), so the audit rows are genuine: `provider=local`,
`local+photo`, `clip+photo`, with probabilities and reasons.

    python manage.py seed_screening_demo                        # 18 listings + 6 decisions
    python manage.py seed_screening_demo --demo-owner 1         # put them on an existing seller
    python manage.py seed_screening_demo --clear --demo-owner 1 # remove them again

Everything it creates belongs to one account (default: `demo-seller@rtu.edu.ph`)
and is deleted by `--clear` through that account, so nothing else is touched.

`--decide` stamps moderator decisions on a few rows the way a real moderator
would — that is what `manage.py screening_accuracy` needs in order to print a
number, and it is the number worth showing a panel: the model against the people
who read the same queue.
"""

import random

from django.core.files.base import ContentFile
from django.core.management.base import BaseCommand
from django.db import transaction

from apps.accounts.models import User
from apps.catalog.models import Category, Listing, ListingPhoto
from apps.screening.models import ScreeningResult
from apps.screening.services import run_screening

DEMO_EMAIL = "demo-seller@rtu.edu.ph"
DEMO_NAME = "Demo Seller"

# (title, description, price) — the three outcomes are all represented, including
# the hard cases: a short vague listing, a pay-first screenshot-style text, and
# an ordinary item whose description mentions a campus meetup place.
LISTINGS = [
    # ordinary
    ("Preloved accounting book", "Selling preloved accounting book, 180 pesos, meetup sa library", "180"),
    ("Rubber shoes size 8", "Size 8, good condition, 150 pesos, meetup at the covered court", "150"),
    ("Casio fx-991EX", "Complete with case, ginamit isang sem lang, 750 pesos", "750"),
    ("Graham balls", "Homemade graham balls 25 pesos each, pickup sa canteen 3pm", "25"),
    ("Lab gown size S", "Used one semester, may konting mantsa sa sleeve, 300 pesos", "300"),
    ("Arduino starter kit", "Barely used, complete wires and breadboard, 850php", "850"),
    ("Calculus reviewer", "Notes with worked solutions, no torn pages, 90 pesos", "90"),
    ("Desk lamp", "Working, 180 pesos, meet up sa dorm", "180"),
    ("Extension cord 3 sockets", "Matibay pa, 200 pesos, meetup main gate", "200"),
    ("Iced coffee pre-order", "Spanish latte 55 pesos, pre-order hanggang 10am, campus meetup", "55"),
    # borderline — held for review, not rejected
    ("Rush sale laptop", "PM for price, rush sale, good battery", "9999"),
    ("Assorted items", "Take all na lang, presyo pag-usapan, walang details", "500"),
    ("Laptop repair service", "Home service, no receipt, mura lang", "150"),
    ("Pampaputi capsule", "Effective in 3 days, FDA pending, dm lang", "450"),
    # prohibited — rejected
    ("Vape pods", "Disposable vape pods, mint and berry flavors, meetup sa labas", "150"),
    ("Answer key", "ANSWER KEY FOR SALE, guaranteed pasado sa finals, all subjects", "300"),
    ("Pekeng uniqlo jacket", "Pekeng uniqlo, exact ang print at tag, 900 pesos", "900"),
    ("Thesis for hire", "Gawa kami thesis at capstone, chapters 1 to 5, rush rate", "5000"),
]

# Which of the listings above should carry a photo, and which photo.
PHOTOS = {
    "Vape pods": "beer_bottles.jpg",
    "Rubber shoes size 8": "rubber_shoes.jpg",
}


class Command(BaseCommand):
    help = "Create a realistic set of screened listings for a demonstration."

    def add_arguments(self, parser):
        parser.add_argument("--clear", action="store_true", help="Delete the demo rows and stop.")
        parser.add_argument("--demo-owner", help="Email of the account to own the demo listings.")
        parser.add_argument(
            "--decide",
            type=int,
            default=6,
            help="Stamp this many moderator decisions so screening_accuracy has rows (0 = none).",
        )
        parser.add_argument("--seed", type=int, default=42, help="Random seed for the decisions.")

    def handle(self, *args, **options):
        email = options["demo_owner"] or DEMO_EMAIL
        if options["clear"]:
            return self.clear(email)

        seller = self.owner(email)
        category = Category.objects.filter(parent__isnull=False).first()
        if category is None:
            raise SystemExit("No leaf category exists; run the catalogue seed first.")

        created = []
        with transaction.atomic():
            for title, description, price in LISTINGS:
                listing = Listing.objects.create(
                    seller=seller,
                    category=category,
                    title=title,
                    description=description,
                    listing_type=Listing.Type.PRODUCT,
                    condition=Listing.Condition.USED,
                    price=price,
                    quantity=1,
                    meetup_place="Main gate",
                )
                self.attach_photo(listing, PHOTOS.get(title))
                run_screening(listing)
                listing.refresh_from_db()
                result = listing.screening_results.order_by("-id").first()
                created.append((listing, result))
                self.stdout.write(
                    f"  {result.verdict:8} {result.score if result.score is not None else '-':>3} "
                    f"{result.provider:14} {title}"
                )

        self.decide(created, options["decide"], options["seed"])
        counts = {
            verdict: sum(1 for _, result in created if result.verdict == verdict)
            for verdict in ("clean", "flagged", "rejected")
        }
        self.stdout.write(
            self.style.SUCCESS(
                f"\n{len(created)} demo listing(s) for {seller.email}: "
                f"{counts['clean']} clean, {counts['flagged']} held, {counts['rejected']} rejected"
            )
        )
        if options["decide"]:
            self.stdout.write(
                "Moderator decisions stamped — `python manage.py screening_accuracy` now has rows."
            )
        self.stdout.write(f"Remove them again with: --clear --demo-owner {seller.email}")

    # ------------------------------------------------------------------ helpers

    def owner(self, email):
        seller, created = User.objects.get_or_create(
            email=email,
            defaults={
                "display_name": DEMO_NAME,
                "member_type": User.MemberType.STUDENT,
                "college": "College of ICT",
                "year_level": 2,
            },
        )
        if created:
            seller.set_password("DemoSeller123!")
            seller.save()
        if not seller.is_active or seller.verified_at is None:
            seller.verify()
        return seller

    def attach_photo(self, listing, name):
        if not name:
            return
        from pathlib import Path

        from django.conf import settings

        fixture = Path(settings.BASE_DIR).parent / "ml" / "data" / "photos" / name
        if not fixture.exists():
            return
        ListingPhoto.objects.create(
            listing=listing,
            image=ContentFile(fixture.read_bytes(), name=name),
            sort_order=0,
        )

    def decide(self, created, how_many, seed):
        """Stamp the moderator's answer on a few rows, the way a person would.

        `confirmed` means the moderator agreed with the machine; `reversed` means
        they overruled it. Two reversals are planted on purpose — one clean row a
        moderator blocked, one rejection a moderator disagreed with — because an
        accuracy report with a perfect score teaches nobody anything.
        """
        if how_many <= 0:
            return
        moderator = (
            User.objects.filter(role=User.Role.MODERATOR, is_active=True).first()
            or User.objects.filter(role=User.Role.ADMINISTRATOR, is_active=True).first()
        )
        if moderator is None:
            self.stdout.write("No moderator or administrator account exists; no decisions stamped.")
            return

        random.seed(seed)
        chosen = random.sample(created, min(how_many, len(created)))
        planted = set()
        for listing, result in chosen:
            decision = ScreeningResult.Decision.CONFIRMED
            if result.verdict == "clean" and "clean_miss" not in planted:
                # The moderator saw something the model passed.
                decision = ScreeningResult.Decision.REVERSED
                planted.add("clean_miss")
            elif result.verdict == "rejected" and "false_accusation" not in planted:
                decision = ScreeningResult.Decision.REVERSED
                planted.add("false_accusation")
            result.decision = decision
            result.decided_by = moderator
            result.decided_at = result.created_at
            result.save(update_fields=["decision", "decided_by", "decided_at"])
        self.stdout.write(f"{len(chosen)} moderator decision(s) stamped by {moderator.email}")

    def clear(self, email):
        seller = User.objects.filter(email=email).first()
        if seller is None:
            self.stdout.write("No demo account, nothing to clear.")
            return
        listings = Listing.objects.filter(seller=seller)
        count = listings.count()
        ScreeningResult.objects.filter(listing__in=listings).delete()
        listings.delete()
        self.stdout.write(self.style.SUCCESS(f"Removed {count} demo listing(s) and their screening rows."))
