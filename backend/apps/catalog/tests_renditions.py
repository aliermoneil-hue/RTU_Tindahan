"""`?w=` asks the media view for a smaller copy of a photograph.

The grid was downloading 1050x1400 originals — 2.9 MB for fourteen cards — so the
feature exists to make the marketplace usable on the campus network. What has to
hold is the other half: a rendition is a *smaller copy of an authorised file*, so
it must never be a way around the permission gate, and it must never be a way to
make the server do unbounded work.
"""

import io
import os
import tempfile
import time

from PIL import Image
from django.core.files.base import ContentFile
from django.test import TestCase, override_settings
from rest_framework.authtoken.models import Token

from apps.accounts.models import User
from apps.catalog.media import signed_path
from apps.catalog.models import Category, Listing, ListingPhoto
from apps.catalog.renditions import ALLOWED_WIDTHS, rendition_path


def jpeg_of(width=900, height=1200, colour=(140, 90, 60)):
    """A real JPEG of a known size, so a rendition is genuinely smaller."""
    buffer = io.BytesIO()
    Image.new("RGB", (width, height), colour).save(buffer, "JPEG", quality=90)
    return buffer.getvalue()


class RenditionTests(TestCase):
    def setUp(self):
        self.media = tempfile.mkdtemp(prefix="media-rendition-")
        self.override = override_settings(MEDIA_ROOT=self.media)
        self.override.enable()
        parent = Category.objects.create(name="Marketplace")
        Category.objects.create(name="Books", parent=parent)
        self.seller = self.member("2024-123456@rtu.edu.ph")
        self.stranger = self.member("2024-999999@rtu.edu.ph")

    def tearDown(self):
        self.override.disable()
        import shutil

        shutil.rmtree(self.media, ignore_errors=True)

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

    def a_photo(self, status=Listing.ModerationStatus.APPROVED, image=None):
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
            image=ContentFile(image or jpeg_of(), name="item.jpg"),
            sort_order=0,
        )
        return listing, photo

    def body(self, response):
        return b"".join(response.streaming_content or [b""]) if response.streaming else response.content

    def test_a_width_returns_a_smaller_webp_and_stays_public(self):
        _, photo = self.a_photo()
        original = self.client.get(f"/media/{photo.image.name}")
        small = self.client.get(f"/media/{photo.image.name}?w=384")

        self.assertEqual(small.status_code, 200)
        self.assertEqual(small["Content-Type"], "image/webp")
        self.assertIn("public", small["Cache-Control"])
        # A streaming response can only be read once, so take the bytes once.
        small_bytes, original_bytes = self.body(small), self.body(original)
        self.assertLess(len(small_bytes), len(original_bytes))
        # And it really is a 384-wide picture, not the original relabelled.
        self.assertEqual(Image.open(io.BytesIO(small_bytes)).width, 384)

    def test_the_original_is_still_the_default(self):
        _, photo = self.a_photo()

        response = self.client.get(f"/media/{photo.image.name}")

        self.assertEqual(response["Content-Type"], "image/jpeg")
        self.assertTrue(os.path.exists(os.path.join(self.media, photo.image.name)))

    def test_a_width_outside_the_allowed_set_is_ignored(self):
        _, photo = self.a_photo()
        for width in ("1000", "5", "abc", "-1", ""):
            with self.subTest(width=width):
                response = self.client.get(f"/media/{photo.image.name}?w={width}")
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response["Content-Type"], "image/jpeg")

    def test_a_held_photo_is_not_rendered_for_a_stranger(self):
        """The whole point: the smaller copy must not be an unlocked side door."""
        _, photo = self.a_photo(Listing.ModerationStatus.PENDING_SCREENING)

        self.assertEqual(self.client.get(f"/media/{photo.image.name}?w=192").status_code, 404)
        self.assertFalse(rendition_path(self._target(photo), 192).exists())

    def test_a_held_photo_is_rendered_for_the_seller_with_a_signature(self):
        _, photo = self.a_photo(Listing.ModerationStatus.PENDING_SCREENING)

        response = self.client.get(
            f"/media/{photo.image.name}?w=192&sig={signed_path(photo.image.name)}"
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response["Content-Type"], "image/webp")
        self.assertIn("private", response["Cache-Control"])
        self.assertIn("no-store", response["Cache-Control"])

    def test_the_seller_with_a_token_gets_a_rendition_too(self):
        _, photo = self.a_photo(Listing.ModerationStatus.PENDING_SCREENING)
        token = Token.objects.create(user=self.seller).key

        response = self.client.get(f"/media/{photo.image.name}?w=768&token={token}")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(Image.open(io.BytesIO(self.body(response))).width, 768)

    def test_the_rendition_cache_cannot_be_requested_directly(self):
        _, photo = self.a_photo(Listing.ModerationStatus.PENDING_SCREENING)
        self.client.get(f"/media/{photo.image.name}?w=192&sig={signed_path(photo.image.name)}")

        relative = rendition_path(self._target(photo), 192).relative_to(self.media)
        response = self.client.get(f"/media/{relative}")

        self.assertEqual(response.status_code, 404)

    def test_a_second_request_is_served_from_disk(self):
        _, photo = self.a_photo()
        url = f"/media/{photo.image.name}?w=192"
        self.client.get(url)
        generated = rendition_path(self._target(photo), 192)
        first = generated.stat().st_mtime

        time.sleep(0.01)
        self.client.get(url)

        self.assertEqual(generated.stat().st_mtime, first)

    def test_a_narrow_photo_is_never_upscaled(self):
        """Most uploads are capped at 1100 px, so `w=1280` must not mean "the
        original": it is re-encoded at its own size, smaller and still 120 wide."""
        _, photo = self.a_photo(image=jpeg_of(120, 90))

        response = self.client.get(f"/media/{photo.image.name}?w=768")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response["Content-Type"], "image/webp")
        self.assertEqual(Image.open(io.BytesIO(self.body(response))).width, 120)

    def test_deleting_the_photo_takes_its_renditions_with_it(self):
        _, photo = self.a_photo()
        self.client.get(f"/media/{photo.image.name}?w=192")
        generated = rendition_path(self._target(photo), 192)
        self.assertTrue(generated.exists())

        photo.delete()

        self.assertFalse(generated.exists())

    def test_every_allowed_width_produces_a_picture(self):
        _, photo = self.a_photo(image=jpeg_of(1400, 1000))
        for width in ALLOWED_WIDTHS:
            with self.subTest(width=width):
                response = self.client.get(f"/media/{photo.image.name}?w={width}")
                self.assertEqual(response.status_code, 200)
                self.assertEqual(Image.open(io.BytesIO(self.body(response))).width, width)

    def _target(self, photo):
        """The original on disk, as a Path — what renditions are keyed on."""
        from pathlib import Path

        return Path(photo.image.path)
