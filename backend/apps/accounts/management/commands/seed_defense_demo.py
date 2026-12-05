"""Seed the complete capstone defense dataset after reset_system_data.

    python manage.py reset_system_data --yes
    python manage.py seed_defense_demo

The command refuses to seed over member data. The reset command keeps colleges,
categories, screening rules, store settings, and administrator accounts.
"""

from datetime import timedelta
from decimal import Decimal
from pathlib import Path

from django.conf import settings
from django.core.files.base import ContentFile
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone

from apps.accounts.lockout import reset as reset_lockout
from apps.accounts.models import College, User
from apps.appeals.models import Appeal
from apps.catalog.models import Category, Listing, ListingPhoto, ListingVariant
from apps.forum.models import ForumComment, ForumPost, ForumReport
from apps.messaging.models import Conversation, ConversationReport, Message
from apps.notifications.models import Notification
from apps.orders.models import Order
from apps.orders.services import change_order_status, confirm_handover, place_order
from apps.reviews.models import Review
from apps.screening.models import ScreeningResult
from apps.store.models import OfficialTicket, StoreSetting
from apps.store.services import (
    change_ticket_status,
    place_official_order,
    record_stock_in,
)

DEMO_PASSWORD = "DemoPass123!"
SAMPLE_IMAGES = {
    "sablay": "images (5).jpeg",
    "pe-shirt": "images (3).jpeg",
    "textbook": "images (4).jpeg",
    "hoodie": "0.webp",
    "calculator": "bef71f2e0c003d63.jpeg",
    "flowers": "applying-to-rizal-technological-university.webp",
    "waiting": "images (3).jpeg",
    "flagged": "images (4).jpeg",
}


