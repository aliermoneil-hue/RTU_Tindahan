"""Staff-facing account management: the Users and audit screen.

    GET  /api/v1/admin/users/                staff only; ?q= ?role= ?status=
    GET  /api/v1/admin/users/<id>/           staff only
    POST /api/v1/admin/users/<id>/status/    administrators only
    POST /api/v1/admin/users/<id>/role/      administrators only
    GET  /api/v1/admin/backup/               administrators only; SQLite copy
    GET  /api/v1/admin/backup/json/          administrators only; content as JSON
    POST /api/v1/admin/backup/import/        administrators only; confirm "IMPORT"
    POST /api/v1/admin/backup/reset/         administrators only; confirm "RESET"

The list shows verified accounts only (students, faculty, personnel,
moderators, administrators). A sign-up that has not completed its emailed
code is a PendingRegistration, not a User row, so an unverified or fake
account can no longer appear here at all.

Suspending or banning deletes the account's token, so the session ends now
rather than at the next request, and their listings stop appearing in the
catalogue (the catalogue filters inactive sellers). Restoring access notifies
the member. Every write lands in the audit log.
"""

import os
import sqlite3
import tempfile

from django.db import connection, transaction
from django.db.models import Count, Q
from django.http import HttpResponse
from django.utils import timezone
from rest_framework import serializers, status, viewsets
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.authtoken.models import Token
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.audit.services import record
from apps.notifications.services import notify

from .models import User
from .permissions import IsAdministrator, IsModerator

STAFF_ROLES = {User.Role.OFFICE_STAFF, User.Role.MODERATOR, User.Role.ADMINISTRATOR}


class AdminUserSerializer(serializers.ModelSerializer):
    college_name = serializers.CharField(source="college.name", read_only=True, default=None)
    college_code = serializers.CharField(source="college.code", read_only=True, default=None)
    status_changed_by_name = serializers.SerializerMethodField()
    is_verified = serializers.BooleanField(read_only=True)
    listing_count = serializers.IntegerField(read_only=True)
    order_count = serializers.IntegerField(read_only=True)
    forum_post_count = serializers.IntegerField(read_only=True)

    class Meta:
        model = User
        fields = (
            "id",
            "email",
            "display_name",
            "role",
            "member_type",
            "college_name",
            "college_code",
            "year_level",
            "status",
            "suspended_until",
            "status_note",
            "status_changed_at",
            "status_changed_by_name",
            "is_verified",
            "verified_at",
            "date_joined",
            "listing_count",
            "order_count",
            "forum_post_count",
        )
        read_only_fields = fields

    def get_status_changed_by_name(self, obj):
        if not obj.status_changed_by_id:
            return None
        name = (obj.status_changed_by.display_name or obj.status_changed_by.email or "").strip()
        return name.split(" ")[0] if name else "Staff"


class AdminStatusSerializer(serializers.Serializer):
    status = serializers.ChoiceField(choices=User.Status.choices)
    note = serializers.CharField(max_length=200, required=False, allow_blank=True)
    duration = serializers.ChoiceField(
        choices=[
            ("24h", "24 hours"),
            ("3d", "3 days"),
            ("7d", "7 days"),
            ("14d", "14 days"),
            ("30d", "30 days"),
            ("indefinite", "Until manually lifted"),
        ],
        required=False,
        allow_blank=True,
        default="7d",
    )


class AdminRoleSerializer(serializers.Serializer):
    role = serializers.ChoiceField(choices=User.Role.choices)


