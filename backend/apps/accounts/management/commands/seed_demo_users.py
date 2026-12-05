"""Create one demo account per role for local testing.

Run only in development:

    python manage.py seed_demo_users

The password is printed at the end. Do not run this against a deployed
database.
"""

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.utils import timezone

from apps.accounts.models import College, User
from apps.accounts.lockout import reset

DEMO_ACCOUNTS = [
    {
        "email": "admin@rtu.edu.ph",
        "display_name": "System Administrator",
        "role": User.Role.ADMINISTRATOR,
        "member_type": User.MemberType.PERSONNEL,
        "college": "Administration",
        "year_level": None,
        "is_staff": True,
        "is_superuser": True,
    },
    {
        "email": "staff@rtu.edu.ph",
        "display_name": "Office Staff",
        "role": User.Role.OFFICE_STAFF,
        "member_type": User.MemberType.PERSONNEL,
        "college": "Office of Student Affairs",
        "year_level": None,
        "is_staff": False,
        "is_superuser": False,
    },
    {
        "email": "moderator@rtu.edu.ph",
        "display_name": "Content Moderator",
        "role": User.Role.MODERATOR,
        "member_type": User.MemberType.PERSONNEL,
        "college": "RTU Staff / Faculty",
        "year_level": None,
        "is_staff": False,
        "is_superuser": False,
        # Ready-to-use credentials, printed in the summary below. Moderation
        # only: approving/rejecting listings, reports, and appeals — never
        # selling or ordering.
        "password": "Tindahana2026!",
    },
    {
        "email": "2024-000001@rtu.edu.ph",
        "display_name": "Demo Student",
        "role": User.Role.USER,
        "member_type": User.MemberType.STUDENT,
        "college": "College of Information and Communications Technology",
        "year_level": 2,
        "is_staff": False,
        "is_superuser": False,
    },
]


class Command(BaseCommand):
    help = "Create one verified demo account per role (development only)."

    def add_arguments(self, parser):
        parser.add_argument(
            "--password",
            default="Tindahan2026!",
            help="Password for every demo account (default: Tindahan2026!).",
        )
        parser.add_argument(
            "--force",
            action="store_true",
            help=(
                "Run even when DEBUG is off. Needed to seed the accounts on the "
                "demonstration server, whose database is not a laptop copy."
            ),
        )

    def handle(self, *args, **options):
        if not settings.DEBUG and not options["force"]:
            raise CommandError(
                "seed_demo_users only runs when DJANGO_DEBUG=True (or pass --force)."
            )

        password = options["password"]
        now = timezone.now()

        for spec in DEMO_ACCOUNTS:
            # The college is a dimension row, not text: update_or_create would
            # setattr the raw string on an existing account and the FK
            # descriptor would refuse it, so resolve (or create) it up front.
            place = College.resolve_or_create(spec["college"])
            user, created = User.objects.update_or_create(
                email=spec["email"],
                defaults={
                    "display_name": spec["display_name"],
                    "role": spec["role"],
                    "member_type": spec["member_type"],
                    "college": place,
                    "year_level": spec["year_level"],
                    "status": User.Status.ACTIVE,
                    "is_active": True,
                    "is_staff": spec["is_staff"],
                    "is_superuser": spec["is_superuser"],
                    "verified_at": now,
                },
            )
            # A spec may pin its own password (the Moderator account ships with
            # ready-to-use credentials); the rest share the --password default.
            user.set_password(spec.get("password", password))
            user.save(update_fields=["password"])

            # A lockout row left behind by failures against an address that had
            # no account yet (or by someone mistyping during setup) would greet
            # the demo with "temporarily restricted" instead of a login form.
            reset(email=spec["email"])

            action = "Created" if created else "Updated"
            self.stdout.write(f"{action}: {user.email} ({user.get_role_display()})")

        moderator_spec = next(
            (s for s in DEMO_ACCOUNTS if s["role"] == User.Role.MODERATOR), None
        )
        moderator = (
            User.objects.filter(email=moderator_spec["email"]).first()
            if moderator_spec is not None
            else None
        )
        if moderator_spec is not None and moderator is not None:
            moderator_password = moderator_spec.get("password", password)
            self.stdout.write(
                self.style.SUCCESS(
                    "\nModerator account (moderation only — cannot sell or order):"
                    f"\n  Email:    {moderator.email}"
                    f"\n  Password: {moderator_password}"
                    f"\n  Program:  {moderator.college.name if moderator.college else 'Not set'}"
                    "\n  Year level: Not Applicable"
                    f"\n  Role:     {moderator.get_role_display()}"
                )
            )
        self.stdout.write(
            self.style.WARNING(
                f"\nAll demo accounts use the password: {password}\n"
                "(except the Moderator account above)\n"
                "Change or delete them before any real deployment."
            )
        )
