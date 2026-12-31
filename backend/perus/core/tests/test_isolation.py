"""Nothing of one business may be visible to, or linkable from, another."""

import uuid

from django.apps import apps
from django.test import TestCase
from rest_framework.permissions import AllowAny
from rest_framework.viewsets import ViewSetMixin

from config.urls import router
from perus.core.api import TenantAPIMixin
from perus.core.errors import TenantMismatch
from perus.core.models import AppendOnlyModel, TenantModel
from perus.core.testing import World
from perus.customers.models import Customer
from perus.purchasing.models import Supplier


def fill(world):
    """Give a world at least one row behind most endpoints."""
    v = world.product(barcode="", on_hand=20, reorder_level=50)
    world.owner_api.post("/api/v1/categories", {"name": "Drinks"})
    world.owner_api.post("/api/v1/brands", {"name": "Mazoe"})
    world.owner_api.post("/api/v1/tax-classes", {"name": "VAT", "kind": "standard", "rate": "0.15"})
    supplier = Supplier.objects.create(business=world.business, name="Delta")
    customer = Customer.objects.create(business=world.business, name="Rudo", phone="0771234567")
    world.owner_api.post("/api/v1/price-lists", {"name": "Wholesale"})
    world.owner_api.post("/api/v1/price-rules", {"variant": str(v.pk), "price": "4.00", "min_qty": "10"})
    world.owner_api.post(
        "/api/v1/goods-receipts",
        {"supplier": str(supplier.pk), "stock_location": str(world.floor.pk), "lines": [{"variant": str(v.pk), "qty": "5", "unit_cost": "3"}]},
    )
    world.open_shift()
    world.sale([(v, 1)], [("cash_usd", "4.50")], customer=str(customer.pk))
    world.owner_api.post("/api/v1/api-keys", {"name": "ERP", "scopes": ["cloud.view_reports"]})
    world.owner_api.post("/api/v1/webhook-endpoints", {"url": "https://hooks.example.com/x", "events": ["transaction.*"]})
    world.owner_api.post("/api/v1/message-templates", {"name": "hi", "channel": "email", "purpose": "marketing", "body": "Hi"})
    return v, customer


class IsolationTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.a, cls.b = World("Alpha Stores"), World("Beta Stores")
        cls.variant, cls.customer = fill(cls.a)

    def endpoints(self):
        for prefix, view, _ in router.registry:
            if issubclass(view, TenantAPIMixin):
                yield prefix, view

    def test_every_list_and_detail_endpoint_hides_other_tenants(self):
        checked = 0
        for prefix, _ in self.endpoints():
            with self.subTest(prefix):
                mine = self.a.owner_api.get(f"/api/v1/{prefix}")
                self.assertEqual(mine.status_code, 200, mine.content)
                ids = {r["id"] for r in mine.json()["results"]}
                theirs = {r["id"] for r in self.b.owner_api.get(f"/api/v1/{prefix}").json()["results"]}
                self.assertFalse(ids & theirs)
                for pk in ids:
                    checked += 1
                    self.assertEqual(self.b.owner_api.get(f"/api/v1/{prefix}/{pk}").status_code, 404)
                    self.assertIn(self.b.owner_api.patch(f"/api/v1/{prefix}/{pk}", {}).status_code, (403, 404, 405))
                    self.assertIn(self.b.owner_api.delete(f"/api/v1/{prefix}/{pk}").status_code, (403, 404, 405))
        self.assertGreater(checked, 25)

    def test_foreign_ids_cannot_be_used_in_requests(self):
        self.b.open_shift()
        r = self.b.sale([(self.variant, 1)], [("cash_usd", "4.50")])
        self.assertEqual(r.status_code, 400)
        mine = self.b.product("Own", on_hand=5)
        r = self.b.sale([(mine, 1)], [("cash_usd", "4.50")], customer=str(self.customer.pk))
        self.assertEqual(r.status_code, 400)
        r = self.b.sale([(mine, 1)], [("cash_usd", "4.50")], shop=str(self.a.shop.pk))
        self.assertEqual(r.status_code, 400)

    def test_membership_of_one_business_gives_nothing_in_another(self):
        self.b.owner_api._credentials["HTTP_X_BUSINESS_ID"] = str(self.a.business.pk)
        self.assertEqual(self.b.owner_api.get("/api/v1/products").status_code, 403)

    def test_models_refuse_cross_tenant_links(self):
        from perus.catalog.models import PriceRule

        with self.assertRaises(TenantMismatch):
            PriceRule.objects.create(business=self.b.business, variant=self.variant, price=1)
        with self.assertRaises(TenantMismatch):
            PriceRule.objects.create(business=self.b.business, variant_id=self.variant.pk, price=1)

    def test_every_endpoint_requires_authentication(self):
        for prefix, view, _ in router.registry:
            if view.permission_classes == [AllowAny]:
                self.assertEqual(prefix, "help-articles")
                continue
            self.assertEqual(self.a.api().get(f"/api/v1/{prefix}").status_code, 401, prefix)

    def test_every_action_declares_a_permission(self):
        for prefix, view in self.endpoints():
            self.assertTrue(view.required_permissions, prefix)
            self.assertTrue(issubclass(view, ViewSetMixin))

    def test_domain_tables_all_belong_to_a_tenant(self):
        shared = {"Business", "User", "AuthSession", "RetiredRefreshToken", "OneTimeToken", "Sequence", "GlobalProduct", "GlobalVariant",
                  "Plan", "Subscription", "Announcement", "QueuedEmail", "Preference", "Article", "Incident"}
        for model in apps.get_models():
            if model.__module__.startswith("perus.") and not issubclass(model, TenantModel):
                if not model._meta.auto_created:
                    self.assertIn(model.__name__, shared)


class ShopScopeTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.w = World()

    def test_shop_staff_see_only_their_shop(self):
        annex_till, _ = self.w.till(self.w.annex)
        clerk = self.w.employee("Ann", "supervisor", "3333", shops=[self.w.annex])
        annex_api = self.w.pos(clerk, "3333", annex_till)
        v = self.w.product(on_hand=10)
        self.w.open_shift()
        txn = self.w.sale([(v, 1)], [("cash_usd", "4.50")]).json()
        self.assertEqual(annex_api.get(f"/api/v1/transactions/{txn['id']}").status_code, 404)
        self.assertEqual(annex_api.get("/api/v1/transactions").json()["count"], 0)
        self.assertEqual(annex_api.get("/api/v1/stock-levels").json()["count"], 0)
        r = self.w.sale([(v, 1)], [("cash_usd", "4.50")], client=annex_api)  # names the main shop
        self.assertEqual(r.status_code, 400)
        r = annex_api.get(f"/api/v1/reports/summary?shop={self.w.shop.pk}")
        self.assertEqual(r.status_code, 400)
        self.assertEqual(annex_api.get("/api/v1/reports/summary").json()["current"]["transactions"], 0)

    def test_role_permissions(self):
        cook = self.w.employee("Kim", "kitchen", "4444")
        clerk = self.w.employee("Stu", "stock_clerk", "5555")
        cases = [
            (self.w.till_api, "get", "/api/v1/reports/summary", 403),
            (self.w.till_api, "post", "/api/v1/products", 403),
            (self.w.till_api, "get", "/api/v1/employees", 403),
            (self.w.till_api, "get", "/api/v1/audit-events", 403),
            (self.w.till_api, "patch", "/api/v1/business", 403),
            (self.w.till_api, "get", "/api/v1/provider-accounts", 403),
            (self.w.pos(cook, "4444"), "get", "/api/v1/kitchen-tickets", 200),
            (self.w.pos(cook, "4444"), "get", "/api/v1/transactions", 403),
            (self.w.pos(clerk, "5555"), "get", "/api/v1/stock-movements", 200),
            (self.w.pos(clerk, "5555"), "get", "/api/v1/shifts", 403),
        ]
        for api, method, url, expected in cases:
            self.assertEqual(getattr(api, method)(url).status_code, expected, url)


class LedgerImmutabilityTests(TestCase):
    def test_append_only_rows_cannot_be_changed(self):
        w = World()
        v = w.product(on_hand=5)
        w.open_shift()
        w.sale([(v, 1)], [("cash_usd", "4.50")])
        seen = 0
        for model in apps.get_models():
            if not issubclass(model, AppendOnlyModel):
                continue
            with self.assertRaises(TypeError):
                model.objects.all().update(business=w.business)
            with self.assertRaises(TypeError):
                model.objects.all().delete()
            row = model.objects.first()
            if row:
                seen += 1
                with self.assertRaises(TypeError):
                    row.save()
                with self.assertRaises(TypeError):
                    row.delete()
        self.assertGreaterEqual(seen, 6)


class ApiConventionTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.w = World()

    def test_errors_share_one_shape(self):
        for r in (
            self.w.api().get("/api/v1/products"),
            self.w.owner_api.get(f"/api/v1/products/{uuid.uuid4()}"),
            self.w.owner_api.post("/api/v1/products", {}),
            self.w.till_api.get("/api/v1/employees"),
        ):
            error = r.json()["error"]
            self.assertEqual(set(error), {"code", "message", "details", "request_id"})
            self.assertEqual(error["request_id"], r["X-Request-ID"])

    def test_pagination_filter_and_search(self):
        for i in range(5):
            self.w.product(f"Item {i}", sku=f"S{i}")
        r = self.w.owner_api.get("/api/v1/products?page_size=2").json()
        self.assertEqual((r["count"], len(r["results"])), (5, 2))
        self.assertEqual(self.w.owner_api.get("/api/v1/products?search=S3").json()["count"], 1)
        self.assertEqual(self.w.owner_api.get("/api/v1/products?is_active=false").json()["count"], 0)

    def test_openapi_schema_builds_without_errors(self):
        from drf_spectacular.drainage import GENERATOR_STATS

        r = self.w.api().get("/api/schema")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(dict(GENERATOR_STATS._error_cache), {})
        # Two serializers with one name would silently describe one endpoint with the other's fields.
        self.assertEqual([w for w in GENERATOR_STATS._warn_cache if "identical names" in w], [])

    def test_health(self):
        self.assertEqual(self.w.api().get("/health").json(), {"status": "ok"})

    def test_rate_limit(self):
        from unittest.mock import patch

        from django.core.cache import cache
        from rest_framework.throttling import ScopedRateThrottle

        cache.clear()
        with patch.object(ScopedRateThrottle, "THROTTLE_RATES", {"auth": "3/min"}):
            codes = [
                self.w.api().post("/api/v1/auth/login", {"email": "a@x.test", "password": "x"}).status_code
                for _ in range(4)
            ]
        cache.clear()
        self.assertEqual(codes, [401, 401, 401, 429])
