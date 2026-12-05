"""Forum API.

    GET    /api/v1/forum/posts/                 public feed (hidden rows excluded)
    POST   /api/v1/forum/posts/                  verified members
    GET    /api/v1/forum/posts/<id>/             public
    PATCH  /api/v1/forum/posts/<id>/             the author
    DELETE /api/v1/forum/posts/<id>/             the author or a moderator
    POST   /api/v1/forum/posts/<id>/comments/    verified members
    POST   /api/v1/forum/posts/<id>/react/       verified members
    POST   /api/v1/forum/posts/<id>/moderate/    moderators (hide/restore/pin/delete)
    PATCH  /api/v1/forum/comments/<id>/          the author
    DELETE /api/v1/forum/comments/<id>/          the author or a moderator
    POST   /api/v1/forum/reports/                verified members
    GET    /api/v1/forum/reports/                staff see all; a member sees their own
    POST   /api/v1/forum/reports/<id>/resolve/    moderators

Moderation decisions are reversible where the data allows it: hide/restore flip
a timestamp rather than deleting, and a comment with replies is soft-deleted so
the thread below it survives.
"""

from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response

from apps.accounts.permissions import IsVerifiedUser
from apps.audit.services import record
from apps.notifications.services import notify, notify_staff
from apps.screening.services import (
    record_moderator_decision,
    run_comment_screening,
    run_post_screening,
)

from .models import ForumComment, ForumPost, ForumReaction, ForumReport
from .serializers import (
    ForumCommentSerializer,
    ForumCommentWriteSerializer,
    ForumModerateSerializer,
    ForumPostSerializer,
    ForumPostWriteSerializer,
    ForumReactSerializer,
    ForumReportResolveSerializer,
    ForumReportSerializer,
    ForumReportWriteSerializer,
    save_images,
    short_name,
)


def is_staff(user):
    return bool(user and user.is_authenticated and user.is_moderator)


def hide_post(post, by):
    post.hidden_by = by
    post.hidden_at = timezone.now()
    post.save(update_fields=["hidden_by", "hidden_at"])


def restore_post(post):
    post.hidden_by = None
    post.hidden_at = None
    post.save(update_fields=["hidden_by", "hidden_at"])


def hide_comment(comment, by):
    comment.hidden_by = by
    comment.hidden_at = timezone.now()
    comment.save(update_fields=["hidden_by", "hidden_at"])


def restore_comment(comment):
    comment.hidden_by = None
    comment.hidden_at = None
    comment.save(update_fields=["hidden_by", "hidden_at"])


def delete_comment(comment):
    """Keep a comment that has replies as a tombstone, remove a leaf."""
    if comment.replies.exists():
        comment.deleted_at = timezone.now()
        comment.text = ""
        comment.hidden_by = None
        comment.hidden_at = None
        comment.save(update_fields=["deleted_at", "text", "hidden_by", "hidden_at"])
    else:
        comment.delete()


def excerpt(text, limit=70):
    """A short, single-line stand-in for content quoted in a notification."""
    clean = " ".join((text or "").split())
    if len(clean) <= limit:
        return clean
    return clean[: limit - 1].rstrip() + "…"


def content_target(report):
    """Who wrote the reported content, what it is, and where to see it.

    Captured before the action runs: a delete leaves nothing to read
    afterwards, and the author still deserves to be told what happened.
    """
    if report.comment_id:
        comment = report.comment
        if comment is None:
            return None
        post = comment.post
        summary = excerpt(comment.text or (post.title if post else ""))
        return {
            "author": comment.author,
            "noun": "comment",
            "summary": summary,
            "link_kind": "post",
            "link_id": comment.post_id,
            "was_hidden": comment.hidden_at is not None,
        }
    if report.post_id:
        post = report.post
        if post is None:
            return None
        return {
            "author": post.author,
            "noun": "forum post",
            "summary": excerpt(post.title or post.body),
            "link_kind": "post",
            "link_id": post.pk,
            "was_hidden": post.hidden_at is not None,
        }
    if report.listing_id:
        listing = report.listing
        if listing is None:
            return None
        return {
            "author": listing.seller,
            "noun": "listing",
            "summary": excerpt(listing.title),
            "link_kind": "shop",
            "link_id": "",
            "was_hidden": listing.moderation_status
            == listing.ModerationStatus.REJECTED,
        }
    return None


