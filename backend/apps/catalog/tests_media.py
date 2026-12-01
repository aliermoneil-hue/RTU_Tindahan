"""A deleted photo must be deleted, not merely unlinked.

Images are served from MEDIA_ROOT behind a week-long public cache, so a file left
behind by a removed listing stays readable at its old URL for as long as anyone
remembers it.
"""

import tempfile

from django.core.files.base import ContentFile
from django.test import TestCase, override_settings

from apps.accounts.models import User
from apps.catalog.models import Category, Listing, ListingPhoto
from apps.screening.tests import png_without_text


class PhotoFileLifecycleTests(TestCase):
    def setUp(self):
        self.media = tempfile.mkdtemp(prefix="media-")
        self.override = override_settings(MEDIA_ROOT=self.media)
        self.override.enable()
        parent = Category.objects.create(name="Marketplace")
        Category.objects.create(name="Books", parent=parent)
        self.seller = User.objects.create_user(
            email="2024-123456@rtu.edu.ph",
            display_name="Seller",
            password="SecurePass123!",
            member_type=User.MemberType.STUDENT,
            college="College of ICT",
            year_level=2,
        )
        self.seller.verify()

    def tearDown(self):
        self.override.disable()

    def a_photo(self):
        listing = Listing.objects.create(
            seller=self.seller,
            category=Category.objects.get(name="Books"),
            title="With a photo",
            description="An ordinary listing that carries one photograph.",
            listing_type=Listing.Type.PRODUCT,
            condition=Listing.Condition.USED,
            price="100.00",
            quantity=1,
            meetup_place="Main gate",
        )
        photo = ListingPhoto.objects.create(
            listing=listing,
            image=ContentFile(png_without_text(), name="item.png"),
            sort_order=0,
        )
        return listing, photo

    def test_deleting_the_listing_removes_the_file(self):
        listing, photo = self.a_photo()
        path = photo.image.path
        import os

        self.assertTrue(os.path.exists(path))

        listing.delete()

        self.assertFalse(os.path.exists(path), "the photo file survived the listing")

    def test_deleting_the_photo_removes_the_file(self):
        _, photo = self.a_photo()
        path = photo.image.path
        import os

        photo.delete()

        self.assertFalse(os.path.exists(path))
