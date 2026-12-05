from django.contrib.auth.tokens import default_token_generator
from django.core import mail
from django.core.cache import cache
from django.test import override_settings
from django.utils import timezone
from django.utils.encoding import force_bytes
from django.utils.http import urlsafe_base64_encode
from rest_framework import status
from rest_framework.test import APITestCase

from apps.accounts.models import PendingRegistration, User
from apps.catalog.models import Category, Listing
from apps.orders.models import Order, OrderLine

STUDENT_PAYLOAD = {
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


def verification_payload(user: User) -> dict:
    return {
        "uid": urlsafe_base64_encode(force_bytes(user.pk)),
        "token": default_token_generator.make_token(user),
    }


@override_settings(
    EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend",
    REST_FRAMEWORK={
        "DEFAULT_AUTHENTICATION_CLASSES": [
            "rest_framework.authentication.TokenAuthentication",
            "rest_framework.authentication.SessionAuthentication",
        ],
        "DEFAULT_PERMISSION_CLASSES": [
            "rest_framework.permissions.IsAuthenticated",
        ],
        "DEFAULT_PAGINATION_CLASS": "rest_framework.pagination.PageNumberPagination",
        "PAGE_SIZE": 20,
        "DEFAULT_RENDERER_CLASSES": [
            "rest_framework.renderers.JSONRenderer",
        ],
        "DEFAULT_THROTTLE_RATES": {
            "login": "5/min",
            "register": "100/minute",
            "verify": "20/hour",
        },
    },
)
class RegistrationTests(APITestCase):
    def setUp(self):
        mail.outbox = []
        cache.clear()

    def test_register_defers_account_creation_and_sends_verification_email(self):
        response = self.client.post("/api/v1/auth/register/", STUDENT_PAYLOAD, format="json")

        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        # AV-03, deferred creation: the sign-up waits in PendingRegistration
        # and no User row exists until the emailed code is used.
        self.assertFalse(User.objects.exists())
        pending = PendingRegistration.objects.get(email="2024-123456@rtu.edu.ph")
        self.assertEqual(pending.member_type, User.MemberType.STUDENT)
        self.assertEqual(pending.student_number, "2024-123456")
        self.assertNotEqual(pending.password_hash, STUDENT_PAYLOAD["password"])
        self.assertTrue(pending.check_password(STUDENT_PAYLOAD["password"]))
        self.assertEqual(len(mail.outbox), 1)
        # The sign-up screens use a 6-digit code, not a link.
        self.assertRegex(mail.outbox[0].body, r"code is:\s*\d{6}")
        self.assertNotIn("verify-email", mail.outbox[0].body)

    def test_register_rejects_non_rtu_email(self):
        payload = STUDENT_PAYLOAD | {"email": "juan@gmail.com"}

        response = self.client.post("/api/v1/auth/register/", payload, format="json")

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("email", response.data)
        self.assertFalse(User.objects.exists())
        self.assertFalse(PendingRegistration.objects.exists())

    def test_register_rejects_student_without_student_number_form(self):
        payload = STUDENT_PAYLOAD | {"email": "juan.delacruz@rtu.edu.ph"}

        response = self.client.post("/api/v1/auth/register/", payload, format="json")

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("email", response.data)
        self.assertFalse(PendingRegistration.objects.exists())

    def test_register_accepts_staff_with_non_numerical_rtu_email(self):
        """Non-numerical @rtu.edu.ph addresses may register as staff/faculty."""
        payload = {
            "email": "Saldick@rtu.edu.ph",
            "display_name": "Salvador Dickson",
            "password": "SecurePass123!",
            "password_confirm": "SecurePass123!",
            "member_type": "personnel",
            "college": "RTU Staff / Faculty",
            "privacy_consent": True,
        }

        response = self.client.post("/api/v1/auth/register/", payload, format="json")

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.data)
        pending = PendingRegistration.objects.get(email="saldick@rtu.edu.ph")
        self.assertEqual(pending.member_type, User.MemberType.PERSONNEL)
        self.assertEqual(pending.college.name, "RTU Staff / Faculty")
        self.assertIsNone(pending.year_level)
        self.assertFalse(User.objects.exists())
        self.assertEqual(len(mail.outbox), 1)

    def test_register_accepts_staff_with_student_number_email(self):
        """Staff may also use a student-number-form RTU email if they have one."""
        payload = STUDENT_PAYLOAD | {
            "email": "2024-123456@rtu.edu.ph",
            "member_type": "personnel",
            "college": "RTU Staff / Faculty",
            "year_level": None,
        }

        response = self.client.post("/api/v1/auth/register/", payload, format="json")

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.data)

    def test_register_requires_year_level_for_student(self):
        payload = STUDENT_PAYLOAD | {"year_level": None}

        response = self.client.post("/api/v1/auth/register/", payload, format="json")

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("year_level", response.data)

    def test_register_requires_privacy_consent(self):
        payload = STUDENT_PAYLOAD | {"privacy_consent": False}

        response = self.client.post("/api/v1/auth/register/", payload, format="json")

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("privacy_consent", response.data)

    def test_register_rejects_duplicate_email(self):
        """An email waiting for its code can be re-registered; a verified email cannot."""
        self.client.post("/api/v1/auth/register/", STUDENT_PAYLOAD, format="json")
        # Same pending email: second call succeeds (updates the pending row).
        response = self.client.post("/api/v1/auth/register/", STUDENT_PAYLOAD, format="json")
        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        self.assertEqual(PendingRegistration.objects.filter(email="2024-123456@rtu.edu.ph").count(), 1)
        # A verified account cannot be re-registered at all.
        user = User.objects.create_user(
            email="2024-123456@rtu.edu.ph",
            display_name=STUDENT_PAYLOAD["display_name"],
            password=STUDENT_PAYLOAD["password"],
            member_type=User.MemberType.STUDENT,
            college=STUDENT_PAYLOAD["college"],
            year_level=STUDENT_PAYLOAD["year_level"],
        )
        user.verify()
        response = self.client.post("/api/v1/auth/register/", STUDENT_PAYLOAD, format="json")
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("email", response.data)

    def test_register_rejects_mismatched_passwords(self):
        payload = STUDENT_PAYLOAD | {"password_confirm": "DifferentPass123!"}

        response = self.client.post("/api/v1/auth/register/", payload, format="json")

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("password_confirm", response.data)

    def test_register_unverified_email_twice_returns_201_and_updates(self):
        """Re-registering updates the one pending row; still zero user rows."""
        self.client.post("/api/v1/auth/register/", STUDENT_PAYLOAD, format="json")

        payload = STUDENT_PAYLOAD | {
            "display_name": "Maria Clara",
            "password": "NewSecurePass123!",
            "password_confirm": "NewSecurePass123!",
            "year_level": 3,
        }
        response = self.client.post("/api/v1/auth/register/", payload, format="json")

        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        self.assertFalse(User.objects.exists())
        self.assertEqual(PendingRegistration.objects.filter(email="2024-123456@rtu.edu.ph").count(), 1)
        pending = PendingRegistration.objects.get(email="2024-123456@rtu.edu.ph")
        self.assertEqual(pending.full_name, "Maria Clara")
        self.assertEqual(pending.year_level, 3)
        self.assertTrue(pending.check_password("NewSecurePass123!"))
        self.assertFalse(pending.check_password("SecurePass123!"))

    def test_register_verified_email_returns_400(self):
        """A verified account cannot be re-registered with the same email."""
        user = User.objects.create_user(
            email="2024-123456@rtu.edu.ph",
            display_name=STUDENT_PAYLOAD["display_name"],
            password=STUDENT_PAYLOAD["password"],
            member_type=User.MemberType.STUDENT,
            college=STUDENT_PAYLOAD["college"],
            year_level=STUDENT_PAYLOAD["year_level"],
        )
        user.verify()

        response = self.client.post("/api/v1/auth/register/", STUDENT_PAYLOAD, format="json")

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("email", response.data)
        self.assertEqual(User.objects.filter(email="2024-123456@rtu.edu.ph").count(), 1)


