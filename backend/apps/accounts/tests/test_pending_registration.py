"""The deferred sign-up: no User row until the emailed code is used (AV-03).

The guarantee the screen depends on: registering and walking away — or typing
a fake address like whatsup@rtu.edu.ph — must create zero User rows, so
Users and audit stays clean. The account appears exactly once, when the code
checks out.
"""

from unittest.mock import patch

from django.conf import settings
from django.core import mail
from django.core.cache import cache
from django.test import override_settings
from rest_framework import status
from rest_framework.test import APITestCase

from apps.accounts.models import PendingRegistration, User

STUDENT = {
    "email": "2024-123456@rtu.edu.ph",
    "display_name": "Juan Dela Cruz",
    "password": "SecurePass123!",
    "password_confirm": "SecurePass123!",
    "member_type": "student",
    "college": "College of Information and Communications Technology",
    "year_level": 2,
    "contact_number": "09171234567",
    "privacy_consent": True,
}

REGISTER = "/api/v1/auth/register/"
VERIFY_CODE = "/api/v1/auth/verify-code/"
LOGIN = "/api/v1/auth/login/"


def code_from_last_email() -> str:
    import re

    match = re.search(r"code is:\s*(\d{6})", mail.outbox[-1].body)
    assert match, f"no 6-digit code in the email body:\n{mail.outbox[-1].body}"
    return match.group(1)