def notify_content_author(*, target, act, note, by):
    """Tell the member what a moderator did to their content, once per effect.

    A `hide` on content already hidden (or a `restore` of something visible)
    changes nothing, so it sends nothing: resolving the same report twice must
    not ring the bell twice.
    """
    if target is None:
        return None
    author = target["author"]
    if author is None or (by is not None and author.pk == by.pk):
        return None
    was_hidden = bool(target["was_hidden"])
    if act == "hide" and was_hidden:
        return None
    if act == "restore" and not was_hidden:
        return None

    where = f' "{target["summary"]}"' if target["summary"] else ""
    if act == "hide":
        text = f"A moderator hid your {target['noun']}{where}."
    elif act == "delete":
        text = f"A moderator removed your {target['noun']}{where}."
    elif act == "restore":
        text = f"A moderator restored your {target['noun']}{where}. It is visible again."
    else:
        return None
    if note:
        text += f" Reason: {note}"
    if act != "restore":
        text += " If you think this is a mistake, message the RTU staff."
    return notify(
        author,
        text,
        kind="report",
        link_kind=target.get("link_kind", ""),
        link_id=target.get("link_id", ""),
        actor=by,
    )


class ForumPostViewSet(
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    mixins.CreateModelMixin,
    mixins.UpdateModelMixin,
    mixins.DestroyModelMixin,
    viewsets.GenericViewSet,
):
    def get_permissions(self):
        if self.action in {"list", "retrieve", "reactions"}:
            return [AllowAny()]
        return [IsVerifiedUser()]

    def get_queryset(self):
        queryset = (
            ForumPost.objects.select_related("author", "hidden_by")
            .prefetch_related(
                "comments__author",
                "comments__hidden_by",
                "comments__screening_results",
                "reactions",
                "screening_results",
            )
        )
        user = self.request.user
        params = self.request.query_params

        # A hidden post is gone from the public feed, but its author can still
        # open it to see why, and staff need it for the report queue. A post
        # held by screening is the same: out of the feed, readable by the
        # author (so it is not a silent disappearance) and by staff.
        public = Q(
            hidden_at__isnull=True,
            moderation_status=ForumPost.ModerationStatus.VISIBLE,
        )
        if not is_staff(user):
            if user and user.is_authenticated:
                queryset = queryset.filter(public | Q(author=user))
            else:
                queryset = queryset.filter(public)

        if params.get("topic"):
            queryset = queryset.filter(topic=params["topic"])
        if params.get("kind"):
            queryset = queryset.filter(kind=params["kind"])
        if params.get("author") == "me" and user and user.is_authenticated:
            queryset = queryset.filter(author=user)
        if raw := params.get("moderation"):
            asked = [value.strip().lower() for value in raw.split(",") if value.strip()]
            valid = {value for value, _ in ForumPost.ModerationStatus.choices}
            unknown = [value for value in asked if value not in valid]
            if unknown:
                raise ValidationError(
                    {
                        "moderation": f"Unknown moderation status: {', '.join(unknown)}. "
                        f"Valid values: {', '.join(sorted(valid))}."
                    }
                )
            queryset = queryset.filter(moderation_status__in=asked)
        return queryset

    def get_serializer_class(self):
        if self.action in {"create", "update", "partial_update"}:
            return ForumPostWriteSerializer
        return ForumPostSerializer

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        kind = data.get("kind") or ForumPost.Kind.POST
        if kind == ForumPost.Kind.NOTICE and not is_staff(request.user):
            raise PermissionDenied("Only RTU staff may post a notice.")
        if kind == ForumPost.Kind.LISTING:
            # Written by the marketplace when a listing goes live, never by a
            # member: a hand-made one would point at nothing.
            raise PermissionDenied(
                "Listing announcements are created automatically when a listing "
                "is approved."
            )

        post = ForumPost.objects.create(
            kind=kind,
            topic=data.get("topic") or "",
            title=data.get("title", ""),
            body=data.get("body", ""),
            author=request.user,
            images=save_images(data.get("images"), request),
            # CF-05: kept on every topic (blank elsewhere) so a Selling schedule
            # post is an appointment the server validated, not prose.
            event_date=data.get("event_date"),
            event_start=data.get("event_start"),
            event_end=data.get("event_end"),
            event_place=data.get("event_place", ""),
        )
        # Screen before anyone is told about it: a notice that screening holds
        # must not fan out to the whole campus first.
        run_post_screening(post)
        post.refresh_from_db(fields=["moderation_status"])
        # Only a notice that survived screening is announced. Asking the post
        # itself, rather than the verdict, keeps a rejected one — which is not
        # "flagged" but is certainly held — out of every member's inbox.
        if (
            kind == ForumPost.Kind.NOTICE
            and post.moderation_status == ForumPost.ModerationStatus.VISIBLE
        ):
            # A notice is an announcement: every verified member hears it once.
            from apps.accounts.models import User

            members = User.objects.filter(
                role=User.Role.USER,
                is_active=True,
                status=User.Status.ACTIVE,
                verified_at__isnull=False,
            ).exclude(pk=request.user.pk)
            for member in members:
                notify(
                    member,
                    f"New announcement: {post.title or post.body[:60]}",
                    kind="announcement",
                    link_kind="post",
                    link_id=post.pk,
                    actor=request.user,
                )
        return Response(
            ForumPostSerializer(post, context=self.get_serializer_context()).data,
            status=status.HTTP_201_CREATED,
        )

    def update(self, request, *args, **kwargs):
        post = self.get_object()
        if post.author_id != request.user.id:
            raise PermissionDenied("You can only edit your own posts.")
        if post.is_hidden:
            raise PermissionDenied("Staff hid this post, so it cannot be edited.")
        serializer = self.get_serializer(post, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        for field in ("title", "body", "topic", "event_date", "event_start", "event_end", "event_place"):
            if field in data:
                setattr(post, field, data[field])
        if "images" in data:
            post.images = save_images(data["images"], request)
        post.edited_at = timezone.now()
        post.save()
        if any(field in data for field in ("title", "body", "topic")):
            # An edit changes the words a moderator judged: re-screen it. A
            # flagged edit holds the post again; a clean edit leaves the
            # status alone, because releasing is a moderator's decision.
            run_post_screening(post)
        return Response(ForumPostSerializer(post, context=self.get_serializer_context()).data)

    def destroy(self, request, *args, **kwargs):
        post = self.get_object()
        if post.author_id != request.user.id and not is_staff(request.user):
            raise PermissionDenied("You can only delete your own posts.")
        if (
            is_staff(request.user)
            and post.moderation_status == ForumPost.ModerationStatus.NEEDS_REVIEW
            and post.author_id
            and post.author_id != request.user.id
        ):
            summary = excerpt(post.title or post.body, limit=100) or f"Post {post.pk}"
            notify(
                post.author,
                (
                    f'Forum post removed: Your forum post "{summary}" that was under review was removed '
                    "by a moderator for violating community guidelines."
                ),
                kind="report",
                link_kind="post",
                link_id=post.pk,
                actor=request.user,
            )
        if is_staff(request.user) and post.author_id != request.user.id:
            record(
                request.user,
                "delete forum post",
                target_type="forum post",
                target_id=post.pk,
                target_name=post.title or post.body[:60],
            )
            ForumReport.objects.filter(
                status__in=(ForumReport.Status.RECEIVED, ForumReport.Status.UNDER_REVIEW),
                post=post,
                comment__isnull=True
            ).update(
                status=ForumReport.Status.RESOLVED,
                resolution=ForumReport.Resolution.ACTIONED,
                action="delete",
                handled_by=request.user,
                handled_at=timezone.now(),
            )
        post.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)

    @action(detail=True, methods=["post"])
    def comments(self, request, pk=None):
        post = self.get_object()
        if post.is_hidden and not is_staff(request.user):
            raise PermissionDenied("This post is hidden.")
        payload = ForumCommentWriteSerializer(data=request.data)
        payload.is_valid(raise_exception=True)

        parent = None
        parent_id = payload.validated_data.get("parent")
        if parent_id is not None:
            parent = ForumComment.objects.filter(pk=parent_id, post=post).first()
            if parent is None or parent.is_deleted or parent.is_hidden:
                raise PermissionDenied("That comment is no longer available.")

        comment = ForumComment.objects.create(
            post=post,
            author=request.user,
            text=payload.validated_data["text"],
            parent=parent,
        )
        # Screen before anyone else can read it: a flagged comment is held out
        # of the thread instead of publishing inside someone's post.
        run_comment_screening(comment)
        if post.author_id and post.author_id != request.user.id:
            notify(
                post.author,
                f"{request.user.display_name} commented on your forum post.",
                kind="comment",
                link_kind="post",
                link_id=post.pk,
                actor=request.user,
            )
        if (
            parent is not None
            and parent.author_id
            and parent.author_id not in {request.user.id, post.author_id}
        ):
            notify(
                parent.author,
                f"{request.user.display_name} replied to your comment.",
                kind="comment",
                link_kind="post",
                link_id=post.pk,
                actor=request.user,
            )
        return Response(
            ForumCommentSerializer(comment, context=self.get_serializer_context()).data,
            status=status.HTTP_201_CREATED,
        )

    @action(detail=True, methods=["get"])
    def reactions(self, request, pk=None):
        """Who reacted to this post, and with which reaction.

        The feed carries counts only (a member's own reaction included); the
        "who reacted" dialog asks for this when it opens, so a long thread does
        not pay for a list of names on every page load.
        """
        post = self.get_object()
        rows = (
            post.reactions.select_related("user")
            .order_by("created_at", "id")
        )
        data = []
        for reaction in rows:
            user = reaction.user
            data.append(
                {
                    "user_id": user.pk,
                    "name": user.display_name or user.email,
                    "email": user.email,
                    "avatar": (
                        user.profile_photo.url if user.profile_photo else None
                    ),
                    "reaction": reaction.key,
                }
            )
        return Response(data)

    @action(detail=True, methods=["post"])
    def react(self, request, pk=None):
        post = self.get_object()
        payload = ForumReactSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        key = payload.validated_data["key"]

        existing = ForumReaction.objects.filter(post=post, user=request.user).first()
        if existing is not None and existing.key == key:
            existing.delete()
            mine = None
        elif existing is not None:
            existing.key = key
            existing.save(update_fields=["key"])
            mine = key
        else:
            ForumReaction.objects.create(post=post, user=request.user, key=key)
            mine = key

        counts = {}
        for reaction in ForumReaction.objects.filter(post=post):
            counts[reaction.key] = counts.get(reaction.key, 0) + 1
        return Response({"my_reaction": mine, "react_counts": counts})

    @action(detail=True, methods=["post"])
    def moderate(self, request, pk=None):
        if not is_staff(request.user):
            raise PermissionDenied("Only a moderator may moderate the forum.")
        post = self.get_object()
        payload = ForumModerateSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        act = payload.validated_data["action"]

        target_name = post.title or post.body[:60] or f"Post {post.pk}"
        note = (request.data.get("note") or "").strip()
        was_held = False
        author_target = {
            "author": post.author,
            "noun": "forum post",
            "summary": excerpt(post.title or post.body),
            "link_kind": "post",
            "link_id": post.pk,
            "was_hidden": post.hidden_at is not None,
        }
        if act == "hide":
            hide_post(post, request.user)
        elif act == "restore":
            # Restoring means "this is fit to be seen": it puts the post back
            # in the feed and clears a hold that screening left on it. When the
            # hold came from the screening, that is a reversal (AI-11, AI-15).
            was_held = post.moderation_status == ForumPost.ModerationStatus.NEEDS_REVIEW
            restore_post(post)
            post.release_from_review()
            record_moderator_decision(
                target=post,
                decision="reversed",
                moderator=request.user,
                note=(request.data.get("note") or "").strip(),
            )
            # Releasing a held post is an approval, and the author has been
            # waiting without knowing why. Tell them it is live now.
            if (
                was_held
                and post.author_id
                and post.author_id != request.user.id
            ):
                summary = (post.title or post.body or f"Post {post.pk}").strip()[:80]
                notify(
                    post.author,
                    (
                        f'Your post "{summary}" was reviewed and is now '
                        "published on the forum."
                    )[:240],
                    kind="system",
                    link_kind="post",
                    link_id=post.pk,
                    actor=request.user,
                )
        elif act == "pin":
            post.pinned = True
            post.save(update_fields=["pinned"])
        elif act == "unpin":
            post.pinned = False
            post.save(update_fields=["pinned"])
        elif act == "delete":
            notify_content_author(
                target=author_target, act="delete", note=note, by=request.user
            )
            post.delete()
            record(
                request.user,
                "delete forum post",
                target_type="forum post",
                target_id=pk,
                target_name=target_name,
            )
            return Response(status=status.HTTP_204_NO_CONTENT)

        if act == "hide":
            notify_content_author(
                target=author_target, act="hide", note=note, by=request.user
            )
        elif act == "restore" and not was_held:
            # A post that was hidden and is back on the feed: the same good news
            # as a released hold, phrased for a takedown.
            notify_content_author(
                target=author_target, act="restore", note=note, by=request.user
            )

        record(
            request.user,
            f"{act} forum post",
            target_type="forum post",
            target_id=post.pk,
            target_name=target_name,
        )

        post.refresh_from_db()
        return Response(ForumPostSerializer(post, context=self.get_serializer_context()).data)


