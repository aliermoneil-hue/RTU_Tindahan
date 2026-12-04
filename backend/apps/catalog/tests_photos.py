"""Theme-aware photo frames (the alpha photo pipeline).

A cropped listing photo is exported by the client with its letterbox padding
left transparent. The pipeline must carry that alpha to the browser —
``convert("RGB")`` composites it onto BLACK, which is how every adjusted
listing photo got solid black side bars baked in. The frame behind a product
photo is CSS (white in light mode, black in dark), so storage and renditions
keep alpha, and the screening probes flatten onto white, not black.
"""

import io
import shutil
import tempfile

from PIL import Image
from django.core.files.base import ContentFile
from django.test import TestCase, override_settings

from apps.accounts.models import User
from apps.catalog.models import Category, Listing, ListingPhoto
from apps.catalog.photos import clean_photo
from apps.catalog.renditions import ensure_rendition


def transparent_png(width=400, height=300, content=120):
    """A PNG: an opaque light square centered on full transparency."""
    image = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    for y in range(height // 2 - content // 2, height // 2 + content // 2):
        for x in range(width // 2 - content // 2, width // 2 + content // 2):
            image.putpixel((x, y), (235, 240, 248, 255))
    buffer = io.BytesIO()
    image.save(buffer, format="PNG")
    return buffer


def opaque_jpeg(width=400, height=300):
    buffer = io.BytesIO()
    Image.new("RGB", (width, height), (200, 190, 180)).save(buffer, format="JPEG")
    return buffer


class CleanPhotoAlphaTests(TestCase):
    def test_transparent_source_is_stored_as_webp_with_alpha(self):
        stored = clean_photo(transparent_png())
        self.assertTrue(stored.name.endswith(".webp"), stored.name)
        with Image.open(stored) as image:
            self.assertEqual(image.format, "WEBP")
            self.assertEqual(image.mode, "RGBA")
            corner = image.getpixel((1, 1))
            self.assertEqual(corner[3], 0, "letterbox corner must stay transparent")

    def test_opaque_source_is_stored_as_jpeg(self):
        stored = clean_photo(opaque_jpeg())
        self.assertTrue(stored.name.endswith(".jpg"), stored.name)
        with Image.open(stored) as image:
            self.assertEqual(image.format, "JPEG")
            self.assertEqual(image.mode, "RGB")

    def test_palette_transparency_is_stored_with_alpha(self):
        image = Image.open(transparent_png()).convert("P", palette=Image.Palette.ADAPTIVE)
        buffer = io.BytesIO()
        image.save(buffer, format="PNG")
        stored = clean_photo(buffer)
        with Image.open(stored) as reopened:
            self.assertEqual(reopened.mode, "RGBA")


class RenditionAlphaTests(TestCase):
    def setUp(self):
        self.media = tempfile.mkdtemp(prefix="media-alpha-")
        self.override = override_settings(MEDIA_ROOT=self.media)
        self.override.enable()
        parent = Category.objects.create(name="Marketplace")
        Category.objects.create(name="Other", parent=parent)
        self.seller = User.objects.create_user(
            email="2024-424242@rtu.edu.ph",
            display_name="Alpha Probe",
            password="SecurePass123!",
            member_type=User.MemberType.STUDENT,
            college="College of ICT",
            year_level=2,
        )
        self.seller.verify()

    def tearDown(self):
        self.override.disable()
        shutil.rmtree(self.media, ignore_errors=True)

    def a_photo(self, payload, name):
        listing = Listing.objects.create(
            seller=self.seller,
            category=Category.objects.get(name="Other"),
            title="Alpha probe listing",
            description="One photo, known pixels.",
            listing_type=Listing.Type.PRODUCT,
            condition=Listing.Condition.NEW,
            price="100.00",
            quantity=1,
            meetup_place="Main gate",
            moderation_status=Listing.ModerationStatus.APPROVED,
        )
        return ListingPhoto.objects.create(
            listing=listing, image=ContentFile(payload, name=name), sort_order=0
        )

    def test_rendition_of_transparent_source_keeps_alpha(self):
        photo = self.a_photo(transparent_png().getvalue(), "alpha.png")
        rendition = ensure_rendition(photo.image.path, 384)
        self.assertIsNotNone(rendition)
        with Image.open(rendition) as image:
            self.assertEqual(image.format, "WEBP")
            self.assertEqual(image.mode, "RGBA")
            self.assertEqual(image.getpixel((0, 0))[3], 0, "padding must stay transparent")

    def test_rendition_of_opaque_source_flattens_to_rgb(self):
        photo = self.a_photo(opaque_jpeg().getvalue(), "opaque.jpg")
        rendition = ensure_rendition(photo.image.path, 384)
        self.assertIsNotNone(rendition)
        with Image.open(rendition) as image:
            self.assertEqual(image.format, "WEBP")
            self.assertEqual(image.mode, "RGB")
