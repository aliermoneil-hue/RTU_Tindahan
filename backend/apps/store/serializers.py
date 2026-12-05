"""Serializers for the Official Store.

Everything here delegates the actual stock work to `apps/store/services.py`.
The serializers only translate JSON into model objects and turn Django's
`ValidationError` (which the services raise) into DRF's 400 responses.
"""

from django.core.exceptions import ValidationError as DjangoValidationError
from django.utils import timezone
from rest_framework import serializers

from apps.accounts.models import User
from apps.catalog.models import Listing, ListingVariant

from .models import (
    EmailOutbox,
    DailyCount,
    OfficialTicket,
    StockMovement,
    StoreSetting,
    TicketItem,
    TicketStatusHistory,
)
from .services import place_official_order


def details(exc: DjangoValidationError) -> dict:
    """Turn a Django ValidationError into something DRF can return as 400."""
    if hasattr(exc, "message_dict"):
        return exc.message_dict
    return {"detail": exc.messages}


# ---------------------------------------------------------------------------
# Read serializers
# ---------------------------------------------------------------------------


class TicketItemSerializer(serializers.ModelSerializer):
    listing_title = serializers.CharField(source="listing.title", read_only=True)
    product_id = serializers.IntegerField(source="listing_id", read_only=True)
    category_name = serializers.CharField(
        source="listing.category.name", read_only=True
    )
    listing_type = serializers.CharField(
        source="listing.get_listing_type_display", read_only=True
    )
    variant_name = serializers.CharField(
        source="variant.name", read_only=True, default=None
    )
    sku = serializers.CharField(source="variant.sku", read_only=True, default=None)
    line_total = serializers.DecimalField(
        max_digits=12, decimal_places=2, read_only=True
    )

    class Meta:
        model = TicketItem
        fields = (
            "id",
            "listing",
            "product_id",
            "listing_title",
            "category_name",
            "listing_type",
            "variant",
            "variant_name",
            "sku",
            "quantity",
            "unit_price",
            "line_total",
        )
        read_only_fields = fields


class TicketStatusHistorySerializer(serializers.ModelSerializer):
    changed_by_email = serializers.CharField(
        source="changed_by.email", read_only=True, default=None
    )

    class Meta:
        model = TicketStatusHistory
        fields = (
            "id",
            "from_status",
            "to_status",
            "changed_by_email",
            "note",
            "created_at",
        )
        read_only_fields = fields


class OfficialTicketSerializer(serializers.ModelSerializer):
    buyer_name = serializers.CharField(source="buyer.display_name", read_only=True)
    buyer_email = serializers.CharField(source="buyer.email", read_only=True)
    status_display = serializers.CharField(source="get_status_display", read_only=True)
    items = TicketItemSerializer(many=True, read_only=True)
    status_history = TicketStatusHistorySerializer(many=True, read_only=True)
    total_amount = serializers.DecimalField(
        max_digits=12, decimal_places=2, read_only=True
    )
    is_open = serializers.BooleanField(read_only=True)

    class Meta:
        model = OfficialTicket
        fields = (
            "id",
            "reference",
            "buyer",
            "buyer_name",
            "buyer_email",
            "status",
            "status_display",
            "pickup_date",
            "time_window",
            # OS-12: assigned when the office confirms.
            "queue_number",
            "claim_notes",
            "cancelled_reason",
            "items",
            "total_amount",
            "is_open",
            "status_history",
            "created_at",
            "updated_at",
        )
        read_only_fields = fields


class WalkInSaleLineSerializer(serializers.Serializer):
    variant = serializers.PrimaryKeyRelatedField(
        queryset=ListingVariant.objects.all()
    )
    quantity = serializers.IntegerField(min_value=1)


class WalkInSaleSerializer(serializers.Serializer):
    """A face-to-face sale at the window: items sold, no student ticket.

    FF-02: `buyer` is optional and takes an RTU email or a student number. Given
    one, the ledger names the student and the per-student limit is checked; left
    empty, the sale is a genuine walk-in and belongs to nobody.
    """

    items = WalkInSaleLineSerializer(many=True)
    reason = serializers.CharField(
        required=False, allow_blank=True, default="", max_length=200
    )
    buyer = serializers.CharField(
        required=False, allow_blank=True, default="", max_length=120
    )

    def validate_items(self, value):
        if not value:
            raise serializers.ValidationError("Add at least one item to the sale.")
        return value


