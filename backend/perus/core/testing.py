"""Shared test fixtures: complete, realistic tenants built through the real services."""

import uuid
from decimal import Decimal as D

from django.contrib.auth.hashers import make_password
from django.utils import timezone
from rest_framework.test import APIClient

from perus.accounts.models import Membership, User
from perus.accounts.permissions import ROLE_PERMISSIONS
from perus.accounts.services import open_session, pos_login
from perus.businesses.services import onboard
from perus.catalog.services import create_product
from perus.core.access import Access
from perus.devices import services as devices
from perus.inventory import services as stock
from perus.inventory.models import StockLevel

PASSWORD = "correct-horse-battery"


class World:
    """One business with an owner, two shops, a till, a cashier and a supervisor."""

    def __init__(self, name="Kopje Foods", industry="retail", **settings):
        slug = name.split()[0].lower()
        self.user = User.objects.create_user(
            f"owner@{slug}.test", PASSWORD, name=f"{name} Owner", email_verified_at=timezone.now()
        )
        defaults = {
            "tax_rate": D("0.15"), "zig_rate": D("25"), "loyalty_points_per_unit": D("1"),
            "loyalty_point_value": D("0.01"),
            "enabled_payments": ["cash_usd", "cash_zig", "card", "bank", "ecocash", "innbucks", "account", "loyalty"],
        }  # fmt: skip
        self.business, self.owner = onboard(
            self.user,
            business={"name": name, "industry": industry, **defaults, **settings},
            location={"name": "Harare"},
            shops=[{"name": "Main"}, {"name": "Annex"}],
        )
        self.access = Access(self.business, self.owner, permissions=frozenset(self.owner.permissions))
        self.shop, self.annex = self.business_shops()
        self.floor = stock.default_location(self.shop)
        self.annex_floor = stock.default_location(self.annex)
        self.cashier = self.employee("Cathy", "cashier", "1111")
        self.supervisor = self.employee("Sam", "supervisor", "2222")
        self.device, self.device_token = self.till(self.shop)
        self.owner_api = self.api(open_session(user=self.user)[1]["access_token"])
        self.till_api = self.pos(self.cashier, "1111")

    def business_shops(self):
        from perus.businesses.models import Shop

        return list(Shop.objects.filter(business=self.business).order_by("-is_main"))

    def employee(self, name, role, pin="", shops=None, scope="shop"):
        m = Membership.objects.create(
            business=self.business, name=name, role=role, scope=scope, permissions=ROLE_PERMISSIONS[role],
            pin_hash=make_password(pin) if pin else "",
        )  # fmt: skip
        m.shops.set(shops or [self.shop])
        return m

    def till(self, shop, kind="pos"):
        device, code = devices.register(self.access, name=f"Till {uuid.uuid4().hex[:4]}", shop=shop, kind=kind)
        return devices.pair(code)

    def api(self, token=None, scheme="Bearer"):
        client = APIClient()
        headers = {"HTTP_X_BUSINESS_ID": str(self.business.pk)}
        if token:
            headers["HTTP_AUTHORIZATION"] = f"{scheme} {token}"
        client.credentials(**headers)
        return client

    def pos(self, employee, pin, device=None):
        return self.api(pos_login(device or self.device, employee.pk, pin)[1]["access_token"])

    def pos_access(self, employee, device=None):
        device = device or self.device
        return Access(
            self.business, employee, device, permissions=frozenset(employee.permissions),
            shop_ids=frozenset([device.shop_id]),
        )  # fmt: skip

    def product(self, name="Mazoe Orange 2L", price="4.50", cost="3.00", on_hand=None, **kw):
        variant_kw = {k: kw.pop(k) for k in ("sku", "barcode", "reorder_level", "reorder_qty") if k in kw}
        product = create_product(
            self.access, name=name, variants=[{"price": D(price), "cost": D(cost), **variant_kw}], **kw
        )
        variant = product.variants.get()
        if on_hand:
            self.receive(variant, on_hand, cost)
        return variant

    def receive(self, variant, amount, cost="3.00", location=None, **line):
        return stock.adjust(
            self.access, location or self.floor, type="adjustment", reason="Test stock",
            lines=[{"variant": variant, "qty": D(amount), "unit_cost": D(cost), **line}],
        )  # fmt: skip

    def on_hand(self, variant, location=None):
        level = StockLevel.objects.filter(variant=variant, stock_location=location or self.floor).first()
        return level.on_hand if level else D(0)

    def open_shift(self, usd="50.00", zig="0.00", client=None):
        r = (client or self.till_api).post("/api/v1/shifts", {"floats": {"USD": usd, "ZiG": zig}})
        assert r.status_code == 201, r.content
        return r.json()

    def sale(self, lines, tenders, client=None, **extra):
        """POST a checkout. `lines` is [(variant, qty)] or full dicts; `tenders` is [(method, amount)] or dicts."""
        body = {
            "client_id": str(uuid.uuid4()),
            "shop": str(self.shop.pk),
            "lines": [ln if isinstance(ln, dict) else {"variant": str(ln[0].pk), "qty": str(ln[1])} for ln in lines],
            "tenders": [t if isinstance(t, dict) else {"method": t[0], "amount": str(t[1])} for t in tenders],
            **extra,
        }
        return (client or self.till_api).post("/api/v1/transactions", body)
