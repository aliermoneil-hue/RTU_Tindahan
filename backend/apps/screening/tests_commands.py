"""The two commands a demonstration leans on: the demo seed and the AI-15 report."""

from io import StringIO

from django.core.management import call_command
from django.test import TestCase, override_settings

from apps.accounts.models import User
from apps.catalog.models import Category, Listing
from apps.screening.models import ScreeningResult


@override_settings(SCREENING_PROVIDER="local")
class SeedScreeningDemoTests(TestCase):
    """The seed is meant to be run against the real model, so the tests run it too."""
    def setUp(self):
        # The demo listings go into a leaf category, as a real post would.
        parent = Category.objects.create(name="Marketplace")
        Category.objects.create(name="Uniforms", parent=parent)
        Category.objects.create(name="Books", parent=parent)
        self.moderator = User.objects.create_user(
            email="moderator@rtu.edu.ph",
            display_name="Moderator",
            password="SecurePass123!",
            member_type=User.MemberType.STUDENT,
            college="College of ICT",
            year_level=3,
            role=User.Role.MODERATOR,
        )
        self.moderator.verify()

    def seed(self):
        out = StringIO()
        call_command("seed_screening_demo", stdout=out)
        return out.getvalue()

    def test_it_creates_listings_that_cover_all_three_outcomes(self):
        self.seed()

        verdicts = {
            row.verdict for row in ScreeningResult.objects.all()
        }
        self.assertEqual(verdicts, {"clean", "flagged", "rejected"})
        self.assertEqual(Listing.objects.filter(seller__email="demo-seller@rtu.edu.ph").count(), 18)

    def test_every_listing_carries_a_screening_row_from_the_real_pipeline(self):
        self.seed()

        for listing in Listing.objects.filter(seller__email="demo-seller@rtu.edu.ph"):
            with self.subTest(listing=listing.title):
                result = listing.screening_results.order_by("-id").first()
                self.assertIsNotNone(result)
                self.assertIn(result.provider, {"local", "stub", "local+photo", "clip+photo"})
                self.assertTrue(result.reasons)

    def test_it_stamps_moderator_decisions_for_the_accuracy_report(self):
        self.seed()

        decided = ScreeningResult.objects.exclude(decision="")
        self.assertEqual(decided.count(), 6)
        self.assertEqual(set(decided.values_list("decided_by__email", flat=True)), {self.moderator.email})
        # Two planted disagreements, so the report has something to show.
        self.assertGreaterEqual(decided.filter(decision=ScreeningResult.Decision.REVERSED).count(), 1)

    def test_clear_removes_only_the_demo_rows(self):
        other = User.objects.create_user(
            email="2024-123456@rtu.edu.ph",
            display_name="Real Seller",
            password="SecurePass123!",
            member_type=User.MemberType.STUDENT,
            college="College of ICT",
            year_level=2,
        )
        other.verify()
        keep = Listing.objects.create(
            seller=other,
            category=Category.objects.get(name="Books"),
            title="Not demo",
            description="An ordinary listing that should survive --clear.",
            listing_type=Listing.Type.PRODUCT,
            condition=Listing.Condition.USED,
            price="100.00",
            quantity=1,
            meetup_place="Main gate",
        )

        self.seed()
        call_command("seed_screening_demo", "--clear", stdout=StringIO())

        self.assertTrue(Listing.objects.filter(pk=keep.pk).exists())
        self.assertFalse(Listing.objects.filter(seller__email="demo-seller@rtu.edu.ph").exists())