class StockMovementSerializer(serializers.ModelSerializer):
    item = serializers.CharField(source="variant.listing.title", read_only=True)
    # FF-02: who a walk-in sale belongs to, when the office named the student.
    buyer_email = serializers.CharField(source="buyer.email", read_only=True, default=None)
    buyer_name = serializers.CharField(
        source="buyer.display_name", read_only=True, default=None
    )
    variant_name = serializers.CharField(source="variant.name", read_only=True)
    ticket_reference = serializers.CharField(
        source="ticket.reference", read_only=True, default=None
    )
    created_by_email = serializers.CharField(
        source="created_by.email", read_only=True, default=None
    )

    class Meta:
        model = StockMovement
        fields = (
            "id",
            "variant",
            "item",
            "variant_name",
            "ticket_reference",
            "buyer_email",
            "buyer_name",
            "kind",
            "quantity",
            "reason",
            "on_hand_after",
            "available_after",
            "created_by_email",
            "created_at",
        )
        read_only_fields = fields


class DailyCountSerializer(serializers.ModelSerializer):
    item = serializers.CharField(source="variant.listing.title", read_only=True)
    variant_name = serializers.CharField(source="variant.name", read_only=True)
    counted_by_email = serializers.CharField(
        source="counted_by.email", read_only=True, default=None
    )

    class Meta:
        model = DailyCount
        fields = (
            "id",
            "variant",
            "item",
            "variant_name",
            "counted_on",
            "expected_on_hand",
            "counted_quantity",
            "difference",
            "reason",
            "counted_by_email",
            "created_at",
        )
        read_only_fields = fields


class StoreSettingSerializer(serializers.ModelSerializer):
    # OS-13: the BAU Office pickup window, exposed as 'HH:MM' times plus a
    # ready-made '8:00 AM to 5:00 PM' label for checkout surfaces.
    pickup_window = serializers.CharField(read_only=True)

    class Meta:
        model = StoreSetting
        fields = (
            "low_stock_threshold",
            "max_quantity_per_ticket",
            "max_quantity_per_student",
            "ordering_window_enabled",
            "ordering_window_start",
            "ordering_window_end",
            "open_time",
            "close_time",
            "pickup_window",
            "allow_cancel_from",
            # EM-04: where a low stock message goes.
            "low_stock_emails",
            # OS-12: the store's own rules.
            "allowed_transitions",
            "reason_required",
            "queue_prefix",
            "queue_number_width",
            "claim_note",
            "updated_at",
        )
        read_only_fields = ("updated_at",)

    def validate_allowed_transitions(self, value):
        """OS-12: an edited graph may only name statuses that exist."""
        if value in (None, ""):
            return {}
        if not isinstance(value, dict):
            raise serializers.ValidationError("Send an object of status -> list of statuses.")
        valid = set(OfficialTicket.Status.values)
        cleaned = {}
        for status, targets in value.items():
            if status not in valid:
                raise serializers.ValidationError(f"{status!r} is not a store status.")
            if not isinstance(targets, list):
                raise serializers.ValidationError(f"{status}: send a list of statuses.")
            for target in targets:
                if target not in valid:
                    raise serializers.ValidationError(f"{target!r} is not a store status.")
            cleaned[status] = list(dict.fromkeys(targets))
        return cleaned

    def validate_reason_required(self, value):
        if value in (None, ""):
            return []
        if not isinstance(value, list):
            raise serializers.ValidationError("Send a list of statuses.")
        valid = set(OfficialTicket.Status.values)
        for status in value:
            if status not in valid:
                raise serializers.ValidationError(f"{status!r} is not a store status.")
        return list(dict.fromkeys(value))

    def validate_queue_number_width(self, value):
        if value is not None and not 1 <= int(value) <= 6:
            raise serializers.ValidationError("Use between 1 and 6 digits.")
        return value

    def validate_queue_prefix(self, value):
        text = (value or "").strip()
        if len(text) > 6:
            raise serializers.ValidationError("Keep the prefix to six characters or fewer.")
        return text

    def validate_low_stock_emails(self, value):
        if value in (None, ""):
            return []
        if not isinstance(value, list):
            raise serializers.ValidationError("Send a list of email addresses.")
        cleaned = []
        for address in value:
            text = str(address).strip()
            if text and "@" not in text:
                raise serializers.ValidationError(f"{text!r} is not an email address.")
            if text:
                cleaned.append(text)
        return cleaned


# ---------------------------------------------------------------------------
# Write serializers
# ---------------------------------------------------------------------------


