"""API tests for forum posts, comments, reactions, and reports."""

import base64
import shutil
from django.core.files.uploadedfile import SimpleUploadedFile
import tempfile
from decimal import Decimal

from django.test import override_settings
from datetime import timedelta

from django.utils import timezone
from rest_framework import status
from rest_framework.test import APITestCase

from apps.accounts.models import User
from apps.catalog.models import Category, Listing, ListingPhoto
from apps.orders.models import Order

from .models import ForumComment, ForumPost, ForumReaction, ForumReport

MEDIA_ROOT = tempfile.mkdtemp(prefix="forum-test-")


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


def rows(response):
    data = response.json()
    return data["results"] if isinstance(data, dict) and "results" in data else data


def error_text(response):
    data = response.json()
    if isinstance(data, dict):
        for value in data.values():
            if isinstance(value, list) and value:
                return str(value[0])
            if isinstance(value, str):
                return value
    return str(data)


def pixel_data_url():
    # 1x1 transparent PNG.
    raw = base64.b64decode(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk"
        "YPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="
    )
    return "data:image/png;base64," + base64.b64encode(raw).decode()


# Pin the provider: `load_dotenv()` puts the machine's `LLM_PROVIDER` into
# settings, and a live model in the proxy would make every post here wait on
# the network — or come back held — so the suite would answer differently on
# each machine.
@override_settings(
    MEDIA_ROOT=MEDIA_ROOT,
    SCREENING_PROVIDER="stub",
    SCREENING_FALLBACK=True,
)
class ForumApiTests(APITestCase):
    @classmethod
    def tearDownClass(cls):
        super().tearDownClass()
        shutil.rmtree(MEDIA_ROOT, ignore_errors=True)

    def setUp(self):
        self.author = make_user("2024-111111@rtu.edu.ph")
        self.other = make_user("2024-222222@rtu.edu.ph")
        self.moderator = make_user("2024-333333@rtu.edu.ph", role=User.Role.MODERATOR)
        self.category = Category.objects.create(name="General")
        self.listing = Listing.objects.create(
            seller=self.author,
            category=self.category,
            title="Reviewer",
            description="Notes.",
            listing_type=Listing.Type.PRODUCT,
            condition=Listing.Condition.USED,
            price=Decimal("100.00"),
            quantity=2,
            meetup_place="Main lobby",
            moderation_status=Listing.ModerationStatus.APPROVED,
            availability_status=Listing.AvailabilityStatus.AVAILABLE,
        )

    def post(self, title="Looking for a study group", body="Meet at the library.", **extra):
        self.client.force_authenticate(self.author)
        payload = {"kind": "post", "topic": "General", "title": title, "body": body}
        payload.update(extra)
        return self.client.post("/api/v1/forum/posts/", payload, format="json")

    def test_a_member_can_post_and_the_feed_is_public(self):
        response = self.post()

        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        body = response.json()
        self.assertEqual(body["title"], "Looking for a study group")
        self.assertEqual(body["author_name"], "2024-111111")
        self.assertTrue(body["is_mine"])
        self.assertEqual(body["comments"], [])

        self.client.force_authenticate(None)
        feed = self.client.get("/api/v1/forum/posts/")
        self.assertEqual(feed.status_code, status.HTTP_200_OK)
        self.assertEqual(len(rows(feed)), 1)
        self.assertFalse(rows(feed)[0]["is_mine"])

    def test_an_empty_post_is_refused(self):
        response = self.post(title="", body="")

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("Write something", error_text(response))

    def test_a_signed_out_visitor_cannot_post(self):
        self.client.force_authenticate(None)
        response = self.client.post(
            "/api/v1/forum/posts/", {"title": "Hi", "body": "There"}, format="json"
        )

        self.assertIn(
            response.status_code,
            (status.HTTP_401_UNAUTHORIZED, status.HTTP_403_FORBIDDEN),
        )

    def test_only_staff_may_post_a_notice(self):
        refused = self.post(kind="notice")
        self.assertEqual(refused.status_code, status.HTTP_403_FORBIDDEN)

        self.client.force_authenticate(self.moderator)
        allowed = self.client.post(
            "/api/v1/forum/posts/",
            {"kind": "notice", "title": "Enrollment", "body": "Opens Monday."},
            format="json",
        )
        self.assertEqual(allowed.status_code, status.HTTP_201_CREATED)
        self.assertEqual(allowed.json()["kind"], "notice")

    def test_a_comment_and_a_reply_land_in_the_post(self):
        post_id = self.post().json()["id"]

        self.client.force_authenticate(self.other)
        comment = self.client.post(
            f"/api/v1/forum/posts/{post_id}/comments/", {"text": "I am in."}, format="json"
        )
        self.assertEqual(comment.status_code, status.HTTP_201_CREATED)

        reply = self.client.post(
            f"/api/v1/forum/posts/{post_id}/comments/",
            {"text": "Same here.", "parent": comment.json()["id"]},
            format="json",
        )
        self.assertEqual(reply.status_code, status.HTTP_201_CREATED)
        self.assertEqual(reply.json()["parent"], comment.json()["id"])

        post = self.client.get(f"/api/v1/forum/posts/{post_id}/").json()
        self.assertEqual(post["comment_count"], 2)
        self.assertEqual(len(post["comments"]), 2)

    def test_a_reply_must_belong_to_the_same_post(self):
        first = self.post(title="First").json()["id"]
        second = self.post(title="Second").json()["id"]
        comment = self.client.post(
            f"/api/v1/forum/posts/{first}/comments/", {"text": "Hello"}, format="json"
        ).json()

        response = self.client.post(
            f"/api/v1/forum/posts/{second}/comments/",
            {"text": "Wrong thread", "parent": comment["id"]},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

    def test_the_author_edits_and_a_stranger_cannot(self):
        post_id = self.post().json()["id"]

        updated = self.client.patch(
            f"/api/v1/forum/posts/{post_id}/",
            {"title": "Updated title"},
            format="json",
        )
        self.assertEqual(updated.status_code, status.HTTP_200_OK)
        self.assertEqual(updated.json()["title"], "Updated title")
        self.assertIsNotNone(updated.json()["edited_at"])

        self.client.force_authenticate(self.other)
        refused = self.client.patch(
            f"/api/v1/forum/posts/{post_id}/", {"title": "Hijack"}, format="json"
        )
        self.assertEqual(refused.status_code, status.HTTP_403_FORBIDDEN)

    def test_a_reaction_toggles_changes_and_clears(self):
        post_id = self.post().json()["id"]

        self.client.force_authenticate(self.other)
        first = self.client.post(
            f"/api/v1/forum/posts/{post_id}/react/", {"key": "like"}, format="json"
        )
        self.assertEqual(first.json()["my_reaction"], "like")
        self.assertEqual(first.json()["react_counts"], {"like": 1})

        changed = self.client.post(
            f"/api/v1/forum/posts/{post_id}/react/", {"key": "love"}, format="json"
        )
        self.assertEqual(changed.json()["my_reaction"], "love")
        self.assertEqual(changed.json()["react_counts"], {"love": 1})

        cleared = self.client.post(
            f"/api/v1/forum/posts/{post_id}/react/", {"key": "love"}, format="json"
        )
        self.assertIsNone(cleared.json()["my_reaction"])
        self.assertEqual(cleared.json()["react_counts"], {})
        self.assertFalse(ForumReaction.objects.exists())

    def test_angry_is_a_valid_reaction(self):
        post_id = self.post().json()["id"]

        self.client.force_authenticate(self.other)
        response = self.client.post(
            f"/api/v1/forum/posts/{post_id}/react/", {"key": "angry"}, format="json"
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.json()["my_reaction"], "angry")
        self.assertEqual(response.json()["react_counts"], {"angry": 1})

    def test_the_reactions_endpoint_names_who_reacted(self):
        post_id = self.post().json()["id"]

        for user, key in ((self.other, "wow"), (self.moderator, "sad")):
            self.client.force_authenticate(user)
            self.client.post(
                f"/api/v1/forum/posts/{post_id}/react/", {"key": key}, format="json"
            )

        # The feed shows counts; the dialog asks for names, and needs no login
        # to see who is on a public post.
        self.client.force_authenticate(None)
        response = self.client.get(f"/api/v1/forum/posts/{post_id}/reactions/")
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        listed = {row["email"]: row["reaction"] for row in response.json()}
        self.assertEqual(
            listed, {self.other.email: "wow", self.moderator.email: "sad"}
        )
        for row in response.json():
            self.assertTrue(row["name"])
            self.assertIsNone(row["avatar"])

    def test_the_reactions_endpoint_is_empty_before_anyone_reacts(self):
        post_id = self.post().json()["id"]
        self.client.force_authenticate(None)
        response = self.client.get(f"/api/v1/forum/posts/{post_id}/reactions/")
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.json(), [])

    def test_a_hidden_post_leaves_the_public_feed_but_not_its_author(self):
        post_id = self.post().json()["id"]

        self.client.force_authenticate(self.moderator)
        hidden = self.client.post(
            f"/api/v1/forum/posts/{post_id}/moderate/", {"action": "hide"}, format="json"
        )
        self.assertEqual(hidden.status_code, status.HTTP_200_OK)
        self.assertIsNotNone(hidden.json()["hidden"])

        self.client.force_authenticate(None)
        self.assertEqual(rows(self.client.get("/api/v1/forum/posts/")), [])

        self.client.force_authenticate(self.author)
        self.assertEqual(len(rows(self.client.get("/api/v1/forum/posts/"))), 1)

        self.client.force_authenticate(self.moderator)
        restored = self.client.post(
            f"/api/v1/forum/posts/{post_id}/moderate/", {"action": "restore"}, format="json"
        )
        self.assertIsNone(restored.json()["hidden"])

    def test_a_hidden_post_cannot_be_edited(self):
        post_id = self.post().json()["id"]
        self.client.force_authenticate(self.moderator)
        self.client.post(
            f"/api/v1/forum/posts/{post_id}/moderate/", {"action": "hide"}, format="json"
        )

        self.client.force_authenticate(self.author)
        response = self.client.patch(
            f"/api/v1/forum/posts/{post_id}/", {"title": "Sneaky"}, format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

    def test_a_moderator_can_pin_and_delete_a_post(self):
        post_id = self.post().json()["id"]

        self.client.force_authenticate(self.moderator)
        pinned = self.client.post(
            f"/api/v1/forum/posts/{post_id}/moderate/", {"action": "pin"}, format="json"
        )
        self.assertTrue(pinned.json()["pinned"])

        removed = self.client.delete(f"/api/v1/forum/posts/{post_id}/")
        self.assertEqual(removed.status_code, status.HTTP_204_NO_CONTENT)
        self.assertFalse(ForumPost.objects.exists())

    def test_a_comment_with_replies_is_soft_deleted(self):
        post_id = self.post().json()["id"]
        self.client.force_authenticate(self.other)
        parent = self.client.post(
            f"/api/v1/forum/posts/{post_id}/comments/", {"text": "Parent"}, format="json"
        ).json()
        self.client.post(
            f"/api/v1/forum/posts/{post_id}/comments/",
            {"text": "Reply", "parent": parent["id"]},
            format="json",
        )

        removed = self.client.delete(f"/api/v1/forum/comments/{parent['id']}/")

        self.assertEqual(removed.status_code, status.HTTP_204_NO_CONTENT)
        comment = ForumComment.objects.get(pk=parent["id"])
        self.assertTrue(comment.is_deleted)
        self.assertEqual(comment.text, "")
        self.assertEqual(ForumComment.objects.filter(post_id=post_id).count(), 2)

    def test_a_leaf_comment_is_removed(self):
        post_id = self.post().json()["id"]
        self.client.force_authenticate(self.other)
        comment = self.client.post(
            f"/api/v1/forum/posts/{post_id}/comments/", {"text": "Leaf"}, format="json"
        ).json()

        self.client.delete(f"/api/v1/forum/comments/{comment['id']}/")

        self.assertFalse(ForumComment.objects.filter(pk=comment["id"]).exists())

    def test_the_author_edits_a_comment(self):
        post_id = self.post().json()["id"]
        self.client.force_authenticate(self.other)
        comment = self.client.post(
            f"/api/v1/forum/posts/{post_id}/comments/", {"text": "Typo"}, format="json"
        ).json()

        updated = self.client.patch(
            f"/api/v1/forum/comments/{comment['id']}/", {"text": "Fixed"}, format="json"
        )

        self.assertEqual(updated.status_code, status.HTTP_200_OK)
        self.assertEqual(updated.json()["text"], "Fixed")

    def test_a_moderator_hides_a_comment(self):
        post_id = self.post().json()["id"]
        self.client.force_authenticate(self.other)
        comment = self.client.post(
            f"/api/v1/forum/posts/{post_id}/comments/", {"text": "Rude"}, format="json"
        ).json()

        self.client.force_authenticate(self.moderator)
        hidden = self.client.post(
            f"/api/v1/forum/comments/{comment['id']}/moderate/", {"action": "hide"}, format="json"
        )

        self.assertEqual(hidden.status_code, status.HTTP_200_OK)
        self.assertIsNotNone(hidden.json()["hidden"])
        self.client.force_authenticate(None)
        post = self.client.get(f"/api/v1/forum/posts/{post_id}/").json()
        self.assertEqual(post["comment_count"], 0)

    def test_reporting_a_post_is_private_and_not_repeatable(self):
        post_id = self.post().json()["id"]

        self.client.force_authenticate(self.other)
        report = self.client.post(
            "/api/v1/forum/reports/",
            {"type": "post", "post": post_id, "reason": "Spam or advertising", "details": "Ads"},
            format="json",
        )
        self.assertEqual(report.status_code, status.HTTP_201_CREATED)
        self.assertEqual(report.json()["status"], "received")
        self.assertTrue(report.json()["is_mine"])

        again = self.client.post(
            "/api/v1/forum/reports/",
            {"type": "post", "post": post_id, "reason": "Something else"},
            format="json",
        )
        self.assertEqual(again.status_code, status.HTTP_400_BAD_REQUEST)

        mine = rows(self.client.get("/api/v1/forum/reports/"))
        self.assertEqual(len(mine), 1)

        self.client.force_authenticate(self.author)
        self.assertEqual(rows(self.client.get("/api/v1/forum/reports/")), [])

        self.client.force_authenticate(self.moderator)
        self.assertEqual(len(rows(self.client.get("/api/v1/forum/reports/"))), 1)

    def test_a_report_carries_the_photos_of_the_post_it_is_about(self):
        # A moderator judging "prohibited item or not?" needs to see the photo,
        # not just the reporter's sentence about it.
        post_id = self.post(images=[pixel_data_url()]).json()["id"]

        self.client.force_authenticate(self.other)
        report = self.client.post(
            "/api/v1/forum/reports/",
            {"type": "post", "post": post_id, "reason": "Illegal or prohibited item"},
            format="json",
        )
        self.assertEqual(report.status_code, status.HTTP_201_CREATED, report.json())

        self.client.force_authenticate(self.moderator)
        row = rows(self.client.get("/api/v1/forum/reports/"))[0]
        self.assertEqual(len(row["snapshot_images"]), 1)
        self.assertIn("/media/", row["snapshot_images"][0])
        # A plain text report keeps an empty list rather than inventing one.
        self.assertEqual(row["snapshot_images"], report.json()["snapshot_images"])

    def test_you_cannot_report_your_own_content(self):
        post_id = self.post().json()["id"]

        response = self.client.post(
            "/api/v1/forum/reports/",
            {"type": "post", "post": post_id, "reason": "Something else"},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("your own content", error_text(response))

    def test_reporting_a_comment_names_the_post(self):
        post_id = self.post().json()["id"]
        self.client.force_authenticate(self.other)
        comment = self.client.post(
            f"/api/v1/forum/posts/{post_id}/comments/", {"text": "Target"}, format="json"
        ).json()

        self.client.force_authenticate(self.author)
        response = self.client.post(
            "/api/v1/forum/reports/",
            {
                "type": "comment",
                "post": post_id,
                "comment": comment["id"],
                "reason": "Harassment or bullying",
                "details": "It targets a student.",
            },
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        self.assertEqual(ForumReport.objects.get().comment_id, comment["id"])

    def test_resolving_with_hide_hides_the_content_and_closes_open_reports(self):
        post_id = self.post().json()["id"]
        self.client.force_authenticate(self.other)
        report_id = self.client.post(
            "/api/v1/forum/reports/",
            {"type": "post", "post": post_id, "reason": "Spam or advertising"},
            format="json",
        ).json()["id"]

        self.client.force_authenticate(self.moderator)
        resolved = self.client.post(
            f"/api/v1/forum/reports/{report_id}/resolve/",
            {"status": "actioned", "action": "hide", "note": "Looks like spam."},
            format="json",
        )

        self.assertEqual(resolved.status_code, status.HTTP_200_OK)
        self.assertEqual(resolved.json()["status"], "resolved")
        self.assertEqual(resolved.json()["resolution"], "actioned")
        self.assertEqual(resolved.json()["action"], "hide")
        self.assertTrue(ForumPost.objects.get(pk=post_id).is_hidden)

    def test_warning_the_author_sends_the_note_and_keeps_the_post(self):
        from apps.notifications.models import Notification

        post_id = self.post().json()["id"]
        self.client.force_authenticate(self.other)
        report_id = self.client.post(
            "/api/v1/forum/reports/",
            {"type": "post", "post": post_id, "reason": "Spam or advertising"},
            format="json",
        ).json()["id"]

        self.client.force_authenticate(self.moderator)
        resolved = self.client.post(
            f"/api/v1/forum/reports/{report_id}/resolve/",
            {
                "status": "actioned",
                "action": "warn",
                "note": "PLS don't post anything like this again",
            },
            format="json",
        )

        self.assertEqual(resolved.status_code, status.HTTP_200_OK)
        self.assertFalse(ForumPost.objects.get(pk=post_id).is_hidden)

        notice = Notification.objects.filter(user=self.author, kind="report").latest("id")
        self.assertIn("PLS don't post anything like this again", notice.text)
        self.assertEqual(notice.link_kind, "post")
        self.assertEqual(notice.link_id, str(post_id))
        # The reporter keeps their own outcome message.
        self.assertTrue(
            Notification.objects.filter(user=self.other, kind="report").exists()
        )

    def test_warning_a_comment_author_links_to_its_post(self):
        from apps.notifications.models import Notification

        post_id = self.post().json()["id"]
        self.client.force_authenticate(self.other)
        comment = self.client.post(
            f"/api/v1/forum/posts/{post_id}/comments/", {"text": "Rude"}, format="json"
        ).json()

        self.client.force_authenticate(self.author)
        report_id = self.client.post(
            "/api/v1/forum/reports/",
            {
                "type": "comment",
                "post": post_id,
                "comment": comment["id"],
                "reason": "Harassment or bullying",
            },
            format="json",
        ).json()["id"]

        self.client.force_authenticate(self.moderator)
        resolved = self.client.post(
            f"/api/v1/forum/reports/{report_id}/resolve/",
            {"status": "actioned", "action": "warn", "note": "Keep it civil."},
            format="json",
        )

        self.assertEqual(resolved.status_code, status.HTTP_200_OK)
        notice = Notification.objects.filter(user=self.other, kind="report").latest("id")
        self.assertIn("Keep it civil.", notice.text)
        self.assertEqual(notice.link_kind, "post")
        self.assertEqual(notice.link_id, str(post_id))

    def test_hiding_a_reported_post_tells_its_author_once(self):
        from apps.notifications.models import Notification

        post_id = self.post().json()["id"]
        self.client.force_authenticate(self.other)
        report_id = self.client.post(
            "/api/v1/forum/reports/",
            {"type": "post", "post": post_id, "reason": "Spam or advertising"},
            format="json",
        ).json()["id"]

        self.client.force_authenticate(self.moderator)
        payload = {
            "status": "actioned",
            "action": "hide",
            "note": "Copy-pasted ads belong in the selling topic.",
        }
        first = self.client.post(
            f"/api/v1/forum/reports/{report_id}/resolve/", payload, format="json"
        )
        self.assertEqual(first.status_code, status.HTTP_200_OK)
        self.assertTrue(ForumPost.objects.get(pk=post_id).is_hidden)

        notice = Notification.objects.filter(user=self.author, kind="report").latest("id")
        self.assertIn("hid your forum post", notice.text)
        self.assertIn("Looking for a study group", notice.text)  # the post's title
        self.assertIn("Copy-pasted ads belong in the selling topic.", notice.text)
        self.assertIn("message the RTU staff", notice.text)
        self.assertEqual(notice.link_kind, "post")
        self.assertEqual(notice.link_id, str(post_id))
        self.assertTrue(
            Notification.objects.filter(user=self.other, kind="report").exists()
        )

        # Resolving again changes nothing, so it must not ring the bell again.
        before = Notification.objects.filter(user=self.author, kind="report").count()
        self.client.post(
            f"/api/v1/forum/reports/{report_id}/resolve/", payload, format="json"
        )
        after = Notification.objects.filter(user=self.author, kind="report").count()
        self.assertEqual(before, after)

    def test_removing_a_reported_comment_tells_its_author(self):
        from apps.notifications.models import Notification

        post_id = self.post().json()["id"]
        self.client.force_authenticate(self.other)
        comment_id = self.client.post(
            f"/api/v1/forum/posts/{post_id}/comments/", {"text": "Buy my answer key"}, format="json"
        ).json()["id"]

        self.client.force_authenticate(self.author)
        report_id = self.client.post(
            "/api/v1/forum/reports/",
            {
                "type": "comment",
                "post": post_id,
                "comment": comment_id,
                "reason": "Harassment or bullying",
            },
            format="json",
        ).json()["id"]

        self.client.force_authenticate(self.moderator)
        resolved = self.client.post(
            f"/api/v1/forum/reports/{report_id}/resolve/",
            {"status": "actioned", "action": "delete", "note": "Selling answers."},
            format="json",
        )
        self.assertEqual(resolved.status_code, status.HTTP_200_OK)
        self.assertFalse(ForumComment.objects.filter(pk=comment_id).exists())

        notice = Notification.objects.filter(user=self.other, kind="report").latest("id")
        self.assertIn("removed your comment", notice.text)
        self.assertIn("Buy my answer key", notice.text)
        self.assertIn("Selling answers.", notice.text)
        self.assertEqual(notice.link_kind, "post")
        self.assertEqual(notice.link_id, str(post_id))

    def test_hiding_a_reported_listing_tells_the_seller_once(self):
        from apps.catalog.models import Category, Listing
        from apps.notifications.models import Notification

        category, _ = Category.objects.get_or_create(name="Snacks")
        listing = Listing.objects.create(
            seller=self.other,
            category=category,
            title="Vape starter kit",
            description="Mint pods included.",
            listing_type=Listing.Type.PRODUCT,
            condition=Listing.Condition.NEW,
            price="350.00",
            quantity=2,
            meetup_place="Main gate",
        )

        self.client.force_authenticate(self.author)
        report_id = self.client.post(
            "/api/v1/forum/reports/",
            {"type": "listing", "listing": listing.slug, "reason": "Prohibited item"},
            format="json",
        ).json()["id"]

        self.client.force_authenticate(self.moderator)
        payload = {"status": "actioned", "action": "hide", "note": "Vapes are banned."}
        resolved = self.client.post(
            f"/api/v1/forum/reports/{report_id}/resolve/", payload, format="json"
        )
        self.assertEqual(resolved.status_code, status.HTTP_200_OK)

        listing.refresh_from_db()
        self.assertEqual(listing.moderation_status, Listing.ModerationStatus.REJECTED)
        self.assertEqual(
            listing.availability_status, Listing.AvailabilityStatus.UNAVAILABLE
        )

        notice = Notification.objects.filter(user=self.other, kind="report").latest("id")
        self.assertIn("hid your listing", notice.text)
        self.assertIn("Vape starter kit", notice.text)
        self.assertIn("Vapes are banned.", notice.text)

        before = Notification.objects.filter(user=self.other, kind="report").count()
        self.client.post(
            f"/api/v1/forum/reports/{report_id}/resolve/", payload, format="json"
        )
        self.assertEqual(
            Notification.objects.filter(user=self.other, kind="report").count(), before
        )

    def test_a_direct_hide_from_the_post_menu_also_tells_the_author(self):
        from apps.notifications.models import Notification

        post_id = self.post().json()["id"]
        self.client.force_authenticate(self.moderator)
        hidden = self.client.post(
            f"/api/v1/forum/posts/{post_id}/moderate/",
            {"action": "hide", "note": "Mind the topic."},
            format="json",
        )
        self.assertEqual(hidden.status_code, status.HTTP_200_OK)
        self.assertTrue(hidden.json()["hidden"])

        notice = Notification.objects.filter(user=self.author, kind="report").latest("id")
        self.assertIn("hid your forum post", notice.text)
        self.assertIn("Mind the topic.", notice.text)

        # Hiding it again is a no-op and stays quiet.
        before = Notification.objects.filter(user=self.author, kind="report").count()
        self.client.post(
            f"/api/v1/forum/posts/{post_id}/moderate/",
            {"action": "hide"},
            format="json",
        )
        self.assertEqual(
            Notification.objects.filter(user=self.author, kind="report").count(), before
        )

    def test_restoring_a_hidden_post_tells_the_author_it_is_back(self):
        from apps.notifications.models import Notification

        post_id = self.post().json()["id"]
        self.client.force_authenticate(self.moderator)
        self.client.post(
            f"/api/v1/forum/posts/{post_id}/moderate/", {"action": "hide"}, format="json"
        )
        restored = self.client.post(
            f"/api/v1/forum/posts/{post_id}/moderate/", {"action": "restore"}, format="json"
        )
        self.assertEqual(restored.status_code, status.HTTP_200_OK)
        notice = Notification.objects.filter(user=self.author, kind="report").latest("id")
        self.assertIn("restored your forum post", notice.text)
        self.assertIn("visible again", notice.text)

    def test_warning_an_order_report_notifies_the_other_party(self):
        from apps.notifications.models import Notification
        from apps.orders.models import Order

        order = Order.objects.create(
            reference="ORD-261203-777",
            buyer=self.author,
            seller=self.other,
            status=Order.Status.COMPLETED,
        )

        self.client.force_authenticate(self.author)
        report_id = self.client.post(
            "/api/v1/forum/reports/",
            {"type": "order", "order": order.reference, "reason": "Prohibited item"},
            format="json",
        ).json()["id"]

        self.client.force_authenticate(self.moderator)
        resolved = self.client.post(
            f"/api/v1/forum/reports/{report_id}/resolve/",
            {
                "status": "actioned",
                "action": "warn",
                "note": "Delivered a different item than advertised.",
            },
            format="json",
        )
        self.assertEqual(resolved.status_code, status.HTTP_200_OK, resolved.json())

        # The seller is the party the buyer reported; the buyer is not warned.
        notice = Notification.objects.filter(user=self.other, kind="report").latest("id")
        self.assertIn("ORD-261203-777", notice.text)
        self.assertIn("Delivered a different item than advertised.", notice.text)
        self.assertFalse(
            Notification.objects.filter(
                user=self.author, kind="report", text__contains="warned you"
            ).exists()
        )
        self.assertEqual(resolved.json()["status"], "resolved")

    def test_a_member_cannot_post_a_listing_announcement(self):
        self.client.force_authenticate(self.author)
        response = self.client.post(
            "/api/v1/forum/posts/",
            {"kind": "listing", "title": "Fake item", "body": "x"},
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

    def test_a_member_cannot_resolve_a_report(self):
        post_id = self.post().json()["id"]
        self.client.force_authenticate(self.other)
        report_id = self.client.post(
            "/api/v1/forum/reports/",
            {"type": "post", "post": post_id, "reason": "Spam or advertising"},
            format="json",
        ).json()["id"]

        response = self.client.post(
            f"/api/v1/forum/reports/{report_id}/resolve/",
            {"status": "dismissed"},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

    def test_an_order_report_requires_being_a_participant(self):
        order = Order.objects.create(
            reference="ORD-261123-009",
            buyer=self.other,
            seller=self.author,
            status=Order.Status.COMPLETED,
        )

        self.client.force_authenticate(self.moderator)
        refused = self.client.post(
            "/api/v1/forum/reports/",
            {
                "type": "order",
                "order": order.reference,
                "reason": "Buyer did not show up at meetup (waited a long time)",
                "details": "Waited an hour.",
            },
            format="json",
        )
        self.assertEqual(refused.status_code, status.HTTP_400_BAD_REQUEST)

        self.client.force_authenticate(self.other)
        allowed = self.client.post(
            "/api/v1/forum/reports/",
            {
                "type": "order",
                "order": order.reference,
                "reason": "Buyer did not show up at meetup (waited a long time)",
                "details": "Waited an hour.",
            },
            format="json",
        )
        self.assertEqual(allowed.status_code, status.HTTP_201_CREATED)
        self.assertEqual(allowed.json()["order"], order.reference)

    def test_a_post_photo_is_stored_and_served_as_a_url(self):
        response = self.post(images=[pixel_data_url()])

        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        images = response.json()["images"]
        self.assertEqual(len(images), 1)
        self.assertIn("/media/forum/", images[0])
        # Relative, so the reader's browser resolves it against the site it is
        # already on. An absolute URL pins one backend host and breaks for
        # everyone who reaches the app through the public origin instead.
        self.assertTrue(images[0].startswith("/media/forum/"))

    def test_a_bad_photo_is_refused(self):
        response = self.post(images=["not-a-data-url"])

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("data URL", error_text(response))

    def test_a_notice_notifies_members_and_lists_as_a_notice(self):
        self.client.force_authenticate(self.moderator)
        created = self.client.post(
            "/api/v1/forum/posts/",
            {"kind": "notice", "title": "Enrollment", "body": "Opens Monday."},
            format="json",
        )

        self.assertEqual(created.status_code, status.HTTP_201_CREATED)

        notices = self.client.get("/api/v1/forum/posts/?kind=notice")
        self.assertEqual(len(rows(notices)), 1)
        self.assertEqual(rows(notices)[0]["kind"], "notice")

        from apps.notifications.models import Notification

        self.assertTrue(
            Notification.objects.filter(
                user=self.other, kind="announcement", link_kind="post"
            ).exists()
        )
        self.assertFalse(Notification.objects.filter(user=self.moderator).exists())


@override_settings(SCREENING_PROVIDER="stub", SCREENING_FALLBACK=True)
class ForumScreeningApiTests(APITestCase):
    """AI-03 on the forum: a flagged post waits for a moderator (see docs/policy/SCREENING.md)."""

    def setUp(self):
        self.author = make_user("2024-911111@rtu.edu.ph")
        self.other = make_user("2024-922222@rtu.edu.ph")
        self.moderator = make_user("2024-933333@rtu.edu.ph", role=User.Role.MODERATOR)

    def post(self, author=None, title="Study group", body="Meet at the library on Friday.", **extra):
        self.client.force_authenticate(author or self.author)
        payload = {"kind": "post", "topic": "General", "title": title, "body": body}
        payload.update(extra)
        return self.client.post("/api/v1/forum/posts/", payload, format="json")

    def feed(self, user=None, **params):
        self.client.force_authenticate(user)
        return rows(self.client.get("/api/v1/forum/posts/", params))

    def test_a_flagged_post_is_held_out_of_the_public_feed(self):
        response = self.post(
            title="Selling answer keys",
            body="Complete exam answers for the midterm. Message me.",
        )

        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        post_id = response.json()["id"]
        self.assertEqual(response.json()["moderation_status"], "needs_review")

        self.assertEqual(self.feed(), [])
        self.assertEqual(self.feed(self.other), [])
        # The author is not left guessing: their own row still comes back.
        mine = [row["id"] for row in self.feed(self.author)]
        self.assertIn(post_id, mine)
        # Staff see it in the same list they moderate from.
        self.assertIn(post_id, [row["id"] for row in self.feed(self.moderator)])

    def test_an_ordinary_post_is_public_at_once(self):
        response = self.post()

        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        self.assertEqual(response.json()["moderation_status"], "visible")
        self.assertEqual(len(self.feed()), 1)

    def test_only_staff_read_the_screening_reasons(self):
        self.post(
            title="Selling answer keys",
            body="Complete exam answers for the midterm. Message me.",
        )

        staff_row = self.feed(self.moderator)[0]
        self.assertEqual(staff_row["screening"]["verdict"], "rejected")
        self.assertTrue(staff_row["screening"]["reasons"])
        self.assertEqual(staff_row["screening"]["provider"], "stub")

        self.client.force_authenticate(self.author)
        author_row = self.client.get(f"/api/v1/forum/posts/{staff_row['id']}/").json()
        self.assertIsNone(author_row["screening"])
        self.assertEqual(author_row["moderation_status"], "needs_review")

    def test_a_moderator_restore_clears_the_hold(self):
        post_id = self.post(
            title="Selling answer keys",
            body="Complete exam answers for the midterm. Message me.",
        ).json()["id"]

        self.client.force_authenticate(self.moderator)
        response = self.client.post(
            f"/api/v1/forum/posts/{post_id}/moderate/", {"action": "restore"}, format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.json()["moderation_status"], "visible")
        self.assertEqual(len(self.feed()), 1)

    def test_releasing_a_held_post_tells_the_author_it_is_published(self):
        from apps.notifications.models import Notification

        post_id = self.post(
            title="Selling answer keys",
            body="Complete exam answers for the midterm. Message me.",
        ).json()["id"]
        # The hold already told the author it was held; clear that row so the
        # assertion is about the release notice.
        Notification.objects.filter(
            user=self.author, text__contains="held for review"
        ).delete()

        self.client.force_authenticate(self.moderator)
        response = self.client.post(
            f"/api/v1/forum/posts/{post_id}/moderate/",
            {"action": "restore"},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        notice = Notification.objects.filter(user=self.author).latest("id")
        self.assertIn("now published", notice.text)
        self.assertEqual(notice.link_kind, "post")
        self.assertEqual(notice.link_id, str(post_id))

    def test_deleting_a_held_post_notifies_its_author(self):
        from apps.notifications.models import Notification

        post_id = self.post(
            title="Selling answer keys",
            body="Complete exam answers for the midterm. Message me.",
        ).json()["id"]

        self.client.force_authenticate(self.moderator)
        response = self.client.delete(f"/api/v1/forum/posts/{post_id}/")

        self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT)
        self.assertFalse(ForumPost.objects.filter(pk=post_id).exists())
        notice = Notification.objects.get(
            user=self.author,
            text__contains="was under review was removed",
        )
        self.assertEqual(notice.kind, Notification.Kind.REPORT)
        self.assertEqual(
            notice.text,
            'Forum post removed: Your forum post "Selling answer keys" that was under review was removed '
            "by a moderator for violating community guidelines.",
        )
        self.assertEqual(notice.link_kind, "post")
        self.assertEqual(notice.link_id, str(post_id))
        self.assertEqual(notice.actor, self.moderator)

    def test_restoring_an_ordinary_post_does_not_invent_an_approval(self):
        from apps.notifications.models import Notification

        post_id = self.post(title="Ordinary question", body="Where is room 305?").json()["id"]

        self.client.force_authenticate(self.moderator)
        self.client.post(
            f"/api/v1/forum/posts/{post_id}/moderate/", {"action": "hide"}, format="json"
        )
        Notification.objects.all().delete()
        self.client.post(
            f"/api/v1/forum/posts/{post_id}/moderate/",
            {"action": "restore"},
            format="json",
        )

        # A post that was merely hidden was never held for review, so there is
        # no "approved" message to send.
        self.assertFalse(
            Notification.objects.filter(user=self.author, text__contains="now published").exists()
        )

    def test_the_queue_filter_and_its_error(self):
        held_id = self.post(
            title="Selling answer keys",
            body="Complete exam answers for the midterm. Message me.",
        ).json()["id"]
        self.post(title="Ordinary question", body="Where is room 305?")

        self.client.force_authenticate(self.moderator)
        queue = rows(self.client.get("/api/v1/forum/posts/", {"moderation": "needs_review"}))
        self.assertEqual([row["id"] for row in queue], [held_id])

        # A visitor cannot use the parameter to reach a held post.
        self.client.force_authenticate(None)
        self.assertEqual(
            rows(self.client.get("/api/v1/forum/posts/", {"moderation": "needs_review"})), []
        )

        self.client.force_authenticate(self.moderator)
        bad = self.client.get("/api/v1/forum/posts/", {"moderation": "banana"})
        self.assertEqual(bad.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("Unknown moderation status", error_text(bad))

    def test_an_edit_is_screened_again(self):
        post_id = self.post(title="A normal post", body="Nothing to see here.").json()["id"]
        self.assertEqual(len(self.feed()), 1)

        self.client.force_authenticate(self.author)
        response = self.client.patch(
            f"/api/v1/forum/posts/{post_id}/",
            {"body": "Actually, selling answer keys for the final exam."},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.json()["moderation_status"], "needs_review")
        self.assertEqual(self.feed(), [])

    def test_a_held_notice_does_not_notify_the_campus(self):
        response = self.post(
            author=self.moderator,
            kind="notice",
            title="Selling shabu",
            body="Message me for prices, delivery at the gate.",
        )
        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        self.assertEqual(response.json()["moderation_status"], "needs_review")

        from apps.notifications.models import Notification

        self.assertFalse(
            Notification.objects.filter(
                user=self.other, kind=Notification.Kind.ANNOUNCEMENT
            ).exists()
        )


@override_settings(SCREENING_PROVIDER="stub", SCREENING_FALLBACK=True)
class ForumCommentScreeningApiTests(APITestCase):
    """AI-03: a comment that trips the gate waits for a moderator."""

    def setUp(self):
        self.author = make_user("2024-944444@rtu.edu.ph")
        self.other = make_user("2024-955555@rtu.edu.ph")
        self.moderator = make_user("2024-966666@rtu.edu.ph", role=User.Role.MODERATOR)

    def make_post(self):
        self.client.force_authenticate(self.author)
        return self.client.post(
            "/api/v1/forum/posts/",
            {"kind": "post", "topic": "General", "title": "Reviewer", "body": "Notes inside."},
            format="json",
        ).json()["id"]

    def comment(self, post_id, text, author=None):
        self.client.force_authenticate(author or self.author)
        return self.client.post(
            f"/api/v1/forum/posts/{post_id}/comments/", {"text": text}, format="json"
        )

    def read_post(self, post_id, user=None):
        self.client.force_authenticate(user)
        return self.client.get(f"/api/v1/forum/posts/{post_id}/").json()

    def test_a_flagged_comment_is_held_out_of_the_thread(self):
        post_id = self.make_post()

        response = self.comment(post_id, "Selling answer keys for the final, 300 pesos.")

        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        self.assertEqual(response.json()["moderation_status"], "needs_review")

        # Another member reads the thread: the comment is not there.
        theirs = self.read_post(post_id, self.other)
        self.assertEqual(theirs["comments"], [])
        self.assertEqual(theirs["comment_count"], 0)
        # Its author still sees it, so it did not vanish without explanation.
        mine = self.read_post(post_id, self.author)
        self.assertEqual(len(mine["comments"]), 1)
        self.assertEqual(mine["comments"][0]["moderation_status"], "needs_review")
        # Staff see it with the reason.
        staff = self.read_post(post_id, self.moderator)
        self.assertEqual(staff["comments"][0]["screening"]["verdict"], "rejected")

    def test_an_ordinary_comment_is_public_at_once(self):
        post_id = self.make_post()
        self.comment(post_id, "Interested, where do we meet?")

        theirs = self.read_post(post_id, self.other)

        self.assertEqual(len(theirs["comments"]), 1)
        self.assertEqual(theirs["comment_count"], 1)
        self.assertEqual(theirs["comments"][0]["moderation_status"], "visible")
        self.assertIsNone(theirs["comments"][0]["screening"])

    def test_a_moderator_restore_releases_the_comment(self):
        post_id = self.make_post()
        comment_id = self.comment(
            post_id, "Selling answer keys for the final, 300 pesos."
        ).json()["id"]

        self.client.force_authenticate(self.moderator)
        response = self.client.post(
            f"/api/v1/forum/comments/{comment_id}/moderate/",
            {"action": "restore"},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.json()["moderation_status"], "visible")
        self.assertEqual(len(self.read_post(post_id, self.other)["comments"]), 1)

    def test_an_edit_is_screened_again(self):
        post_id = self.make_post()
        comment_id = self.comment(post_id, "Nice notes, thanks!").json()["id"]
        self.assertEqual(len(self.read_post(post_id, self.other)["comments"]), 1)

        self.client.force_authenticate(self.author)
        response = self.client.patch(
            f"/api/v1/forum/comments/{comment_id}/",
            {"text": "Actually, I am selling answer keys for the final."},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.json()["moderation_status"], "needs_review")
        self.assertEqual(self.read_post(post_id, self.other)["comments"], [])


class SellingSchedulePostTests(APITestCase):
    """CF-05: a Selling schedule post is an appointment, and the server says so."""

    def setUp(self):
        self.user = make_user("2024-333001@rtu.edu.ph")
        self.client.force_authenticate(self.user)

    def post(self, **payload):
        body = {"topic": "Selling schedule", "title": "Selling this Saturday", "body": "Come by."}
        body.update(payload)
        return self.client.post("/api/v1/forum/posts/", body, format="json")

    def test_a_schedule_without_a_date_is_refused(self):
        response = self.post(event_start="14:00", event_place="Main lobby")

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("a date", str(response.json()))

    def test_a_schedule_without_a_place_is_refused(self):
        tomorrow = (timezone.localdate() + timedelta(days=1)).isoformat()
        response = self.post(event_date=tomorrow, event_start="14:00")

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("a campus location", str(response.json()))

    def test_a_schedule_in_the_past_is_refused(self):
        yesterday = (timezone.localdate() - timedelta(days=1)).isoformat()
        response = self.post(
            event_date=yesterday, event_start="14:00", event_place="Main lobby"
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("cannot be set in the past", str(response.json()))

    def test_an_end_time_before_the_start_is_refused(self):
        tomorrow = (timezone.localdate() + timedelta(days=1)).isoformat()
        response = self.post(
            event_date=tomorrow,
            event_start="16:00",
            event_end="14:00",
            event_place="Main lobby",
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("end time must be after", str(response.json()))

    def test_a_complete_schedule_is_published_and_read_back(self):
        tomorrow = (timezone.localdate() + timedelta(days=1)).isoformat()
        created = self.post(
            event_date=tomorrow,
            event_start="14:00",
            event_end="16:00",
            event_place="Main lobby, beside the guard house",
        )

        self.assertEqual(created.status_code, status.HTTP_201_CREATED, created.json())
        body = self.client.get(f"/api/v1/forum/posts/{created.json()['id']}/").json()
        self.assertEqual(body["topic"], "Selling schedule")
        self.assertEqual(body["event_date"], tomorrow)
        self.assertEqual(body["event_start"], "14:00:00")
        self.assertEqual(body["event_end"], "16:00:00")
        self.assertEqual(body["event_place"], "Main lobby, beside the guard house")

    def test_a_discussion_post_still_needs_no_appointment(self):
        response = self.post(topic="General", title="Anyone selling a calculator?")

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        self.assertIsNone(response.json()["event_date"])
        self.assertEqual(response.json()["event_place"], "")


class ListingAndUserReportTests(APITestCase):
    """RM-01: a listing or a member can be reported, on the same queue as a post."""

    def setUp(self):
        self.seller = make_user("2024-444001@rtu.edu.ph")
        self.reporter = make_user("2024-444002@rtu.edu.ph")
        self.moderator = make_user("2024-444003@rtu.edu.ph", role=User.Role.MODERATOR)
        self.category = Category.objects.create(name="Services")
        self.listing = Listing.objects.create(
            seller=self.seller,
            category=self.category,
            title="Thesis editing service",
            description="I will rewrite your thesis overnight, guaranteed approval.",
            listing_type=Listing.Type.SERVICE,
            condition=Listing.Condition.USED,
            price=Decimal("1500.00"),
            quantity=1,
            meetup_place="Main lobby",
            moderation_status=Listing.ModerationStatus.APPROVED,
            availability_status=Listing.AvailabilityStatus.AVAILABLE,
        )

    def report(self, **payload):
        self.client.force_authenticate(self.reporter)
        return self.client.post("/api/v1/forum/reports/", payload, format="json")

    def test_a_listing_can_be_reported_with_its_text_snapshotted(self):
        response = self.report(
            type="listing",
            listing=self.listing.slug,
            reason="Academic cheating",
            details="Offers to write the whole thesis.",
        )

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        body = response.json()
        self.assertEqual(body["type"], "listing")
        self.assertEqual(body["listing"], self.listing.slug)
        self.assertEqual(body["snapshot_title"], "Thesis editing service")
        self.assertIn("rewrite your thesis", body["snapshot_text"])

    def test_a_reported_listing_shows_its_photos_to_the_moderator(self):
        ListingPhoto.objects.create(
            listing=self.listing,
            image=SimpleUploadedFile("thesis.png", b"\x89PNG\r\n\x1a\n", content_type="image/png"),
            sort_order=0,
        )

        response = self.report(
            type="listing",
            listing=self.listing.slug,
            reason="Academic cheating",
        )
        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())

        self.client.force_authenticate(self.moderator)
        row = rows(self.client.get("/api/v1/forum/reports/"))[0]
        self.assertEqual(len(row["snapshot_images"]), 1)
        self.assertIn("/media/", row["snapshot_images"][0])

    def test_a_seller_cannot_report_their_own_listing(self):
        self.client.force_authenticate(self.seller)

        response = self.client.post(
            "/api/v1/forum/reports/",
            {"type": "listing", "listing": self.listing.slug, "reason": "Mine"},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("your own listing", str(response.json()))

    def test_the_reported_seller_does_not_see_the_report(self):
        self.report(type="listing", listing=self.listing.slug, reason="Academic cheating")

        self.client.force_authenticate(self.seller)
        rows = self.client.get("/api/v1/forum/reports/").json()
        rows = rows["results"] if isinstance(rows, dict) else rows
        self.assertEqual(rows, [])

    def test_staff_see_the_listing_report_in_the_queue(self):
        self.report(type="listing", listing=self.listing.slug, reason="Academic cheating")

        self.client.force_authenticate(self.moderator)
        rows = self.client.get("/api/v1/forum/reports/?type=listing").json()
        rows = rows["results"] if isinstance(rows, dict) else rows
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["target_name"] or rows[0]["snapshot_title"], "Thesis editing service")

    def test_a_member_can_be_reported_without_naming_the_reporter_to_them(self):
        response = self.report(
            type="user",
            reported_user=self.seller.email,
            reason="Harassment",
            details="Kept messaging after I asked them to stop.",
        )

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        self.assertEqual(response.json()["reported_user"], self.seller.id)

        self.client.force_authenticate(self.seller)
        mine = self.client.get("/api/v1/forum/reports/").json()
        mine = mine["results"] if isinstance(mine, dict) else mine
        self.assertEqual(mine, [])

    def test_you_cannot_report_yourself(self):
        self.client.force_authenticate(self.seller)

        response = self.client.post(
            "/api/v1/forum/reports/",
            {"type": "user", "reported_user": self.seller.email, "reason": "Me"},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("report yourself", str(response.json()))

    def test_a_listing_report_without_a_listing_is_refused(self):
        response = self.report(type="listing", reason="Something")

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("Choose the listing", str(response.json()))

    def test_a_user_report_without_a_member_is_refused(self):
        response = self.report(type="user", reason="Something")

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("Choose the member", str(response.json()))


class ReviewReportTests(APITestCase):
    """RM-01: a review can be reported too, by anyone but its author."""

    def setUp(self):
        self.seller = make_user("2024-555001@rtu.edu.ph")
        self.buyer = make_user("2024-555002@rtu.edu.ph")
        self.other = make_user("2024-555003@rtu.edu.ph")
        self.category = Category.objects.create(name="Gadgets")

    def make_review(self, buyer):
        from apps.orders.models import Order
        from apps.reviews.models import Review

        order = Order.objects.create(
            reference=f"ORD-T90{Order.objects.count() + 1:03d}",
            buyer=buyer,
            seller=self.seller,
            status=Order.Status.COMPLETED,
            meetup_place="Main lobby",
        )
        return Review.objects.create(
            order=order,
            buyer=buyer,
            seller=self.seller,
            stars=1,
            text="Seller never showed up and kept the money.",
        )

    def test_a_review_can_be_reported_with_its_words_snapshotted(self):
        review = self.make_review(self.buyer)
        self.client.force_authenticate(self.other)

        response = self.client.post(
            "/api/v1/forum/reports/",
            {"type": "review", "review": review.id, "reason": "Misleading"},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        self.assertEqual(response.json()["review"], review.id)
        self.assertEqual(response.json()["snapshot_title"], "1-star review")
        self.assertIn("never showed up", response.json()["snapshot_text"])

    def test_you_cannot_report_your_own_review(self):
        review = self.make_review(self.buyer)
        self.client.force_authenticate(self.buyer)

        response = self.client.post(
            "/api/v1/forum/reports/",
            {"type": "review", "review": review.id, "reason": "Mine"},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("your own review", str(response.json()))


class ReportStatusVocabularyTests(APITestCase):
    """RM-02 and RM-04: three statuses named by the SRS, with the outcome beside them."""

    def setUp(self):
        self.moderator = User.objects.create_user(
            email="mod-status@rtu.edu.ph",
            display_name="Mod",
            password="SecurePass123!",
            role=User.Role.MODERATOR,
            member_type=User.MemberType.STUDENT,
            college="College of ICT",
            year_level=3,
        )
        self.moderator.verify()
        self.reporter = User.objects.create_user(
            email="2024-880001@rtu.edu.ph",
            display_name="Reporter",
            password="SecurePass123!",
            member_type=User.MemberType.STUDENT,
            college="College of ICT",
            year_level=2,
        )
        self.reporter.verify()
        # The report is about someone else's post: you cannot report your own.
        self.post = ForumPost.objects.create(
            author=self.moderator, kind=ForumPost.Kind.NOTICE, title="Notice", body="Body"
        )

    def file_report(self):
        self.client.force_authenticate(self.reporter)
        created = self.client.post(
            "/api/v1/forum/reports/",
            {"type": "post", "post": self.post.pk, "reason": "Scam"},
            format="json",
        )
        self.assertIn(created.status_code, (200, 201))
        return ForumReport.objects.get(pk=created.json()["id"])

    def resolve(self, report, **body):
        self.client.force_authenticate(self.moderator)
        return self.client.post(
            f"/api/v1/forum/reports/{report.pk}/resolve/", body, format="json"
        )

    def test_a_new_report_is_received(self):
        report = self.file_report()

        self.assertEqual(report.status, ForumReport.Status.RECEIVED)
        self.assertEqual(report.resolution, "")

    def test_claiming_a_report_puts_it_under_review(self):
        report = self.file_report()

        claimed = self.resolve(report, status="under_review")

        self.assertEqual(claimed.status_code, 200)
        self.assertEqual(claimed.json()["status"], "under_review")
        self.assertEqual(claimed.json()["handled_by_name"], "Mod")

    def test_resolving_requires_saying_whether_action_was_taken(self):
        report = self.file_report()

        refused = self.resolve(report, status="resolved")

        self.assertEqual(refused.status_code, 400)
        self.assertIn("resolution", refused.json())

    def test_resolved_with_action_taken_reads_as_actioned(self):
        report = self.file_report()

        done = self.resolve(report, status="resolved", resolution="actioned", action="hide")

        self.assertEqual(done.json()["status"], "resolved")
        self.assertEqual(done.json()["resolution"], "actioned")
        self.assertEqual(report.__class__.objects.get(pk=report.pk).action, "hide")

    def test_resolved_without_action_reads_as_dismissed_and_tells_the_reporter(self):
        report = self.file_report()

        done = self.resolve(report, status="resolved", resolution="dismissed")

        self.assertEqual(done.json()["resolution"], "dismissed")
        from apps.notifications.models import Notification

        note = Notification.objects.filter(user=self.reporter, kind="report").last()
        self.assertIsNotNone(note)
        self.assertIn("did not find a problem", note.text)

    def test_the_three_words_are_the_only_statuses_the_srs_names(self):
        self.assertEqual(
            [choice for choice, _ in ForumReport.Status.choices],
            ["received", "under_review", "resolved"],
        )

    def test_the_old_words_still_work_and_land_on_the_new_ones(self):
        report = self.file_report()

        reopened = self.resolve(report, status="open")

        self.assertEqual(reopened.json()["status"], "received")

    def test_the_queue_can_be_filtered_by_status_and_by_outcome(self):
        # One open report per target at a time, so the second is filed after the
        # first is closed — which is also how a repeated problem arrives.
        first = self.file_report()
        self.resolve(first, status="resolved", resolution="dismissed")
        second = self.file_report()
        self.resolve(second, status="resolved", resolution="actioned", action="hide")

        self.client.force_authenticate(self.moderator)
        dismissed = self.client.get("/api/v1/forum/reports/?status=resolved&resolution=dismissed")
        legacy = self.client.get("/api/v1/forum/reports/?status=actioned")

        self.assertEqual(dismissed.json()["count"], 1)
        self.assertEqual(dismissed.json()["results"][0]["id"], first.pk)
        self.assertEqual(legacy.json()["count"], 1)
        self.assertEqual(legacy.json()["results"][0]["id"], second.pk)


class MemberReportHistoryTests(APITestCase):
    """RM-06: a moderator sees what this member was reported for before."""

    def setUp(self):
        self.moderator = User.objects.create_user(
            email="mod-history@rtu.edu.ph",
            display_name="Moderator",
            password="SecurePass123!",
            role=User.Role.MODERATOR,
            member_type=User.MemberType.STUDENT,
            college="College of ICT",
            year_level=3,
        )
        self.moderator.verify()
        self.reporter = User.objects.create_user(
            email="2024-990001@rtu.edu.ph",
            display_name="Reporter",
            password="SecurePass123!",
            member_type=User.MemberType.STUDENT,
            college="College of ICT",
            year_level=2,
        )
        self.reporter.verify()
        self.suspect = User.objects.create_user(
            email="2024-990002@rtu.edu.ph",
            display_name="Suspect Member",
            password="SecurePass123!",
            member_type=User.MemberType.STUDENT,
            college="College of ICT",
            year_level=2,
        )
        self.suspect.verify()
        self.post = ForumPost.objects.create(
            author=self.suspect, kind=ForumPost.Kind.NOTICE, title="Deal", body="Cheap."
        )

    def file_and_resolve(self, reason="Scam", resolution="actioned"):
        self.client.force_authenticate(self.reporter)
        created = self.client.post(
            "/api/v1/forum/reports/",
            {"type": "post", "post": self.post.pk, "reason": reason, "details": "Asked for GCash first."},
            format="json",
        )
        report = ForumReport.objects.get(pk=created.json()["id"])
        self.client.force_authenticate(self.moderator)
        self.client.post(
            f"/api/v1/forum/reports/{report.pk}/resolve/",
            {"status": "resolved", "resolution": resolution, "note": "Handled."},
            format="json",
        )
        return report

    def history(self, **params):
        self.client.force_authenticate(self.moderator)
        return self.client.get("/api/v1/forum/reports/member-history/", params)

    def test_the_history_lists_past_reports_against_the_member(self):
        self.file_and_resolve()

        body = self.history(email=self.suspect.email).json()

        self.assertEqual(body["member"]["email"], self.suspect.email)
        self.assertEqual(body["counts"]["reports"], 1)
        self.assertEqual(body["counts"]["actioned"], 1)
        self.assertEqual(body["reports"][0]["reason"], "Scam")
        self.assertEqual(body["reports"][0]["status"], "resolved")
        self.assertEqual(body["reports"][0]["resolution"], "actioned")
        self.assertEqual(body["reports"][0]["handled_by_name"], "Moderator")

    def test_the_history_carries_the_actions_taken(self):
        self.file_and_resolve()

        body = self.history(email=self.suspect.email).json()

        self.assertTrue(body["actions"], "the audit rows for the report should be there")
        self.assertTrue(any("forum report" in row["target_type"] for row in body["actions"]))

    def test_an_unresolved_report_is_counted_separately(self):
        self.client.force_authenticate(self.reporter)
        self.client.post(
            "/api/v1/forum/reports/",
            {"type": "post", "post": self.post.pk, "reason": "Inappropriate"},
            format="json",
        )

        body = self.history(email=self.suspect.email).json()

        self.assertEqual(body["counts"]["unresolved"], 1)
        self.assertEqual(body["counts"]["actioned"], 0)

    def test_a_member_with_no_reports_reads_as_empty_not_as_an_error(self):
        body = self.history(email=self.reporter.email).json()

        self.assertEqual(body["counts"]["reports"], 0)
        self.assertEqual(body["reports"], [])
        self.assertEqual(body["actions"], [])

    def test_the_history_needs_a_member(self):
        self.assertEqual(self.history().status_code, 400)

    def test_a_student_cannot_read_anyone_history(self):
        self.client.force_authenticate(self.reporter)

        refused = self.client.get(
            "/api/v1/forum/reports/member-history/", {"email": self.suspect.email}
        )

        self.assertEqual(refused.status_code, 403)

    def test_the_reporter_identity_stays_out_of_the_history(self):
        self.file_and_resolve()

        body = self.history(email=self.suspect.email).json()

        blob = repr(body)
        self.assertNotIn(self.reporter.email, blob)
        self.assertNotIn("2024-990001", blob)


class ReportTargetEmailTests(APITestCase):
    """RM-07: the row tells staff who the report is about, and tells nobody else."""

    def setUp(self):
        self.reporter = User.objects.create_user(
            email="2024-991001@rtu.edu.ph",
            display_name="Reporter",
            password="SecurePass123!",
            member_type=User.MemberType.STUDENT,
            college="College of ICT",
            year_level=2,
        )
        self.reporter.verify()
        self.author = User.objects.create_user(
            email="2024-991002@rtu.edu.ph",
            display_name="Author",
            password="SecurePass123!",
            member_type=User.MemberType.STUDENT,
            college="College of ICT",
            year_level=2,
        )
        self.author.verify()
        self.post = ForumPost.objects.create(
            author=self.author, kind=ForumPost.Kind.NOTICE, title="Notice", body="Body"
        )
        self.client.force_authenticate(self.reporter)
        created = self.client.post(
            "/api/v1/forum/reports/",
            {"type": "post", "post": self.post.pk, "reason": "Scam"},
            format="json",
        )
        self.report_id = created.json()["id"]

    def test_staff_see_whose_report_it_is(self):
        staff = User.objects.create_user(
            email="mod-email@rtu.edu.ph",
            display_name="Mod",
            password="SecurePass123!",
            role=User.Role.MODERATOR,
            member_type=User.MemberType.STUDENT,
            college="College of ICT",
            year_level=3,
        )
        staff.verify()

        self.client.force_authenticate(staff)
        row = self.client.get(f"/api/v1/forum/reports/{self.report_id}/").json()

        self.assertEqual(row["target_email"], self.author.email)

    def test_a_reporter_does_not(self):
        row = self.client.get(f"/api/v1/forum/reports/{self.report_id}/").json()

        self.assertIsNone(row["target_email"])
        self.assertNotIn(self.author.email, repr(row))
