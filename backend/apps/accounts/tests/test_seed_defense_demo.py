import tempfile
from io import StringIO

from django.core.management import call_command
from django.test import TestCase, override_settings

from apps.accounts.models import User
from apps.accounts.serializers import UserSerializer
from apps.appeals.models import Appeal
from apps.catalog.models import Listing, ListingVariant
from apps.forum.models import ForumComment, ForumPost, ForumReport
from apps.messaging.models import ConversationReport
from apps.orders.models import Order
from apps.reviews.models import Review
from apps.store.models import OfficialTicket


class SeedDefenseDemoCommandTests(TestCase):
    def test_seed_creates_complete_demo_states_and_student_moderator_number(self):
        with tempfile.TemporaryDirectory() as media_root:
            with override_settings(MEDIA_ROOT=media_root):
                call_command(
                    "seed_defense_demo",
                    password="DemoTestPass123!",
                    force=True,
                    stdout=StringIO(),
                )

        self.assertEqual(User.objects.count(), 7)
        self.assertFalse(User.objects.filter(role=User.Role.VISITOR).exists())
        self.assertEqual(
            User.objects.get(email="moderator@rtu.edu.ph").student_number,
            "2024-100001",
        )
        self.assertEqual(
            UserSerializer(User.objects.get(email="moderator@rtu.edu.ph")).data[
                "student_number"
            ],
            "2024-100001",
        )
        suspended = User.objects.get(email="2024-200999@rtu.edu.ph")
        self.assertEqual(suspended.status, User.Status.SUSPENDED)
        self.assertTrue(suspended.is_verified)
        self.assertTrue(suspended.appeals_made.filter(status=Appeal.Status.PENDING).exists())

        self.assertEqual(Listing.objects.count(), 8)
        self.assertEqual(ListingVariant.objects.count(), 17)
        hoodie = Listing.objects.get(title="Hoodie | Matcha Latte")
        self.assertEqual(
            hoodie.variants.first().attributes,
            {"Color": "Black", "Size": "Small"},
        )
        self.assertEqual(
            set(hoodie.variants.values_list("attributes__Color", flat=True)),
            {"Black", "Maroon", "Dark Blue"},
        )
        self.assertEqual(
            hoodie.quantity,
            sum(hoodie.variants.values_list("available", flat=True)),
        )
        calculator = Listing.objects.get(
            title="Scientific Calculator (Casio fx-991EX)"
        )
        self.assertEqual(
            calculator.quantity,
            sum(calculator.variants.values_list("available", flat=True)),
        )
        flagged = Listing.objects.get(
            title="Vape Pods - prohibited listing review demo"
        )
        self.assertEqual(
            flagged.availability_status,
            Listing.AvailabilityStatus.AVAILABLE,
        )
        self.assertEqual(
            Order.objects.filter(status=Order.Status.REQUESTED).count(),
            1,
        )
        accepted = Order.objects.filter(status=Order.Status.ACCEPTED)
        self.assertEqual(accepted.count(), 2)
        self.assertEqual(accepted.filter(seller_confirmed_at__isnull=False).count(), 1)
        self.assertEqual(accepted.filter(seller_confirmed_at__isnull=True).count(), 1)
        self.assertEqual(
            Order.objects.filter(status=Order.Status.COMPLETED).count(),
            1,
        )
        self.assertEqual(Review.objects.count(), 1)

        self.assertEqual(OfficialTicket.objects.count(), 2)
        ready_ticket = OfficialTicket.objects.get(
            status=OfficialTicket.Status.READY_FOR_PICKUP
        )
        self.assertIsNotNone(ready_ticket.pickup_date)
        self.assertEqual(ready_ticket.time_window, "8:00 AM to 5:00 PM")
        self.assertEqual(ForumPost.objects.count(), 4)
        self.assertEqual(ForumComment.objects.count(), 3)
        self.assertEqual(ForumReport.objects.count(), 1)
        self.assertEqual(ConversationReport.objects.count(), 1)