class AdminUserViewSet(viewsets.ReadOnlyModelViewSet):
    serializer_class = AdminUserSerializer
    permission_classes = [IsModerator]

    def get_permissions(self):
        # The actions are routed by hand in accounts/urls.py, which does not
        # carry the decorator's permission_classes; decide here instead.
        if self.action in {"status", "role"}:
            return [IsAdministrator()]
        return [IsModerator()]

    def get_queryset(self):
        # Verified accounts only: an unverified sign-up is a PendingRegistration
        # (no User row since the deferred-creation flow), and a stray unverified
        # Visitor row from the earlier flow must not surface here either.
        queryset = (
            User.objects.filter(verified_at__isnull=False)
            .select_related("college", "status_changed_by")
            .annotate(
                listing_count=Count("listings", distinct=True),
                order_count=Count("orders_placed", distinct=True),
                forum_post_count=Count("forum_posts", distinct=True),
            )
        )
        params = self.request.query_params
        if params.get("q"):
            term = params["q"]
            queryset = queryset.filter(
                Q(email__icontains=term) | Q(display_name__icontains=term)
            )
        if params.get("role"):
            queryset = queryset.filter(role=params["role"])
        if params.get("status"):
            queryset = queryset.filter(status=params["status"])
        return queryset.order_by("-date_joined")

    @action(detail=True, methods=["post"], permission_classes=[IsAdministrator])
    def status(self, request, pk=None):
        target = self.get_object()
        payload = AdminStatusSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        new_status = payload.validated_data["status"]
        note = (payload.validated_data.get("note") or "").strip()
        duration = payload.validated_data.get("duration") or "7d"

        if target.pk == request.user.pk:
            return Response(
                {"detail": ["You cannot change your own account status."]},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if target.role in STAFF_ROLES:
            return Response(
                {"detail": ["Staff accounts cannot be suspended or banned here."]},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if new_status != User.Status.ACTIVE and len(note) < 5:
            return Response(
                {"detail": ["Write a short reason (at least 5 characters)."]},
                status=status.HTTP_400_BAD_REQUEST,
            )

        previous = target.status
        target.status = new_status
        target.status_note = note
        target.status_changed_at = timezone.now()
        target.status_changed_by = request.user
        # Compute the suspension expiry from the chosen duration.
        if new_status == User.Status.SUSPENDED and duration != "indefinite":
            delta_map = {
                "24h": timezone.timedelta(hours=24),
                "3d": timezone.timedelta(days=3),
                "7d": timezone.timedelta(days=7),
                "14d": timezone.timedelta(days=14),
                "30d": timezone.timedelta(days=30),
            }
            target.suspended_until = timezone.now() + delta_map[duration]
        elif new_status == User.Status.ACTIVE:
            # Restoring access clears any expiry.
            target.suspended_until = None
        # A ban is always indefinite: no expiry.
        target.is_active = new_status == User.Status.ACTIVE
        with transaction.atomic():
            target.save(
                update_fields=[
                    "status",
                    "suspended_until",
                    "status_note",
                    "status_changed_at",
                    "status_changed_by",
                    "is_active",
                ]
            )
            if new_status != User.Status.ACTIVE:
                from .services import deactivate_user_marketplace_activity

                deactivate_user_marketplace_activity(target)

        if new_status in {User.Status.SUSPENDED, User.Status.BANNED}:
            # End the session now, not at the next request.
            Token.objects.filter(user=target).delete()
        else:
            notify(
                target,
                "Your account access was restored. Welcome back.",
                kind="system",
                actor=request.user,
            )

        action_name = {
            User.Status.ACTIVE: "restore user",
            User.Status.SUSPENDED: "suspend user",
            User.Status.BANNED: "ban user",
        }[new_status]
        record(
            request.user,
            action_name,
            target_type="user",
            target_id=target.email,
            target_name=target.display_name,
            note=note or f"was {previous}",
        )
        return Response(
            AdminUserSerializer(
                self.get_queryset().get(pk=target.pk), context=self.get_serializer_context()
            ).data
        )

    @action(detail=True, methods=["post"], permission_classes=[IsAdministrator])
    def role(self, request, pk=None):
        target = self.get_object()
        payload = AdminRoleSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        new_role = payload.validated_data["role"]

        if target.pk == request.user.pk:
            return Response(
                {"detail": ["You cannot change your own role."]},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if (
            target.role == User.Role.ADMINISTRATOR
            and new_role != User.Role.ADMINISTRATOR
            and User.objects.filter(role=User.Role.ADMINISTRATOR).count() <= 1
        ):
            return Response(
                {"detail": ["At least one administrator must remain."]},
                status=status.HTTP_400_BAD_REQUEST,
            )

        previous = target.role
        target.role = new_role
        target.save(update_fields=["role"])
        record(
            request.user,
            "change role",
            target_type="user",
            target_id=target.email,
            target_name=target.display_name,
            note=f"{previous} -> {new_role}",
        )
        return Response(
            AdminUserSerializer(
                self.get_queryset().get(pk=target.pk), context=self.get_serializer_context()
            ).data
        )


class DatabaseBackupView(APIView):
    """GET /api/v1/admin/backup/ — a consistent copy of the live database.

    The site runs on SQLite, and the only honest backup of a SQLite database is
    the copy sqlite3 makes itself: the backup API takes a consistent snapshot
    while the site is serving, where a plain file copy can catch a half-written
    transaction. The file is streamed, never stored on disk, and only an
    administrator may ask for it because it contains every account row and its
    password hash.

    Restore is deliberately not an endpoint. Replacing a live database from
    inside the running process is how a demo loses its data; the host procedure
    is stop, swap the file, start, and it lives in docs/API-CATALOG-AND-STORE.md.
    """

    permission_classes = [IsAdministrator]

    def get(self, request):
        if connection.vendor != "sqlite":
            return Response(
                {
                    "detail": (
                        "Backups are implemented for the SQLite deployment. "
                        "On PostgreSQL, use pg_dump on the host."
                    )
                },
                status=status.HTTP_501_NOT_IMPLEMENTED,
            )

        source_path = str(connection.settings_dict["NAME"])
        stamp = timezone.localtime().strftime("%Y%m%d-%H%M%S")
        handle, temp_path = tempfile.mkstemp(suffix=".sqlite3")
        os.close(handle)
        try:
            # Copy through the connection Django is already using. Opening the
            # file path would copy an empty database when the deployment (or a
            # test) uses an in-memory SQLite database.
            connection.ensure_connection()
            target = sqlite3.connect(temp_path)
            try:
                connection.connection.backup(target)
            finally:
                target.close()
            with open(temp_path, "rb") as snapshot:
                payload = snapshot.read()
        finally:
            try:
                os.unlink(temp_path)
            except OSError:
                pass

        record(
            request.user,
            "backup_download",
            target_type="database",
            target_id="sqlite",
            target_name=os.path.basename(source_path),
            note=f"{len(payload)} bytes",
        )

        response = HttpResponse(payload, content_type="application/vnd.sqlite3")
        response["Content-Disposition"] = (
            f'attachment; filename="rtu-tindahan-{stamp}.sqlite3"'
        )
        response["X-Backup-Bytes"] = str(len(payload))
        return response


class JsonBackupView(APIView):
    """PX-06: download every content row as JSON.

    Content only. Accounts appear as references so a restored listing still has a
    seller, but no password hash is in this file; credentials travel in the
    SQLite backup from `GET /admin/backup/`.
    """

    permission_classes = [IsAdministrator]

    def get(self, request):
        from .json_backup import as_download, export_payload

        payload = export_payload()
        total = sum(payload["counts"].values())
        record(
            request.user,
            "download json backup",
            target_type="system",
            target_id="json-backup",
            note=f"{total} rows across {len(payload['counts'])} tables",
        )
        response = HttpResponse(as_download(payload), content_type="application/json")
        stamp = timezone.localtime().strftime("%Y%m%d-%H%M%S")
        response["Content-Disposition"] = (
            f'attachment; filename="tindahan-backup-{stamp}.json"'
        )
        return response


class JsonRestoreView(APIView):
    """PX-06: import a JSON backup.

    It writes the rows in the file over the rows with the same key and deletes
    nothing, so a partial or mistaken import cannot remove today's work. The
    confirmation word is not ceremony: this endpoint can overwrite a live demo.
    """

    permission_classes = [IsAdministrator]
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def post(self, request):
        from .json_backup import ImportRefused, import_payload, parse_payload

        if (request.data.get("confirm") or "").strip().upper() != "IMPORT":
            return Response(
                {
                    "detail": 'Type IMPORT to confirm. This writes over rows that share a key.'
                },
                status=status.HTTP_400_BAD_REQUEST,
            )
        upload = request.FILES.get("file")
        if upload is None:
            return Response(
                {"detail": "Attach the .json file produced by Download JSON backup."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if upload.size > 40 * 1024 * 1024:
            return Response(
                {"detail": "That file is larger than 40 MB, which is not a backup of this site."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        try:
            data = parse_payload(upload.read())
            written = import_payload(data)
        except ImportRefused as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        total = sum(written.values())
        record(
            request.user,
            "import json backup",
            target_type="system",
            target_id="json-backup",
            note=f"{total} rows written from a {data['version']} file",
        )
        return Response({"written": written, "total": total})


class JsonResetView(APIView):
    """PX-06: clear what members made, keep the seeded source, and say what went."""

    permission_classes = [IsAdministrator]

    def post(self, request):
        from .json_backup import reset_content

        if (request.data.get("confirm") or "").strip().upper() != "RESET":
            return Response(
                {
                    "detail": (
                        "Type RESET to confirm. Every listing, order, thread, review, "
                        "report and ticket that members created will be cleared."
                    )
                },
                status=status.HTTP_400_BAD_REQUEST,
            )
        cleared = reset_content()
        total = sum(cleared.values())
        record(
            request.user,
            "reset content",
            target_type="system",
            target_id="reset",
            note=f"{total} rows cleared; accounts, categories and the official store kept",
        )
        return Response(
            {
                "cleared": cleared,
                "total": total,
                "kept": [
                    "accounts and their credentials",
                    "marketplace categories",
                    "screening rules",
                    "store settings",
                    "the official store catalogue",
                    "the audit log",
                ],
            }
        )
