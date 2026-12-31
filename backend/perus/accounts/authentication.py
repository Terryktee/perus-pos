from datetime import timedelta

from django.core.exceptions import ValidationError as DjangoValidationError
from django.utils import timezone
from drf_spectacular.extensions import OpenApiAuthenticationExtension
from rest_framework.authentication import BaseAuthentication, get_authorization_header
from rest_framework.exceptions import AuthenticationFailed, PermissionDenied, ValidationError

from perus.core.access import Access
from perus.core.crypto import hash_token


class Principal:
    """The authenticated caller: a user session, a POS session, a bare device, or an API key."""

    is_authenticated = True
    is_anonymous = False

    def __init__(self, user=None, session=None, device=None, api_key=None):
        self.user = user
        self.session = session
        self.device = device
        self.api_key = api_key

    @property
    def pk(self):  # identity used by rate limiting
        source = self.api_key or self.session or self.device
        return str(source.pk)

    def resolve_access(self, request):
        if self.api_key:
            return Access(
                business=self.api_key.business,
                api_key=self.api_key,
                permissions=frozenset(self.api_key.scopes),
                shop_ids=frozenset([self.api_key.shop_id]) if self.api_key.shop_id else None,
            )
        if self.device and not self.session:
            raise PermissionDenied("An employee must sign in on this device first.")
        membership = self.session.membership or self._membership_from_header(request)
        if membership.status != membership.Status.ACTIVE:
            raise PermissionDenied("This employee account is not active.")
        if not membership.business.is_active:
            raise PermissionDenied("This business is not active.")
        shop_ids = membership.allowed_shop_ids()
        if self.device:  # a till only ever works in its own shop
            if not membership.can_use_device(self.device):
                raise PermissionDenied("This employee may not use this device.")
            shop_ids = frozenset([self.device.shop_id])
        return Access(
            business=membership.business,
            membership=membership,
            device=self.device,
            permissions=frozenset(membership.permissions),
            shop_ids=shop_ids,
        )

    def _membership_from_header(self, request):
        memberships = self.user.memberships.select_related("business").exclude(status="invited")
        business_id = request.headers.get("X-Business-ID")
        if business_id:
            try:
                membership = memberships.filter(business_id=business_id).first()
            except (ValueError, DjangoValidationError) as exc:  # malformed UUID
                raise ValidationError({"X-Business-ID": ["Must be a valid UUID."]}) from exc
            if not membership:
                raise PermissionDenied("You are not a member of this business.")
            return membership
        found = list(memberships[:2])
        if len(found) != 1:
            raise ValidationError({"X-Business-ID": ["This header is required to choose a business."]})
        return found[0]


class PerusAuthentication(BaseAuthentication):
    """`Authorization: Bearer <access token>`, `Device <device token>` or `Api-Key <key>`."""

    def authenticate_header(self, request):
        return "Bearer"

    def authenticate(self, request):
        parts = get_authorization_header(request).split()
        if not parts:
            return None
        if len(parts) != 2:
            raise AuthenticationFailed("Malformed Authorization header.")
        try:
            scheme, digest = parts[0].decode().lower(), hash_token(parts[1].decode())
        except UnicodeDecodeError as exc:
            raise AuthenticationFailed("Malformed Authorization header.") from exc
        handler = {"bearer": self._session, "device": self._device, "api-key": self._api_key}.get(scheme)
        if handler is None:
            raise AuthenticationFailed("Unsupported authorization scheme.")
        principal = handler(digest, timezone.now())
        return principal, None

    def _session(self, digest, now):
        from .models import AuthSession

        s = (
            AuthSession.objects.select_related("user", "membership__business", "device")
            .filter(access_hash=digest, revoked_at=None)
            .first()
        )
        if not s or s.access_expires_at <= now:
            raise AuthenticationFailed("The session has expired or was revoked.", "session_expired")
        if s.user and not s.user.is_active:
            raise AuthenticationFailed("This account is disabled.")
        if s.device and s.device.status != "active":
            raise AuthenticationFailed("This device has been revoked.", "device_revoked")
        _touch(s, "last_used_at", now)
        if s.device:
            _touch(s.device, "last_seen_at", now)
        return Principal(user=s.user, session=s, device=s.device)

    def _device(self, digest, now):
        from perus.devices.models import Device

        device = Device.objects.select_related("business", "shop").filter(token_hash=digest).first()
        if not device or device.status != "active":
            raise AuthenticationFailed("This device is not authorised.", "device_revoked")
        _touch(device, "last_seen_at", now)
        return Principal(device=device)

    def _api_key(self, digest, now):
        from perus.integrations.models import ApiKey

        key = ApiKey.objects.select_related("business").filter(key_hash=digest, revoked_at=None).first()
        if not key or (key.expires_at and key.expires_at <= now) or not key.business.is_active:
            raise AuthenticationFailed("This API key is not valid.")
        _touch(key, "last_used_at", now)
        return Principal(api_key=key)


def _touch(obj, field, now):
    """Record activity at most once a minute, to keep authentication read-mostly."""
    last = getattr(obj, field)
    if last is None or now - last > timedelta(minutes=1):
        type(obj).objects.filter(pk=obj.pk).update(**{field: now})


class PerusAuthScheme(OpenApiAuthenticationExtension):
    target_class = PerusAuthentication
    name = ["BearerAuth", "DeviceAuth", "ApiKeyAuth"]

    def get_security_definition(self, auto_schema):
        header = {"type": "apiKey", "in": "header", "name": "Authorization"}
        return [
            {"type": "http", "scheme": "bearer"},
            {**header, "description": "Device <device token>"},
            {**header, "description": "Api-Key <key>"},
        ]
