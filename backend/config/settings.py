"""
Django settings for the RTU Tindahan project.

Values that differ per machine or per deployment are read from backend/.env.
Copy .env.example to .env before running the project. The defaults below are
safe for local development only.

Reference: https://docs.djangoproject.com/en/5.2/topics/settings/
"""

import os
import sys
from pathlib import Path

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent

# Load backend/.env (the file is gitignored).
load_dotenv(BASE_DIR / ".env")


def env_bool(name: str, default: bool = False) -> bool:
    """Read a boolean from the environment: 1/true/yes/on are True."""
    value = os.getenv(name)
    if value is None:
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


def env_list(name: str, default: str = "") -> list[str]:
    """Read a comma-separated list from the environment."""
    value = os.getenv(name, default)
    return [item.strip() for item in value.split(",") if item.strip()]


# ---------------------------------------------------------------------------
# Core
# ---------------------------------------------------------------------------

SECRET_KEY = os.getenv(
    "DJANGO_SECRET_KEY",
    "django-insecure-CHANGE-ME-in-dot-env-this-key-is-for-development-only",
)

DEBUG = env_bool("DJANGO_DEBUG", True)

ALLOWED_HOSTS = env_list("DJANGO_ALLOWED_HOSTS", "localhost,127.0.0.1")

# The React dev server. Used for CORS, CSRF, and verification email links.
FRONTEND_URL = os.getenv("FRONTEND_URL", "http://localhost:5173")

CSRF_TRUSTED_ORIGINS = env_list("DJANGO_CSRF_TRUSTED_ORIGINS", FRONTEND_URL)

# Behind a TLS-terminating proxy (the Cloudflare tunnel, Tailscale serve) the
# request arrives over http and the proxy reports https in this header. Django
# has to trust it at all times, not only when DEBUG is off: otherwise
# build_absolute_uri() hands out http:// photo links, which an https frontend
# refuses to load as mixed content. Harmless locally, where the header is absent.
SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")

# ---------------------------------------------------------------------------
# Applications
# ---------------------------------------------------------------------------

INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    # Third party
    "rest_framework",
    "rest_framework.authtoken",
    "corsheaders",
    # Local apps
    "apps.accounts",
    "apps.catalog",
    "apps.screening",
    "apps.store",
    "apps.orders",
    "apps.messaging",
    "apps.favorites",
    "apps.reviews",
    "apps.forum",
    "apps.notifications",
    "apps.audit",
    "apps.appeals",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    # Serve static files (admin CSS, etc.) through gunicorn in production.
    "whitenoise.middleware.WhiteNoiseMiddleware",
    # The API answers through a tunnel from a home connection: compress JSON
    # before it leaves so a listing feed costs a fraction of the bytes.
    "django.middleware.gzip.GZipMiddleware",
    "corsheaders.middleware.CorsMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "config.urls"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    },
]

WSGI_APPLICATION = "config.wsgi.application"

# ---------------------------------------------------------------------------
# Database
#
# PostgreSQL is the approved stack. If POSTGRES_DB is not set (for example on
# a fresh clone before .env is created), fall back to SQLite so that
# `manage.py check` and the test suite run without a database server.
# ---------------------------------------------------------------------------

if os.getenv("POSTGRES_DB"):
    DATABASES = {
        "default": {
            "ENGINE": "django.db.backends.postgresql",
            "NAME": os.getenv("POSTGRES_DB"),
            "USER": os.getenv("POSTGRES_USER", ""),
            "PASSWORD": os.getenv("POSTGRES_PASSWORD", ""),
            "HOST": os.getenv("POSTGRES_HOST", "localhost"),
            "PORT": os.getenv("POSTGRES_PORT", "5432"),
            "CONN_MAX_AGE": 60,
        }
    }
else:
    DATABASES = {
        "default": {
            "ENGINE": "django.db.backends.sqlite3",
            "NAME": BASE_DIR / "db.sqlite3",
            # IMMEDIATE takes the write lock when the transaction opens instead of
            # when it first writes. Without it, a transaction that reads first (our
            # order-reference lookup) and writes second can find, at write time,
            # that another connection committed in between — SQLite answers
            # SQLITE_BUSY at once, busy_timeout does not apply, and the request
            # becomes a 500. Measured: 14 of 24 simultaneous order requests failed
            # that way. With IMMEDIATE the second writer waits its turn.
            "OPTIONS": {"transaction_mode": "IMMEDIATE", "timeout": 20},
        }
    }

