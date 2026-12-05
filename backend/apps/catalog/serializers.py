"""Serializers for the catalogue: categories, listings, photos, variants.

Two rules hold everywhere in this file:

1. The browser never sets `is_official`, `status`, or any stock number. Those
   belong to Office Staff, the screening step, and the stock ledger.
2. Model validation lives in `Listing.clean()`, which Django REST Framework
   does not call, so the same rules are repeated in `ListingWriteSerializer`.
"""

from pathlib import Path
from decimal import Decimal, InvalidOperation
import json

from django.conf import settings
from django.core.exceptions import ValidationError as DjangoValidationError
from django.utils.text import slugify
from rest_framework import serializers

from .models import Category, Listing, ListingPhoto, ListingVariant, validate_image_size
from .photos import clean_photo

PHOTO_TYPES = {"jpg", "jpeg", "png", "webp"}


class VariantListField(serializers.Field):
    """The listing's sizes/types, sent as a JSON array.

    Multipart form posts cannot nest objects, so the client sends
    `variants=[{"name": "Small", "stock": 12}, ...]` as a string. Parsing and
    checking live here so `create()` and `update()` only see clean rows.
    """

    def to_internal_value(self, data):
        if isinstance(data, str):
            text = data.strip()
            if not text:
                return []
            try:
                data = json.loads(text)
            except ValueError:
                raise serializers.ValidationError(
                    "Send the variations as a JSON array."
                )
        if not isinstance(data, list):
            raise serializers.ValidationError(
                "Send the variations as a JSON array."
            )

        cleaned: list[dict] = []
        seen: set[str] = set()
        for row in data:
            if not isinstance(row, dict):
                raise serializers.ValidationError(
                    "Each variation needs a name and a stock count."
                )
            name = str(row.get("name") or "").strip()[:80]
            if not name:
                raise serializers.ValidationError("Each variation needs a name.")
            if name.lower() in seen:
                raise serializers.ValidationError(f"“{name}” appears twice.")
            seen.add(name.lower())

            raw_stock = row.get("stock", row.get("on_hand", 0))
            try:
                stock = int(raw_stock if raw_stock not in (None, "") else 0)
            except (TypeError, ValueError):
                raise serializers.ValidationError(
                    f"Check the stock number for “{name}”."
                )
            if stock < 0:
                raise serializers.ValidationError(
                    f"Stock cannot be negative for “{name}”."
                )

            raw_price = row.get("price")
            price = None
            if raw_price not in (None, ""):
                try:
                    price = Decimal(str(raw_price))
                except (InvalidOperation, TypeError, ValueError):
                    raise serializers.ValidationError(
                        f"Check the price for “{name}”."
                    )
                if price < 0:
                    raise serializers.ValidationError(
                        f"Price cannot be negative for “{name}”."
                    )
            cleaned.append({"name": name, "stock": stock, "price": price})
        return cleaned

    def to_representation(self, value):
        return [
            {"name": v.name, "stock": v.available, "price": v.price}
            for v in value
        ]


def sync_variants(listing: Listing, rows: list[dict]) -> None:
    """Make the listing's variant rows match `rows`.

    Stock is set on the variant, which is where the storefront reads it, and
    the listing's own quantity becomes the sum so every non-variant surface
    (cards, search, the old storefront count) still adds up. Removed variants
    that a ticket already points at are retired instead of deleted, because
    TicketItem protects them.
    """
    if rows is None:
        return
    existing = {v.name.lower(): v for v in listing.variants.all()}
    kept: set[int] = set()

    for index, row in enumerate(rows):
        variant = existing.get(row["name"].lower())
        if variant is None:
            variant = ListingVariant(listing=listing, name=row["name"])
        variant.name = row["name"]
        variant.price = row["price"]
        variant.on_hand = row["stock"]
        variant.available = row["stock"]
        variant.is_active = True
        variant.sort_order = index
        variant.save()
        kept.add(variant.pk)

    for variant in listing.variants.all():
        if variant.pk in kept:
            continue
        if variant.ticket_items.exists() or variant.daily_counts.exists():
            if variant.is_active:
                variant.is_active = False
                variant.save(update_fields=["is_active", "updated_at"])
        else:
            variant.delete()

    if rows:
        listing.quantity = sum(row["stock"] for row in rows) or 0
        listing.save(update_fields=["quantity"])

    # The view fetched the listing with `variants` prefetched; DRF would then
    # serialize the rows as they were before this call.
    if hasattr(listing, "_prefetched_objects_cache"):
        listing._prefetched_objects_cache = {}


