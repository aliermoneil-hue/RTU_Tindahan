from django.conf import settings
from django.db import models
from django.db.models.signals import post_delete
from django.dispatch import receiver

from apps.catalog.models import Listing, validate_image_size


class Order(models.Model):
    """One buyer's request to one seller, for one or more of their listings."""

    class Status(models.TextChoices):
        # The order moves Requested -> Accepted -> Completed, or leaves the
        # ladder through Declined/Cancelled. An accepted order *is* the order
        # waiting for pickup; "Ready for meet-up" sat between agree and meet
        # without changing what either side had to do, and it split the same
        # order across two tabs for no reason (removed 2026-12-03).
        REQUESTED = "requested", "Requested"
        ACCEPTED = "accepted", "Accepted"
        DECLINED = "declined", "Declined"
        COMPLETED = "completed", "Completed"
        CANCELLED = "cancelled", "Cancelled"

    reference = models.CharField(max_length=24, unique=True, blank=True)

    # OT-10: an order is completed only when both sides say the meet-up happened.
    # Each party stamps their own half; the status moves when the second one does.
    buyer_confirmed_at = models.DateTimeField(null=True, blank=True)
    seller_confirmed_at = models.DateTimeField(null=True, blank=True)
    buyer = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="orders_placed"
    )
    seller = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="orders_received"
    )
    status = models.CharField(
        max_length=12, choices=Status.choices, default=Status.REQUESTED, db_index=True
    )
    # Copied from the listing at request time: what the buyer picked.
    fulfillment = models.CharField(
        max_length=10,
        choices=Listing.Fulfillment.choices,
        default=Listing.Fulfillment.PICKUP,
    )
    class Payment(models.TextChoices):
        # The platform records nothing more than "settled off-platform": no
        # online payment, no wallet balance, and no method chosen at checkout.
        # Buyer and seller agree between themselves, in cash or by transfer.
        DIRECT = "direct", "Settled directly between buyer and seller"
        CASH = "cash", "Cash at the campus meet-up"
        P2P = "p2p", "Person-to-person transfer (GCash, Maya or bank)"

    payment_method = models.CharField(
        max_length=8, choices=Payment.choices, default=Payment.DIRECT
    )
    payment_set_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="payment_choices_made",
    )
    meetup_place = models.CharField(max_length=200, blank=True)
    meetup_date = models.DateField(null=True, blank=True)
    meetup_time = models.CharField(max_length=40, blank=True)
    note = models.TextField(blank=True)
    decided_at = models.DateTimeField(null=True, blank=True)
    # The unit leaves the listing when the seller accepts, not when the two
    # confirm the handover. Without this a seller could accept the same last
    # laptop for three buyers and only find out at the meet-up. Stamped so a
    # cancellation puts it back exactly once, and so an order accepted before
    # this rule existed still completes without decrementing twice.
    stock_held_at = models.DateTimeField(null=True, blank=True)
    # OT-10: the photo taken at the handover, if either side takes one. It is
    # what a dispute is settled with, so it belongs to the order and not to a
    # phone's camera roll. Served only to the two parties (see serve_media).
    proof_photo = models.ImageField(
        upload_to="order-proofs/%Y/%m/",
        null=True,
        blank=True,
        validators=[validate_image_size],
    )
    proof_uploaded_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="order_proofs_uploaded",
    )
    proof_at = models.DateTimeField(null=True, blank=True)
    # OT-12: when this request stops waiting for an answer. Set at creation from
    # ORDER_REQUEST_TTL_HOURS; null means the clock is switched off.
    expires_at = models.DateTimeField(null=True, blank=True, db_index=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["seller", "status"]),
            models.Index(fields=["buyer", "status"]),
        ]
        constraints = [
            models.CheckConstraint(
                condition=~models.Q(buyer=models.F("seller")),
                name="order_buyer_is_not_seller",
            )
        ]

    @property
    def awaiting_confirmation(self) -> str | None:
        """Which side still has to confirm the handover, if any.

        None means either nobody has confirmed yet on an order that is not at the
        handover stage, or both have and it is completed.
        """
        if self.status != self.Status.ACCEPTED:
            return None
        if self.seller_confirmed_at and not self.buyer_confirmed_at:
            return "buyer"
        if self.buyer_confirmed_at and not self.seller_confirmed_at:
            return "seller"
        return None

    def __str__(self):
        return f"{self.reference} ({self.status})"

    @property
    def total_amount(self):
        return sum(line.line_total for line in self.lines.all())

    @property
    def is_open(self):
        return self.status in {
            self.Status.REQUESTED,
            self.Status.ACCEPTED,
        }

    @property
    def stock_held(self) -> bool:
        """True while this order is holding units out of its listings."""
        return self.stock_held_at is not None


class OrderLine(models.Model):
    """A listing and how many of it the buyer asked for, priced at request time."""

    order = models.ForeignKey(Order, on_delete=models.CASCADE, related_name="lines")
    listing = models.ForeignKey(Listing, on_delete=models.PROTECT, related_name="order_lines")
    title = models.CharField(max_length=170)
    quantity = models.PositiveIntegerField()
    unit_price = models.DecimalField(max_digits=10, decimal_places=2)

    class Meta:
        ordering = ["id"]
        constraints = [
            models.CheckConstraint(
                condition=models.Q(quantity__gte=1), name="order_line_quantity_min_1"
            )
        ]

    def __str__(self):
        return f"{self.quantity} x {self.title}"

    @property
    def line_total(self):
        return self.unit_price * self.quantity


@receiver(post_delete, sender=Order)
def remove_proof_photo(sender, instance, **kwargs):
    """The handover photo goes when the order does.

    It is served from MEDIA_ROOT to the two parties, so a file left behind by a
    deleted order stays readable at its old URL to whoever kept the link.
    """
    if instance.proof_photo:
        instance.proof_photo.delete(save=False)
