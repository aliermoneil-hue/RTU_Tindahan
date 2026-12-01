"""Who may fetch a listing photograph over HTTP.

The rule under test: an approved listing's photo is public; a held, rejected or
otherwise unpublished photo needs the seller, a moderator, or an administrator —
and answers 404 to everybody else, so the URL does not even confirm the item
exists.
"""

import os
import tempfile

from django.core.files.base import ContentFile
from django.test import TestCase, override_settings
from rest_framework.authtoken.models import Token

from apps.accounts.models import User
from apps.catalog.models import Category, Listing, ListingPhoto
from apps.screening.tests import png_without_text


class ListingPhotoAccessTests(TestCase):
    def setUp(self):
        self.media = tempfile.mkdtemp(prefix="media-gate-")
        self.override = override_settings(MEDIA_ROOT=self.media)
        self.override.enable()
        parent = Category.objects.create(name="Marketplace")
        Category.objects.create(name="Books", parent=parent)

        self.seller = self.member("2024-123456@rtu.edu.ph")
        self.stranger = self.member("2024-999999@rtu.edu.ph")
        self.moderator = self.member("moderator@rtu.edu.ph", role=User.Role.MODERATOR)

    def tearDown(self):
        self.override.disable()

    def member(self, email, role=User.Role.USER):
        user = User.objects.create_user(
            email=email,
            display_name=email.split("@")[0],
            password="SecurePass123!",
            member_type=User.MemberType.STUDENT,
            college="College of ICT",
            year_level=2,
            role=role,
        )
        user.verify()
        return user

    def a_photo(self, status):
        listing = Listing.objects.create(
            seller=self.seller,
            category=Category.objects.get(name="Books"),
            title="Photographed item",
            description="An ordinary listing that carries one photograph.",
            listing_type=Listing.Type.PRODUCT,
            condition=Listing.Condition.USED,
            price="100.00",
            quantity=1,
            meetup_place="Main gate",
            moderation_status=status,
        )
        photo = ListingPhoto.objects.create(
            listing=listing,
            image=ContentFile(png_without_text(), name="item.png"),
            sort_order=0,
        )
        return listing, photo

    def url(self, photo, token=None):
        base = f"/media/{photo.image.name}"
        return f"{base}?token={token}" if token else base

    def test_an_approved_photo_is_public_and_cached(self):
        _, photo = self.a_photo(Listing.ModerationStatus.APPROVED)

        response = self.client.get(self.url(photo))

        self.assertEqual(response.status_code, 200)
        self.assertIn("public", response["Cache-Control"])

    def test_a_pending_photo_is_hidden_from_a_stranger(self):
        _, photo = self.a_photo(Listing.ModerationStatus.PENDING_SCREENING)

        self.assertEqual(self.client.get(self.url(photo)).status_code, 404)

    def test_a_rejected_photo_is_hidden_from_a_stranger(self):
        _, photo = self.a_photo(Listing.ModerationStatus.REJECTED)

        self.assertEqual(self.client.get(self.url(photo)).status_code, 404)

    def test_the_seller_can_see_their_own_pending_photo(self):
        _, photo = self.a_photo(Listing.ModerationStatus.PENDING_SCREENING)
        token = Token.objects.create(user=self.seller).key

        response = self.client.get(self.url(photo, token))

        self.assertEqual(response.status_code, 200)
        self.assertIn("private", response["Cache-Control"])
        self.assertIn("no-store", response["Cache-Control"])

    def test_a_moderator_can_see_a_rejected_photo(self):
        _, photo = self.a_photo(Listing.ModerationStatus.REJECTED)
        token = Token.objects.create(user=self.moderator).key

        self.assertEqual(self.client.get(self.url(photo, token)).status_code, 200)

    def test_another_member_cannot(self):
        _, photo = self.a_photo(Listing.ModerationStatus.PENDING_SCREENING)
        token = Token.objects.create(user=self.stranger).key

        self.assertEqual(self.client.get(self.url(photo, token)).status_code, 404)

    def test_a_made_up_token_is_not_a_credential(self):
        _, photo = self.a_photo(Listing.ModerationStatus.PENDING_SCREENING)

        self.assertEqual(self.client.get(self.url(photo, "n" * 40)).status_code, 404)

    def test_the_header_works_as_well_as_the_query_string(self):
        _, photo = self.a_photo(Listing.ModerationStatus.PENDING_SCREENING)
        token = Token.objects.create(user=self.seller).key

        response = self.client.get(f"/media/{photo.image.name}", HTTP_AUTHORIZATION=f"Token {token}")

        self.assertEqual(response.status_code, 200)

    def test_the_api_hands_the_seller_a_working_signed_url(self):
        """My Shop renders <img src> straight from the serializer, so that URL has
        to work on its own — there is nowhere to put an Authorization header."""
        listing, photo = self.a_photo(Listing.ModerationStatus.PENDING_SCREENING)
        token = Token.objects.create(user=self.seller).key

        response = self.client.get(
            f"/api/v1/listings/{listing.slug}/", HTTP_AUTHORIZATION=f"Token {token}"
        )
        self.assertEqual(response.status_code, 200)
        url = response.json()["photos"][0]["url"]
        self.assertIn("sig=", url)

        image = self.client.get(url)
        self.assertEqual(image.status_code, 200)
        self.assertIn("private", image["Cache-Control"])

    def test_a_stranger_cannot_even_read_the_listing(self):
        listing, photo = self.a_photo(Listing.ModerationStatus.PENDING_SCREENING)
        token = Token.objects.create(user=self.stranger).key

        # The listing itself is hidden from them, so there is no URL to sign.
        response = self.client.get(
            f"/api/v1/listings/{listing.slug}/", HTTP_AUTHORIZATION=f"Token {token}"
        )
        self.assertEqual(response.status_code, 404)
        # And the file is not readable directly either.
        self.assertEqual(self.client.get(f"/media/{photo.image.name}").status_code, 404)

    def test_a_signature_for_one_photo_does_not_open_another(self):
        from apps.catalog.media import signed_path

        _, first = self.a_photo(Listing.ModerationStatus.PENDING_SCREENING)
        _, second = self.a_photo(Listing.ModerationStatus.PENDING_SCREENING)

        handed = signed_path(first.image.name)
        self.assertEqual(
            self.client.get(f"/media/{second.image.name}?sig={handed}").status_code, 404
        )

    def test_a_tampered_signature_is_refused(self):
        _, photo = self.a_photo(Listing.ModerationStatus.PENDING_SCREENING)

        self.assertEqual(
            self.client.get(f"/media/{photo.image.name}?sig=forged.signature.value").status_code,
            404,
        )

    def test_path_traversal_is_a_404(self):
        for attempt in ("../../../../etc/passwd", "..%2f..%2fetc%2fpasswd", "/etc/passwd"):
            with self.subTest(attempt=attempt):
                self.assertIn(
                    self.client.get(f"/media/{attempt}").status_code, (404, 400)
                )

    def test_a_listing_file_with_no_row_is_not_published(self):
        orphans = os.path.join(self.media, "listings", "2026", "12")
        os.makedirs(orphans, exist_ok=True)
        with open(os.path.join(orphans, "orphan.jpg"), "wb") as handle:
            handle.write(b"not really a jpeg")

        self.assertEqual(self.client.get("/media/listings/2026/12/orphan.jpg").status_code, 404)