class PhotoListField(serializers.ListField):
    """Uploaded photos, checked against the same rules as the model (SE-06)."""

    child = serializers.ImageField()

    def to_internal_value(self, data):
        images = super().to_internal_value(data)
        for image in images:
            if image.size > settings.MAX_UPLOAD_SIZE:
                raise serializers.ValidationError("Each photo must be 5 MB or smaller.")
            suffix = Path(image.name).suffix.lower().lstrip(".")
            if suffix not in PHOTO_TYPES:
                raise serializers.ValidationError(
                    "Photos must be JPG, PNG, or WebP."
                )
            try:
                # The guideline's 100 x 100 minimum lives on the model, so
                # admin uploads and API uploads cannot disagree.
                validate_image_size(image)
            except DjangoValidationError as exc:
                raise serializers.ValidationError(exc.messages) from exc
        return images


class CategorySerializer(serializers.ModelSerializer):
    listing_count = serializers.IntegerField(read_only=True)
    parent_name = serializers.CharField(source="parent.name", read_only=True, default=None)

    class Meta:
        model = Category
        fields = (
            "id",
            "name",
            "slug",
            "parent",
            "parent_name",
            "sort_order",
            "is_active",
            "listing_count",
        )
        read_only_fields = ("slug",)

    def validate_parent(self, parent):
        # A category cannot be its own parent, and two levels are enough for the
        # pickers this feeds. Anything deeper belongs in the name.
        if parent is not None and self.instance is not None and parent.pk == self.instance.pk:
            raise serializers.ValidationError("A category cannot sit inside itself.")
        if parent is not None and parent.parent_id is not None:
            raise serializers.ValidationError("Choose a top-level category as the parent.")
        return parent


class ListingPhotoSerializer(serializers.ModelSerializer):
    url = serializers.SerializerMethodField()

    class Meta:
        model = ListingPhoto
        fields = ("id", "url", "alt_text", "sort_order")

    def get_url(self, obj: ListingPhoto) -> str:
        # Relative on purpose: the browser then fetches photos from the same
        # origin it loaded the page from, so the host's /media proxy serves and
        # caches them (a week) instead of every photo opening a second
        # connection to the backend and skipping the cache.
        from apps.catalog.media import PUBLIC_STATUSES, may_see, signed_path

        relative = obj.image.url
        listing = obj.listing
        if listing.moderation_status in PUBLIC_STATUSES:
            return relative
        # Not public yet (or never will be): the URL carries an expiring
        # signature for viewers entitled to see it, and no signature for
        # everyone else — the media view answers them 404.
        request = self.context.get("request")
        user = getattr(request, "user", None) if request else None
        if user is not None and getattr(user, "is_authenticated", False) and may_see(listing, user):
            return f"{relative}?sig={signed_path(obj.image.name)}"
        return relative


class ListingVariantSerializer(serializers.ModelSerializer):
    reserved = serializers.IntegerField(read_only=True)
    unit_price = serializers.DecimalField(
        max_digits=10, decimal_places=2, read_only=True
    )

    class Meta:
        model = ListingVariant
        fields = (
            "id",
            "name",
            "attributes",
            "sku",
            "price",
            "unit_price",
            "on_hand",
            "available",
            "reserved",
            "low_stock_threshold",
            "is_active",
        )
        # Stock moves only through apps.store.services and its ledger.
        read_only_fields = ("on_hand", "available")


