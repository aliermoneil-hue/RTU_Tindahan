"""DRF permission classes for the five SRS user classes.

These run on the server. The React app may hide a button, but the rule is
enforced here (SRS 3.2.10 and the prototype's known-limits note).
"""

from rest_framework.permissions import BasePermission

from .models import User


class IsActiveAccount(BasePermission):
    message = "This account is suspended or banned."

    def has_permission(self, request, view):
        user = request.user
        return bool(user and user.is_authenticated and user.can_sign_in)


class IsVerifiedUser(IsActiveAccount):
    """BR-01: only verified RTU members may buy, sell, message, or post."""

    message = "Verify your RTU email address before using this feature."

    def has_permission(self, request, view):
        user = request.user
        return bool(
            user
            and user.is_authenticated
            and user.can_sign_in
            and user.is_verified
            and user.role != User.Role.VISITOR
        )


class IsOfficeStaff(IsVerifiedUser):
    """ST-01 and BR-04: only Office Staff manage official items/announcements."""

    message = "Only Office Staff may perform this action."

    def has_permission(self, request, view):
        return super().has_permission(request, view) and request.user.is_office_staff


class IsModerator(IsVerifiedUser):
    """RM-03: moderators review flagged content, reports, and appeals."""

    message = "Only a moderator may perform this action."

    def has_permission(self, request, view):
        return super().has_permission(request, view) and request.user.is_moderator


class CanTrade(IsVerifiedUser):
    """BR-01 refined: a verified member may buy and sell, except a Moderator.

    Moderators review flagged content, reports, and appeals, but they may not
    create a listing or place an order. Office Staff and verified students
    share the same buy/sell rights, and an administrator keeps full access.
    """

    message = "A moderator may not buy or sell on the marketplace."

    def has_permission(self, request, view):
        user = request.user
        if not super().has_permission(request, view):
            return False
        # Exact role match: an administrator (role = administrator) is not a
        # moderator, so it keeps full access here.
        return user.role != User.Role.MODERATOR


class CanSellListings(CanTrade):
    """The sell side of CanTrade with its own message: a Moderator may not
    create, edit, or manage seller listings or Official RTU Store products."""

    message = "Moderator accounts cannot sell or manage store listings."


class CanPlaceOrders(CanTrade):
    """The buy side of CanTrade with its own message: a Moderator may not add
    to a cart or place an order, campus or Official Store."""

    message = "Moderator accounts cannot place orders."


class IsAdministrator(IsActiveAccount):
    """AD-01 to AD-05: account, role, category, and audit management."""

    message = "Only an administrator may perform this action."

    def has_permission(self, request, view):
        user = request.user
        return bool(
            user
            and user.is_authenticated
            and user.can_sign_in
            and (user.role == User.Role.ADMINISTRATOR or user.is_superuser)
        )


class IsStoreStaff(IsActiveAccount):
    """Official Store read/queue work: Office Staff run the counter, and the
    Moderator triages the incoming requests from Admin | RTU Shop."""

    message = "Only Office Staff or a Moderator may do that."

    def has_permission(self, request, view):
        user = request.user
        return bool(
            user
            and user.is_authenticated
            and user.can_sign_in
            and (user.is_office_staff or user.is_moderator)
        )
