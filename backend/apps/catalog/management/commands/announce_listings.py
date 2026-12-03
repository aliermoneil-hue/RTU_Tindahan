"""One card per approved listing on the Campus forum.

The tabs were empty for every listing approved before the announcement hook
existed. This walks the live catalogue and writes the missing cards; it is
idempotent, so running it twice changes nothing.
"""

from django.core.management.base import BaseCommand

from apps.catalog.announcements import (
    announce_listing,
    announcement_text,
    announcement_title,
)
from apps.catalog.models import Listing


class Command(BaseCommand):
    help = "Publish a forum announcement for every approved listing that lacks one."

    def add_arguments(self, parser):
        parser.add_argument(
            "--dry-run",
            action="store_true",
            help="List what would be created without writing anything.",
        )
        parser.add_argument(
            "--refresh",
            action="store_true",
            help="Also rewrite the title and body of existing cards from the listing.",
        )

    def handle(self, *args, **options):
        approved = Listing.objects.filter(
            moderation_status=Listing.ModerationStatus.APPROVED,
            availability_status=Listing.AvailabilityStatus.AVAILABLE,
        ).exclude(forum_announcements__isnull=False)

        created = 0
        for listing in approved.distinct().order_by("pk"):
            if options["dry_run"]:
                self.stdout.write(
                    f"would announce {listing.slug} ({listing.title})"
                )
                continue
            card = announce_listing(listing)
            if card is not None:
                created += 1

        refreshed = 0
        if options["refresh"]:
            from apps.forum.models import ForumPost

            for card in ForumPost.objects.filter(listing__isnull=False).select_related(
                "listing"
            ):
                title = announcement_title(card.listing)
                body = announcement_text(card.listing)
                if card.title == title and card.body == body:
                    continue
                if options["dry_run"]:
                    self.stdout.write(f"would refresh card {card.pk} ({title})")
                    continue
                card.title = title
                card.body = body
                card.save(update_fields=["title", "body"])
                refreshed += 1

        if options["dry_run"]:
            self.stdout.write(self.style.WARNING("dry run: nothing written"))
        else:
            self.stdout.write(
                self.style.SUCCESS(
                    f"{created} listing card(s) published, {refreshed} refreshed"
                )
            )
