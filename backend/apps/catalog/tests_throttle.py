"""Writes cost CPU, so they are throttled; reads are not.

Each create or edit runs OCR and the vision gate before it answers, which on this
hardware is the cheapest way to hurt the service from the outside.
"""

from django.test import TestCase
from rest_framework.test import APIRequestFactory
from rest_framework.throttling import ScopedRateThrottle

from apps.accounts.models import User
from apps.catalog.views import ListingViewSet


class ListingWriteThrottleTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(
            email="2024-654321@rtu.edu.ph",
            display_name="Seller",
            password="SecurePass123!",
            member_type=User.MemberType.STUDENT,
            college="College of ICT",
            year_level=2,
        )
        self.user.verify()
        self.factory = APIRequestFactory()

    def view(self, action, method="post"):
        view = ListingViewSet()
        view.action = action
        request = getattr(self.factory, method)("/api/v1/listings/")
        request.user = self.user
        view.request = request
        view.format_kwarg = None
        return view

    def test_a_new_listing_is_throttled(self):
        view = self.view("create")
        throttles = view.get_throttles()

        self.assertEqual(len(throttles), 1)
        self.assertIsInstance(throttles[0], ScopedRateThrottle)
        # ScopedRateThrottle reads the scope from the view when it is called,
        # which is why the view carries it rather than the throttle instance.
        self.assertEqual(view.throttle_scope, "listing-write")

    def test_an_edit_is_throttled(self):
        for action in ("update", "partial_update"):
            with self.subTest(action=action):
                view = self.view(action)
                self.assertEqual(view.get_throttles()[0].__class__, ScopedRateThrottle)
                self.assertEqual(view.throttle_scope, "listing-write")

    def test_reading_is_not_throttled(self):
        self.assertEqual(self.view("list", method="get").get_throttles(), [])

    def test_the_rate_is_configured_and_sane(self):
        from django.conf import settings

        rate = settings.REST_FRAMEWORK["DEFAULT_THROTTLE_RATES"]["listing-write"]
        number, _, period = rate.partition("/")
        self.assertLessEqual(int(number), 120, "a write limit above 120/hour does not protect the CPU")

        allowed = {"second": 1, "minute": 60, "hour": 3600, "day": 86400}
        self.assertIn(period, allowed)
