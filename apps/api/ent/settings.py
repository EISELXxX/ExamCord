"""Settings for the local ENT application. Database credentials come from the launcher."""
import os
import sys
from pathlib import Path

from django.core.management.utils import get_random_secret_key

BASE_DIR = Path(__file__).resolve().parent.parent
DIST_DIR = BASE_DIR.parent / "web" / "dist"
TESTING = "test" in sys.argv
DEBUG = os.getenv("ENT_DEBUG") == "1"
ALLOWED_HOSTS = ["localhost", "127.0.0.1", "[::1]"]
# Registration never grants staff rights, even with a legacy launcher.
LOCAL_OWNER = False
INGEST_ROOT = BASE_DIR.parents[1] / ".local" / "runtime" / "ingest"
BOOKS_ROOT = BASE_DIR.parents[1] / ".local/books/Informatika-5-11"
# Each local installation opts in separately. The published pool must still pass
# the four-form assessment blueprint before an informatics exam can start.
FULL_EXAM_ENABLED = not TESTING and (INGEST_ROOT.parent / "informatics-exam.enabled").is_file()


def local_secret():
    key = os.getenv("DJANGO_SECRET_KEY")
    if key:
        return key
    if TESTING:
        return get_random_secret_key()
    path = BASE_DIR / ".django-secret"
    try:
        with path.open("x", encoding="ascii") as fp:
            fp.write(get_random_secret_key())
    except FileExistsError:
        pass
    return path.read_text(encoding="ascii").strip()


SECRET_KEY = local_secret()
ROOT_URLCONF = "ent.urls"
WSGI_APPLICATION = "ent.wsgi.application"
INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "rest_framework",
    "learning.apps.LearningConfig",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "whitenoise.middleware.WhiteNoiseMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

TEMPLATES = [{
    "BACKEND": "django.template.backends.django.DjangoTemplates",
    "DIRS": [BASE_DIR / "learning" / "templates"],
    "APP_DIRS": True,
    "OPTIONS": {"context_processors": [
        "django.template.context_processors.request",
        "django.contrib.auth.context_processors.auth",
        "django.contrib.messages.context_processors.messages",
    ]},
}]

DATABASES = {"default": {
    "ENGINE": "django.db.backends.postgresql",
    "HOST": os.getenv("PGHOST", "127.0.0.1"),
    "PORT": os.getenv("PGPORT", "55437"),
    "NAME": os.getenv("PGDATABASE", "ent"),
    "USER": os.getenv("PGUSER", "postgres"),
    "PASSWORD": os.getenv("PGPASSWORD", ""),
    "CONN_MAX_AGE": 60,
}}
if TESTING and os.getenv("ENT_TEST_SQLITE") == "1":
    DATABASES["default"] = {"ENGINE": "django.db.backends.sqlite3", "NAME": ":memory:"}

AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator"},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
]
if TESTING:
    PASSWORD_HASHERS = ["django.contrib.auth.hashers.MD5PasswordHasher"]

LANGUAGE_CODE = "ru"
TIME_ZONE = "Asia/Qyzylorda"
USE_I18N = True
USE_TZ = True
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"
STATIC_URL = "/static/"
STATIC_ROOT = BASE_DIR / "staticfiles"
WHITENOISE_ROOT = DIST_DIR if DIST_DIR.is_dir() else None
WHITENOISE_MIMETYPES = {".webmanifest": "application/manifest+json"}
WHITENOISE_USE_FINDERS = True
WHITENOISE_AUTOREFRESH = True
WHITENOISE_MAX_AGE = 0
CSRF_FAILURE_VIEW = "ent.urls.csrf_error"
SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SAMESITE = "Lax"
SESSION_COOKIE_AGE = 30 * 86400
SECURE_REFERRER_POLICY = "same-origin"
DATA_UPLOAD_MAX_MEMORY_SIZE = 4 * 1024 * 1024
