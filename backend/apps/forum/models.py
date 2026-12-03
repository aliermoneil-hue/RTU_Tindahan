"""Campus forum: posts, comments, reactions, and reports.

Moderation is soft: a hidden post or comment keeps its row (so a report can be
reviewed and the decision reversed), and a comment with replies is marked
deleted instead of disappearing from under the thread. Only a hard delete —
the author's own, or a moderator's remove action — removes rows.
"""

from django.conf import settings
from django.db import models


class ForumPost(models.Model):
    class Kind(models.TextChoices):
        POST = "post", "Member post"
        STUDENT = "student", "Student post"
        SCHOOL = "school", "School post"
        NOTICE = "notice", "Announcement"
        # Written by the marketplace, not by a member: one card per approved
        # listing, so the forum's "New listings" tab has something to show.
        LISTING = "listing", "New listing"

    class ModerationStatus(models.TextChoices):
        VISIBLE = "visible", "Visible"
        NEEDS_REVIEW = "needs_review", "Held for review"

    kind = models.CharField(max_length=10, choices=Kind.choices, default=Kind.POST)
    # A post used to go live the moment it was written with nothing in front of
    # it. Screening now has a say: a flagged post is held here and waits for a
    # moderator (AI-03). Hiding is a separate, human decision on top of this.
    moderation_status = models.CharField(
        max_length=16,
        choices=ModerationStatus.choices,
        default=ModerationStatus.VISIBLE,
        db_index=True,
    )
    topic = models.CharField(max_length=40, blank=True)
    title = models.CharField(max_length=120, blank=True)
    body = models.TextField(blank=True)
    author = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="forum_posts",
    )
    # A kind=listing card belongs to the product it announces. Deleting the
    # listing takes its card with it, so the forum cannot point at a dead item.
    listing = models.ForeignKey(
        "catalog.Listing",
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name="forum_announcements",
    )
    # Storage names, not URLs: the serializer builds absolute media URLs.
    images = models.JSONField(default=list, blank=True)
    # CF-05: a Selling schedule post is an appointment, so the appointment is
    # structured rather than buried in the body. All four are blank on every
    # other topic — a discussion post has no date to keep.
    event_date = models.DateField(null=True, blank=True)
    event_start = models.TimeField(null=True, blank=True)
    event_end = models.TimeField(null=True, blank=True)
    event_place = models.CharField(max_length=120, blank=True)
    pinned = models.BooleanField(default=False)
    hidden_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="forum_posts_hidden",
    )
    hidden_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    edited_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-pinned", "-created_at"]
        indexes = [
            models.Index(fields=["-pinned", "-created_at"]),
            models.Index(fields=["topic", "-created_at"]),
        ]

    @property
    def is_hidden(self):
        return self.hidden_at is not None

    @property
    def is_held(self):
        return self.moderation_status == self.ModerationStatus.NEEDS_REVIEW

    def hold_for_review(self):
        self.moderation_status = self.ModerationStatus.NEEDS_REVIEW
        self.save(update_fields=["moderation_status"])

    def release_from_review(self):
        self.moderation_status = self.ModerationStatus.VISIBLE
        self.save(update_fields=["moderation_status"])

    def __str__(self):
        return self.title or self.body[:40] or f"Post {self.pk}"