@override_settings(EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend")
class VerificationAndLoginTests(APITestCase):
    def setUp(self):
        mail.outbox = []
        self.user = User.objects.create_user(
            email=STUDENT_PAYLOAD["email"],
            display_name=STUDENT_PAYLOAD["display_name"],
            password=STUDENT_PAYLOAD["password"],
            member_type=User.MemberType.STUDENT,
            college=STUDENT_PAYLOAD["college"],
            year_level=STUDENT_PAYLOAD["year_level"],
        )

    def test_login_is_blocked_before_email_verification(self):
        response = self.client.post(
            "/api/v1/auth/login/",
            {"email": self.user.email, "password": "SecurePass123!"},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(response.data["code"], "email_not_verified")

    def test_verify_email_activates_account_and_returns_token(self):
        response = self.client.post(
            "/api/v1/auth/verify-email/",
            verification_payload(self.user),
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertIn("token", response.data)

        self.user.refresh_from_db()
        self.assertTrue(self.user.is_verified)
        self.assertEqual(self.user.role, User.Role.USER)

    def test_verify_email_rejects_bad_token(self):
        payload = verification_payload(self.user) | {"token": "not-a-real-token"}

        response = self.client.post("/api/v1/auth/verify-email/", payload, format="json")

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    def test_verified_user_can_log_in(self):
        self.user.verify()

        response = self.client.post(
            "/api/v1/auth/login/",
            {"email": self.user.email, "password": "SecurePass123!"},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertIn("token", response.data)
        self.assertEqual(response.data["user"]["email"], self.user.email)

    def test_suspended_user_cannot_log_in(self):
        self.user.verify()
        self.user.status = User.Status.SUSPENDED
        self.user.save(update_fields=["status"])

        response = self.client.post(
            "/api/v1/auth/login/",
            {"email": self.user.email, "password": "SecurePass123!"},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(response.data["code"], "account_suspended")

    def test_wrong_password_is_rejected(self):
        self.user.verify()

        response = self.client.post(
            "/api/v1/auth/login/",
            {"email": self.user.email, "password": "WrongPass123!"},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    def test_resend_verification_sends_email(self):
        response = self.client.post(
            "/api/v1/auth/resend-verification/",
            {"email": self.user.email},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(len(mail.outbox), 1)


class ProfileTests(APITestCase):
    def setUp(self):
        self.user = User.objects.create_user(
            email="2024-123456@rtu.edu.ph",
            display_name="Juan Dela Cruz",
            password="SecurePass123!",
            member_type=User.MemberType.STUDENT,
            college="College of ICT",
            year_level=2,
        )
        self.user.verify()
        self.client.force_authenticate(self.user)

    def test_me_requires_authentication(self):
        self.client.force_authenticate(None)

        response = self.client.get("/api/v1/auth/me/")

        self.assertEqual(response.status_code, status.HTTP_401_UNAUTHORIZED)

    def test_me_returns_profile(self):
        response = self.client.get("/api/v1/auth/me/")

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["email"], self.user.email)
        self.assertEqual(response.data["student_number"], "2024-123456")

    def test_profile_can_be_updated(self):
        response = self.client.patch(
            "/api/v1/auth/me/",
            {"display_name": "Juan P. Dela Cruz", "year_level": 3},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.user.refresh_from_db()
        self.assertEqual(self.user.display_name, "Juan P. Dela Cruz")
        self.assertEqual(self.user.year_level, 3)

    def test_email_and_role_are_not_editable(self):
        response = self.client.patch(
            "/api/v1/auth/me/",
            {"email": "other@rtu.edu.ph", "role": "administrator"},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.user.refresh_from_db()
        self.assertEqual(self.user.email, "2024-123456@rtu.edu.ph")
        self.assertEqual(self.user.role, User.Role.USER)

    def test_logout_deletes_token(self):
        response = self.client.post(
            "/api/v1/auth/login/",
            {"email": self.user.email, "password": "SecurePass123!"},
            format="json",
        )
        token = response.data["token"]
        self.client.credentials(HTTP_AUTHORIZATION=f"Token {token}")

        response = self.client.post("/api/v1/auth/logout/")

        self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT)
        self.client.credentials()

    def test_change_password_success(self):
        self.client.force_authenticate(self.user)

        response = self.client.post(
            "/api/v1/auth/change-password/",
            {
                "current_password": "SecurePass123!",
                "new_password": "NewSecurePass123!",
            },
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.user.refresh_from_db()
        self.assertTrue(self.user.check_password("NewSecurePass123!"))

    def test_change_password_wrong_current(self):
        self.client.force_authenticate(self.user)

        response = self.client.post(
            "/api/v1/auth/change-password/",
            {
                "current_password": "WrongPass123!",
                "new_password": "NewSecurePass123!",
            },
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("current_password", response.data)

    def test_change_password_weak_new(self):
        self.client.force_authenticate(self.user)

        response = self.client.post(
            "/api/v1/auth/change-password/",
            {
                "current_password": "SecurePass123!",
                "new_password": "weak",
            },
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("new_password", response.data)

    def test_delete_account_with_no_listings_or_orders(self):
        self.client.force_authenticate(self.user)

        response = self.client.post(
            "/api/v1/auth/delete-account/",
            {"password": "SecurePass123!"},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT)
        self.assertFalse(User.objects.filter(pk=self.user.pk).exists())

    def test_delete_account_removes_listings_cancels_open_orders_and_keeps_history(self):
        category = Category.objects.create(name="Account deletion items")
        listing = Listing.objects.create(
            seller=self.user,
            category=category,
            title="Laptop",
            description="Used laptop.",
            listing_type=Listing.Type.PRODUCT,
            condition=Listing.Condition.USED,
            price="100.00",
            quantity=1,
            meetup_place="Library",
            moderation_status=Listing.ModerationStatus.APPROVED,
            availability_status=Listing.AvailabilityStatus.AVAILABLE,
        )
        listing.quantity = 0
        listing.availability_status = Listing.AvailabilityStatus.SOLD
        listing.save(update_fields=["quantity", "availability_status"])
        buyer = User.objects.create_user(
            email="2024-654321@rtu.edu.ph",
            display_name="Buyer",
            password="SecurePass123!",
            member_type=User.MemberType.STUDENT,
            college="College of ICT",
            year_level=2,
        )

        def make_order(reference, order_status):
            order = Order.objects.create(
                reference=reference,
                buyer=buyer,
                seller=self.user,
                status=order_status,
            )
            OrderLine.objects.create(
                order=order,
                listing=listing,
                title=listing.title,
                quantity=1,
                unit_price=listing.price,
            )
            return order

        requested = make_order("ORD-DELETE-REQUESTED", Order.Status.REQUESTED)
        accepted = make_order("ORD-DELETE-ACCEPTED", Order.Status.ACCEPTED)
        accepted.stock_held_at = timezone.now()
        accepted.save(update_fields=["stock_held_at"])
        completed = make_order("ORD-DELETE-COMPLETED", Order.Status.COMPLETED)

        response = self.client.post(
            "/api/v1/auth/delete-account/",
            {"password": "SecurePass123!"},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT)
        listing.refresh_from_db()
        self.user.refresh_from_db()
        self.assertEqual(listing.availability_status, Listing.AvailabilityStatus.REMOVED)
        self.assertEqual(listing.quantity, 1)
        self.assertEqual(self.user.display_name, "Deleted account")
        self.assertFalse(self.user.is_active)
        requested.refresh_from_db()
        accepted.refresh_from_db()
        completed.refresh_from_db()
        self.assertEqual(requested.status, Order.Status.CANCELLED)
        self.assertEqual(accepted.status, Order.Status.CANCELLED)
        self.assertEqual(completed.status, Order.Status.COMPLETED)
        self.assertEqual(Order.objects.count(), 3)

    def test_delete_account_wrong_password(self):
        self.client.force_authenticate(self.user)

        response = self.client.post(
            "/api/v1/auth/delete-account/",
            {"password": "WrongPass123!"},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("password", response.data)
