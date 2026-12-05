import logging

from django.conf import settings
from django.contrib.auth.tokens import default_token_generator
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.utils import timezone
from django.utils.encoding import force_str
from django.utils.http import urlsafe_base64_decode
from rest_framework import serializers, status
from rest_framework.authtoken.models import Token
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from .authentication import token_lifetime
from .emails import (
    send_password_changed_email,
    send_password_reset_code_email,
    send_verification_code_email,
    send_verification_email,
)
from .lockout import current_lock, record_failure, reset
from .models import College, PendingRegistration, TokenActivity, User
from .serializers import (
    ChangePasswordSerializer,
    DeleteAccountSerializer,
    LoginSerializer,
    PasswordResetConfirmSerializer,
    PasswordResetRequestSerializer,
    ProfileUpdateSerializer,
    RegisterSerializer,
    ResendCodeSerializer,
    ResendVerificationSerializer,
    UserSerializer,
    VerifyCodeSerializer,
    VerifyEmailSerializer,
)
from .validators import validate_rtu_email
from .verification import (
    CODE_TTL_MINUTES,
    RESEND_SECONDS,
    RESET_TTL_MINUTES,
    CodeError,
    check_code,
    check_pending_code,
    check_reset_code,
    clear_reset_code,
    issue_code,
    issue_pending_code,
    issue_reset_code,
    mark_smtp_outage,
    reset_cooldown_active,
    smtp_outage_active,
    start_cooldown,
)

logger = logging.getLogger(__name__)


def otp_demo_enabled() -> bool:
    """Allow the code-in-response fallback only in local DEBUG mode."""
    return bool(settings.DEBUG and settings.AUTH_OTP_DEMO)


def auth_payload(user: User) -> dict:
    token, _ = Token.objects.get_or_create(user=user)

    # If the stored token has aged past AUTH_TOKEN_TTL_DAYS, signing in must
    # mint a new one. Without this, a returning user is handed the same dead
    # token and every request fails with "your sign-in has expired" — the
    # account looks broken and the only cure is a logout the client cannot do.
    lifetime = token_lifetime()
    if lifetime is not None and timezone.now() - token.created > lifetime:
        token.delete()
        token = Token.objects.create(user=user)

    # SE-05: the idle clock starts at sign-in. A token re-issued to a returning
    # user still carries the last_seen of the session it ended — without this
    # stamp the first request after sign-in is judged idle and the user is
    # locked straight back out, no matter how many times they sign in.
    TokenActivity.objects.update_or_create(token=token, defaults={"last_seen": timezone.now()})

    return {"token": token.key, "user": UserSerializer(user).data}


class CollegeListView(APIView):
    """The picklist for the sign-up form: one row per college, institute, office."""

    permission_classes = [AllowAny]
    authentication_classes = []

    def get(self, request):
        places = College.objects.filter(is_active=True).order_by("sort_order", "name")
        return Response(
            [
                {"id": place.id, "code": place.code, "name": place.name, "kind": place.kind}
                for place in places
            ]
        )


