"""Account lifecycle helpers shared by self-service and staff actions."""

from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework.authtoken.models import Token

from apps.catalog.models import Listing
from apps.orders.models import Order
from apps.orders.services import change_order_status


@transaction.atomic
def deactivate_user_marketplace_activity(user):
    """Cancel the user's open orders and remove their listings from sale."""
    listings = Listing.objects.select_for_update().filter(seller=user)
    list(listings)
    open_orders = (
        Order.objects.filter(
            Q(buyer=user) | Q(seller=user),
            status__in=(Order.Status.REQUESTED, Order.Status.ACCEPTED),
        )
        .distinct()
    )
    for order in open_orders:
        change_order_status(order, Order.Status.CANCELLED, by=user)

    listings.update(
        availability_status=Listing.AvailabilityStatus.REMOVED,
        updated_at=timezone.now(),
    )


@transaction.atomic
def delete_user_account(user):
    """Anonymize accounts referenced by history; hard-delete unreferenced ones."""
    from apps.store.models import OfficialTicket

    has_listings = Listing.objects.filter(seller=user).exists()
    has_tickets = OfficialTicket.objects.filter(buyer=user).exists() or (
        hasattr(OfficialTicket, "processed_by")
        and OfficialTicket.objects.filter(processed_by=user).exists()
    )
    has_orders = Order.objects.filter(Q(buyer=user) | Q(seller=user)).exists()

    deactivate_user_marketplace_activity(user)
    user_id = user.pk
    if has_listings or has_tickets or has_orders:
        user.is_active = False
        user.display_name = "Deleted account"
        user.email = f"deleted_{user.pk}@rtu.edu.ph"
        user.contact_number = ""
        user.profile_photo = None
        user.save()
    else:
        user.delete()
    Token.objects.filter(user_id=user_id).delete()
