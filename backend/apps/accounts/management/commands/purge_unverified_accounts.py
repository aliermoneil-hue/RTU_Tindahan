"""Delete the rows an unfinished sign-up used to leave behind.

Two kinds of rows have no reason to exist:

* Unverified Visitor User rows. Since the deferred-creation flow a sign-up
  only becomes a User when its emailed code is used, so every remaining
  unverified Visitor is a leftover of the earlier create-first flow — often a
  fake address typed into the form. Rows that own any content (listings,
  orders, posts, comments, reviews, conversations, tickets, appeals) are kept
  and reported instead, because they are somebody's history.
* PendingRegistration rows older than `--stale-days`. They hold only
  unverified details; after that long the emailed code is long dead and the
  person either finished (the row would be gone) or walked away.

Run it from cron alongside prune_tokens, or by hand after a deploy:

    .venv/bin/python manage.py purge_unverified_accounts --dry-run
    .venv/bin/python manage.py purge_unverified_accounts

`--dry-run` reports what would go, without deleting.
"""

from datetime import timedelta

from django.core.management.base import BaseCommand
from django.utils import timezone

from apps.accounts.models import PendingRegistration, User

# Content that makes an unverified row worth keeping and reporting: deleting
# a Visitor who owns any of these would destroy real work.
CONTENT_CHECKS = (
    "listings",
    "orders_placed",
    "orders_received",
    "forum_posts",
    "forum_comments",
    "reviews_written",
    "conversations_as_buyer",
    "conversations_as_seller",
    "official_tickets",
    "appeals_made",
)

DEFAULT_STALE_DAYS = 7


class Command(BaseCommand):
    help = (
        "Delete unverified Visitor accounts that own no content, and pending "
        "sign-up rows older than the stale limit."
    )

    def add_arguments(self, parser):
        parser.add_argument(
            "--stale-days",
            type=int,
            default=DEFAULT_STALE_DAYS,
            help=(
                "Pending registrations older than this many days are removed "
                f"(default {DEFAULT_STALE_DAYS})."
            ),
        )
        parser.add_argument(
            "--dry-run",
            action="store_true",
            help="Report what would be deleted, without deleting.",
        )

    def handle(self, *args, **options):
        dry_run = options["dry_run"]
        stale_days = options["stale_days"]

        # -- 1. Unverified Visitor rows from the earlier create-first flow ----
        visitors = User.objects.filter(
            role=User.Role.VISITOR, verified_at__isnull=True
        )
        removable, kept = [], []
        for user in visitors:
            owned = [name for name in CONTENT_CHECKS if getattr(user, name).exists()]
            if owned:
                kept.append((user, owned))
            else:
                removable.append(user)

        for user in removable:
            self.stdout.write(f"unverified visitor: delete {user.email} (#{user.pk})")
        for user, owned in kept:
            self.stdout.write(
                self.style.WARNING(
                    f"unverified visitor: KEEP {user.email} (#{user.pk}) — "
                    f"owns {', '.join(owned)}"
                )
            )

        # -- 2. Stale pending registrations -----------------------------------
        cutoff = timezone.now() - timedelta(days=stale_days)
        stale = PendingRegistration.objects.filter(updated_at__lt=cutoff)
        for pending in stale:
            self.stdout.write(
                f"pending sign-up: delete {pending.email} "
                f"(waiting since {pending.updated_at:%Y-%m-%d})"
            )

        total = len(removable) + stale.count()
        if total == 0:
            self.stdout.write(self.style.SUCCESS("Nothing to purge."))
            return

        if dry_run:
            self.stdout.write(
                self.style.SUCCESS(f"Dry run: {total} row(s) would be deleted.")
            )
            return

        deleted_users = 0
        for user in removable:
            _, counts = user.delete()
            deleted_users += counts.get(user._meta.label, 0)
        deleted_pending, _ = stale.delete()
        self.stdout.write(
            self.style.SUCCESS(
                f"Deleted {deleted_users} user row(s) and {deleted_pending} "
                "pending sign-up row(s)."
            )
        )