# ---------------------------------------------------------------------------
# Authentication
# ---------------------------------------------------------------------------

AUTH_USER_MODEL = "accounts.User"

AUTH_PASSWORD_VALIDATORS = [
    {
        "NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator",
    },
    {
        "NAME": "django.contrib.auth.password_validation.MinimumLengthValidator",
    },
    {
        "NAME": "django.contrib.auth.password_validation.CommonPasswordValidator",
    },
    {
        "NAME": "django.contrib.auth.password_validation.NumericPasswordValidator",
    },
]

# SE-05: a session expires after 30 minutes without activity.
SESSION_COOKIE_AGE = 60 * 30
SESSION_SAVE_EVERY_REQUEST = True

# SE-05: email verification links stay valid for 24 hours.
PASSWORD_RESET_TIMEOUT = 60 * 60 * 24

# ---------------------------------------------------------------------------
# Login lockout (failed attempt protection)
# ---------------------------------------------------------------------------
LOGIN_COOLDOWN_AFTER = int(os.getenv("LOGIN_COOLDOWN_AFTER", "5"))
# SE-05 says five failures in a row locks the account for fifteen minutes, so
# that is the default. It is deliberately not a soft 60-second pause: the panel
# asked for fifteen minutes and the number should be the one they asked for.
# `manage.py unlock_login <email>` clears it when a demo needs rescuing.
LOGIN_COOLDOWN_SECONDS = int(os.getenv("LOGIN_COOLDOWN_SECONDS", "900"))
LOGIN_RESTRICT_AFTER = int(os.getenv("LOGIN_RESTRICT_AFTER", "7"))
LOGIN_RESTRICT_SECONDS = int(os.getenv("LOGIN_RESTRICT_SECONDS", "900"))
LOGIN_ATTEMPT_WINDOW_HOURS = int(os.getenv("LOGIN_ATTEMPT_WINDOW_HOURS", "24"))

# ---------------------------------------------------------------------------
# Django REST Framework
# ---------------------------------------------------------------------------

REST_FRAMEWORK = {
    # The client needs a machine-readable code beside the prose, so an idle
    # session (SE-05) can be told apart from an aged-out token.
    "EXCEPTION_HANDLER": "config.api_errors.code_enriched_exception_handler",
    "DEFAULT_AUTHENTICATION_CLASSES": [
        # AV-06 hardening: a token older than AUTH_TOKEN_TTL_DAYS is refused.
        # The format is unchanged, so the React client needed no edit.
        "apps.accounts.authentication.ExpiringTokenAuthentication",
        "rest_framework.authentication.SessionAuthentication",
    ],
    "DEFAULT_PERMISSION_CLASSES": [
        "rest_framework.permissions.IsAuthenticated",
    ],
    "DEFAULT_PAGINATION_CLASS": "rest_framework.pagination.PageNumberPagination",
    "PAGE_SIZE": 20,
    "DEFAULT_RENDERER_CLASSES": [
        "rest_framework.renderers.JSONRenderer",
    ]
    + (["rest_framework.renderers.BrowsableAPIRenderer"] if DEBUG else []),
    # SE-05: limit repeated failed log-ins and abusive sign-up calls.
    "DEFAULT_THROTTLE_RATES": {
        "login": os.getenv("THROTTLE_LOGIN", "30/min"),
        "register": os.getenv("THROTTLE_REGISTER", "10/hour"),
        "verify": os.getenv("THROTTLE_VERIFY", "20/hour"),
        "password-reset": os.getenv("THROTTLE_PASSWORD_RESET", "5/hour"),
        "login-status": os.getenv("THROTTLE_LOGIN_STATUS", "60/min"),
        "suspension-appeal": os.getenv("THROTTLE_SUSPENSION_APPEAL", "5/hour"),
        # Every create/update runs OCR and the vision gate before it answers, so
        # an unlimited loop of posts is a cheap CPU exhaustion. 60/hour is far
        # above any student's real posting rate and far below useful for an
        # attacker.
        "listing-write": os.getenv("THROTTLE_LISTING_WRITE", "60/hour"),
    },
}

