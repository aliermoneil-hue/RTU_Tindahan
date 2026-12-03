"""Who may fetch a forum photograph.

The rule: the photo follows its post. A visible post's picture is public; a post
held for review, or hidden by a moderator, keeps its picture to the author and
the moderators — and answers 404 to everybody else, so the URL does not confirm
the post exists. Before this rule every forum file was public, and taking a post
down left its photo readable by anyone who had the link.
"""

import os
import tempfile

from django.core.files.base import ContentFile
from django.core.files.storage import default_storage
from django.test import TestCase, override_settings
from rest_framework.authtoken.models import Token

from apps.accounts.models import User
from apps.catalog.media import signed_path
from apps.forum.models import ForumPost
from apps.screening.tests import png_without_text


class ForumPhotoAccessTests(TestCase):
    def setUp(self):
        self.media = tempfile.mkdtemp(prefix="forum-gate-")
        self.override = override_settings(MEDIA_ROOT=self.media)
        self.override.enable()

        self.author = self.member("2024-710001@rtu.edu.ph")
        self.stranger = self.member("2024-710002@rtu.edu.ph")
        self.moderator = self.member("2024-710003@rtu.edu.ph", role=User.Role.MODERATOR)

        self.name = default_storage.save("forum/test-photo.png", ContentFile(png_without_text()))
        self.url = f"/media/{self.name}"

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

    def post(self, **fields):
        return ForumPost.objects.create(
            title="Image post", body="Testing", author=self.author, images=[self.name], **fields
        )

    def token(self, user):
        return Token.objects.create(user=user).key

    def test_a_visible_posts_photo_is_public(self):
        self.post()

        response = self.client.get(self.url)

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response["Cache-Control"], "public, max-age=604800")

    def test_a_held_posts_photo_is_not_public(self):
        self.post(moderation_status=ForumPost.ModerationStatus.NEEDS_REVIEW)

        self.assertEqual(self.client.get(self.url).status_code, 404)
        stranger = self.client.get(self.url, HTTP_AUTHORIZATION=f"Token {self.token(self.stranger)}")
        self.assertEqual(stranger.status_code, 404)

    def test_the_author_and_a_moderator_can_still_read_a_held_photo(self):
        self.post(moderation_status=ForumPost.ModerationStatus.NEEDS_REVIEW)

        as_author = self.client.get(self.url, HTTP_AUTHORIZATION=f"Token {self.token(self.author)}")
        as_mod = self.client.get(self.url, HTTP_AUTHORIZATION=f"Token {self.token(self.moderator)}")

        self.assertEqual(as_author.status_code, 200)
        self.assertEqual(as_author["Cache-Control"], "private, no-store")
        self.assertEqual(as_mod.status_code, 200)

    def test_the_signed_link_works_for_an_image_tag(self):
        self.post(moderation_status=ForumPost.ModerationStatus.NEEDS_REVIEW)

        signed = f"{self.url}?sig={signed_path(self.name)}"

        self.assertEqual(self.client.get(signed).status_code, 200)
        # Signed for a different file: no.
        other = f"{self.url}?sig={signed_path('forum/someone-else.png')}"
        self.assertEqual(self.client.get(other).status_code, 404)

    def test_a_hidden_post_photo_is_not_public(self):
        self.post(hidden_at="2026-01-01T00:00:00Z", hidden_by=self.moderator)

        self.assertEqual(self.client.get(self.url).status_code, 404)

    def test_a_file_with_no_post_is_not_served(self):
        self.assertEqual(self.client.get(self.url).status_code, 404)