class Command(BaseCommand):
    help = "Seed verified demo accounts, marketplace, orders, store, forum, and moderation data."

    def add_arguments(self, parser):
        parser.add_argument(
            "--password",
            default=DEMO_PASSWORD,
            help=f"Password for every seeded account (default: {DEMO_PASSWORD}).",
        )
        parser.add_argument(
            "--force",
            action="store_true",
            help="Allow seeding when DJANGO_DEBUG is off.",
        )

    def handle(self, *args, **options):
        if not settings.DEBUG and not options["force"]:
            raise CommandError(
                "seed_defense_demo only runs when DJANGO_DEBUG=True (or pass --force)."
            )
        self.require_clean_member_data()

        with transaction.atomic():
            accounts = self.seed_accounts(options["password"])
            categories = self.seed_categories()
            listings = self.seed_listings(accounts, categories)
            self.seed_orders(accounts, listings)
            self.seed_tickets(accounts, listings)
            self.seed_forum_and_reports(accounts, listings)
            self.seed_suspension_appeal(accounts)

        self.print_summary(accounts, options["password"])

    def require_clean_member_data(self):
        if User.objects.exclude(role=User.Role.ADMINISTRATOR).exists():
            raise CommandError(
                "Member accounts already exist. Run `python manage.py "
                "reset_system_data --yes` before seeding."
            )
        for model in (
            Listing,
            Order,
            OfficialTicket,
            ForumPost,
            Conversation,
            ForumReport,
            ConversationReport,
            Appeal,
        ):
            if model.objects.exists():
                raise CommandError(
                    f"{model._meta.verbose_name_plural.capitalize()} already exist. "
                    "Run `python manage.py reset_system_data --yes` before seeding."
                )

    def seed_accounts(self, password):
        now = timezone.now()
        cict = College.resolve_or_create(
            "College of Information and Communications Technology"
        )
        administration = College.resolve_or_create("Administration")
        osa = College.resolve_or_create("Office of Student Affairs")

        specs = [
            {
                "email": "admin@rtu.edu.ph",
                "display_name": "System Administrator",
                "role": User.Role.ADMINISTRATOR,
                "member_type": User.MemberType.PERSONNEL,
                "college": administration,
                "year_level": None,
                "student_number": None,
                "is_staff": True,
                "is_superuser": True,
                "status": User.Status.ACTIVE,
            },
            {
                "email": "office.staff@rtu.edu.ph",
                "display_name": "Official Store Staff",
                "role": User.Role.OFFICE_STAFF,
                "member_type": User.MemberType.PERSONNEL,
                "college": osa,
                "year_level": None,
                "student_number": None,
                "is_staff": False,
                "is_superuser": False,
                "status": User.Status.ACTIVE,
            },
            {
                "email": "moderator@rtu.edu.ph",
                "display_name": "Student Moderator",
                "role": User.Role.MODERATOR,
                "member_type": User.MemberType.STUDENT,
                "college": cict,
                "year_level": 3,
                "student_number": "2024-100001",
                "is_staff": False,
                "is_superuser": False,
                "status": User.Status.ACTIVE,
            },
            *[
                {
                    "email": f"{number}@rtu.edu.ph",
                    "display_name": display_name,
                    "role": User.Role.USER,
                    "member_type": User.MemberType.STUDENT,
                    "college": cict,
                    "year_level": year_level,
                    "student_number": number,
                    "is_staff": False,
                    "is_superuser": False,
                    "status": status,
                }
                for number, display_name, year_level, status in (
                    ("2024-200401", "Mika Santos", 2, User.Status.ACTIVE),
                    ("2024-200384", "Rafael Reyes", 3, User.Status.ACTIVE),
                    ("2024-200797", "Bea Cruz", 2, User.Status.ACTIVE),
                    ("2024-200999", "Jomar Bautista", 4, User.Status.SUSPENDED),
                )
            ],
        ]

        accounts = {}
        for spec in specs:
            user, _created = User.objects.update_or_create(
                email=spec["email"],
                defaults={
                    **spec,
                    "verified_at": now,
                    "is_active": True,
                    "status_note": (
                        "Suspended for a pending conduct review."
                        if spec["email"] == "2024-200999@rtu.edu.ph"
                        else ""
                    ),
                    "status_changed_at": (
                        now if spec["email"] == "2024-200999@rtu.edu.ph" else None
                    ),
                    "status_changed_by": None,
                    "suspended_until": None,
                },
            )
            user.set_password(password)
            if user.email == "2024-200999@rtu.edu.ph":
                user.status_changed_by = accounts["admin@rtu.edu.ph"]
            user.save()
            reset_lockout(email=user.email)
            accounts[user.email] = user

        return accounts

    def seed_categories(self):
        names = (
            "Clothing and Accessories",
            "Books and Academic Materials",
            "Electronics and Gadgets",
            "Services",
        )
        categories = {}
        for index, name in enumerate(names, start=1):
            category, _created = Category.objects.get_or_create(
                name=name,
                defaults={
                    "parent": None,
                    "sort_order": 70 + index,
                    "is_active": True,
                },
            )
            categories[name] = category
        return categories

    def seed_listings(self, accounts, categories):
        students = [
            accounts[email]
            for email in (
                "2024-200401@rtu.edu.ph",
                "2024-200384@rtu.edu.ph",
                "2024-200797@rtu.edu.ph",
            )
        ]
        staff = accounts["office.staff@rtu.edu.ph"]

        sablay = self.create_listing(
            seller=staff,
            category=categories["Clothing and Accessories"],
            title="Official RTU Sablay",
            description="Official RTU sablay for graduation and university ceremonies.",
            price="700.00",
            quantity=36,
            condition=Listing.Condition.NEW,
            is_official=True,
            variants=tuple(
                (size, {"Size": size}) for size in ("Medium", "Large", "XL")
            ),
            stock=12,
            photo_key="sablay",
        )
        pe_shirt = self.create_listing(
            seller=staff,
            category=categories["Clothing and Accessories"],
            title="Official RTU Uniform | PE T-Shirt",
            description="Official RTU physical education uniform shirt.",
            price="450.00",
            quantity=45,
            condition=Listing.Condition.NEW,
            is_official=True,
            variants=tuple(
                (size, {"Size": size}) for size in ("Small", "Medium", "Large")
            ),
            stock=15,
            photo_key="pe-shirt",
        )
        textbook = self.create_listing(
            seller=staff,
            category=categories["Books and Academic Materials"],
            title="Organization and Management Textbook",
            description="Organization and Management textbook in clean, readable condition.",
            price="465.00",
            quantity=15,
            condition=Listing.Condition.NEW,
            is_official=True,
            photo_key="textbook",
        )
        hoodie = self.create_listing(
            seller=students[0],
            category=categories["Clothing and Accessories"],
            title="Hoodie | Matcha Latte",
            description="Campus hoodie in a matcha-inspired colorway; choose a color and size.",
            price="600.00",
            quantity=18,
            condition=Listing.Condition.NEW,
            variants=tuple(
                (f"{color} / {size}", {"Color": color, "Size": size})
                for color in ("Black", "Maroon", "Dark Blue")
                for size in ("Small", "Medium", "Large")
            ),
            stock=2,
            photo_key="hoodie",
        )
        calculator = self.create_listing(
            seller=students[1],
            category=categories["Electronics and Gadgets"],
            title="Scientific Calculator (Casio fx-991EX)",
            description="Casio fx-991EX scientific calculator, tested and working.",
            price="850.00",
            quantity=8,
            condition=Listing.Condition.USED,
            variants=tuple(
                (condition, {"Condition": condition})
                for condition in ("Like New", "Good")
            ),
            stock=4,
            photo_key="calculator",
        )
        flowers = self.create_listing(
            seller=students[2],
            category=categories["Services"],
            title="Flower Bouquet Creation Service",
            description="Custom hand-tied flower bouquets for campus celebrations. Message to arrange pickup.",
            price="500.00",
            quantity=10,
            listing_type=Listing.Type.SERVICE,
            condition=Listing.Condition.NOT_APPLICABLE,
            photo_key="flowers",
        )
        waiting = self.create_listing(
            seller=students[1],
            category=categories["Books and Academic Materials"],
            title="Pre-loved Business Law Reviewer",
            description="Clean, complete reviewer with organized notes. Available for campus pickup.",
            price="180.00",
            quantity=2,
            condition=Listing.Condition.USED,
            moderation_status=Listing.ModerationStatus.PENDING_SCREENING,
            published_at=None,
            photo_key="waiting",
        )
        flagged = self.create_listing(
            seller=students[2],
            category=categories["Electronics and Gadgets"],
            title="Vape Pods - prohibited listing review demo",
            description="Prohibited item keyword included for moderator screening review.",
            price="150.00",
            quantity=1,
            condition=Listing.Condition.USED,
            moderation_status=Listing.ModerationStatus.NEEDS_REVIEW,
            published_at=None,
            photo_key="flagged",
        )

        self.create_screening_result(
            listing=waiting,
            verdict=ScreeningResult.Verdict.CLEAN,
            score=3,
            reasons=[],
            screened_text=f"{waiting.title}. {waiting.description}",
            images_checked=1,
        )
        self.create_screening_result(
            listing=flagged,
            verdict=ScreeningResult.Verdict.REJECTED,
            score=96,
            reasons=["Prohibited items policy"],
            screened_text=f"{flagged.title}. {flagged.description}",
            images_checked=1,
        )

        return {
            "sablay": sablay,
            "pe_shirt": pe_shirt,
            "textbook": textbook,
            "hoodie": hoodie,
            "calculator": calculator,
            "flowers": flowers,
            "waiting": waiting,
            "flagged": flagged,
        }

    def create_listing(
        self,
        *,
        seller,
        category,
        title,
        description,
        price,
        quantity,
        condition,
        listing_type=Listing.Type.PRODUCT,
        is_official=False,
        moderation_status=Listing.ModerationStatus.APPROVED,
        availability_status=Listing.AvailabilityStatus.AVAILABLE,
        published_at=timezone.now,
        variants=(),
        stock=5,
        photo_key,
    ):
        published = published_at() if callable(published_at) else published_at
        listing = Listing.objects.create(
            seller=seller,
            category=category,
            title=title,
            description=description,
            listing_type=listing_type,
            condition=condition,
            price=Decimal(price),
            quantity=quantity,
            meetup_place="RTU main campus",
            fulfillment=Listing.Fulfillment.PICKUP,
            is_official=is_official,
            moderation_status=moderation_status,
            availability_status=availability_status,
            rejection_reason=(
                "Prohibited items policy - screening rejected; confirm or reverse."
                if moderation_status == Listing.ModerationStatus.NEEDS_REVIEW
                else ""
            ),
            published_at=published,
        )

        for position, (name, attributes) in enumerate(variants, start=1):
            variant = ListingVariant.objects.create(
                listing=listing,
                name=name,
                attributes=attributes,
                on_hand=0 if is_official else stock,
                available=0 if is_official else stock,
                sort_order=position,
                is_active=True,
            )
            if is_official:
                record_stock_in(
                    variant,
                    stock,
                    by=seller,
                    reason="Opening stock for defense demo",
                )

        self.add_photo(listing, photo_key)
        return listing

    def add_photo(self, listing, photo_key):
        filename = SAMPLE_IMAGES[photo_key]
        path = (
            Path(settings.BASE_DIR).parent
            / "frontend"
            / "src"
            / "assets"
            / "SampleImages"
            / filename
        )
        if not path.is_file():
            raise CommandError(f"Required sample image is missing: {path}")
        ListingPhoto.objects.create(
            listing=listing,
            image=ContentFile(path.read_bytes(), name=f"{listing.slug}-{filename}"),
            alt_text=f"Sample photo for {listing.title}"[:120],
            sort_order=0,
        )

    def create_screening_result(
        self,
        *,
        listing=None,
        post=None,
        verdict,
        score,
        reasons,
        screened_text,
        images_checked=0,
    ):
        return ScreeningResult.objects.create(
            listing=listing,
            post=post,
            verdict=verdict,
            score=score,
            confidence=0.96 if verdict != ScreeningResult.Verdict.CLEAN else 0.91,
            reasons=reasons,
            screened_text=screened_text,
            images_checked=images_checked,
            provider="local",
            model_name="defense-demo-rules",
            raw={},
        )

    def seed_orders(self, accounts, listings):
        buyer_a = accounts["2024-200401@rtu.edu.ph"]
        buyer_b = accounts["2024-200384@rtu.edu.ph"]
        buyer_c = accounts["2024-200797@rtu.edu.ph"]
        seller_a = buyer_a
        seller_b = buyer_b
        seller_c = buyer_c
        meetup_date = timezone.localdate() + timedelta(days=2)
        details = {
            "fulfillment": Listing.Fulfillment.PICKUP,
            "meetup_place": "RTU main campus - covered court",
            "meetup_date": meetup_date,
            "meetup_time": "12:30 PM",
        }

        place_order(
            buyer=buyer_b,
            lines=[{"listing": listings["hoodie"], "quantity": 1}],
            note="Please reserve a Medium.",
            **details,
        )
        self.reserve_demo_variant(listings["hoodie"], "Black / Medium")

        seller_confirmed = place_order(
            buyer=buyer_c,
            lines=[{"listing": listings["calculator"], "quantity": 1}],
            note="I can meet after class.",
            **details,
        )
        self.reserve_demo_variant(listings["calculator"], "Like New")
        seller_confirmed = change_order_status(
            seller_confirmed,
            Order.Status.ACCEPTED,
            by=seller_b,
        )
        confirm_handover(seller_confirmed, by=seller_b)

        awaiting_seller = place_order(
            buyer=buyer_a,
            lines=[{"listing": listings["flowers"], "quantity": 1}],
            note="Bouquet for a campus event.",
            **details,
        )
        change_order_status(
            awaiting_seller,
            Order.Status.ACCEPTED,
            by=seller_c,
        )

        completed = place_order(
            buyer=buyer_c,
            lines=[{"listing": listings["hoodie"], "quantity": 1}],
            note="Thank you!",
            **details,
        )
        completed_variant = self.reserve_demo_variant(
            listings["hoodie"], "Black / Small"
        )
        completed = change_order_status(completed, Order.Status.ACCEPTED, by=seller_a)
        confirm_handover(completed, by=seller_a)
        completed.refresh_from_db()
        confirm_handover(completed, by=buyer_c)
        self.mark_demo_variant_sold(completed_variant)
        Review.objects.create(
            order=completed,
            buyer=buyer_c,
            seller=seller_a,
            listing=listings["hoodie"],
            stars=5,
            text="Verified campus pickup; item matched the listing and handover was smooth.",
            moderation_status=Review.ModerationStatus.VISIBLE,
        )

    def reserve_demo_variant(self, listing, name):
        # Campus order rows hold listing-level stock, so mirror each demo
        # reservation on the option selected for that order.
        variant = listing.variants.get(name=name)
        if variant.available < 1:
            raise CommandError(f"No demo stock remains for {listing.title} ({name}).")
        variant.available -= 1
        variant.save(update_fields=["available", "updated_at"])
        return variant

    def mark_demo_variant_sold(self, variant):
        variant.on_hand -= 1
        variant.save(update_fields=["on_hand", "updated_at"])

    def seed_tickets(self, accounts, listings):
        StoreSetting.get_solo()
        staff = accounts["office.staff@rtu.edu.ph"]
        first_buyer = accounts["2024-200401@rtu.edu.ph"]
        second_buyer = accounts["2024-200384@rtu.edu.ph"]
        pickup_date = timezone.localdate() + timedelta(days=3)

        reservation = place_official_order(
            buyer=first_buyer,
            items=[
                {
                    "listing": listings["sablay"],
                    "variant": listings["sablay"].variants.get(name="Medium"),
                    "quantity": 1,
                }
            ],
            pickup_date=pickup_date,
            claim_notes="Capstone defense demo reservation.",
            created_by=staff,
        )
        ready = place_official_order(
            buyer=second_buyer,
            items=[
                {
                    "listing": listings["pe_shirt"],
                    "variant": listings["pe_shirt"].variants.get(name="Large"),
                    "quantity": 1,
                }
            ],
            pickup_date=pickup_date,
            claim_notes="Capstone defense demo pickup.",
            created_by=staff,
        )
        ready = change_ticket_status(
            ready,
            OfficialTicket.Status.CONFIRMED,
            by=staff,
            note="Reservation confirmed for the defense demo.",
        )
        ready = change_ticket_status(
            ready,
            OfficialTicket.Status.READY_FOR_PICKUP,
            by=staff,
            note="Ready for pickup at the BAU office.",
        )

        for ticket in (reservation, ready):
            ticket.pickup_date = pickup_date
            ticket.time_window = "8:00 AM to 5:00 PM"
            ticket.save(update_fields=["pickup_date", "time_window", "updated_at"])

    def seed_forum_and_reports(self, accounts, listings):
        students = [
            accounts[email]
            for email in (
                "2024-200401@rtu.edu.ph",
                "2024-200384@rtu.edu.ph",
                "2024-200797@rtu.edu.ph",
            )
        ]
        active_posts = []
        topics = (
            ("Campus exchange", "Looking for a reliable place to meet for campus pickups."),
            ("Study group", "Anyone reviewing for the next accounting quiz this week?"),
            ("Student life", "Share your favorite quiet study spot around campus."),
        )
        for index, (title, body) in enumerate(topics):
            post = ForumPost.objects.create(
                author=students[index],
                kind=ForumPost.Kind.POST,
                topic="General",
                title=title,
                body=body,
                moderation_status=ForumPost.ModerationStatus.VISIBLE,
            )
            active_posts.append(post)
            ForumComment.objects.create(
                post=post,
                author=students[(index + 1) % len(students)],
                text=(
                    "The CICT lobby is convenient during the day."
                    if index == 0
                    else "Count me in - I will bring my notes."
                ),
                moderation_status=ForumComment.ModerationStatus.VISIBLE,
            )

        held_post = ForumPost.objects.create(
            author=students[2],
            kind=ForumPost.Kind.POST,
            topic="General",
            title="Held post for moderator review",
            body="This post is under review so moderators can demonstrate release or delete.",
            moderation_status=ForumPost.ModerationStatus.NEEDS_REVIEW,
        )
        self.create_screening_result(
            post=held_post,
            verdict=ScreeningResult.Verdict.FLAGGED,
            score=76,
            reasons=["Needs moderator review"],
            screened_text=f"{held_post.title}. {held_post.body}",
        )

        moderator = accounts["moderator@rtu.edu.ph"]
        Notification.objects.create(
            user=held_post.author,
            actor=moderator,
            kind=Notification.Kind.SYSTEM,
            text="Your forum post is under review and is not visible until a moderator checks it.",
            link_kind="post",
            link_id=str(held_post.pk),
        )

        reported_post = active_posts[0]
        post_report = ForumReport.objects.create(
            type=ForumReport.Type.POST,
            post=reported_post,
            reported_user=reported_post.author,
            reporter=students[1],
            reason="spam",
            details="Please review this post for a demonstration of the report workflow.",
            snapshot_title=reported_post.title,
            snapshot_text=reported_post.body,
            status=ForumReport.Status.RECEIVED,
        )
        Notification.objects.create(
            user=moderator,
            actor=students[1],
            kind=Notification.Kind.REPORT,
            text="A forum post was reported and is waiting for review.",
            link_kind="freports",
            link_id=str(post_report.pk),
        )

        conversation = Conversation.objects.create(
            listing=listings["calculator"],
            buyer=students[0],
            seller=students[1],
        )
        message = Message.objects.create(
            conversation=conversation,
            sender=students[1],
            body="I can arrange a campus meetup after class.",
        )
        message_report = ConversationReport.objects.create(
            conversation=conversation,
            message=message,
            reporter=students[0],
            reported_user=students[1],
            reason=ConversationReport.Reason.SPAM,
            details="Demo report for the message moderation queue.",
            snapshot_body=message.body,
            snapshot_at=message.created_at,
            status=ConversationReport.Status.RECEIVED,
        )
        Notification.objects.create(
            user=moderator,
            actor=students[0],
            kind=Notification.Kind.REPORT,
            text="A private message was reported and is waiting for review.",
            link_kind="msgreports",
            link_id=str(message_report.pk),
        )

    def seed_suspension_appeal(self, accounts):
        suspended = accounts["2024-200999@rtu.edu.ph"]
        Appeal.objects.create(
            appellant=suspended,
            kind=Appeal.Kind.ACCOUNT,
            reason=(
                "I understand the account was suspended and would like an administrator "
                "to review the decision and the circumstances."
            ),
            status=Appeal.Status.PENDING,
        )

    def print_summary(self, accounts, password):
        self.stdout.write(self.style.SUCCESS("\nDefense demo accounts"))
        self.stdout.write(f"{'Email':38} {'Password':16} Role / status")
        self.stdout.write("-" * 100)
        for email, user in accounts.items():
            self.stdout.write(
                f"{email:38} {password:16} "
                f"{user.get_role_display()} / {user.get_status_display()}"
            )
        self.stdout.write("\nSeeded records")
        records = (
            ("Listings", Listing.objects.count(), "3 official, 3 approved campus, 1 waiting, 1 flagged"),
            ("Listing variants", ListingVariant.objects.count(), "size, color/size combinations, and condition"),
            ("Listing photos", ListingPhoto.objects.count(), "from frontend SampleImages"),
            ("Campus orders", Order.objects.count(), "1 requesting, 2 for pickup, 1 completed"),
            ("Official tickets", OfficialTicket.objects.count(), "1 for reservation, 1 ready for pickup"),
            ("Forum posts", ForumPost.objects.count(), "3 active, 1 held by screening"),
            ("Forum comments", ForumComment.objects.count(), "comments on active campus posts"),
            ("Forum reports", ForumReport.objects.count(), "1 reported post"),
            ("Message reports", ConversationReport.objects.count(), "1 reported message"),
            ("Reviews", Review.objects.count(), "1 verified five-star buyer review"),
            ("Screening results", ScreeningResult.objects.count(), "clean, rejected, and held-for-review examples"),
            ("Pending appeals", Appeal.objects.filter(status=Appeal.Status.PENDING).count(), "suspended student account"),
        )
        for label, count, detail in records:
            self.stdout.write(f"  {label:20} {count:>3}  {detail}")
        self.stdout.write(
            f"\nVerified accounts: {User.objects.filter(verified_at__isnull=False).count()}; "
            f"Visitor accounts: {User.objects.filter(role=User.Role.VISITOR).count()}"
        )
        self.stdout.write(
            self.style.WARNING(
                f"\nAll seeded accounts use {password}. Change this shared demo password "
                "before exposing the site outside the defense."
            )
        )
