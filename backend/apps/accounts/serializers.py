from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from rest_framework import serializers

from .models import College, CollegeAlias, PendingRegistration, User
from .validators import (
    normalize_email,
    student_number_from_email,
    validate_rtu_email,
)


class UserSerializer(serializers.ModelSerializer):
    is_verified = serializers.BooleanField(read_only=True)
    is_moderator = serializers.BooleanField(read_only=True)
    student_number = serializers.SerializerMethodField()
    # Kept as the plain name so existing clients keep reading a string; the
    # code is exposed alongside it for anything that needs a stable key.
    college = serializers.SerializerMethodField()
    college_code = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = (
            "id",
            "email",
            "display_name",
            "role",
            "is_moderator",
            "member_type",
            "college",
            "college_code",
            "year_level",
            "student_number",
            "contact_number",
            "profile_photo",
            "status",
            "is_verified",
            "date_joined",
        )
        read_only_fields = fields

    def get_student_number(self, obj: User) -> str | None:
        from .validators import student_number_from_email

        return student_number_from_email(obj.email)

    def get_college(self, obj: User) -> str | None:
        return obj.college.name if obj.college else None

    def get_college_code(self, obj: User) -> str | None:
        return obj.college.code if obj.college else None


class RegisterSerializer(serializers.Serializer):
    """AV-01 to AV-04: validate a sign-up and queue it for email verification.

    No User row is written here (AV-03): the details wait in PendingRegistration
    until the emailed code is used, so an abandoned or fake sign-up never
    reaches the Users and audit screen.
    """

    email = serializers.EmailField()
    display_name = serializers.CharField(max_length=120)
    password = serializers.CharField(write_only=True, trim_whitespace=False)
    password_confirm = serializers.CharField(write_only=True, trim_whitespace=False)
    member_type = serializers.ChoiceField(choices=User.MemberType.choices)
    college = serializers.CharField(max_length=150)
    year_level = serializers.IntegerField(min_value=1, max_value=6, required=False, allow_null=True)
    contact_number = serializers.CharField(
        max_length=20, required=False, allow_blank=True, default=""
    )
    privacy_consent = serializers.BooleanField()

    def validate_email(self, value: str) -> str:
        value = normalize_email(value)
        if User.objects.filter(email=value, verified_at__isnull=False).exists():
            raise serializers.ValidationError("An account with this email already exists.")
        return value

    def validate(self, attrs):
        member_type = attrs["member_type"]

        # AV-01/AV-02 and AV-04: official RTU address, student-number form.
        try:
            attrs["email"] = validate_rtu_email(attrs["email"], member_type)
        except DjangoValidationError as exc:
            raise serializers.ValidationError({"email": list(exc.messages)})

        if attrs["password"] != attrs["password_confirm"]:
            raise serializers.ValidationError(
                {"password_confirm": "The two passwords do not match."}
            )

        candidate = User(
            email=attrs["email"],
            display_name=attrs["display_name"],
            member_type=member_type,
        )
        try:
            validate_password(attrs["password"], user=candidate)
        except DjangoValidationError as exc:
            raise serializers.ValidationError({"password": list(exc.messages)})

        year_level = attrs.get("year_level")
        if member_type == User.MemberType.STUDENT and year_level is None:
            raise serializers.ValidationError(
                {"year_level": "Year level is required for students."}
            )
        if member_type != User.MemberType.STUDENT and year_level is not None:
            raise serializers.ValidationError(
                {"year_level": "Only students have a year level."}
            )

        raw_college = (attrs.get("college") or "").strip()
        if not raw_college:
            raise serializers.ValidationError(
                {"college": "Enter your college, institute, or office."}
            )
        # The college is a dimension row, not text: resolve the code, the name or
        # a synonym, and refuse anything unknown so a typo cannot create a
        # second row for an existing college.
        place = College.resolve(raw_college)
        if place is None:
            allowed = ", ".join(
                f"{code} ({name})" if code else name
                for code, name in College.objects.filter(is_active=True)
                .order_by("sort_order", "name")
                .values_list("code", "name")
            )
            raise serializers.ValidationError(
                {
                    "college": f"Unknown college '{raw_college}'."
                    + (f" Choose one of: {allowed}." if allowed else "")
                }
            )
        attrs["college"] = place

        # PR-02: the privacy notice must be accepted at registration.
        if not attrs["privacy_consent"]:
            raise serializers.ValidationError(
                {"privacy_consent": "You must accept the privacy notice to register."}
            )

        return attrs

    def create(self, validated_data):
        validated_data.pop("password_confirm")
        validated_data.pop("privacy_consent")

        email = validated_data["email"]

        # The account itself is only created once the emailed code is used.
        # Until then the sign-up waits here: re-registering the same email
        # updates this row instead of piling up duplicates, and an abandoned
        # sign-up leaves nothing in the users table.
        pending, _created = PendingRegistration.objects.update_or_create(
            email=email,
            defaults={
                "full_name": validated_data["display_name"],
                "student_number": student_number_from_email(email) or "",
                "member_type": validated_data["member_type"],
                "college": validated_data["college"],
                "year_level": validated_data.get("year_level"),
                "contact_number": validated_data.get("contact_number", "").strip(),
                "code_hash": "",  # a fresh code is issued by the view
                "otp_expires_at": None,
                "attempts": 0,
            },
        )
        pending.set_password(validated_data["password"])
        pending.save(update_fields=["password_hash"])
        # The view issues the 6-digit code and emails it, so that a failed
        # send can be reported instead of leaving a silent half-signup.
        return pending