class ForumComment(models.Model):
    class ModerationStatus(models.TextChoices):
        VISIBLE = "visible", "Visible"
        NEEDS_REVIEW = "needs_review", "Held for review"

    post = models.ForeignKey(ForumPost, on_delete=models.CASCADE, related_name="comments")
    author = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="forum_comments",
    )
    text = models.TextField(blank=True)
    # A comment is public the moment it is written, so screening holds it the
    # same way it holds a post: out of the thread for everyone but its author
    # and staff, until a moderator releases it (AI-03).
    moderation_status = models.CharField(
        max_length=16,
        choices=ModerationStatus.choices,
        default=ModerationStatus.VISIBLE,
        db_index=True,
    )
    parent = models.ForeignKey(
        "self",
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name="replies",
    )
    deleted_at = models.DateTimeField(null=True, blank=True)
    hidden_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="forum_comments_hidden",
    )
    hidden_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    edited_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["created_at"]
        indexes = [models.Index(fields=["post", "created_at"])]

    @property
    def is_deleted(self):
        return self.deleted_at is not None

    @property
    def is_hidden(self):
        return self.hidden_at is not None

    @property
    def is_held(self):
        return self.moderation_status == self.ModerationStatus.NEEDS_REVIEW

    def hold_for_review(self):
        self.moderation_status = self.ModerationStatus.NEEDS_REVIEW
        self.save(update_fields=["moderation_status"])

    def release_from_review(self):
        self.moderation_status = self.ModerationStatus.VISIBLE
        self.save(update_fields=["moderation_status"])

    def __str__(self):
        return self.text[:40] or f"Comment {self.pk}"


class ForumReaction(models.Model):
    """One reaction per member per post; a new choice replaces the old one."""

    KEYS = ("like", "love", "haha", "wow", "sad", "angry")

    post = models.ForeignKey(ForumPost, on_delete=models.CASCADE, related_name="reactions")
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="forum_reactions"
    )
    key = models.CharField(max_length=10)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["post", "user"], name="forum_one_reaction_per_member")
        ]

    def __str__(self):
        return f"{self.user} {self.key} {self.post_id}"


class ForumReport(models.Model):
    class Type(models.TextChoices):
        POST = "post", "Post"
        COMMENT = "comment", "Comment"
        ORDER = "order", "Order"
        # RM-01: a listing or a person can be reported too. The report queue was
        # built around a post; the same shape serves the marketplace it sits on.
        LISTING = "listing", "Listing"
        USER = "user", "Member"
        REVIEW = "review", "Review"

    class Status(models.TextChoices):
        """RM-02: the three states the SRS names, and only those three.

        The outcome of a resolved report lives in `resolution`, so "Resolved" can
        say whether something was done without inventing a fourth status.
        """

        RECEIVED = "received", "Received"
        UNDER_REVIEW = "under_review", "Under Review"
        RESOLVED = "resolved", "Resolved"

    class Resolution(models.TextChoices):
        ACTIONED = "actioned", "Action taken"
        DISMISSED = "dismissed", "No action taken"

    type = models.CharField(max_length=10, choices=Type.choices)
    post = models.ForeignKey(
        ForumPost, null=True, blank=True, on_delete=models.CASCADE, related_name="reports"
    )
    comment = models.ForeignKey(
        ForumComment, null=True, blank=True, on_delete=models.CASCADE, related_name="reports"
    )
    order = models.ForeignKey(
        "orders.Order",
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name="reports",
    )
    listing = models.ForeignKey(
        "catalog.Listing",
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name="reports",
    )
    reported_user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name="reports_against",
    )
    review = models.ForeignKey(
        "reviews.Review",
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name="reports",
    )
    reporter = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="forum_reports"
    )
    reason = models.CharField(max_length=80)
    details = models.TextField(blank=True)
    # What the moderator saw when the report was filed, kept even if the
    # content is later edited or deleted.
    snapshot_title = models.CharField(max_length=200, blank=True)
    snapshot_text = models.TextField(blank=True)
    status = models.CharField(
        max_length=12, choices=Status.choices, default=Status.RECEIVED
    )
    handled_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="forum_reports_handled",
    )
    handled_at = models.DateTimeField(null=True, blank=True)
    action = models.CharField(max_length=10, blank=True)
    # RM-02/RM-04: how a resolved report ended. Blank while it is still open.
    resolution = models.CharField(max_length=12, choices=Resolution.choices, blank=True)
    note = models.CharField(max_length=300, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [models.Index(fields=["status", "-created_at"])]
        constraints = [
            models.UniqueConstraint(
                fields=["reporter", "post", "comment"],
                condition=models.Q(post__isnull=False),
                name="forum_one_report_per_member_per_item",
            )
        ]

    def __str__(self):
        return f"{self.type} report by {self.reporter} ({self.status})"
