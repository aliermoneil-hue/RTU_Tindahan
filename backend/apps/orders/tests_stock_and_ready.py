"""OT-03's status ladder and the stock it holds.

Two requirements that only make sense together:

* The ladder is Requested -> Accepted -> Completed (Ready for Meet-up was
  retired: an accepted order is already the order awaiting pickup).
* The stock has to leave the listing when the seller *accepts*, not when both
  sides confirm the handover. Accepting used to promise nothing: a seller with
  one laptop could accept three buyers and find out at the meet-up.

What has to hold: the unit moves once and comes back exactly once if the order
dies, a second acceptance of the last unit is refused rather than silently
oversold, and an order accepted before this rule existed still completes.
"""

from datetime import timedelta
from decimal import Decimal

from django.utils import timezone
from rest_framework import status
from rest_framework.test import APITestCase

from apps.accounts.models import User
from apps.catalog.models import Category, Listing
from apps.orders.models import Order


def make_user(email, **extra):
    user = User.objects.create_user(
        email=email,
        display_name=email.split("@")[0],
        password="SecurePass123!",
        member_type=User.MemberType.STUDENT,
        college="College of ICT",
        year_level=2,
        **extra,
    )
    user.verify()
    return user


class HoldStockOnAcceptTests(APITestCase):
    def setUp(self):
        self.seller = make_user("2024-700001@rtu.edu.ph", contact_number="09170000001")
        self.buyer = make_user("2024-700002@rtu.edu.ph", contact_number="09170000002")
        self.rival = make_user("2024-700003@rtu.edu.ph")
        self.category = Category.objects.create(name="Gadgets")
        self.listing = Listing.objects.create(
            seller=self.seller,
            category=self.category,
            title="One laptop",
            description="A single unit, which is the whole point of this file.",
            listing_type=Listing.Type.PRODUCT,
            condition=Listing.Condition.USED,
            price=Decimal("9000.00"),
            quantity=1,
            meetup_place="Main lobby",
            moderation_status=Listing.ModerationStatus.APPROVED,
        )

    # --- helpers ---------------------------------------------------------
    def order_as(self, buyer, quantity=1, listing=None):
        self.client.force_authenticate(buyer)
        response = self.client.post(
            "/api/v1/orders/",
            {
                "lines": [{"listing": (listing or self.listing).pk, "quantity": quantity}],
                "fulfillment": "pickup",
                "meetup_place": "Main lobby",
                "meetup_time": "12:00",
            },
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        return Order.objects.get(reference=response.json()["reference"])

    def move(self, user, order, new_status):
        self.client.force_authenticate(user)
        return self.client.post(
            f"/api/v1/orders/{order.reference}/transition/",
            {"status": new_status},
            format="json",
        )

    def confirm(self, user, order):
        self.client.force_authenticate(user)
        return self.client.post(f"/api/v1/orders/{order.reference}/confirm/")

    # --- accepting holds the unit ---------------------------------------
    def test_accepting_takes_the_unit_out_of_the_listing(self):
        order = self.order_as(self.buyer)

        response = self.move(self.seller, order, "accepted")

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.listing.refresh_from_db()
        self.assertEqual(self.listing.quantity, 0)
        self.assertEqual(self.listing.availability_status, Listing.AvailabilityStatus.SOLD)
        # Not a sale yet: nothing is counted as sold until both confirm.
        self.assertEqual(self.listing.sold_count, 0)
        order.refresh_from_db()
        self.assertIsNotNone(order.stock_held_at)

    def test_the_second_acceptance_of_the_last_unit_is_refused(self):
        """The bug this exists for: two buyers, one laptop, two acceptances."""
        first = self.order_as(self.buyer)
        second = self.order_as(self.rival)

        self.assertEqual(self.move(self.seller, first, "accepted").status_code, 200)
        response = self.move(self.seller, second, "accepted")

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("Only 0", str(response.json()))
        second.refresh_from_db()
        self.assertEqual(second.status, Order.Status.REQUESTED)
        self.listing.refresh_from_db()
        self.assertEqual(self.listing.quantity, 0)

    def test_a_cancel_after_acceptance_puts_the_unit_back(self):
        order = self.order_as(self.buyer)
        self.move(self.seller, order, "accepted")

        response = self.move(self.buyer, order, "cancelled")

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.listing.refresh_from_db()
        self.assertEqual(self.listing.quantity, 1)
        self.assertEqual(
            self.listing.availability_status, Listing.AvailabilityStatus.AVAILABLE
        )
        order.refresh_from_db()
        self.assertIsNone(order.stock_held_at)

    def test_declining_is_only_possible_before_the_unit_is_held(self):
        """Decline lives at the Pending step, so there is nothing to release; a
        decline attempted later is refused rather than quietly returning stock."""
        order = self.order_as(self.buyer)
        self.assertEqual(self.move(self.seller, order, "accepted").status_code, 200)

        response = self.move(self.seller, order, "declined")

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.listing.refresh_from_db()
        self.assertEqual(self.listing.quantity, 0)

    def test_declining_a_pending_request_leaves_the_stock_alone(self):
        order = self.order_as(self.buyer)

        response = self.move(self.seller, order, "declined")

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.listing.refresh_from_db()
        self.assertEqual(self.listing.quantity, 1)
        self.assertEqual(
            self.listing.availability_status, Listing.AvailabilityStatus.AVAILABLE
        )

    def test_completion_does_not_take_the_unit_twice(self):
        order = self.order_as(self.buyer)
        self.move(self.seller, order, "accepted")

        self.confirm(self.seller, order)
        response = self.confirm(self.buyer, order)

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(response.json()["status"], "completed")
        self.listing.refresh_from_db()
        self.assertEqual(self.listing.quantity, 0)
        self.assertEqual(self.listing.sold_count, 1)

    def test_an_order_accepted_before_the_rule_still_finishes(self):
        """No stock_held_at: the unit is still in the listing, so take it now."""
        order = self.order_as(self.buyer)
        self.move(self.seller, order, "accepted")
        # Rewind to what the old code left behind.
        self.listing.refresh_from_db()
        self.listing.quantity = 1
        self.listing.availability_status = Listing.AvailabilityStatus.AVAILABLE
        self.listing.save(update_fields=["quantity", "availability_status"])
        Order.objects.filter(pk=order.pk).update(stock_held_at=None)

        self.confirm(self.seller, order)
        self.confirm(self.buyer, order)

        self.listing.refresh_from_db()
        self.assertEqual(self.listing.quantity, 0)
        self.assertEqual(self.listing.sold_count, 1)


class AcceptedThenCompletedTests(APITestCase):
    """The shortened ladder: no status sits between accept and handover."""

    def setUp(self):
        self.seller = make_user("2024-710001@rtu.edu.ph", contact_number="09170000011")
        self.buyer = make_user("2024-710002@rtu.edu.ph", contact_number="09170000012")
        self.category = Category.objects.create(name="Books")
        self.listing = Listing.objects.create(
            seller=self.seller,
            category=self.category,
            title="Calculus reviewer",
            description="Second copy, no markings.",
            listing_type=Listing.Type.PRODUCT,
            condition=Listing.Condition.USED,
            price=Decimal("120.00"),
            quantity=2,
            meetup_place="Main lobby",
            moderation_status=Listing.ModerationStatus.APPROVED,
        )
        self.client.force_authenticate(self.buyer)
        created = self.client.post(
            "/api/v1/orders/",
            {
                "lines": [{"listing": self.listing.pk, "quantity": 1}],
                "fulfillment": "pickup",
                "meetup_place": "Main lobby",
                "meetup_time": "12:00",
            },
            format="json",
        )
        self.order = Order.objects.get(reference=created.json()["reference"])

    def move(self, user, new_status):
        self.client.force_authenticate(user)
        return self.client.post(
            f"/api/v1/orders/{self.order.reference}/transition/",
            {"status": new_status},
            format="json",
        )

    def confirm(self, user, **extra):
        self.client.force_authenticate(user)
        return self.client.post(f"/api/v1/orders/{self.order.reference}/confirm/", **extra)

    def test_the_ladder_runs_requested_accepted_completed(self):
        accepted = self.move(self.seller, "accepted")
        self.assertEqual(accepted.json()["status"], "accepted")
        self.assertEqual(accepted.json()["status_display"], "Accepted")

        self.confirm(self.seller)
        done = self.confirm(self.buyer)

        self.assertEqual(done.status_code, status.HTTP_200_OK, done.json())
        self.assertEqual(done.json()["status"], "completed")

    def test_ready_is_no_longer_a_status(self):
        self.move(self.seller, "accepted")

        response = self.move(self.seller, "ready")

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.order.refresh_from_db()
        self.assertEqual(self.order.status, Order.Status.ACCEPTED)

    def test_the_seller_cannot_finish_alone(self):
        self.move(self.seller, "accepted")

        half = self.confirm(self.seller)

        self.assertEqual(half.json()["status"], "accepted")
        self.assertEqual(half.json()["awaiting_confirmation"], "buyer")

    def test_the_contact_number_is_visible_while_accepted(self):
        self.move(self.seller, "accepted")
        self.client.force_authenticate(self.seller)
        seen = self.client.get(f"/api/v1/orders/{self.order.reference}/").json()

        self.assertEqual(seen["buyer_contact"], "09170000012")
        self.assertIsNone(seen["seller_contact"])  # your own number, not repeated

    def test_the_contact_number_goes_away_when_the_order_closes(self):
        self.move(self.seller, "accepted")
        self.move(self.buyer, "cancelled")

        self.client.force_authenticate(self.seller)
        closed = self.client.get(f"/api/v1/orders/{self.order.reference}/").json()

        self.assertIsNone(closed["buyer_contact"])

    def test_an_accepted_order_is_still_open_and_still_holding_the_unit(self):
        self.move(self.seller, "accepted")

        self.order.refresh_from_db()
        self.assertTrue(self.order.is_open)
        self.assertTrue(self.order.stock_held)
        self.listing.refresh_from_db()
        self.assertEqual(self.listing.quantity, 1)

    def test_expired_requests_do_not_touch_held_units(self):
        """OT-12's sweeper cancels Pending requests; an Accepted order is not one."""
        self.move(self.seller, "accepted")
        Order.objects.filter(pk=self.order.pk).update(
            expires_at=timezone.now() - timedelta(hours=1)
        )

        from django.core.management import call_command

        call_command("expire_order_requests", verbosity=0)

        self.order.refresh_from_db()
        self.assertEqual(self.order.status, Order.Status.ACCEPTED)
        self.listing.refresh_from_db()
        self.assertEqual(self.listing.quantity, 1)