# AV-06: how long a sign-in lasts. Zero disables the check (the old behaviour).
AUTH_TOKEN_TTL_DAYS = int(os.getenv("AUTH_TOKEN_TTL_DAYS", "14") or 0)

# SE-05: a session ends after 30 minutes without a request. 0 turns the idle
# check off and leaves only the token lifetime above.
AUTH_IDLE_MINUTES = int(os.getenv("AUTH_IDLE_MINUTES", "30") or 0)
# How often the activity stamp is refreshed, in seconds. Small enough that the
# window is honest, large enough that a polling screen writes once a minute.
AUTH_IDLE_TOUCH_SECONDS = int(os.getenv("AUTH_IDLE_TOUCH_SECONDS", "60") or 0)

# DEFENSE FALLBACK ONLY. When the mail transport cannot deliver (a sender
# account blocked upstream, for example), this echoes the 6-digit code in the
# register/resend responses so the sign-up demo can still complete on stage.
# It is OFF by default and must stay off in normal operation — a response
# carrying the live code is a complete account-takeover of any pending e-mail.
AUTH_OTP_DEMO = env_bool("AUTH_OTP_DEMO", False)

# PR-05: how long a finished record is kept. Two years is the working default;
# the SRS (Appendix B.2) leaves the number to the University, so it is a setting
# and not a constant. 0 disables the purge entirely.
# OT-12: how long an unanswered request waits before it cancels itself. The
# seller is not obliged to sit on a request, and the buyer should not be left
# holding one that nobody answered.
ORDER_REQUEST_TTL_HOURS = int(os.getenv("ORDER_REQUEST_TTL_HOURS", "48") or 0)

DATA_RETENTION_DAYS = int(os.getenv("DATA_RETENTION_DAYS", "730") or 0)
# Read notifications are housekeeping, not records: they go after a quarter.
NOTIFICATION_RETENTION_DAYS = int(os.getenv("NOTIFICATION_RETENTION_DAYS", "90") or 0)

# ---------------------------------------------------------------------------
# CORS (the React app runs on a different port during development)
# ---------------------------------------------------------------------------

CORS_ALLOWED_ORIGINS = env_list(
    "DJANGO_CORS_ALLOWED_ORIGINS",
    "http://localhost:5173,http://127.0.0.1:5173",
)
CORS_ALLOW_CREDENTIALS = True
# A CSV download names itself in Content-Disposition; without this the browser
# hides the header from JavaScript and the saved file loses its name.
CORS_EXPOSE_HEADERS = ["Content-Disposition"]

# ---------------------------------------------------------------------------
# RTU identity rules
#
# Appendix B of the SRS still lists the official email format as "to confirm".
# These settings make the rule configurable without a code change.
# ---------------------------------------------------------------------------

RTU_EMAIL_DOMAIN = os.getenv("RTU_EMAIL_DOMAIN", "rtu.edu.ph")

# BD-07: the default feed's hybrid score. A save is worth more than a view (it is
# a decision, not a glance), a sale is worth most, and every point of popularity
# halves every FEED_HALF_LIFE_HOURS so new listings are not buried for long.
# These are knobs, not constants: the panel can be asked "why is this first?" and
# the answer is four numbers. FEED_RELEVANCE_WEIGHT applies only when searching.
FEED_WEIGHT_SAVE = float(os.getenv("FEED_WEIGHT_SAVE", "3"))
FEED_WEIGHT_VIEW = float(os.getenv("FEED_WEIGHT_VIEW", "0.5"))
FEED_WEIGHT_SOLD = float(os.getenv("FEED_WEIGHT_SOLD", "4"))
FEED_RELEVANCE_WEIGHT = float(os.getenv("FEED_RELEVANCE_WEIGHT", "6"))
FEED_HALF_LIFE_HOURS = float(os.getenv("FEED_HALF_LIFE_HOURS", "72"))

# Students register with their student number in the local part.
RTU_STUDENT_EMAIL_REGEX = os.getenv(
    "RTU_STUDENT_EMAIL_REGEX",
    r"^(?P<student_number>\d{4}-\d{6})@rtu\.edu\.ph$",
)

