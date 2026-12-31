"""Who is calling, for which business, with which permissions and over which shops."""

from dataclasses import dataclass, field
from typing import Any

from django.db.models import Q
from rest_framework.exceptions import NotFound, PermissionDenied


@dataclass(frozen=True)
class Access:
    business: Any
    membership: Any = None
    device: Any = None
    api_key: Any = None
    permissions: frozenset = field(default_factory=frozenset)
    shop_ids: frozenset | None = None  # None means every shop of the business

    def has(self, permission):
        return permission in self.permissions

    def require(self, permission):
        if permission not in self.permissions:
            raise PermissionDenied(f"This action requires the '{permission}' permission.")

    def can_use_shop(self, shop_id):
        return self.shop_ids is None or shop_id in self.shop_ids

    def require_shop(self, shop):
        # 404 rather than 403: do not confirm that a shop outside the caller's scope exists.
        if shop.business_id != self.business.id or not self.can_use_shop(shop.id):
            raise NotFound("Shop not found.")
        return shop

    def shop_filter(self, path="shop"):
        return Q() if self.shop_ids is None else Q(**{f"{path}__in": self.shop_ids})

    @property
    def actor_label(self):
        if self.membership:
            return self.membership.name
        if self.api_key:
            return f"API key {self.api_key.name}"
        return f"Device {self.device.name}" if self.device else "System"


def system_access(business):
    from perus.accounts.permissions import ALL_PERMISSIONS

    return Access(business=business, permissions=frozenset(ALL_PERMISSIONS))
