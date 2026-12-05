"""OT-10: the handover photo travels with the order, and only to its parties.

The buyer's screen used to keep that picture on the phone: the confirmation
wrote to the local snapshot, so the seller never saw it and the server never had
it. It is stored on the order now, which makes two things matter — that an
unreadable file never becomes "evidence", and that the picture is not readable by
anyone who guesses the URL.
"""

import io
import shutil
import tempfile
from decimal import Decimal

from PIL import Image
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from rest_framework.authtoken.models import Token
from rest_framework.test import APITestCase

from apps.accounts.models import User
from apps.catalog.models import Category, Listing
from apps.orders.models import Order


def make_user(email):
    user = User.objects.create_user(
        email=email,
        display_name=email.split("@")[0],
        password="SecurePass123!",
        member_type=User.MemberType.STUDENT,
        college="College of ICT",
        year_level=2,
    )
    user.verify()
    return user


def png_bytes(width=400, height=300):
    buffer = io.BytesIO()
    Image.new("RGB", (width, height), (40, 90, 60)).save(buffer, "PNG")
    return buffer.getvalue()


def a_photo(name="handover.png", content=None):
    return SimpleUploadedFile(
        name, content if content is not None else png_bytes(), content_type="image/png"
    )


class HandoverProofTests(APITestCase):
    def setUp(self):
        self.media = tempfile.mkdtemp(prefix="media-proof-")
        self.override = override_settings(MEDIA_ROOT=self.media)
        self.override.enable()

        self.seller = make_user("2024-810001@rtu.edu.ph")
        self.buyer = make_user("2024-810002@rtu.edu.ph")
        self.stranger = make_user("2024-810003@rtu.edu.ph")
        category = Category.objects.create(name="Gadgets")
        self.listing = Listing.objects.create(
            seller=self.seller,
            category=category,
            title="Desk lamp",
            description="Working, with a new bulb.",
            listing_type=Listing.Type.PRODUCT,
            condition=Listing.Condition.USED,
            price=Decimal("250.00"),
            quantity=1,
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
        self.client.force_authenticate(self.seller)
        self.client.post(
            f"/api/v1/orders/{self.order.reference}/transition/",
            {"status": "accepted"},
            format="json",
        )

    def tearDown(self):
        self.override.disable()
        shutil.rmtree(self.media, ignore_errors=True)

    def confirm(self, user, **extra):
        self.client.force_authenticate(user)
        return self.client.post(f"/api/v1/orders/{self.order.reference}/confirm/", **extra)

    def test_a_confirmation_can_carry_a_photo(self):
        self.confirm(self.seller)
        response = self.confirm(self.buyer, data={"proof_photo": a_photo()}, format="multipart")

        self.assertEqual(response.status_code, 200, response.json())
        self.assertEqual(response.json()["status"], "completed")
        self.order.refresh_from_db()
        self.assertTrue(self.order.proof_photo)
        self.assertTrue(self.order.proof_photo.name.startswith("order-proofs/"))
        self.assertEqual(self.order.proof_uploaded_by_id, self.buyer.id)
        # An <img src> cannot send a token, so the URL carries a signed handle.
        self.assertTrue(
            response.json()["proof_photo_url"].startswith(
                f"/media/{self.order.proof_photo.name}?sig="
            )
        )
        self.assertEqual(response.json()["proof_uploaded_by_name"], self.buyer.display_name)

    def test_a_confirmation_without_a_photo_still_stands(self):
        seller_response = self.confirm(self.seller)
        self.assertEqual(seller_response.status_code, 200, seller_response.json())
        self.assertEqual(seller_response.json()["status"], "accepted")
        response = self.confirm(self.buyer)

        self.assertEqual(response.status_code, 200, response.json())
        self.assertIsNone(response.json()["proof_photo_url"])
        self.order.refresh_from_db()
        self.assertEqual(self.order.status, Order.Status.COMPLETED)

    def test_the_photo_is_readable_by_the_two_parties_and_nobody_else(self):
        self.confirm(self.seller, data={"proof_photo": a_photo()}, format="multipart")
        self.order.refresh_from_db()
        url = f"/media/{self.order.proof_photo.name}"

        # serve_media is a plain Django view: force_authenticate does nothing
        # there, the user comes from the token header (or ?token=).
        seller_token = Token.objects.create(user=self.seller).key
        stranger_token = Token.objects.create(user=self.stranger).key
        as_seller = self.client.get(url, HTTP_AUTHORIZATION=f"Token {seller_token}")
        as_stranger = self.client.get(url, HTTP_AUTHORIZATION=f"Token {stranger_token}")
        anonymous = self.client.get(url)

        self.assertEqual(as_seller.status_code, 200)
        self.assertEqual(as_seller["Cache-Control"], "private, no-store")
        self.assertEqual(as_stranger.status_code, 404)
        self.assertEqual(anonymous.status_code, 404)

    def test_the_signed_link_shows_the_photo_without_a_header(self):
        """The order screen is an `<img src>`, so the link itself must work.

        Without this the two parties saw a broken picture and every request for
        it answered 404 — the photo was on the order but nobody could open it.
        """
        response = self.confirm(self.seller, data={"proof_photo": a_photo()}, format="multipart")
        self.assertEqual(response.status_code, 200, response.json())
        self.order.refresh_from_db()

        signed = response.json()["proof_photo_url"]
        self.assertTrue(signed.startswith(f"/media/{self.order.proof_photo.name}?sig="))

        as_anyone = self.client.get(signed)
        self.assertEqual(as_anyone.status_code, 200)
        self.assertEqual(as_anyone["Cache-Control"], "private, no-store")

        # A signature minted for another file does not open this one.
        from apps.catalog.media import signed_path

        wrong = signed_path("order-proofs/2026/12/someone-elses.png")
        self.assertEqual(self.client.get(signed.split("?")[0] + f"?sig={wrong}").status_code, 404)

        # Nor does a bare guess at the path.
        self.assertEqual(self.client.get(signed.split("?")[0]).status_code, 404)

    def test_an_unreadable_file_is_refused(self):
        response = self.confirm(
            self.seller,
            data={"proof_photo": a_photo("notes.png", b"this is not a picture")},
            format="multipart",
        )

        self.assertEqual(response.status_code, 400)
        self.order.refresh_from_db()
        self.assertFalse(self.order.proof_photo)
        self.assertIsNone(self.order.seller_confirmed_at)

    def test_a_photo_above_the_size_cap_is_refused(self):
        big = png_bytes() + b"\0" * (5 * 1024 * 1024 + 1)

        response = self.confirm(
            self.seller, data={"proof_photo": a_photo("big.png", big)}, format="multipart"
        )

        self.assertEqual(response.status_code, 400)
        self.order.refresh_from_db()
        self.assertFalse(self.order.proof_photo)
        self.assertIsNone(self.order.seller_confirmed_at)

    def test_the_second_confirmation_does_not_erase_the_first_photo(self):
        self.confirm(self.seller, data={"proof_photo": a_photo()}, format="multipart")
        self.order.refresh_from_db()
        first = self.order.proof_photo.name

        response = self.confirm(self.buyer)

        self.assertEqual(response.status_code, 200, response.json())
        self.assertEqual(response.json()["status"], "completed")
        self.order.refresh_from_db()
        self.assertEqual(self.order.proof_photo.name, first)
        self.assertEqual(response.json()["proof_uploaded_by_name"], self.seller.display_name)

    def test_a_stranger_cannot_attach_a_photo_to_someone_elses_order(self):
        response = self.confirm(self.stranger, data={"proof_photo": a_photo()}, format="multipart")

        self.assertEqual(response.status_code, 404)
        self.order.refresh_from_db()
        self.assertFalse(self.order.proof_photo)