class ForumCommentViewSet(
    mixins.UpdateModelMixin,
    mixins.DestroyModelMixin,
    viewsets.GenericViewSet,
):
    serializer_class = ForumCommentSerializer
    permission_classes = [IsVerifiedUser]

    def get_queryset(self):
        return ForumComment.objects.select_related("author", "hidden_by", "post").prefetch_related(
            "screening_results"
        )

    def update(self, request, *args, **kwargs):
        comment = self.get_object()
        if comment.author_id != request.user.id:
            raise PermissionDenied("You can only edit your own comments.")
        if comment.is_deleted or comment.is_hidden:
            raise PermissionDenied("This comment can no longer be edited.")
        payload = ForumCommentWriteSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        comment.text = payload.validated_data["text"]
        comment.edited_at = timezone.now()
        comment.save(update_fields=["text", "edited_at"])
        # An edit changes the words a moderator judged, so screen it again.
        run_comment_screening(comment)
        return Response(ForumCommentSerializer(comment, context=self.get_serializer_context()).data)

    def destroy(self, request, *args, **kwargs):
        comment = self.get_object()
        if comment.author_id != request.user.id and not is_staff(request.user):
            raise PermissionDenied("You can only delete your own comments.")
        if is_staff(request.user) and comment.author_id != request.user.id:
            notify_content_author(
                target={
                    "author": comment.author,
                    "noun": "comment",
                    "summary": excerpt(comment.text or comment.post.title),
                    "link_kind": "post",
                    "link_id": comment.post_id,
                    "was_hidden": False,
                },
                act="delete",
                note="",
                by=request.user,
            )
        delete_comment(comment)
        return Response(status=status.HTTP_204_NO_CONTENT)

    @action(detail=True, methods=["post"])
    def moderate(self, request, pk=None):
        if not is_staff(request.user):
            raise PermissionDenied("Only a moderator may moderate the forum.")
        comment = self.get_object()
        payload = ForumModerateSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        act = payload.validated_data["action"]

        target_name = comment.text[:60] or f"Comment {comment.pk}"
        note = (request.data.get("note") or "").strip()
        author_target = {
            "author": comment.author,
            "noun": "comment",
            "summary": excerpt(comment.text or comment.post.title),
            "link_kind": "post",
            "link_id": comment.post_id,
            "was_hidden": comment.hidden_at is not None,
        }
        if act == "hide":
            hide_comment(comment, request.user)
            record_moderator_decision(
                target=comment,
                decision="confirmed",
                moderator=request.user,
                note=(request.data.get("note") or "").strip(),
            )
        elif act == "restore":
            restore_comment(comment)
            comment.release_from_review()
            record_moderator_decision(
                target=comment,
                decision="reversed",
                moderator=request.user,
                note=(request.data.get("note") or "").strip(),
            )
        elif act == "delete":
            notify_content_author(
                target=author_target, act="delete", note=note, by=request.user
            )
            delete_comment(comment)
            record(
                request.user,
                "delete forum comment",
                target_type="forum comment",
                target_id=pk,
                target_name=target_name,
            )
            return Response(status=status.HTTP_204_NO_CONTENT)
        else:
            raise PermissionDenied("That action does not apply to a comment.")

        if act == "hide":
            notify_content_author(
                target=author_target, act="hide", note=note, by=request.user
            )
        elif act == "restore":
            notify_content_author(
                target=author_target, act="restore", note=note, by=request.user
            )

        record(
            request.user,
            f"{act} forum comment",
            target_type="forum comment",
            target_id=comment.pk,
            target_name=target_name,
        )
        comment.refresh_from_db()
        return Response(
            ForumCommentSerializer(comment, context=self.get_serializer_context()).data
        )


