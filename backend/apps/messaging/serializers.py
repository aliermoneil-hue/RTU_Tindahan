from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework import serializers

from apps.accounts.models import User
from apps.catalog.models import Listing
from apps.store.models import OfficialTicket

from .models import Conversation, ConversationReport, Message


def details(exc: DjangoValidationError) -> dict:
    if hasattr(exc, "message_dict"):
        return exc.message_dict
    return {"detail": exc.messages}


def active_support_account():
    for role in (User.Role.ADMINISTRATOR, User.Role.OFFICE_STAFF):
        account = (
            User.objects.filter(
                role=role,
                is_active=True,
                status=User.Status.ACTIVE,
            )
            .order_by("pk")
            .first()
        )
        if account is not None:
            return account
    return (
        User.objects.filter(
            is_active=True,
            status=User.Status.ACTIVE,
        )
        .filter(Q(is_staff=True) | Q(role="admin"))
        .order_by("pk")
        .first()
    )


class MessageSerializer(serializers.ModelSerializer):
    sender_email = serializers.CharField(source="sender.email", read_only=True, default=None)
    sender_name = serializers.CharField(
        source="sender.display_name", read_only=True, default=None
    )
    # A member may not report what RTU staff or an administrator wrote. The
    # client hides the action; this tells it who wrote the message so it can.
    sender_role = serializers.CharField(source="sender.role", read_only=True, default=None)

    class Meta:
        model = Message
        fields = (
            "id",
            "sender",
            "sender_email",
            "sender_name",
            "sender_role",
            "body",
            "created_at",
            "read_at",
        )
        read_only_fields = fields


class ConversationSerializer(serializers.ModelSerializer):
    buyer_name = serializers.CharField(source="buyer.display_name", read_only=True)
    buyer_email = serializers.CharField(source="buyer.email", read_only=True)
    buyer_role = serializers.CharField(source="buyer.role", read_only=True)
    seller_name = serializers.CharField(source="seller.display_name", read_only=True)
    seller_email = serializers.CharField(source="seller.email", read_only=True)
    seller_role = serializers.CharField(source="seller.role", read_only=True)
    listing_title = serializers.CharField(
        source="listing.title", read_only=True, allow_null=True, default=None
    )
    listing_slug = serializers.CharField(
        source="listing.slug", read_only=True, allow_null=True, default=None
    )
    ticket_reference = serializers.CharField(
        source="official_ticket.reference",
        read_only=True,
        allow_null=True,
        default=None,
    )
    ticket_item_context = serializers.SerializerMethodField()
    messages = MessageSerializer(many=True, read_only=True)
    unread = serializers.SerializerMethodField()

    class Meta:
        model = Conversation
        fields = (
            "id",
            "buyer",
            "buyer_name",
            "buyer_email",
            "buyer_role",
            "seller",
            "seller_name",
            "seller_email",
            "seller_role",
            "listing",
            "listing_title",
            "listing_slug",
            "ticket_reference",
            "ticket_item_context",
            "messages",
            "unread",
            "created_at",
            "updated_at",
        )
        read_only_fields = fields

    def get_unread(self, obj):
        request = self.context.get("request")
        if not request or not request.user.is_authenticated:
            return 0
        return obj.unread_for(request.user)

    def get_ticket_item_context(self, obj):
        if not obj.official_ticket_id:
            return None
        items = obj.official_ticket.items.all()
        return ", ".join(
            f"{item.listing.title}"
            + (f" ({item.variant.name})" if item.variant_id else "")
            for item in items
        )