class ListingReadSerializer(serializers.ModelSerializer):
    seller_name = serializers.CharField(source="seller.display_name", read_only=True)
    # A student's RTU address *is* their student number (AV-04), so publishing it on
    # a listing publishes an identifier to anyone scraping the marketplace. Members
    # need it to build their order, review and favourite keys; a guest does not, and
    # gets null.
    seller_email = serializers.SerializerMethodField()
    category_name = serializers.CharField(source="category.name", read_only=True)
    category_slug = serializers.CharField(source="category.slug", read_only=True)
    photos = ListingPhotoSerializer(many=True, read_only=True)
    variants = ListingVariantSerializer(many=True, read_only=True)
    is_published = serializers.BooleanField(read_only=True)
    # The pre-split single value, now derived. Declared explicitly so DRF reads
    # the model property instead of looking for a database column.
    status = serializers.CharField(read_only=True)
    # AI-03: the moderator queue needs to know why a listing was flagged.
    # Everyone else gets null, so a seller never sees the scoring rules.
    screening = serializers.SerializerMethodField()
    # Annotated by the view; methods keep create/retrieve from erroring when the
    # instance did not come through that queryset.
    rating_avg = serializers.SerializerMethodField()
    rating_count = serializers.SerializerMethodField()
    seller_active_listings = serializers.SerializerMethodField()
    is_small_seller = serializers.SerializerMethodField()

    class Meta:
        model = Listing
        fields = (
            "id",
            "slug",
            "title",
            "description",
            "category",
            "category_name",
            "category_slug",
            "listing_type",
            "condition",
            "price",
            "quantity",
            "meetup_place",
            "is_official",
            # BD-01: keywords once read from the listing's photos by a vendor
            # vision call. Still public because the client searches the same
            # text the server does; empty until a local image reader exists.
            "search_tags",
            "moderation_status",
            "availability_status",
            "fulfillment",
            "status",
            "rejection_reason",
            "view_count",
            "sold_count",
            "published_at",
            "created_at",
            "seller_name",
            "seller_email",
            "photos",
            "variants",
            "is_published",
            "screening",
            "rating_avg",
            "rating_count",
            "seller_active_listings",
            "is_small_seller",
        )
        read_only_fields = fields

    def get_seller_email(self, obj: Listing):
        request = self.context.get("request")
        if request is None or not getattr(request.user, "is_authenticated", False):
            return None
        return obj.seller.email

    def get_screening(self, obj: Listing):
        """Latest screening verdict, for staff only (AI-03)."""
        request = self.context.get("request")
        user = getattr(request, "user", None)
        if not (user and user.is_authenticated and user.is_moderator):
            return None

        # A direct query, not the prefetched manager: a moderator's decision is
        # written moments before this serializer runs, and the prefetch would
        # still be showing the row as it was before the decision.
        from apps.screening.models import ScreeningResult

        latest = (
            ScreeningResult.objects.filter(listing=obj)
            .select_related("decided_by")
            .order_by("-created_at")
            .first()
        )
        if latest is None:
            return None
        return {
            "verdict": latest.verdict,
            "score": latest.score,
            "confidence": latest.confidence,
            "reasons": latest.reasons,
            "provider": latest.provider,
            "model": latest.model_name,
            # AI-08: what the model actually read, and what was taken out before
            # it did (AI-09), so a moderator can judge the verdict against the
            # evidence rather than against the original text.
            "screened_text": latest.screened_text,
            "redactions": latest.redactions,
            # How many pictures the model was shown. Zero with pictures present
            # means the picture gate was off, and the queue should not imply it looked.
            "images_checked": latest.images_checked,
            "decision": latest.decision,
            "decided_by": (
                latest.decided_by.display_name or latest.decided_by.email
                if latest.decided_by_id
                else None
            ),
            "at": latest.created_at,
        }

    def get_rating_avg(self, obj: Listing):
        value = getattr(obj, "rating_avg", None)
        return round(float(value), 2) if value is not None else None

    def get_rating_count(self, obj: Listing):
        return int(getattr(obj, "rating_count", 0) or 0)

    def get_seller_active_listings(self, obj: Listing):
        """How many approved, available listings the seller has right now."""
        value = getattr(obj, "seller_active_listings", None)
        return int(value) if value is not None else None

    def get_is_small_seller(self, obj: Listing):
        """True for a verified student whose live catalogue is at most the cap."""
        return bool(getattr(obj, "seller_is_small", 0))


