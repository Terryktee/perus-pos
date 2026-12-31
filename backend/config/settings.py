"""Settings are environment-driven. Production refuses to start with insecure defaults."""

import os
import sys
from datetime import timedelta
from pathlib import Path
from urllib.parse import unquote, urlparse

from django.core.exceptions import ImproperlyConfigured

BASE_DIR = Path(__file__).resolve().parent.parent


def env_bool(name, default=False):
    return os.environ.get(name, str(default)).strip().lower() in {"1", "true", "yes", "on"}


def env_list(name, default=""):
    return [v.strip() for v in os.environ.get(name, default).split(",") if v.strip()]


DEBUG = env_bool("DJANGO_DEBUG", False)
TESTING = "test" in sys.argv[1:2]
DEV = DEBUG or TESTING

SECRET_KEY = os.environ.get("DJANGO_SECRET_KEY", "")
FIELD_ENCRYPTION_KEYS = env_list("FIELD_ENCRYPTION_KEYS")  # newest first; older keys still decrypt
if DEV:
    SECRET_KEY = SECRET_KEY or "development-only-secret-key-never-use-in-production"
    FIELD_ENCRYPTION_KEYS = FIELD_ENCRYPTION_KEYS or ["ZGV2LW9ubHktZW5jcnlwdGlvbi1rZXktMzItYnl0ZXM="]
if not SECRET_KEY or not FIELD_ENCRYPTION_KEYS:
    raise ImproperlyConfigured("DJANGO_SECRET_KEY and FIELD_ENCRYPTION_KEYS are required outside DEBUG.")

ALLOWED_HOSTS = env_list("DJANGO_ALLOWED_HOSTS", "localhost,127.0.0.1,testserver" if DEV else "")
CORS_ALLOWED_ORIGINS = env_list("CORS_ALLOWED_ORIGINS", "http://localhost:3000" if DEV else "")
CORS_ALLOW_HEADERS = ["accept", "authorization", "content-type", "x-business-id", "x-request-id"]
CORS_EXPOSE_HEADERS = ["x-request-id"]

PUBLIC_API_URL = os.environ.get("PUBLIC_API_URL", "http://localhost:8000").rstrip("/")
# Production addresses these providers hand out on approval. They are not published, so there is no default.
ECOCASH_LIVE_URL = os.environ.get("ECOCASH_LIVE_URL", "").rstrip("/")
ZIMSWITCH_LIVE_URL = os.environ.get("ZIMSWITCH_LIVE_URL", "").rstrip("/")
FRONTEND_URL = os.environ.get("FRONTEND_URL", "http://localhost:3000").rstrip("/")