class ConversationOpenSerializer(serializers.Serializer):
    """The caller names the other party; the buyer/seller roles come from that."""

    seller_email = serializers.EmailField(
        required=False, allow_null=True, allow_blank=True, default=""
    )
    buyer_email = serializers.EmailField(
        required=False, allow_null=True, allow_blank=True, default=""
    )
    ticket_reference = serializers.CharField(
        required=False, allow_null=True, allow_blank=True, max_length=20, default=""
    )
    support_admin = serializers.BooleanField(required=False, default=False)
    listing = serializers.SlugRelatedField(
        slug_field="slug",
        queryset=Listing.objects.all(),
        required=False,
        allow_null=True,
    )

    def validate(self, attrs):
        request = self.context["request"]
        me = request.user
        seller_email = (attrs.get("seller_email") or "").strip().lower()
        buyer_email = (attrs.get("buyer_email") or "").strip().lower()
        ticket_reference = (attrs.get("ticket_reference") or "").strip()
        support_admin = attrs.get("support_admin", False)
        named_parties = sum(
            bool(value)
            for value in (
                seller_email,
                buyer_email,
                ticket_reference,
                support_admin,
            )
        )

        if named_parties != 1:
            raise serializers.ValidationError(
                {
                    "detail": (
                        "Name exactly one other person with seller_email, buyer_email, "
                        "ticket_reference, or support_admin."
                    )
                }
            )

        if support_admin:
            seller = active_support_account()
            if seller is None:
                raise serializers.ValidationError(
                    {"support_admin": "The RTU support account is unavailable."}
                )
            buyer = me
        elif ticket_reference:
            ticket = (
                OfficialTicket.objects.filter(reference=ticket_reference, buyer=me)
                .prefetch_related("items__listing", "items__variant")
                .first()
            )
            if ticket is None:
                raise serializers.ValidationError(
                    {"ticket_reference": "No ticket with that reference belongs to you."}
                )
            seller = active_support_account()
            if seller is None:
                raise serializers.ValidationError(
                    {"ticket_reference": "The Official Store account is unavailable."}
                )
            attrs["official_ticket"] = ticket
            buyer = me
            attrs["buyer"] = me
            attrs["seller"] = seller
        elif seller_email:
            seller = User.objects.filter(email__iexact=seller_email).first()
            if seller is None:
                raise serializers.ValidationError({"seller_email": "No member uses that email."})
            buyer = me
        else:
            buyer = User.objects.filter(email__iexact=buyer_email).first()
            if buyer is None:
                raise serializers.ValidationError({"buyer_email": "No member uses that email."})
            seller = me

        if buyer.pk == seller.pk:
            raise serializers.ValidationError({"detail": "You cannot message yourself."})

        attrs["buyer"] = buyer
        attrs["seller"] = seller
        return attrs

    def create(self, validated_data):
        ticket = validated_data.get("official_ticket")
        ticket_item = (
            ticket.items.select_related("listing").first() if ticket is not None else None
        )
        listing = (
            ticket_item.listing
            if ticket_item is not None
            else validated_data.get("listing")
        )
        with transaction.atomic():
            buyer = validated_data["buyer"]
            seller = validated_data["seller"]
            conversation = (
                Conversation.objects.filter(buyer=buyer, seller=seller)
                .order_by("-updated_at", "-pk")
                .first()
            )
            created = conversation is None
            if created:
                try:
                    with transaction.atomic():
                        conversation = Conversation.objects.create(
                            buyer=buyer,
                            seller=seller,
                            listing=listing,
                            official_ticket=ticket,
                        )
                except IntegrityError:
                    conversation = (
                        Conversation.objects.filter(buyer=buyer, seller=seller)
                        .order_by("-updated_at", "-pk")
                        .first()
                    )
                    if conversation is None:
                        raise
                    created = False
            if not created:
                # A later thread about a different item keeps the newer context.
                update_fields = []
                if listing is not None and conversation.listing_id != listing.pk:
                    conversation.listing = listing
                    update_fields.append("listing")
                if ticket is not None and conversation.official_ticket_id != ticket.pk:
                    conversation.official_ticket = ticket
                    update_fields.append("official_ticket")
                if update_fields:
                    conversation.save(update_fields=[*update_fields, "updated_at"])
        return conversation


class MessageCreateSerializer(serializers.Serializer):
    body = serializers.CharField(max_length=2000, trim_whitespace=True)

    def validate_body(self, value):
        if not value.strip():
            raise serializers.ValidationError("Write a message first.")
        return value


class MarkReadSerializer(serializers.Serializer):
    pass


def touch(conversation):
    conversation.updated_at = timezone.now()
    conversation.save(update_fields=["updated_at"])
    return conversation


class ConversationReportSerializer(serializers.ModelSerializer):
    """The queue row — and, deliberately, no conversation contents.

    `reported_messages` is the only window onto the thread: the message the
    report is about, copied when it was filed (MS-05). A moderator reading this
    cannot see a single other message of a private exchange.
    """

    reporter_name = serializers.SerializerMethodField()
    reported_user_name = serializers.SerializerMethodField()
    reason_display = serializers.CharField(source="get_reason_display", read_only=True)
    status_display = serializers.CharField(source="get_status_display", read_only=True)
    handled_by_name = serializers.SerializerMethodField()
    is_mine = serializers.SerializerMethodField()
    is_thread_report = serializers.BooleanField(read_only=True)
    reported_messages = serializers.SerializerMethodField()

    class Meta:
        model = ConversationReport
        fields = (
            "id",
            "reason",
            "reason_display",
            "details",
            "status",
            "status_display",
            "resolution",
            "action",
            "note",
            "reporter_name",
            "reported_user_name",
            "handled_by_name",
            "handled_at",
            "is_mine",
            "is_thread_report",
            "reported_messages",
            "created_at",
        )
        read_only_fields = fields

    def get_reporter_name(self, obj):
        # RM-07: the reporter is named to staff only, and never to the reported
        # person — who, in this serializer, is the one who cannot see the row.
        return obj.reporter.display_name if obj.reporter_id else ""

    def get_reported_user_name(self, obj):
        return obj.reported_user.display_name if obj.reported_user_id else ""

    def get_handled_by_name(self, obj):
        return obj.handled_by.display_name if obj.handled_by_id else ""

    def get_is_mine(self, obj):
        request = self.context.get("request")
        user = getattr(request, "user", None)
        return bool(user and user.is_authenticated and user.pk == obj.reporter_id)

    def get_reported_messages(self, obj):
        from .services import reported_messages

        return reported_messages(obj)


class ConversationReportCreateSerializer(serializers.Serializer):
    reason = serializers.ChoiceField(choices=ConversationReport.Reason.choices)
    details = serializers.CharField(required=False, allow_blank=True, max_length=600)
    message = serializers.IntegerField(required=False, allow_null=True)


class ConversationReportResolveSerializer(serializers.Serializer):
    action = serializers.ChoiceField(choices=ConversationReport.Action.choices)
    note = serializers.CharField(required=False, allow_blank=True, max_length=600)