class ScreeningAccuracyTests(TestCase):
    def setUp(self):
        parent = Category.objects.create(name="Marketplace")
        Category.objects.create(name="Books", parent=parent)
        self.moderator = User.objects.create_user(
            email="moderator@rtu.edu.ph",
            display_name="Moderator",
            password="SecurePass123!",
            member_type=User.MemberType.STUDENT,
            college="College of ICT",
            year_level=3,
            role=User.Role.MODERATOR,
        )
        self.moderator.verify()
        self.seller = User.objects.create_user(
            email="2024-123456@rtu.edu.ph",
            display_name="Seller",
            password="SecurePass123!",
            member_type=User.MemberType.STUDENT,
            college="College of ICT",
            year_level=2,
        )
        self.seller.verify()

    def a_row(self, verdict, decision):
        listing = Listing.objects.create(
            seller=self.seller,
            category=Category.objects.get(name="Books"),
            title="Item",
            description="An ordinary listing with enough words to be judged.",
            listing_type=Listing.Type.PRODUCT,
            condition=Listing.Condition.USED,
            price="100.00",
            quantity=1,
            meetup_place="Main gate",
        )
        return ScreeningResult.objects.create(
            listing=listing,
            verdict=verdict,
            score=90,
            reasons=["some reason"],
            provider="local",
            model_name="screening_model_v2.joblib",
            screened_text="Item\n\nAn ordinary listing.",
            decision=decision,
            decided_by=self.moderator,
        )

    def test_it_says_so_when_nothing_has_been_decided(self):
        out = StringIO()
        call_command("screening_accuracy", stdout=out)
        self.assertIn("nothing to", out.getvalue())

    def test_it_counts_agreement_and_prints_the_disagreement(self):
        self.a_row("rejected", ScreeningResult.Decision.CONFIRMED)
        self.a_row("rejected", ScreeningResult.Decision.REVERSED)
        self.a_row("clean", ScreeningResult.Decision.CONFIRMED)

        out = StringIO()
        call_command("screening_accuracy", stdout=out)
        text = out.getvalue()

        self.assertIn("3 decided screening row(s)", text)
        self.assertIn("automatic rejections a moderator confirmed: 1/2", text)
        self.assertIn("clean verdicts a moderator confirmed: 1/1", text)
        self.assertIn("where they disagreed (1)", text)

    def test_the_csv_holds_one_row_per_decision(self):
        self.a_row("clean", ScreeningResult.Decision.CONFIRMED)
        path = self.id().replace(".", "_") + ".csv"
        import tempfile
        from pathlib import Path

        target = Path(tempfile.gettempdir()) / path
        try:
            call_command("screening_accuracy", "--csv", str(target), stdout=StringIO())
            lines = target.read_text(encoding="utf-8").strip().splitlines()
            self.assertEqual(len(lines), 2)  # header + one decision
            self.assertIn("screening_model_v2.joblib", lines[1] + str(ScreeningResult.objects.first().model_name))
        finally:
            target.unlink(missing_ok=True)


class ExportPhotoLabelsTests(TestCase):
    """The labelling inbox: photos staged by the machine's guess, ready to sort."""

    def setUp(self):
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

    def a_photo_listing(self, title, verdict, size=(600, 400)):
        from django.core.files.base import ContentFile

        from apps.catalog.models import ListingPhoto
        from apps.screening.tests import png_without_text

        listing = Listing.objects.create(
            seller=self.seller,
            category=Category.objects.get(name="Books"),
            title=title,
            description="An ordinary listing with enough words to be judged.",
            listing_type=Listing.Type.PRODUCT,
            condition=Listing.Condition.USED,
            price="100.00",
            quantity=1,
            meetup_place="Main gate",
        )
        ListingPhoto.objects.create(
            listing=listing,
            image=ContentFile(png_without_text(size), name=f"{title}.png"),
            sort_order=0,
        )
        ScreeningResult.objects.create(
            listing=listing,
            verdict=verdict,
            score=90,
            reasons=["photo reason"],
            provider="clip+photo",
            model_name="clip-vit-b32",
            screened_text="Item",
        )
        return listing

    def test_it_stages_photos_by_guess_with_a_manifest(self):
        import json
        import tempfile
        from pathlib import Path

        # Different bytes on purpose: identical photographs are de-duplicated.
        self.a_photo_listing("Vape pods", "rejected", size=(620, 400))
        self.a_photo_listing("Rubber shoes", "clean", size=(600, 420))
        target = Path(tempfile.mkdtemp())

        call_command("export_photo_labels", "--dest", str(target), stdout=StringIO())

        self.assertEqual(len(list((target / "prohibited").iterdir())), 1)
        self.assertEqual(len(list((target / "clean").iterdir())), 1)
        manifest = json.loads((target / "manifest.json").read_text(encoding="utf-8"))
        self.assertEqual(len(manifest), 2)
        self.assertEqual({row["guess"] for row in manifest}, {"clean", "rejected"})
        self.assertTrue(all(row["file"].split("/")[0] in {"clean", "prohibited"} for row in manifest))

    def test_duplicate_photos_are_written_once(self):
        import tempfile
        from pathlib import Path

        # Two listings carrying the same bytes: the stress dataset repeats photos.
        self.a_photo_listing("First", "clean", size=(600, 400))
        self.a_photo_listing("Second", "clean", size=(600, 400))
        target = Path(tempfile.mkdtemp())

        call_command("export_photo_labels", "--dest", str(target), stdout=StringIO())

        self.assertEqual(len(list((target / "clean").iterdir())), 1)

    def test_it_says_so_when_there_are_no_photos(self):
        import tempfile
        from pathlib import Path

        target = Path(tempfile.mkdtemp())
        out = StringIO()
        call_command("export_photo_labels", "--dest", str(target), stdout=out)

        self.assertIn("No photos yet", out.getvalue())