class ForumReportViewSet(
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    mixins.CreateModelMixin,
    viewsets.GenericViewSet,
):
    serializer_class = ForumReportSerializer
    permission_classes = [IsVerifiedUser]

    def get_queryset(self):
        queryset = ForumReport.objects.select_related(
            "reporter", "post", "post__author", "comment", "comment__author", "order",
            "order__buyer", "order__seller", "listing", "reported_user", "review", "handled_by",
        )
        user = self.request.user
        if not is_staff(user):
            queryset = queryset.filter(reporter=user)
        params = self.request.query_params
        if params.get("status"):
            # RM-02: open/reviewed/dismissed/actioned are translated, not refused.
            from .report_status import LEGACY_RESOLUTION, normalize_status

            queryset = queryset.filter(status=normalize_status(params["status"]))
            if legacy := LEGACY_RESOLUTION.get(params["status"]):
                queryset = queryset.filter(resolution=legacy)
        if params.get("resolution"):
            queryset = queryset.filter(resolution=params["resolution"])
        if params.get("type"):
            queryset = queryset.filter(type=params["type"])
        return queryset

    def create(self, request, *args, **kwargs):
        serializer = ForumReportWriteSerializer(
            data=request.data, context={"request": request}
        )
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        report = ForumReport.objects.create(
            type=data["type"],
            post=data.get("post"),
            comment=data.get("comment"),
            order=data.get("order"),
            listing=data.get("listing"),
            reported_user=data.get("reported_user"),
            review=data.get("review"),
            reporter=request.user,
            reason=data["reason"].strip(),
            details=(data.get("details") or "").strip(),
            snapshot_title=data.get("snapshot_title", ""),
            snapshot_text=data.get("snapshot_text", ""),
        )
        notify_staff(
            f"A {report.type} was reported: {report.reason}.",
            link_kind="freports",
            actor=request.user,
        )
        return Response(
            ForumReportSerializer(report, context=self.get_serializer_context()).data,
            status=status.HTTP_201_CREATED,
        )

    @action(detail=False, methods=["get"], url_path="member-history")
    def member_history(self, request):
        """RM-06: what this member has been reported for before, and what staff did.

        "Linked to a member" means every place a report can point at one: the
        author of a reported post or comment, the seller of a reported listing,
        the author of a reported review, a party to a reported order, and the
        member named in a member report. The actions are the audit rows written
        against those reports, plus anything recorded against the account
        itself (a warning, a suspension), so a moderator sees the pattern and
        not just the single report in front of them.
        """
        if not is_staff(request.user):
            raise PermissionDenied("Only a moderator may read a member's report history.")

        from apps.audit.models import AuditLog
        from apps.accounts.models import User

        email = (request.query_params.get("email") or "").strip()
        member_id = request.query_params.get("user")
        member = None
        if email:
            member = User.objects.filter(email__iexact=email).first()
        elif member_id:
            member = User.objects.filter(pk=member_id).first()
        if member is None:
            return Response(
                {"detail": "Choose the member whose history you want to read."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        linked = ForumReport.objects.filter(
            Q(reported_user=member)
            | Q(post__author=member)
            | Q(comment__author=member)
            | Q(listing__seller=member)
            | Q(review__buyer=member)
            | Q(order__buyer=member)
            | Q(order__seller=member)
        ).select_related("handled_by", "reported_user", "post", "comment", "listing", "review")

        reports = [
            {
                "id": report.pk,
                "type": report.type,
                "reason": report.reason,
                "details": report.details,
                "status": report.status,
                "resolution": report.resolution,
                "action": report.action,
                "note": report.note,
                "created_at": report.created_at,
                "handled_at": report.handled_at,
                "handled_by_name": short_name(report.handled_by) if report.handled_by_id else None,
            }
            for report in linked.order_by("-created_at")[:50]
        ]

        report_ids = [str(report.pk) for report in linked]
        actions = AuditLog.objects.filter(
            Q(target_type="forum report", target_id__in=report_ids)
            | Q(target_type__in=("user", "member", "account"), target_name__icontains=member.email)
            | Q(target_type__in=("user", "member", "account"), target_name__icontains=member.display_name)
        ).select_related("actor")
        action_rows = [
            {
                "action": row.action,
                "target_type": row.target_type,
                "target_id": row.target_id,
                "note": row.note,
                "by": short_name(row.actor) if row.actor_id else "RTU",
                "created_at": row.created_at,
            }
            for row in actions.order_by("-created_at")[:50]
        ]

        resolved = [r for r in reports if r["status"] == "resolved"]
        return Response(
            {
                "member": {
                    "email": member.email,
                    "name": short_name(member),
                    "status": member.status,
                    "role": member.role,
                },
                "counts": {
                    "reports": len(reports),
                    "unresolved": len([r for r in reports if r["status"] != "resolved"]),
                    "actioned": len([r for r in resolved if r["resolution"] == "actioned"]),
                    "dismissed": len([r for r in resolved if r["resolution"] == "dismissed"]),
                },
                "reports": reports,
                "actions": action_rows,
            }
        )

    @action(detail=True, methods=["post"])
    def resolve(self, request, pk=None):
        if not is_staff(request.user):
            raise PermissionDenied("Only a moderator may handle reports.")
        report = self.get_object()
        payload = ForumReportResolveSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        data = payload.validated_data
        new_status = data["status"]
        act = data.get("action") or ""

        resolution = data.get("resolution") or ""
        note = (data.get("note") or "").strip()

        if new_status in (ForumReport.Status.RECEIVED, ForumReport.Status.UNDER_REVIEW):
            # Reopening or claiming the report clears the previous outcome.
            report.status = new_status
            report.resolution = ""
            report.handled_by = request.user if new_status == ForumReport.Status.UNDER_REVIEW else None
            report.handled_at = timezone.now() if new_status == ForumReport.Status.UNDER_REVIEW else None
            report.action = ""
            report.note = ""
            report.save(
                update_fields=[
                    "status",
                    "resolution",
                    "handled_by",
                    "handled_at",
                    "action",
                    "note",
                ]
            )
            if new_status == ForumReport.Status.UNDER_REVIEW and report.reporter_id != request.user.id:
                notify(
                    report.reporter,
                    "Staff have started reviewing your report.",
                    kind="report",
                    actor=request.user,
                )
            return Response(ForumReportSerializer(report, context=self.get_serializer_context()).data)

        # Read the author and the words before anything is touched: a delete
        # leaves nothing behind to quote, and the member still has to be told.
        affected = (
            content_target(report) if act in {"hide", "delete", "restore"} else None
        )
        with transaction.atomic():
            # The report is written first. Deleting the post or comment it
            # points at removes the very row this save resolves through, so the
            # save would fail afterwards ("unsaved related object").
            report.status = new_status
            report.resolution = resolution
            report.handled_by = request.user
            report.handled_at = timezone.now()
            report.action = act
            report.note = note
            report.save(
                update_fields=[
                    "status",
                    "resolution",
                    "handled_by",
                    "handled_at",
                    "action",
                    "note",
                ]
            )

            if report.type != ForumReport.Type.ORDER and act:
                if act == "hide":
                    if report.comment_id:
                        hide_comment(report.comment, request.user)
                    elif report.post_id:
                        hide_post(report.post, request.user)
                    elif report.listing_id and report.listing:
                        report.listing.reject(
                            note or "It broke the marketplace guidelines."
                        )
                        from apps.catalog.announcements import retract_listing

                        retract_listing(report.listing, by=request.user)
                elif act == "restore":
                    if report.comment_id:
                        restore_comment(report.comment)
                    elif report.post_id:
                        restore_post(report.post)
                    elif report.listing_id and report.listing:
                        report.listing.approve()
                        from apps.catalog.announcements import announce_listing

                        announce_listing(report.listing)
                elif act == "delete":
                    if report.comment_id:
                        delete_comment(report.comment)
                    elif report.post_id:
                        report.post.delete()
                    elif report.listing_id and report.listing:
                        # Orders and reviews point at a listing, so a reported
                        # listing is taken off the shelf rather than destroyed.
                        report.listing.reject(
                            note or "It broke the marketplace guidelines."
                        )
        record(
            request.user,
            "resolve forum report",
            target_type="forum report",
            target_id=report.pk,
            target_name=report.reason,
            note=f"{report.status} / {report.resolution}" + (f" / {act}" if act else ""),
        )
        # Hiding or removing content is a decision about the author's words, not
        # only a reply to the reporter. Tell them what happened and how to
        # reach staff if they disagree.
        notify_content_author(target=affected, act=act, note=note, by=request.user)
        # A warning is a message to the author, not a line on the report. Without
        # this the moderator's note stayed in the queue and the member was never
        # told anything happened.
        if act == "warn":
            warning = report.note or "Please follow the community guidelines."
            if report.comment_id:
                target = report.comment.author
                text = f"A moderator warned you about your forum comment: {warning}"
                link_kind, link_id = "post", report.comment.post_id
            elif report.post_id:
                target = report.post.author
                text = f"A moderator warned you about your forum post: {warning}"
                link_kind, link_id = "post", report.post_id
            elif report.order_id:
                # An order report names no member: the reported party is the
                # other side of that order. Warning the reporter would be the
                # opposite of what the moderator decided.
                order = report.order
                target = (
                    order.seller
                    if report.reporter_id == order.buyer_id
                    else order.buyer
                )
                text = (
                    f"A moderator warned you about order {order.reference}: "
                    f"{warning}"
                )
                link_kind, link_id = "", ""
            else:
                target = report.reported_user
                text = f"A moderator sent you a warning: {warning}"
                link_kind, link_id = "", ""
            if target is not None and target.pk != request.user.pk:
                notify(
                    target,
                    text,
                    kind="report",
                    link_kind=link_kind,
                    link_id=link_id,
                    actor=request.user,
                )
        if report.reporter_id != request.user.id:
            if report.resolution == ForumReport.Resolution.ACTIONED:
                outcome = "Staff reviewed your report and took action."
            elif report.resolution == ForumReport.Resolution.DISMISSED:
                outcome = "Staff reviewed your report and did not find a problem."
            else:
                outcome = "Staff reviewed your report. Thank you."
            notify(report.reporter, outcome, kind="report", actor=request.user)
        return Response(ForumReportSerializer(report, context=self.get_serializer_context()).data)
