import hashlib
import json
import secrets

from cryptography.fernet import Fernet, MultiFernet
from django.conf import settings
from django.db import models


def new_token(prefix):
    return f"{prefix}_{secrets.token_urlsafe(32)}"


def hash_token(token):
    """Tokens carry 256 bits of entropy, so a fast hash is enough to store them safely."""
    return hashlib.sha256(token.encode()).hexdigest()


def _fernet():
    return MultiFernet([Fernet(k) for k in settings.FIELD_ENCRYPTION_KEYS])


class EncryptedJSONField(models.TextField):
    """JSON encrypted at rest. Never expose through a serializer."""

    def from_db_value(self, value, expression, connection):
        return None if value is None else json.loads(_fernet().decrypt(value.encode()))

    def to_python(self, value):
        return value

    def get_prep_value(self, value):
        return None if value is None else _fernet().encrypt(json.dumps(value).encode()).decode()
