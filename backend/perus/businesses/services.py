import re

from django.db import transaction

from perus.accounts.models import Membership
from perus.accounts.permissions import ROLE_PERMISSIONS
from perus.audit.services import record
from perus.core.access import Access
from perus.core.errors import DomainError, invalid
from perus.subscriptions.services import require_room, start_trial

from .models import Business, Location, Shop


def make_code(name, length=4):
    return (re.sub(r"[^A-Za-z0-9]", "", name).upper() or "SHOP")[:length]


def unique_code(model, business, name):
    base = make_code(name)
    code, n = base, 1
    while model.objects.filter(business=business, code=code).exists():
        n += 1
        code = f"{base}{n}"[:8]
    return code


@transaction.atomic
def onboard(user, *, business, location, shops):
    """Create a tenant with its owner, first location, shops and stock locations."""
    if not user.email_verified_at:
        raise DomainError("email_not_verified", "Verify your email address before creating a business.")
    if not shops:
        raise invalid("shop_required", "Add at least one shop.")
    data = dict(business)
    data["code"] = (data.get("code") or make_code(data["name"], 3)).upper()
    tenant = Business.objects.create(**data)
    owner = Membership.objects.create(
        business=tenant,
        user=user,
        name=user.name,
        email=user.email,
        phone=user.phone,
        role=Membership.Role.OWNER,
        scope=Membership.Scope.BUSINESS,
        permissions=list(ROLE_PERMISSIONS["owner"]),
    )
    access = Access(business=tenant, membership=owner, permissions=frozenset(owner.permissions))
    loc = dict(location)
    loc["code"] = (loc.get("code") or make_code(loc["name"])).upper()
    site = Location.objects.create(business=tenant, **loc)
    for i, shop in enumerate(shops):
        create_shop(access, location=site, is_main=i == 0, **shop)
    start_trial(tenant, user.email)
    record(access, "business.created", tenant)
    return tenant, owner


@transaction.atomic
def create_shop(access, *, location, name, code="", is_main=False, **data):
    from perus.inventory.models import StockLocation

    business = access.business
    require_room(business, "shops")
    code = (code or unique_code(Shop, business, name)).upper()
    if Shop.objects.filter(business=business, code=code).exists():
        raise DomainError("code_taken", f"Shop code {code} is already used.")
    shop = Shop.objects.create(
        business=business, location=location, name=name, code=code, is_main=is_main, **data
    )
    StockLocation.objects.create(
        business=business, location=location, shop=shop, name=f"{name} floor", is_default=True
    )
    record(access, "shop.created", shop)
    return shop