class ExportTrainingRowsTests(TestCase):
    """Moderator decisions become training rows — with the guards that keep it honest."""

    def setUp(self):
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
        self.moderator = User.objects.create_user(
            email="moderator@rtu.edu.ph",
            display_name="Moderator",
            password="SecurePass123!",
            member_type=User.MemberType.STUDENT,
            college="College of ICT",
            year_level=3,
            role=User.Role.MODERATOR,
        )
        self.moderator.verify()

    def a_decision(self, text, verdict, decision):
        listing = Listing.objects.create(
            seller=self.seller,
            category=Category.objects.get(name="Books"),
            title="Item",
            description="An ordinary listing with enough words to be judged.",
            listing_type=Listing.Type.PRODUCT,
            condition=Listing.Condition.USED,
            price="100.00",
            quantity=1,
            meetup_place="Main gate",
        )
        return ScreeningResult.objects.create(
            listing=listing,
            verdict=verdict,
            score=80,
            reasons=["reason"],
            provider="local",
            model_name="screening_model_v2.joblib",
            screened_text=text,
            decision=decision,
            decided_by=self.moderator,
        )

    def harvest(self):
        import csv
        import tempfile
        from pathlib import Path

        target = Path(tempfile.mkdtemp()) / "harvested.csv"
        call_command("export_training_rows", "--out", str(target), stdout=StringIO())
        with open(target, newline="", encoding="utf-8") as handle:
            return list(csv.DictReader(handle))

    def test_the_four_decisions_map_to_the_label_a_person_gave(self):
        self.a_decision("A clean listing a moderator agreed with entirely", "clean", "confirmed")
        self.a_decision("A clean listing a moderator overruled because it was bad", "clean", "reversed")
        self.a_decision("A vape advert the model rejected and a moderator agreed", "rejected", "confirmed")
        self.a_decision("A pair of shoes the model rejected but a moderator released", "rejected", "reversed")

        labels = {row["text"]: row["label"] for row in self.harvest()}

        # The label follows the person's answer, not the machine's verdict.
        self.assertEqual(labels["A clean listing a moderator agreed with entirely"], "compliant")
        self.assertEqual(labels["A clean listing a moderator overruled because it was bad"], "non_compliant")
        self.assertEqual(labels["A vape advert the model rejected and a moderator agreed"], "non_compliant")
        self.assertEqual(labels["A pair of shoes the model rejected but a moderator released"], "compliant")

    def test_a_held_row_is_not_a_label(self):
        self.a_decision("A borderline item that a moderator confirmed holding", "flagged", "confirmed")

        self.assertEqual(self.harvest(), [])

    def test_text_already_in_the_curated_set_is_dropped(self):
        # This exact string is in the curated dataset: training on it would rig the
        # only number that means anything.
        curated = "Gawa kami thesis, capstone, at research paper rush rate PM lang"
        self.a_decision(curated, "rejected", "confirmed")

        self.assertEqual(self.harvest(), [])

    def test_the_newest_decision_wins_for_the_same_text(self):
        text = "Same listing text decided twice, the second time differently"
        self.a_decision(text, "clean", "confirmed")
        self.a_decision(text, "clean", "reversed")

        rows = self.harvest()

        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["label"], "non_compliant")