LOCAL_APPS = [
    f"perus.{name}"
    for name in (
        "core audit accounts businesses devices catalog inventory purchasing customers sales "
        "restaurants payments messaging integrations synchronization reporting "
        "fiscalisation subscriptions support notifications intelligence"
    ).split()
]
INSTALLED_APPS = [
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "corsheaders",
    "rest_framework",
    "django_filters",
    "drf_spectacular",
    *LOCAL_APPS,
]
MIDDLEWARE = [
    "perus.core.middleware.RequestIdMiddleware",
    "django.middleware.security.SecurityMiddleware",
    "corsheaders.middleware.CorsMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]
# Every request authenticates with a header, never a cookie, so there is nothing for CSRF to forge.
SILENCED_SYSTEM_CHECKS = ["security.W003"]
ROOT_URLCONF = "config.urls"
WSGI_APPLICATION = "config.wsgi.application"
TEMPLATES = [{"BACKEND": "django.template.backends.django.DjangoTemplates", "APP_DIRS": True}]


def database_from_url(url):
    p = urlparse(url)
    if p.scheme not in {"postgres", "postgresql"}:
        raise ImproperlyConfigured("DATABASE_URL must be a postgresql:// URL.")
    return {
        "ENGINE": "django.db.backends.postgresql",
        "NAME": unquote(p.path.lstrip("/")),
        "USER": unquote(p.username or ""),
        "PASSWORD": unquote(p.password or ""),
        "HOST": p.hostname or "",
        "PORT": str(p.port or ""),
        "CONN_MAX_AGE": 60,
        "CONN_HEALTH_CHECKS": True,
        "OPTIONS": {"sslmode": os.environ.get("DATABASE_SSLMODE", "prefer" if DEV else "require")},
    }


if os.environ.get("DATABASE_URL"):
    DATABASES = {"default": database_from_url(os.environ["DATABASE_URL"])}
elif "spectacular" in sys.argv[1:2]:
    # Schema generation reads integer field ranges from the DB backend without connecting; match
    # PostgreSQL so `manage.py spectacular` produces identical output locally and in CI.
    DATABASES = {"default": {"ENGINE": "django.db.backends.postgresql", "NAME": "perus"}}
elif DEV:
    # SQLite is a development and test convenience only. IMMEDIATE transactions take the write
    # lock up front, so read-modify-write services are serialised just as row locks do on Postgres.
    DATABASES = {
        "default": {
            "ENGINE": "django.db.backends.sqlite3",
            "NAME": os.environ.get("PERUS_DEV_DB", BASE_DIR / "dev.sqlite3"),
            "OPTIONS": {
                "transaction_mode": "IMMEDIATE",
                "timeout": 20,
                "init_command": "PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;",
            },
            # Concurrency tests need a file: an in-memory database has a single connection.
            "TEST": {"NAME": os.environ.get("PERUS_TEST_DB_FILE")},
        }
    }
else:
    raise ImproperlyConfigured("DATABASE_URL (PostgreSQL) is required outside DEBUG.")

# Rate limits need a cache shared by every worker process.
if os.environ.get("REDIS_URL"):
    CACHES = {
        "default": {
            "BACKEND": "django.core.cache.backends.redis.RedisCache",
            "LOCATION": os.environ["REDIS_URL"],
        }
    }
elif DEV:
    CACHES = {"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}}
else:
    CACHES = {
        "default": {
            "BACKEND": "django.core.cache.backends.db.DatabaseCache",
            "LOCATION": "perus_cache",
        }
    }

AUTH_USER_MODEL = "accounts.User"
PASSWORD_HASHERS = [
    "django.contrib.auth.hashers.Argon2PasswordHasher",
    "django.contrib.auth.hashers.PBKDF2PasswordHasher",
]
if TESTING:
    PASSWORD_HASHERS = ["django.contrib.auth.hashers.MD5PasswordHasher"]
AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {
        "NAME": "django.contrib.auth.password_validation.MinimumLengthValidator",
        "OPTIONS": {"min_length": 10},
    },
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]
ACCESS_TOKEN_TTL = timedelta(minutes=int(os.environ.get("ACCESS_TOKEN_MINUTES", 15)))
REFRESH_TOKEN_TTL = timedelta(days=int(os.environ.get("REFRESH_TOKEN_DAYS", 14)))
POS_SESSION_TTL = timedelta(hours=int(os.environ.get("POS_SESSION_HOURS", 14)))

REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": ["perus.accounts.authentication.PerusAuthentication"],
    "DEFAULT_PERMISSION_CLASSES": ["rest_framework.permissions.IsAuthenticated"],
    "DEFAULT_RENDERER_CLASSES": ["perus.core.renderers.ApiRenderer"],
    "DEFAULT_PARSER_CLASSES": ["rest_framework.parsers.JSONParser"],
    "DEFAULT_PAGINATION_CLASS": "perus.core.pagination.Pagination",
    "DEFAULT_FILTER_BACKENDS": [
        "django_filters.rest_framework.DjangoFilterBackend",
        "rest_framework.filters.SearchFilter",
        "rest_framework.filters.OrderingFilter",
    ],
    "DEFAULT_SCHEMA_CLASS": "drf_spectacular.openapi.AutoSchema",
    "DEFAULT_THROTTLE_CLASSES": [
        "rest_framework.throttling.AnonRateThrottle",
        "rest_framework.throttling.UserRateThrottle",
        "rest_framework.throttling.ScopedRateThrottle",
    ],
    "DEFAULT_THROTTLE_RATES": {
        "anon": os.environ.get("THROTTLE_ANON", "60/min"),
        "user": os.environ.get("THROTTLE_USER", "1200/min"),
        "auth": os.environ.get("THROTTLE_AUTH", "10/min"),
        "webhook": os.environ.get("THROTTLE_WEBHOOK", "1200/min"),
    },
    # Number of trusted reverse proxies; without it X-Forwarded-For could be spoofed past throttles.
    "NUM_PROXIES": int(os.environ.get("TRUSTED_PROXY_COUNT", 0)),
    "EXCEPTION_HANDLER": "perus.core.errors.exception_handler",
    "TEST_REQUEST_DEFAULT_FORMAT": "json",
    "UNAUTHENTICATED_USER": None,
}
if TESTING:
    REST_FRAMEWORK["DEFAULT_THROTTLE_RATES"] = dict.fromkeys(["anon", "user", "auth", "webhook"], "100000/min")