class VerifyCodeSerializer(serializers.Serializer):
    """The email and code typed on the sign-up screen (AV-03).

    The address is held to the RTU rules here too, so the verification
    endpoint cannot be driven with an address registration would have refused.
    """

    email = serializers.EmailField()
    code = serializers.RegexField(
        r"^\d{6}$",
        error_messages={"invalid": "Enter the 6 digits from the email."},
    )

    def validate_email(self, value: str) -> str:
        try:
            return validate_rtu_email(value)
        except DjangoValidationError as exc:
            raise serializers.ValidationError(list(exc.messages))


class ResendCodeSerializer(serializers.Serializer):
    email = serializers.EmailField()


class VerifyEmailSerializer(serializers.Serializer):
    uid = serializers.CharField()
    token = serializers.CharField()


class ResendVerificationSerializer(serializers.Serializer):
    email = serializers.EmailField()


class LoginSerializer(serializers.Serializer):
    email = serializers.EmailField()
    password = serializers.CharField(write_only=True, trim_whitespace=False)


class PasswordResetRequestSerializer(serializers.Serializer):
    """AV-06: the address to send a reset code to."""

    email = serializers.EmailField()


class PasswordResetConfirmSerializer(serializers.Serializer):
    """AV-06: the code plus the new password."""

    email = serializers.EmailField()
    code = serializers.RegexField(
        r"^\d{6}$",
        error_messages={"invalid": "Enter the 6 digits from the email."},
    )
    password = serializers.CharField(write_only=True, trim_whitespace=False)
    password_confirm = serializers.CharField(write_only=True, trim_whitespace=False)

    def validate(self, attrs):
        if attrs["password"] != attrs["password_confirm"]:
            raise serializers.ValidationError(
                {"password_confirm": "The two passwords do not match."}
            )
        # Same validators the model uses, so a reset cannot install a password
        # that sign-up would have refused.
        candidate = User(email=attrs["email"])
        try:
            validate_password(attrs["password"], user=candidate)
        except DjangoValidationError as exc:
            raise serializers.ValidationError({"password": list(exc.messages)})
        return attrs


class ProfileUpdateSerializer(serializers.ModelSerializer):
    """AV-07/AV-08: editable profile fields. Email and role are not editable."""

    # `college` is a FK, but the Edit profile form only has the college/program
    # display name (e.g. "BS Information Technology"). Accept either a numeric
    # pk or a display label and resolve labels via College.name / CollegeAlias.
    # A value that cannot be resolved is left untouched (never nulls out an
    # existing college silently); an explicit null/blank unsets it.
    college = serializers.CharField(
        required=False, allow_blank=True, allow_null=True, write_only=True
    )

    _COLLEGE_NOT_SENT = object()

    class Meta:
        model = User
        fields = ("display_name", "college", "year_level", "contact_number", "profile_photo")

    def validate_college(self, value):
        if value in (None, ""):
            return None
        # A numeric pk is accepted directly.
        try:
            return int(value)
        except (TypeError, ValueError):
            pass
        # Resolve a display label / alias to a college pk.
        normalized = " ".join(str(value).split()).casefold()
        college = (
            College.objects.filter(name__iexact=value).first()
            or CollegeAlias.objects.filter(text=normalized).first()
        )
        return college.id if college else self._COLLEGE_NOT_SENT

    def validate(self, attrs):
        year_level = attrs.get("year_level", self.instance.year_level)
        if self.instance.member_type == User.MemberType.STUDENT and year_level is None:
            raise serializers.ValidationError(
                {"year_level": "Year level is required for students."}
            )
        if self.instance.member_type != User.MemberType.STUDENT and year_level is not None:
            raise serializers.ValidationError(
                {"year_level": "Only students have a year level."}
            )
        return attrs

    def validate_profile_photo(self, value):
        if value and value.size > 5 * 1024 * 1024:
            raise serializers.ValidationError("The photo must be 5 MB or smaller.")
        return value

    def update(self, instance, validated_data):
        college_id = validated_data.pop("college", self._COLLEGE_NOT_SENT)
        if college_id is not self._COLLEGE_NOT_SENT:
            instance.college_id = college_id
        return super().update(instance, validated_data)


class ChangePasswordSerializer(serializers.Serializer):
    current_password = serializers.CharField(write_only=True, trim_whitespace=False)
    new_password = serializers.CharField(write_only=True, trim_whitespace=False)

    def validate_current_password(self, value):
        user = self.context["request"].user
        if not user.check_password(value):
            raise serializers.ValidationError("Your current password is incorrect.")
        return value

    def validate_new_password(self, value):
        user = self.context["request"].user
        try:
            validate_password(value, user=user)
        except DjangoValidationError as exc:
            raise serializers.ValidationError(list(exc.messages))
        return value


class DeleteAccountSerializer(serializers.Serializer):
    password = serializers.CharField(write_only=True, trim_whitespace=False)

    def validate_password(self, value):
        user = self.context["request"].user
        if not user.check_password(value):
            raise serializers.ValidationError("Your password is incorrect.")
        return value