# ---------------------------------------------------------------------------
# Content screening (AI-01 to AI-16)
#
# Which implementation answers is decided here, from backend/.env, and nowhere
# else: no request data can choose a provider.
#
# Nothing in the screening path calls a network or holds a vendor account. That
# is a project requirement, not an accident: the AI is the team's own model
# (`ml/`), served from a local artifact, and the site must screen correctly with
# the campus network unplugged.
#
# Walkthrough: docs/policy/SCREENING.md
# ---------------------------------------------------------------------------

SCREENING_PROVIDER = os.getenv("LLM_PROVIDER", "local").strip().lower()
# `load_dotenv()` above puts the machine's provider into the suite, so a laptop
# with LLM_PROVIDER=local would make every listing test depend on the artifact.
# Tests that want a real provider pin it themselves with @override_settings.
if "test" in sys.argv:
    SCREENING_PROVIDER = "stub"
    # 365 tests create accounts, and PBKDF2 at default work factor is most of
    # the suite's wall time (a 60-test app took two minutes alone). MD5 is the
    # documented Django speed-up for the test runner only: it changes nothing
    # about what is measured, and no test asserts a hash format.
    PASSWORD_HASHERS = ["django.contrib.auth.hashers.MD5PasswordHasher"]

# When the provider cannot answer (missing artifact, wrong scikit-learn, a model
# with labels this build does not know), fall back to the deterministic rules
# instead of leaving the listing unscreened. Safe only because screening never
# publishes: a moderator still approves everything. See docs/policy/SCREENING.md.
SCREENING_FALLBACK = env_bool("LLM_FALLBACK", True)

# ---------------------------------------------------------------------------
# Photo text (OCR) — the picture half of the gate
#
# The attack this platform sees is text inside a picture: a screenshot offering
# an answer key, a photo of a forged COR, a chat naming a student. `apps/screening/
# ocr.py` reads those letters with tesseract (measured here at 0.14-0.19 s per
# 900 px photo, ~40 MB RSS) and the words go through the same provider as a
# listing's own text. No network, no model, nothing leaves the machine.
#
# "enforce" reads up to SCREENING_OCR_MAX photos per submission and fails closed
# (a photo that cannot be read is held); "off" turns it back into text-only
# screening, which the suite uses unless a test opts in.
# ---------------------------------------------------------------------------
SCREENING_OCR = (os.getenv("SCREENING_OCR", "enforce") or "off").strip().lower()
SCREENING_OCR_MAX = int(os.getenv("SCREENING_OCR_MAX", "2") or 0)
# A screenshot is read in a fifth of a second; this bound only exists so a
# pathological image cannot hold the seller's request open.
SCREENING_OCR_TIMEOUT = float(os.getenv("SCREENING_OCR_TIMEOUT", "5"))
SCREENING_OCR_LANG = (os.getenv("SCREENING_OCR_LANG", "eng") or "eng").strip()
# Blank means "find it": PATH first, then the side-loaded tree under ~/opt.
SCREENING_OCR_CMD = os.getenv("SCREENING_OCR_CMD", "").strip()
SCREENING_OCR_LIB = os.getenv("SCREENING_OCR_LIB", "").strip()
SCREENING_OCR_DATA = os.getenv("SCREENING_OCR_DATA", "").strip()
if "test" in sys.argv:
    # The suite is offline and must not depend on a binary being installed; the
    # OCR tests switch this on themselves and stub the reader.
    SCREENING_OCR = "off"