SPECTACULAR_SETTINGS = {
    "TITLE": "Perus API",
    "VERSION": "1.0.0",
    "DESCRIPTION": "Perus POS cloud API. Money is a decimal string; quantities have three decimals.",
    "SERVE_INCLUDE_SCHEMA": False,
    "SCHEMA_PATH_PREFIX": "/api/v1",
    "COMPONENT_SPLIT_REQUEST": True,
}

EMAIL_BACKEND = os.environ.get(
    "EMAIL_BACKEND",
    "django.core.mail.backends.console.EmailBackend" if DEV else "django.core.mail.backends.smtp.EmailBackend",
)
EMAIL_HOST = os.environ.get("EMAIL_HOST", "localhost")
EMAIL_PORT = int(os.environ.get("EMAIL_PORT", 587))
EMAIL_HOST_USER = os.environ.get("EMAIL_HOST_USER", "")
EMAIL_HOST_PASSWORD = os.environ.get("EMAIL_HOST_PASSWORD", "")
EMAIL_USE_TLS = env_bool("EMAIL_USE_TLS", True)
EMAIL_TIMEOUT = 15
EMAIL_FILE_PATH = os.environ.get("EMAIL_FILE_PATH")  # only for the file backend, in tests
DEFAULT_FROM_EMAIL = os.environ.get("DEFAULT_FROM_EMAIL", "Perus <no-reply@localhost>")

# Where mail sent by Perus itself comes back: imaps://user:password@host:993
BOUNCE_MAILBOX = os.environ.get("BOUNCE_MAILBOX", "")

LANGUAGE_CODE = "en-gb"
TIME_ZONE = "UTC"
USE_TZ = True
MEDIA_URL = "/media/"
MEDIA_ROOT = Path(os.environ.get("MEDIA_ROOT", BASE_DIR / "media"))
# Support attachments and imported files. Must never be served by the web server.
PRIVATE_MEDIA_ROOT = Path(os.environ.get("PRIVATE_MEDIA_ROOT", BASE_DIR / "private_media"))
DATA_UPLOAD_MAX_MEMORY_SIZE = 6 * 1024 * 1024
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

if not DEV:
    SECURE_SSL_REDIRECT = env_bool("SECURE_SSL_REDIRECT", True)
    SECURE_HSTS_SECONDS = int(os.environ.get("SECURE_HSTS_SECONDS", 31536000))
    SECURE_HSTS_INCLUDE_SUBDOMAINS = True
    if env_bool("TRUST_X_FORWARDED_PROTO"):
        SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")

LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "filters": {"request": {"()": "perus.core.middleware.AddRequestId"}},
    "formatters": {"line": {"format": "%(asctime)s %(levelname)s %(name)s [%(request_id)s] %(message)s"}},
    "handlers": {"console": {"class": "logging.StreamHandler", "filters": ["request"], "formatter": "line"}},
    "root": {"handlers": ["console"], "level": "ERROR" if TESTING else "INFO"},
}