@override_settings(EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend")
class DeferredCreationTests(APITestCase):
    def setUp(self):
        mail.outbox = []
        cache.clear()

    def register(self, **overrides):
        return self.client.post(REGISTER, STUDENT | overrides, format="json")

    def test_registering_without_verifying_creates_zero_user_rows(self):
        """The whole point: an abandoned sign-up leaves nothing behind."""
        response = self.register(
            email="whatsup@rtu.edu.ph", member_type="personnel", year_level=None
        )

        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        self.assertEqual(User.objects.count(), 0)
        self.assertEqual(PendingRegistration.objects.count(), 1)

    def test_a_wrong_code_still_creates_zero_user_rows(self):
        self.register()
        response = self.client.post(
            VERIFY_CODE, {"email": STUDENT["email"], "code": "000000"}, format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(User.objects.count(), 0)

    def test_completing_the_code_creates_exactly_one_verified_account(self):
        self.register()
        code = code_from_last_email()
        response = self.client.post(
            VERIFY_CODE, {"email": STUDENT["email"], "code": code}, format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertIn("token", response.data)
        self.assertEqual(User.objects.count(), 1)
        user = User.objects.get(email=STUDENT["email"])
        self.assertTrue(user.is_verified)
        self.assertEqual(user.role, User.Role.USER)
        self.assertEqual(user.display_name, STUDENT["display_name"])
        self.assertEqual(user.member_type, User.MemberType.STUDENT)
        self.assertEqual(user.year_level, 2)
        self.assertEqual(user.contact_number, STUDENT["contact_number"])
        self.assertEqual(user.college.name, STUDENT["college"])
        self.assertTrue(user.check_password(STUDENT["password"]))
        # The pending sign-up is spent, not kept.
        self.assertEqual(PendingRegistration.objects.count(), 0)

    def test_a_newly_verified_account_lists_in_users_and_audit(self):
        self.register()
        code = code_from_last_email()
        self.client.post(
            VERIFY_CODE, {"email": STUDENT["email"], "code": code}, format="json"
        )
        moderator = User.objects.create_user(
            email="2024-999998@rtu.edu.ph",
            display_name="Mod Eyeball",
            password="SecurePass123!",
            member_type=User.MemberType.STUDENT,
            college=STUDENT["college"],
            year_level=2,
            role=User.Role.MODERATOR,
        )
        moderator.verify()

        self.client.force_authenticate(moderator)
        response = self.client.get("/api/v1/admin/users/")

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        emails = [row["email"] for row in response.data["results"]]
        self.assertIn(STUDENT["email"], emails)
        self.assertNotIn("2024-999999@rtu.edu.ph", emails)

    def test_users_and_audit_excludes_unverified_visitor_rows(self):
        """A stray unverified Visitor row (earlier flow) must not surface."""
        junk = User.objects.create_user(
            email="whatsup@rtu.edu.ph",
            display_name="Whats Up",
            password="SecurePass123!",
            member_type=User.MemberType.STUDENT,
            college=STUDENT["college"],
            year_level=1,
        )
        self.assertEqual(junk.role, User.Role.VISITOR)
        moderator = User.objects.create_user(
            email="2024-999998@rtu.edu.ph",
            display_name="Mod Eyeball",
            password="SecurePass123!",
            member_type=User.MemberType.STUDENT,
            college=STUDENT["college"],
            year_level=2,
            role=User.Role.MODERATOR,
        )
        moderator.verify()

        self.client.force_authenticate(moderator)
        response = self.client.get("/api/v1/admin/users/")

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        emails = [row["email"] for row in response.data["results"]]
        self.assertNotIn(junk.email, emails)
        self.assertIn(moderator.email, emails)

    def test_verifying_a_legacy_unverified_user_marks_it_verified(self):
        """Pending verification must not return a token for an unverified row."""
        legacy = User.objects.create_user(
            email=STUDENT["email"],
            display_name="Legacy Visitor",
            password="OldPass123!",
            member_type=User.MemberType.STUDENT,
            college=STUDENT["college"],
            year_level=1,
        )
        self.assertFalse(legacy.is_verified)

        self.register()
        code = code_from_last_email()
        response = self.client.post(
            VERIFY_CODE, {"email": STUDENT["email"], "code": code}, format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        legacy.refresh_from_db()
        self.assertTrue(legacy.is_verified)
        self.assertEqual(legacy.role, User.Role.USER)


@override_settings(EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend")
class VerifyEndpointEmailRulesTests(APITestCase):
    """The verification endpoint holds the address to the same RTU rules."""

    def setUp(self):
        mail.outbox = []
        cache.clear()

    def test_a_non_rtu_email_is_refused_before_anything_else(self):
        response = self.client.post(
            VERIFY_CODE, {"email": "juan@gmail.com", "code": "123456"}, format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("email", response.data)
        self.assertEqual(len(mail.outbox), 0)
        self.assertEqual(User.objects.count(), 0)


@override_settings(
    EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend",
    # The .env may carry AUTH_OTP_DEMO=*** for the defense; these tests pin
    # the normal-operation contract, so they force the fallback OFF.
    AUTH_OTP_DEMO=False,
)
class OtpDispatchRegressionTests(APITestCase):
    """The emailed code must be THE live code, and a send failure must be loud.

    The refactor kept dispatch intact (register and resend both pass the
    PendingRegistration email and the plain-text code to the sender), and a
    raise is surfaced as 503 — never a silent 200 with no message behind it.
    """

    def setUp(self):
        mail.outbox = []
        cache.clear()

    def test_register_email_carries_the_exact_live_code(self):
        self.client.post(REGISTER, STUDENT, format="json")
        self.assertEqual(len(mail.outbox), 1)
        code = code_from_last_email()

        response = self.client.post(
            VERIFY_CODE, {"email": STUDENT["email"], "code": code}, format="json"
        )

        # The code in the email is the one the account accepts — no drift
        # between what was sent and what verifies.
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(User.objects.count(), 1)

    def test_resend_email_carries_the_exact_live_code(self):
        self.client.post(REGISTER, STUDENT, format="json")
        cache.clear()
        self.client.post(
            "/api/v1/auth/resend-code/", {"email": STUDENT["email"]}, format="json"
        )
        self.assertEqual(len(mail.outbox), 2)
        code = code_from_last_email()  # the resent message

        response = self.client.post(
            VERIFY_CODE, {"email": STUDENT["email"], "code": code}, format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(User.objects.count(), 1)

    def test_otp_email_is_addressed_to_the_pending_row_not_a_user(self):
        """The dispatch needs no User row: PendingRegistration carries the address."""
        response = self.client.post(REGISTER, STUDENT, format="json")

        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        self.assertEqual(User.objects.count(), 0)
        self.assertEqual(len(mail.outbox), 1)
        message = mail.outbox[0]
        self.assertEqual(message.to, [STUDENT["email"]])
        self.assertEqual(message.from_email, settings.DEFAULT_FROM_EMAIL)
        self.assertIn(code_from_last_email(), message.body)

        # The resent message goes to the same pending address, with the new code.
        cache.clear()
        self.client.post(
            "/api/v1/auth/resend-code/", {"email": STUDENT["email"]}, format="json"
        )
        self.assertEqual(len(mail.outbox), 2)
        self.assertEqual(mail.outbox[-1].to, [STUDENT["email"]])
        self.assertIn(code_from_last_email(), mail.outbox[-1].body)

    def test_register_returns_503_when_the_send_fails(self):
        with patch(
            "apps.accounts.views.send_verification_code_email",
            side_effect=RuntimeError("smtp down"),
        ):
            response = self.client.post(REGISTER, STUDENT, format="json")

        self.assertEqual(response.status_code, status.HTTP_503_SERVICE_UNAVAILABLE)
        self.assertEqual(response.data["code"], "email_send_failed")
        # The sign-up survives so a retry or resend does not start from zero.
        self.assertTrue(
            PendingRegistration.objects.filter(email=STUDENT["email"]).exists()
        )

    def test_resend_surfaces_an_outage_without_revealing_addresses(self):
        self.client.post(REGISTER, STUDENT, format="json")
        cache.clear()
        with patch(
            "apps.accounts.views.send_verification_code_email",
            side_effect=RuntimeError("smtp down"),
        ):
            first = self.client.post(
                "/api/v1/auth/resend-code/",
                {"email": STUDENT["email"]},
                format="json",
            )
        # The failing answer stays neutral (no existence leak), and for the
        # next minute every resend — for any address — says email is down.
        second = self.client.post(
            "/api/v1/auth/resend-code/", {"email": STUDENT["email"]}, format="json"
        )
        unknown = self.client.post(
            "/api/v1/auth/resend-code/",
            {"email": "2024-999999@rtu.edu.ph"},
            format="json",
        )

        # The failing response is explicit: the transport is unavailable.
        # The status is the same for the next request and an unknown address,
        # so it does not reveal which address has a pending registration.
        self.assertEqual(first.status_code, status.HTTP_503_SERVICE_UNAVAILABLE)
        self.assertNotIn(STUDENT["email"], str(first.data))
        self.assertEqual(first.data["code"], "email_send_failed")
        self.assertEqual(second.status_code, status.HTTP_503_SERVICE_UNAVAILABLE)
        self.assertEqual(second.data["code"], "email_send_failed")
        self.assertEqual(unknown.status_code, status.HTTP_503_SERVICE_UNAVAILABLE)


@override_settings(
    EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend",
    DEBUG=True,
)
class OtpDemoModeTests(APITestCase):
    """AUTH_OTP_DEMO echoes the live code in the response (defense fallback).

    Off, the responses must not carry the code at all; on, register and
    resend both hand back exactly the code the email contains.
    """

    def setUp(self):
        mail.outbox = []
        cache.clear()

    def test_demo_mode_is_off_by_default(self):
        with override_settings(AUTH_OTP_DEMO=False):
            response = self.client.post(REGISTER, STUDENT, format="json")

        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        self.assertNotIn("demo_code", response.data)

    def test_demo_mode_never_exposes_code_when_debug_is_off(self):
        with override_settings(AUTH_OTP_DEMO=True, DEBUG=False):
            response = self.client.post(REGISTER, STUDENT, format="json")

        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        self.assertNotIn("demo_code", response.data)

    def test_register_echoes_the_live_code_in_demo_mode(self):
        with override_settings(AUTH_OTP_DEMO=True):
            response = self.client.post(REGISTER, STUDENT, format="json")

        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        self.assertEqual(response.data["demo_code"], code_from_last_email())

    def test_resend_echoes_the_live_code_in_demo_mode(self):
        self.client.post(REGISTER, STUDENT, format="json")
        cache.clear()
        with override_settings(AUTH_OTP_DEMO=True):
            response = self.client.post(
                "/api/v1/auth/resend-code/",
                {"email": STUDENT["email"]},
                format="json",
            )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["demo_code"], code_from_last_email())


@override_settings(EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend")
class LoginWithPendingSignUpTests(APITestCase):
    """Signing in before the code: told to verify, not told the login is wrong."""

    def setUp(self):
        mail.outbox = []
        cache.clear()

    def test_the_right_password_is_told_to_verify(self):
        self.client.post(REGISTER, STUDENT, format="json")

        response = self.client.post(
            LOGIN,
            {"email": STUDENT["email"], "password": STUDENT["password"]},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(response.data["code"], "email_not_verified")
        self.assertEqual(response.data["email"], STUDENT["email"])
        # Still nothing in the users table.
        self.assertEqual(User.objects.count(), 0)

    def test_the_wrong_password_is_a_generic_failure(self):
        self.client.post(REGISTER, STUDENT, format="json")

        response = self.client.post(
            LOGIN,
            {"email": STUDENT["email"], "password": "WrongPass123!"},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(User.objects.count(), 0)
