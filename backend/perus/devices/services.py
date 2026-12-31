import secrets
from datetime import timedelta

from django.db import transaction
from django.utils import timezone

from perus.accounts.services import revoke_sessions
from perus.audit.services import record
from perus.core.access import Access
from perus.core.crypto import hash_token, new_token
from perus.core.errors import DomainError, invalid
from perus.subscriptions.services import require_room

from .models import Device

# No 0/O/1/I. 31^8 codes, valid for 30 minutes, behind the auth rate limit.
PAIRING_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
PAIRING_TTL = timedelta(minutes=30)


def _clean(code):
    return "".join(c for c in code.upper() if c.isalnum())


def _new_pairing(device):
    code = "".join(secrets.choice(PAIRING_ALPHABET) for _ in range(8))
    device.pairing_hash = hash_token(code)
    device.pairing_expires_at = timezone.now() + PAIRING_TTL
    return f"{code[:4]}-{code[4:]}"


@transaction.atomic
def register(access, *, name, shop, kind=Device.Kind.POS):
    access.require("cloud.manage_devices")
    access.require_shop(shop)
    require_room(access.business, "devices")
    device = Device(business=access.business, shop=shop, name=name, kind=kind, registered_by=access.membership)
    code = _new_pairing(device)
    device.save()
    record(access, "device.registered", device, {"shop": str(shop.pk)})
    return device, code


@transaction.atomic
def reissue_pairing(access, device):
    """Re-pair a replaced or previously revoked computer. The old token stops working now."""
    access.require("cloud.manage_devices")
    code = _new_pairing(device)
    device.status, device.token_hash = Device.Status.PENDING, None
    device.save()
    revoke_sessions(device.sessions.all(), "device_repaired")
    record(access, "device.pairing_reissued", device)
    return code


@transaction.atomic
def pair(code, *, hardware_id="", platform="", app_version=""):
    """Exchange a single-use pairing code for a device token, which is shown exactly once."""
    device = (
        Device.objects.select_for_update()
        .filter(
            pairing_hash=hash_token(_clean(code)),
            status=Device.Status.PENDING,
            pairing_expires_at__gt=timezone.now(),
        )
        .first()
    )
    if not device:
        raise invalid("invalid_pairing_code", "The pairing code is not valid or has expired.")
    device.status = Device.Status.ACTIVE
    device.pairing_hash, device.pairing_expires_at = "", None
    device.hardware_id, device.platform, device.app_version = hardware_id, platform, app_version
    device.paired_at = timezone.now()
    token = _issue_token(device)
    record(Access(business=device.business, device=device), "device.paired", device)
    return device, token


def _issue_token(device):
    token = new_token("pd")
    device.token_hash, device.token_issued_at = hash_token(token), timezone.now()
    device.save()
    return token


@transaction.atomic
def rotate_token(device):
    device = Device.objects.select_for_update().get(pk=device.pk)
    if device.status != Device.Status.ACTIVE:
        raise DomainError("device_revoked", "This device is not authorised.")
    token = _issue_token(device)
    record(Access(business=device.business, device=device), "device.token_rotated", device)
    return token


@transaction.atomic
def revoke(access, device):
    access.require("cloud.manage_devices")
    device.status = Device.Status.REVOKED
    device.token_hash, device.pairing_hash, device.pairing_expires_at = None, "", None
    device.save()
    revoke_sessions(device.sessions.all(), "device_revoked")
    device.shop.location.rotate_lan_key()  # it must not read the branch network any more
    record(access, "device.revoked", device)
    return device