class RegisterView(APIView):
    permission_classes = [AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "register"

    def post(self, request):
        serializer = RegisterSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        pending = serializer.save()

        # AV-03, deferred creation: the sign-up waits in PendingRegistration
        # and no User row exists until the emailed code is used, so a fake or
        # abandoned registration never appears in Users and audit.
        code = issue_pending_code(pending)
        emailed = True
        try:
            # The caller just typed this address, so a failure answer here
            # reveals nothing; a swallowed error would leave them staring at
            # the code screen forever.
            send_verification_code_email(pending, code)
        except Exception as exc:  # noqa: BLE001 - surfaced as 503, logged for staff
            emailed = False
            logger.exception(
                "Verification email failed for %s: %s", pending.email, exc
            )
            mark_smtp_outage()
            if not otp_demo_enabled():
                return Response(
                    {
                        "detail": (
                            "We could not send the verification email right "
                            "now. Please try again in a moment."
                        ),
                        "code": "email_send_failed",
                    },
                    status=status.HTTP_503_SERVICE_UNAVAILABLE,
                )
            # Demo mode: the dead transport is exactly what the fallback is
            # for — fall through and hand back the code with the response.

        if not otp_demo_enabled():
            detail = (
                "We emailed a 6-digit code to your RTU address. Enter it "
                "to finish creating your account."
            )
        elif emailed:
            detail = (
                "Demo mode: the code was emailed and is also shown on the "
                "screen, in case the message is slow to arrive."
            )
        else:
            detail = (
                "Demo mode: email delivery is down, so your code is shown on "
                "the screen. Normally it is emailed to your RTU address."
            )
        payload = {
            "detail": detail,
            "email": pending.email,
            "code_expires_in_minutes": CODE_TTL_MINUTES,
        }
        if otp_demo_enabled():
            # Defense fallback only (see otp_demo_enabled()): the live
            # code rides in the response so the demo never dies on a dead
            # mail transport.
            payload["demo_code"] = code
        return Response(payload, status=status.HTTP_201_CREATED)


class VerifyCodeView(APIView):
    """AV-03: enter the 6-digit code to create the account and sign in.

    This is the only moment a sign-up becomes a User row: the pending
    registration is promoted exactly once, verified from birth, and deleted.
    """

    permission_classes = [AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "verify"

    def post(self, request):
        serializer = VerifyCodeSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        email = serializer.validated_data["email"].lower()
        submitted = serializer.validated_data["code"]

        user = User.objects.filter(email=email).first()

        if user is not None and not user.can_sign_in:
            return Response(
                {
                    "detail": "This account is suspended or banned.",
                    "code": "account_suspended",
                },
                status=status.HTTP_403_FORBIDDEN,
            )

        if user is not None and user.is_verified:
            # Never hand out a token here: the code is gone, so anyone who
            # knows the address could otherwise sign in without a password.
            return Response(
                {
                    "detail": (
                        "This account is already verified. Sign in with your "
                        "password."
                    ),
                    "code": "already_verified",
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        with transaction.atomic():
            pending = (
                PendingRegistration.objects.select_for_update()
                .filter(email=email)
                .first()
            )
            if pending is not None:
                try:
                    check_pending_code(pending, submitted)
                except CodeError as exc:
                    return Response(
                        {"detail": exc.message, "code": "code_invalid"},
                        status=exc.status,
                    )

                # The RTU email rules are enforced again at creation time, so a
                # pending row can never become an account registration would have
                # refused (settings may have changed since it was queued).
                try:
                    validate_rtu_email(pending.email, pending.member_type)
                except DjangoValidationError as exc:
                    return Response(
                        {
                            "detail": "; ".join(exc.messages),
                            "code": "email_invalid",
                        },
                        status=status.HTTP_400_BAD_REQUEST,
                    )

                account = pending.promote_to_user()
                payload = auth_payload(account)
                payload["detail"] = (
                    "Your RTU email is confirmed. Your account is ready."
                )
                return Response(payload)

        if user is not None:
            # A User row from the earlier create-first flow: it may still hold
            # a code issued before the flow changed, so let it finish exactly
            # the way it started.
            try:
                check_code(user, submitted)
            except CodeError as exc:
                return Response(
                    {"detail": exc.message, "code": "code_invalid"},
                    status=exc.status,
                )

            user.verify()
            payload = auth_payload(user)
            payload["detail"] = (
                "Your RTU email is confirmed. You are now signed in."
            )
            return Response(payload)

        # AV-06: do not reveal whether the address is registered.
        return Response(
            {"detail": "That code is not right.", "code": "code_invalid"},
            status=status.HTTP_400_BAD_REQUEST,
        )


class ResendCodeView(APIView):
    """AV-03: send a fresh code, with a short cooldown to stop abuse."""

    permission_classes = [AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "verify"

    def post(self, request):
        serializer = ResendCodeSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        email = serializer.validated_data["email"].lower()

        # Email is down right now: say so to everyone for a minute instead of
        # silently handing out 200s that never produce a message. Answering
        # only the address whose send failed would reveal that it exists. The
        # check comes before the cooldown so the honest answer is not masked
        # by "wait 30 seconds". Demo mode skips the gate: every resend issues
        # a code and echoes it, whatever the transport is doing.
        if smtp_outage_active() and not otp_demo_enabled():
            return Response(
                {
                    "detail": (
                        "Email delivery is temporarily unavailable. Please try "
                        "again in a moment."
                    ),
                    "code": "email_send_failed",
                },
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )

        if not start_cooldown(email):
            return Response(
                {
                    "detail": (
                        f"Please wait {RESEND_SECONDS} seconds before asking for "
                        "another code."
                    ),
                    "code": "code_cooldown",
                },
                status=status.HTTP_429_TOO_MANY_REQUESTS,
            )

        pending = PendingRegistration.objects.filter(email=email).first()
        code = None
        if pending is not None:
            code = issue_pending_code(pending)
            try:
                send_verification_code_email(pending, code)
            except Exception as exc:  # noqa: BLE001 - logged; the outage flag answers
                logger.exception(
                    "Verification email failed for %s: %s", pending.email, exc
                )
                mark_smtp_outage()
                if not otp_demo_enabled():
                    return Response(
                        {
                            "detail": (
                                "Email delivery is temporarily unavailable. "
                                "Please try again in a moment."
                            ),
                            "code": "email_send_failed",
                        },
                        status=status.HTTP_503_SERVICE_UNAVAILABLE,
                    )
        else:
            # A sign-up from the earlier flow still lives as an unverified
            # User row; keep its code path working.
            user = User.objects.filter(email=email).first()
            if user and not user.is_verified and user.can_sign_in:
                code = issue_code(user)
                try:
                    send_verification_code_email(user, code)
                except Exception as exc:  # noqa: BLE001 - logged; outage flag answers
                    logger.exception(
                        "Verification email failed for %s: %s", user.email, exc
                    )
                    mark_smtp_outage()
                    if not otp_demo_enabled():
                        return Response(
                            {
                                "detail": (
                                    "Email delivery is temporarily unavailable. "
                                    "Please try again in a moment."
                                ),
                                "code": "email_send_failed",
                            },
                            status=status.HTTP_503_SERVICE_UNAVAILABLE,
                        )

        # Same answer either way, so the endpoint cannot be used to test emails.
        payload = {
            "detail": (
                "If that RTU email is waiting for verification, a new code "
                "has been sent."
            )
        }
        if otp_demo_enabled() and code is not None:
            # Defense fallback only (see otp_demo_enabled()).
            payload["demo_code"] = code
        return Response(payload)


class VerifyEmailView(APIView):
    permission_classes = [AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "verify"

    def post(self, request):
        serializer = VerifyEmailSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        try:
            user_id = force_str(urlsafe_base64_decode(serializer.validated_data["uid"]))
            user = User.objects.get(pk=user_id)
        except (TypeError, ValueError, OverflowError, User.DoesNotExist):
            return Response(
                {"detail": "This verification link is not valid."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if not user.can_sign_in:
            return Response(
                {"detail": "This account is suspended or banned."},
                status=status.HTTP_403_FORBIDDEN,
            )

        if not default_token_generator.check_token(
            user, serializer.validated_data["token"]
        ):
            return Response(
                {"detail": "This verification link is invalid or has expired."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        user.verify()
        payload = auth_payload(user)
        payload["detail"] = "Your RTU email is verified. You are now signed in."
        return Response(payload)


class ResendVerificationView(APIView):
    permission_classes = [AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "verify"

    def post(self, request):
        serializer = ResendVerificationSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        email = serializer.validated_data["email"].lower()

        user = User.objects.filter(email=email).first()
        # Do not reveal whether an address is registered.
        if user and not user.is_verified and user.can_sign_in:
            send_verification_email(user)

        return Response(
            {"detail": "If that RTU email is registered and unverified, a new link has been sent."}
        )


class LoginView(APIView):
    permission_classes = [AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "login"

    def post(self, request):
        serializer = LoginSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        email = serializer.validated_data["email"].strip().lower()
        password = serializer.validated_data["password"]

        # 1. Check if the email is currently locked (cooldown or restricted).
        #    Return 429 without touching the password, so a locked account does
        #    not reveal whether the password would have been right.
        lock = current_lock(email)
        if lock is not None:
            return Response(
                {
                    "detail": (
                        "Too many failed attempts. Try again in a moment, or reset your password."
                        if lock.kind == "cooldown"
                        else "Your login access is temporarily restricted for security reasons. "
                        "Try again later, or reset your password."
                    ),
                    "code": "login_cooldown" if lock.kind == "cooldown" else "login_restricted",
                    "retry_after": lock.retry_after,
                },
                status=status.HTTP_429_TOO_MANY_REQUESTS,
                headers={"Retry-After": str(lock.retry_after)},
            )

        # 2. Look up the user and check the password.
        user = User.objects.filter(email=email).first()

        # AV-06: do not say which half of the pair was wrong.
        if user is None or not user.check_password(password):
            # A sign-up that has not completed email verification has no User
            # row yet; the pending details answer only to the right password,
            # and then get the same "verify first" answer an unverified
            # account has always had. A wrong password falls through to the
            # generic failure below, so a pending sign-up cannot be probed.
            if user is None:
                pending = PendingRegistration.objects.filter(email=email).first()
                if pending is not None and pending.check_password(password):
                    return Response(
                        {
                            "detail": "Verify your RTU email before signing in.",
                            "code": "email_not_verified",
                            "email": pending.email,
                        },
                        status=status.HTTP_403_FORBIDDEN,
                    )

            result = record_failure(email)

            # If recording this failure created a lock, return 429 immediately
            # (so attempt 5 and attempt 7 show the timer right away).
            if result.locked:
                return Response(
                    {
                        "detail": (
                            "Too many failed attempts. Try again in a moment, or reset your password."
                            if result.kind == "cooldown"
                            else "Your login access is temporarily restricted for security reasons. "
                            "Try again later, or reset your password."
                        ),
                        "code": "login_cooldown" if result.kind == "cooldown" else "login_restricted",
                        "retry_after": result.retry_after,
                    },
                    status=status.HTTP_429_TOO_MANY_REQUESTS,
                    headers={"Retry-After": str(result.retry_after)},
                )

            # Not yet locked: return 400 with attempts_left and next_penalty.
            return Response(
                {
                    "detail": "Email or password is incorrect.",
                    "attempts_left": result.attempts_left,
                    "next_penalty": result.next_penalty,
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        # 3. Password correct: reset the failed-attempt counter.
        reset(email)

        if user.status == User.Status.BANNED:
            return Response(
                {"detail": "This account is banned.", "code": "account_banned"},
                status=status.HTTP_403_FORBIDDEN,
            )
        if user.status == User.Status.SUSPENDED or not user.is_active:
            return Response(
                {"detail": "This account is suspended.", "code": "account_suspended"},
                status=status.HTTP_403_FORBIDDEN,
            )

        # AV-03: activate only after the email link is confirmed.
        if not user.is_verified:
            return Response(
                {
                    "detail": "Verify your RTU email before signing in.",
                    "code": "email_not_verified",
                    "email": user.email,
                },
                status=status.HTTP_403_FORBIDDEN,
            )

        return Response(auth_payload(user))


class LoginStatusView(APIView):
    """Return the current lock state for an email (AllowAny, throttled).

    Used by the frontend after a page refresh to show the remaining cooldown /
    restriction timer without revealing whether the email exists.
    """

    permission_classes = [AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "login-status"

    def post(self, request):
        email = (request.data.get("email") or "").strip().lower()
        lock = current_lock(email)

        if lock is None:
            return Response({"locked": False, "code": None, "retry_after": 0})

        return Response(
            {
                "locked": True,
                "code": "login_cooldown" if lock.kind == "cooldown" else "login_restricted",
                "retry_after": lock.retry_after,
            }
        )


class LogoutView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        Token.objects.filter(user=request.user).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class MeView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        return Response(UserSerializer(request.user).data)

    def patch(self, request):
        serializer = ProfileUpdateSerializer(
            request.user, data=request.data, partial=True
        )
        serializer.is_valid(raise_exception=True)
        try:
            serializer.save()
        except DjangoValidationError as exc:
            return Response(
                {"detail": exc.messages}, status=status.HTTP_400_BAD_REQUEST
            )
        return Response(UserSerializer(request.user).data)


class PasswordResetRequestView(APIView):
    """AV-06: email a 6-digit reset code.

    The answer is identical whether or not the address exists. Telling a
    stranger which RTU addresses have accounts is a directory leak, and it is
    the first thing an attacker would use this endpoint for.
    """

    permission_classes = [AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "password-reset"

    def post(self, request):
        serializer = PasswordResetRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        email = serializer.validated_data["email"].lower()

        detail = (
            "If that RTU address has an account, we emailed a 6-digit code to it."
        )
        payload = {"detail": detail, "code_expires_in_minutes": RESET_TTL_MINUTES}

        user = User.objects.filter(email=email).first()
        if user is None or not user.is_active or user.status == User.Status.BANNED:
            return Response(payload)

        if reset_cooldown_active(email):
            # Same answer, no second mail: a cooldown is not a reason to
            # confirm that the account exists.
            return Response(payload)

        code = issue_reset_code(user)
        try:
            send_password_reset_code_email(user, code)
        except Exception:  # noqa: BLE001 - the caller must not learn anything
            logger.exception("Password reset email failed for %s", email)

        return Response(payload)


class PasswordResetConfirmView(APIView):
    """AV-06: spend the code, set the new password, end every other session."""

    permission_classes = [AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "password-reset"

    def post(self, request):
        serializer = PasswordResetConfirmSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        email = serializer.validated_data["email"].lower()

        user = User.objects.filter(email=email).first()
        try:
            if user is None:
                # Deliberately the same message as a wrong code, so this
                # endpoint cannot be used to probe for accounts either.
                raise CodeError("That code is not right. Ask for a new code.")
            check_reset_code(user, serializer.validated_data["code"])
        except CodeError as exc:
            # One message for every failure. A response that tells a stranger
            # "wrong code" versus "expired code" versus "no such account" is a
            # directory probe with extra steps, so the reason is logged for us
            # and the caller learns nothing.
            logger.info("Password reset refused for %s: %s", email, exc.message)
            return Response(
                {
                    "detail": (
                        "That code is not right or has expired. Ask for a new code."
                    )
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        user.set_password(serializer.validated_data["password"])
        user.save(update_fields=["password"])
        clear_reset_code(user)

        # A reset is the moment to end other sessions: whoever had the old
        # password, or a token taken from a shared laptop, is now locked out.
        Token.objects.filter(user=user).delete()

        # A reset is also the way out of a login lockout: clear the failed
        # attempts so the student can sign in with the new password instead of
        # waiting for a cooldown that was earned on the old one.
        reset(email)

        # Then say so by mail. A failure here must not turn a completed reset
        # into a 500: the code is spent, so the student would be stuck
        # retrying a dead code to fix a mail problem they cannot see.
        try:
            send_password_changed_email(user)
        except Exception:  # noqa: BLE001 - the password change already stands
            logger.exception("Password changed email failed for %s", email)

        return Response(
            {"detail": "Password changed. Sign in with the new password."}
        )


class LogoutAllView(APIView):
    """End every session for this account.

    DRF's `authtoken` issues one token per account, so today this does exactly
    what `auth/logout/` does. It exists as its own endpoint anyway: the moment
    tokens become per-device, "sign out of every device" has to keep meaning
    what it says, and the client should already be calling the right name.
    """

    permission_classes = [IsAuthenticated]

    def post(self, request):
        # Count the sessions, not every row the cascade touches: since SE-05
        # each token also has an activity row, and "you ended 2 sessions" when
        # only one existed is a lie a test caught.
        ended = Token.objects.filter(user=request.user).count()
        Token.objects.filter(user=request.user).delete()
        removed = ended
        return Response(
            {"detail": "Signed out of every device.", "sessions_ended": removed}
        )


class TokenRefreshView(APIView):
    """Replace the caller's token with a fresh one of the same kind.

    Rotation, not extension: the old key stops working immediately. The client
    must store the new token, which is the behaviour the app's API helper
    already has when it reads a `token` field from the response.
    """

    permission_classes = [IsAuthenticated]

    def post(self, request):
        lifetime = token_lifetime()
        Token.objects.filter(user=request.user).delete()
        token = Token.objects.create(user=request.user)
        return Response(
            {
                "token": token.key,
                "expires_in_days": int(lifetime.days) if lifetime else None,
            }
        )


class ChangePasswordView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        serializer = ChangePasswordSerializer(
            data=request.data, context={"request": request}
        )
        serializer.is_valid(raise_exception=True)
        user = request.user
        user.set_password(serializer.validated_data["new_password"])
        user.save(update_fields=["password"])
        return Response({"detail": "Password changed."})


class DeleteAccountView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        serializer = DeleteAccountSerializer(
            data=request.data, context={"request": request}
        )
        serializer.is_valid(raise_exception=True)
        user = request.user

        # Check whether deleting this user would break listings or tickets.
        from apps.catalog.models import Listing
        from apps.store.models import OfficialTicket

        has_listings = Listing.objects.filter(seller=user).exists()
        has_tickets = OfficialTicket.objects.filter(buyer=user).exists() or (
            hasattr(OfficialTicket, "processed_by")
            and OfficialTicket.objects.filter(processed_by=user).exists()
        )

        if has_listings or has_tickets:
            # Cannot hard-delete: deactivate and scrub personal data instead.
            user.is_active = False
            user.display_name = "Deleted account"
            user.email = f"deleted_{user.pk}@rtu.edu.ph"
            user.contact_number = ""
            user.profile_photo = None
            user.save()
            user_pk = user.pk
        else:
            user_pk = user.pk
            user.delete()

        # Remove auth tokens so all sessions are invalidated.
        Token.objects.filter(user_id=user_pk).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)