# ---------------------------------------------------------------------------
# Photo content (CLIP) — what a picture shows, not what it says
#
# `apps/screening/clip.py` embeds a photo with a local CLIP ViT-B/32 ONNX export
# and compares it against the category prompts in `ml/artifacts/photo_prompts_v1.npz`.
# The model files (~150 MB) are not in git: `python ml/fetch_clip_model.py`.
#
#   enforce   judge the photo and fail closed when the model cannot load
#   off       no content judgement; OCR still reads the printed words
# ---------------------------------------------------------------------------
SCREENING_PHOTOS = (os.getenv("SCREENING_PHOTOS", "off") or "off").strip().lower()
SCREENING_PHOTOS_DIR = os.getenv("SCREENING_PHOTOS_DIR", "").strip()
SCREENING_PHOTOS_PROMPTS = os.getenv("SCREENING_PHOTOS_PROMPTS", "").strip()
# ONNX Runtime threads for the vision encoder. Two leaves the other cores for
# Django while a listing is being posted.
SCREENING_PHOTOS_THREADS = int(os.getenv("SCREENING_PHOTOS_THREADS", "2") or 2)
# Measured on a 10-photograph calibration set (2026-11-30, docs/policy/SCREENING.md 4d):
# a bottle of beer scored 0.998 and a holstered handgun 0.967, a vape 0.851; an
# ordinary backpack and a folded t-shirt (the two hardest clean cases) reached
# 0.670/0.674, and food, books, shoes and a laptop stayed at 0.01-0.41.
#
# The first thresholds (reject 0.95 / review 0.80) were placed above the vape,
# which put a real violation in the hold queue instead of rejecting it: a
# vibrator photographed and posted on 2026-12-01 scored 0.888 and came out
# "needs review" — one notch short of rejected. Everything else in that batch
# (beer 0.999, vape pods 0.999, answer key 0.981, weapon 0.978, drugs 0.999)
# rejected, and the clean items in the same database topped out at 0.250.
#
# So reject sits at 0.80 — below the vibrator and the vape, above the two hard
# negatives at 0.674 — and the hold band runs 0.72-0.80, which is clear of those
# negatives and still catches a photo the encoder is uneasy about. A rejected
# photo is not final: AI-11 leaves the listing in the queue for a moderator to
# confirm or reverse.
#
# Eleven photos is a calibration, not a validation: `ml/train_photos.py` replaces
# these numbers with a probe trained on the team's own labelled photos.
SCREENING_PHOTOS_REJECT_AT = float(os.getenv("SCREENING_PHOTOS_REJECT_AT", "0.80"))
SCREENING_PHOTOS_REVIEW_AT = float(os.getenv("SCREENING_PHOTOS_REVIEW_AT", "0.72"))
if "test" in sys.argv:
    SCREENING_PHOTOS = "off"

# AI-12: below this confidence the item goes to a moderator whatever the
# provider answered. A clean guess is still a guess; 0.7 keeps an honest model's
# uncertainty in front of a person without turning every listing into a queue.
SCREENING_CONFIDENCE_FLOOR = float(os.getenv("LLM_CONFIDENCE_FLOOR", "0.7"))