class TicketLineSerializer(serializers.Serializer):
    listing = serializers.PrimaryKeyRelatedField(queryset=Listing.objects.all())
    variant = serializers.PrimaryKeyRelatedField(
        queryset=ListingVariant.objects.all(),
        required=False,
        allow_null=True,
        default=None,
    )
    quantity = serializers.IntegerField(min_value=1)


class OfficialTicketCreateSerializer(serializers.Serializer):
    """A student's request. Stock, limits, and windows are checked in services.

    Office Staff may name another buyer (``buyer_email``) to record a walk-in
    face-to-face request: the student is standing at the window and may not be
    signed in on the office machine. Everyone else always orders for themselves,
    whatever the payload says.
    """

    items = TicketLineSerializer(many=True)
    pickup_date = serializers.DateField(required=False, allow_null=True)
    claim_notes = serializers.CharField(
        required=False, allow_blank=True, default="", max_length=1000
    )
    buyer_email = serializers.EmailField(required=False, allow_blank=True, default="")

    def validate_items(self, value):
        if not value:
            raise serializers.ValidationError("Add at least one item.")
        return value

    def validate(self, attrs):
        request = self.context["request"]
        wanted = (attrs.get("buyer_email") or "").strip().lower()
        if not wanted:
            attrs["buyer"] = request.user
            return attrs

        if not getattr(request.user, "is_office_staff", False):
            raise serializers.ValidationError(
                {"buyer_email": "Only office staff can order for another student."}
            )
        buyer = User.objects.filter(email__iexact=wanted).first()
        if buyer is None:
            raise serializers.ValidationError(
                {"buyer_email": "No RTU Tindahan member uses that email."}
            )
        attrs["buyer"] = buyer
        return attrs

    def create(self, validated_data):
        request = self.context["request"]
        try:
            return place_official_order(
                buyer=validated_data["buyer"],
                items=validated_data["items"],
                pickup_date=validated_data.get("pickup_date"),
                claim_notes=validated_data.get("claim_notes", ""),
                created_by=request.user,
            )
        except DjangoValidationError as exc:
            raise serializers.ValidationError(details(exc))


class TicketTransitionSerializer(serializers.Serializer):
    status = serializers.ChoiceField(choices=OfficialTicket.Status.choices)
    note = serializers.CharField(required=False, allow_blank=True, default="")


class TicketRescheduleSerializer(serializers.ModelSerializer):
    """Staff moves when the buyer should claim (PATCH a ticket's pickup date).

    The Official RTU Store request is the ticket itself — there is no separate
    Order row behind a TXN reference — so a reschedule is a field write here,
    not an order-level meetup edit. Only still-open tickets move; the counter
    window and the location are store settings, not per-ticket choices.
    """

    class Meta:
        model = OfficialTicket
        fields = ("pickup_date",)

    def validate_pickup_date(self, value):
        if value is not None and value < timezone.localdate():
            raise serializers.ValidationError("A pickup date cannot be in the past.")
        return value

    def validate(self, attrs):
        ticket = self.instance
        if ticket is not None and not ticket.is_open:
            raise serializers.ValidationError(
                {"status": "This request is closed and cannot be rescheduled."}
            )
        return attrs


class StockInSerializer(serializers.Serializer):
    variant = serializers.PrimaryKeyRelatedField(
        queryset=ListingVariant.objects.all()
    )
    quantity = serializers.IntegerField(min_value=1)
    reason = serializers.CharField(
        required=False, allow_blank=True, default="New stock received", max_length=500
    )


class DailyCountCreateSerializer(serializers.Serializer):
    variant = serializers.PrimaryKeyRelatedField(
        queryset=ListingVariant.objects.all()
    )
    counted_quantity = serializers.IntegerField(min_value=0)
    reason = serializers.CharField(
        required=False, allow_blank=True, default="", max_length=500
    )
    counted_on = serializers.DateField(required=False)


class EmailOutboxSerializer(serializers.ModelSerializer):
    """EM-06: one prepared message, as the staff panel reads it.

    Nothing here has been sent — the outbox is a record of what *would* go out,
    which is the point of EM-05's locked sending switch.
    """

    ticket_reference = serializers.CharField(
        source="ticket.reference", read_only=True, default=None
    )
    kind_display = serializers.CharField(source="get_kind_display", read_only=True)
    state_display = serializers.CharField(source="get_state_display", read_only=True)

    class Meta:
        model = EmailOutbox
        fields = (
            "id",
            "kind",
            "kind_display",
            "event",
            "state",
            "state_display",
            "recipients",
            "subject",
            "body",
            "note",
            "ticket_reference",
            "sent_at",
            "created_at",
        )
        read_only_fields = fields