class ListingWriteSerializer(serializers.ModelSerializer):
    """What a verified member may send when posting or editing an item (LS-01)."""

    upload_photos = PhotoListField(
        write_only=True, required=False, max_length=10, default=list
    )
    variants = VariantListField(required=False)

    class Meta:
        model = Listing
        fields = (
            "category",
            "title",
            "description",
            "listing_type",
            "condition",
            "price",
            "quantity",
            "meetup_place",
            "fulfillment",
            "upload_photos",
            "variants",
        )

    def validate(self, attrs):
        current = self.instance
        listing_type = attrs.get("listing_type", getattr(current, "listing_type", None))
        condition = attrs.get("condition", getattr(current, "condition", None))

        # A staff member who means to change an item often ends up creating a
        # second one: "Sell an Item" starts a blank draft, "Edit" does not. One
        # listing per title per seller catches that, and says what to do.
        if current is None:
            title = (attrs.get("title") or "").strip()
            seller = self.context["request"].user
            if title:
                # Compare slugs, not raw titles: “Women’s” and "Women's" are
                # the same listing to a buyer, and produce the same slug.
                twin = (
                    Listing.objects.filter(
                        seller=seller, slug=slugify(title)
                    )
                    .exclude(moderation_status=Listing.ModerationStatus.REJECTED)
                    .first()
                )
                if twin is not None:
                    raise serializers.ValidationError(
                        {
                            "title": f"You already have a listing called “{twin.title}”. "
                            "Open it in My shop and press Edit instead of creating "
                            "a second one."
                        }
                    )

        # Mirrors Listing.clean(); DRF never calls full_clean().
        if (
            listing_type == Listing.Type.SERVICE
            and condition != Listing.Condition.NOT_APPLICABLE
        ):
            raise serializers.ValidationError(
                {"condition": "Services use the 'Not applicable' condition."}
            )
        if (
            listing_type == Listing.Type.PRODUCT
            and condition == Listing.Condition.NOT_APPLICABLE
        ):
            raise serializers.ValidationError(
                {"condition": "Choose New or Used for a product."}
            )
        return attrs

    def create(self, validated_data):
        photos = validated_data.pop("upload_photos", [])
        variants = validated_data.pop("variants", None)
        listing = Listing.objects.create(
            seller=self.context["request"].user,
            moderation_status=Listing.ModerationStatus.PENDING_SCREENING,  # LS-05 / AI-02
            availability_status=Listing.AvailabilityStatus.AVAILABLE,
            **validated_data,
        )
        for index, image in enumerate(photos):
            ListingPhoto.objects.create(
                listing=listing, image=clean_photo(image), sort_order=index
            )
        sync_variants(listing, variants)
        return listing

    def update(self, instance, validated_data):
        photos = validated_data.pop("upload_photos", None)
        variants = validated_data.pop("variants", None)
        for field, value in validated_data.items():
            setattr(instance, field, value)
        instance.save()

        if photos:
            offset = instance.photos.count()
            for index, image in enumerate(photos):
                ListingPhoto.objects.create(
                    listing=instance, image=clean_photo(image), sort_order=offset + index
                )
        sync_variants(instance, variants)
        return instance