# ---------------------------------------------------------------------------
# The project's own model (LLM_PROVIDER=local)
#
# `ml/train.py` trains a TF-IDF + logistic-regression pipeline over three
# labels (compliant / borderline / non_compliant) and writes one .joblib file.
# The artifact is not Python code, so its path is configuration: it lives
# beside the training scripts at the repository root, and a retrained model
# replaces the file without touching this file or providers.py.
#
# The three numbers are the decision boundaries `ml/evaluate.py` uses, kept in
# .env so they can be tuned against a labelled set without a code change.
# ---------------------------------------------------------------------------
SCREENING_ML_ARTIFACT = Path(
    os.getenv("SCREENING_ML_ARTIFACT")
    or (BASE_DIR.parent / "ml" / "artifacts" / "screening_model_v2.joblib")
)
# The three boundaries below were measured, not guessed: `ml/train_v2.py`
# tunes them on out-of-fold probabilities and writes
# `ml/artifacts/screening_model_v2.report.json`. Re-run it after a retrain and
# copy the numbers it prints; they move when the model or the dataset does.
#
# P(non_compliant) at or above this is a rejection (held for a moderator).
SCREENING_ML_REJECT_AT = float(os.getenv("SCREENING_ML_REJECT_AT", "0.65"))
# Below it, this much P(non_compliant) is still enough to hold the item.
# 0.10 was a tenth of a three-class model's mass — noise — and benign content
# scored 0.24-0.27 was being queued. 0.20 on the normalised 501-row set holds
# 40 benign rows instead of 52 at 0.15, and approves the same single prohibited
# row by mistake (out-of-fold check).
SCREENING_ML_REVIEW_NC_AT = float(os.getenv("SCREENING_ML_REVIEW_NC_AT", "0.20"))
# A borderline answer holds the item at this confidence.
SCREENING_ML_REVIEW_BL_AT = float(os.getenv("SCREENING_ML_REVIEW_BL_AT", "0.40"))
# A prohibited reading is an automatic rejection only when the model is
# confident of it: at or above SCREENING_ML_REJECT_CONFIDENCE (0.85). In the
# 0.50-0.84 band (SCREENING_ML_FLAG_CONFIDENCE) the item goes to Waiting for
# approval instead of an immediate rejection — an unsure model is not
# evidence, and a benign campus item is not a violation. (AI-12, AI-11)
SCREENING_ML_REJECT_CONFIDENCE = float(
    os.getenv("SCREENING_ML_REJECT_CONFIDENCE", "0.85")
)
SCREENING_ML_FLAG_CONFIDENCE = float(os.getenv("SCREENING_ML_FLAG_CONFIDENCE", "0.50"))
# Posts and comments are chat, not offers. `borderline` ("vague listing") must
# not hold "hello po", so a forum item is held on prohibited evidence only,
# and above listing noise. Scam patterns still reach the rule floor.
SCREENING_ML_POST_REVIEW_NC_AT = float(
    os.getenv("SCREENING_ML_POST_REVIEW_NC_AT", "0.35")
)
# AI-12's floor. A listing is commerce and keeps the stricter 0.70; a post or
# comment may publish on a clean read from 0.55, because a short greeting
# gives any three-class model less to be sure about.
SCREENING_POST_CONFIDENCE_FLOOR = float(
    os.getenv("SCREENING_POST_CONFIDENCE_FLOOR", "0.55")
)
# Auto-approve instead of holding: when the prohibited probability is this low
# and the term list did not fire (a `clean` verdict already means that), a low
# top-class confidence is the model being unsure between "ordinary" and "vague",
# not evidence of a problem. Without this, "hm?" or "up" sat in the queue only
# because no class reached 0.70.
SCREENING_LOW_RISK_NC = float(os.getenv("SCREENING_LOW_RISK_NC", "0.05"))
# Photo text gets its own review bar, measured rather than borrowed. Words read
# off a receipt are fragmentary, so the listing-text bar (0.20) put clean menus
# in the queue: on a 20-sample pass, clean photo text reached P(nc) 0.296 while
# every prohibited screenshot that the term list did not already catch scored
# 0.805 or higher. 0.45 sits between them with margin on both sides; a scam
# pattern still holds the photo through the rule floor.
SCREENING_ML_PHOTO_REVIEW_NC_AT = float(
    os.getenv("SCREENING_ML_PHOTO_REVIEW_NC_AT", "0.45")
)
# The guideline's prohibited-term and scam lists (the administrator's table,
# AI-10) run beside the model as a floor: a rule hit raises the answer to at
# least its own severity. A few-hundred-row model has gaps — it read a "Fake
# school ID" listing as compliant — and a banned word is not a judgement call.
# `LLM_RULES_FLOOR=False` demonstrates the bare model.
SCREENING_ML_RULES_FLOOR = env_bool("LLM_RULES_FLOOR", True)

# ---------------------------------------------------------------------------
# Email
#
# Three modes, chosen with EMAIL_MODE in .env:
#
#   console   Local development. The message is printed in the runserver
#             terminal instead of being sent. No account needed.
#   mailtrap  Local development against the Mailtrap sandbox. Nothing reaches
#             a real inbox; the message appears in the Mailtrap web inbox.
#             Use it for repeated sign-up tests without spending the sending
#             account's daily quota.
#   gmail     Deployed backend. Real delivery through Gmail SMTP with an App
#             Password. This is the mode the deployed backend runs.
#
# Credentials are shared by both SMTP modes: EMAIL_HOST_USER and
# EMAIL_HOST_PASSWORD. Leave EMAIL_MODE empty to keep the older behaviour,
# where EMAIL_BACKEND and the EMAIL_HOST_* keys are read directly.
#
# Step-by-step walkthrough: docs/setup/EMAIL-SETUP.md
# ---------------------------------------------------------------------------

EMAIL_MODE = os.getenv("EMAIL_MODE", "").strip().lower()

# Transport for each named mode. Anything not listed is read from .env.
EMAIL_TRANSPORTS = {
    "console": {
        "backend": "django.core.mail.backends.console.EmailBackend",
    },
    "mailtrap": {
        "backend": "django.core.mail.backends.smtp.EmailBackend",
        "host": "sandbox.smtp.mailtrap.io",
        "port": 2525,
        "use_tls": True,
    },
    "gmail": {
        "backend": "django.core.mail.backends.smtp.EmailBackend",
        "host": "smtp.gmail.com",
        "port": 587,
        "use_tls": True,
    },
}

_transport = EMAIL_TRANSPORTS.get(EMAIL_MODE)

if _transport:
    EMAIL_BACKEND = _transport["backend"]
    EMAIL_HOST = _transport.get("host", "")
    EMAIL_PORT = _transport.get("port", 587)
    EMAIL_USE_TLS = _transport.get("use_tls", True)
else:
    EMAIL_BACKEND = os.getenv(
        "EMAIL_BACKEND",
        "django.core.mail.backends.console.EmailBackend"
        if DEBUG
        else "django.core.mail.backends.smtp.EmailBackend",
    )
    EMAIL_HOST = os.getenv("EMAIL_HOST", "")
    EMAIL_PORT = int(os.getenv("EMAIL_PORT", "587"))
    EMAIL_USE_TLS = env_bool("EMAIL_USE_TLS", True)

EMAIL_HOST_USER = os.getenv("EMAIL_HOST_USER", "")
EMAIL_HOST_PASSWORD = os.getenv("EMAIL_HOST_PASSWORD", "")

# An SMTP server that accepts the connection and then goes quiet must not pin
# a gunicorn worker until its 30s timeout: the request would die with a 502
# instead of the honest 503 "email_send_failed" the register screen shows.
EMAIL_TIMEOUT = int(os.getenv("EMAIL_TIMEOUT", "10"))

# Gmail rejects a From address that is not the authenticated account, so the
# SMTP modes default the display address to that account. A team member who
# has a verified alias can still override DEFAULT_FROM_EMAIL in .env.
_DEFAULT_FROM = "RTU Tindahan <no-reply@rtu.edu.ph>"
if EMAIL_MODE in {"mailtrap", "gmail"} and EMAIL_HOST_USER:
    _DEFAULT_FROM = f"RTU Tindahan <{EMAIL_HOST_USER}>"

DEFAULT_FROM_EMAIL = os.getenv("DEFAULT_FROM_EMAIL", "").strip() or _DEFAULT_FROM

# ---------------------------------------------------------------------------
# Internationalization
# ---------------------------------------------------------------------------

LANGUAGE_CODE = "en-us"
TIME_ZONE = "Asia/Manila"
USE_I18N = True
USE_TZ = True

# ---------------------------------------------------------------------------
# Static and media files
# ---------------------------------------------------------------------------

STATIC_URL = "static/"
STATIC_ROOT = BASE_DIR / "staticfiles"

MEDIA_URL = "media/"
MEDIA_ROOT = BASE_DIR / "media"

# SE-06: image uploads only, with a size ceiling (5 MB, matching the prototype).
MAX_UPLOAD_SIZE = 5 * 1024 * 1024
DATA_UPLOAD_MAX_MEMORY_SIZE = MAX_UPLOAD_SIZE

# "Small sellers" sort: a verified student with at most this many approved,
# available listings. One number, one place to change it.
SMALL_SELLER_MAX_LISTINGS = int(os.getenv("SMALL_SELLER_MAX_LISTINGS", "3"))

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

# ---------------------------------------------------------------------------
# Nightly database copies (manage.py backup_database, docs/setup/BACKUP.md)
#
# Outside the repository on purpose: a backup inside the working tree gets
# committed, copied into the deploy, or wiped by the next `git clean`.
# ---------------------------------------------------------------------------
BACKUP_DIR = os.getenv("BACKUP_DIR", "~/backups/tindahan")
BACKUP_KEEP = int(os.getenv("BACKUP_KEEP", "14"))

# ---------------------------------------------------------------------------
# Production hardening (only active when DEBUG is off)
# ---------------------------------------------------------------------------

if not DEBUG:
    SECURE_SSL_REDIRECT = env_bool("DJANGO_SECURE_SSL_REDIRECT", True)
    SESSION_COOKIE_SECURE = True
    CSRF_COOKIE_SECURE = True
    SECURE_HSTS_SECONDS = 60 * 60 * 24 * 30
    SECURE_HSTS_INCLUDE_SUBDOMAINS = True
    SECURE_HSTS_PRELOAD = True
    # SECURE_PROXY_SSL_HEADER is set above, outside this block, so that photo
    # URLs stay https in the deployed build even while DEBUG is on.
    X_FRAME_OPTIONS = "DENY"
