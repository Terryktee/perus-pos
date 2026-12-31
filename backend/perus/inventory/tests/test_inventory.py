from datetime import timedelta
from decimal import Decimal as D

from django.core import mail
from django.db.models import Sum
from django.test import TestCase
from django.utils import timezone

from perus.catalog.models import GlobalProduct, GlobalVariant, Product
from perus.catalog.services import explode, set_components
from perus.core.errors import DomainError
from perus.core.testing import World
from perus.inventory import services as stock
from perus.inventory.insights import get_policy, inventory_insights
from perus.inventory.models import (
    Reservation,
    SerialNumber,
    StockAlert,
    StockLevel,
    StockLocation,
    StockMovement,
)
from perus.messaging.services import notify_low_stock
from perus.purchasing.models import Supplier


class Base(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.w = World()

    def tearDown(self):
        """The balance must always equal the sum of its ledger."""
        for level in StockLevel.objects.all():
            total = StockMovement.objects.filter(stock_location=level.stock_location, variant=level.variant).aggregate(v=Sum("qty"))["v"]
            self.assertEqual(level.on_hand, total or 0)

    def post(self, url, body=None, status=201, api=None):
        r = (api or self.w.owner_api).post(f"/api/v1/{url}", body or {})
        self.assertEqual(r.status_code, status, r.content)
        return r.json()


class CatalogueTests(Base):
    def test_adopting_keeps_own_prices_and_stock_separate(self):
        gp = GlobalProduct.objects.create(name="Coca-Cola 2L", brand="Coca-Cola", category="Beverages")
        gv = GlobalVariant.objects.create(product=gp, barcode="5449000000996")
        body = {"catalogue_product": str(gp.pk), "variants": [{"global_variant": str(gv.pk), "price": "2.20", "cost": "1.50"}]}
        mine = self.post("products/adopt", body)
        self.assertEqual((mine["origin"], mine["variants"][0]["price"], mine["variants"][0]["barcode"]), ("catalogue", "2.20", "5449000000996"))
        self.post("products/adopt", body, 409)
        other = World("Other Shop")
        theirs = self.post("products/adopt", {**body, "variants": [{"global_variant": str(gv.pk), "price": "2.50"}]}, api=other.owner_api)
        gp.name = "Renamed upstream"
        gp.save()
        self.assertEqual(Product.objects.get(pk=mine["id"]).name, "Coca-Cola 2L")
        self.assertEqual(Product.objects.get(pk=theirs["id"]).variants.get().price, D("2.50"))

    def test_only_perus_staff_edit_the_shared_catalogue(self):
        body = {"name": "X", "variants": [{"barcode": "1"}]}
        self.post("global-catalogue", body, 403)
        self.w.user.is_platform_staff = True
        self.w.user.save()
        self.post("global-catalogue", body, 201)

    def test_matrix_creates_only_missing_variants(self):
        p = self.w.product("Polo", price="22").product
        body = {"sizes": ["S", "M"], "colors": ["Navy", "White"], "price": "22"}
        made = self.post(f"products/{p.pk}/matrix", body)
        self.assertEqual({m["label"] for m in made}, {"S · Navy", "M · Navy", "S · White", "M · White"})
        self.assertEqual(len({m["sku"] for m in made}), 4)
        self.assertEqual(self.post(f"products/{p.pk}/matrix", {**body, "sizes": ["S", "M", "L"]})[0]["size"], "L")

    def test_duplicate_codes(self):
        self.w.product(sku="A1", barcode="999")
        v = {"price": "1"}
        for clash, code in (({"sku": "A1"}, "sku_taken"), ({"barcode": "999"}, "barcode_taken")):
            r = self.post("products", {"name": "B", "variants": [{**v, **clash}]}, 409)
            self.assertEqual(r["error"]["code"], code)
        World("Other Shop").product(sku="A1", barcode="999")  # codes are per business

    def test_composites_explode_and_refuse_cycles(self):
        bun, beef = self.w.product("Bun", unit="each"), self.w.product("Beef", unit="kg")
        burger = self.w.product("Burger", kind="composite")
        combo = self.w.product("Combo", kind="composite")
        set_components(self.w.access, burger, [{"component": bun, "qty": D(1)}, {"component": beef, "qty": D("0.18")}])
        set_components(self.w.access, combo, [{"component": burger, "qty": D(2)}])
        self.assertEqual(explode(combo, D(3)), {bun: D(6), beef: D("1.080")})
        with self.assertRaises(DomainError):
            set_components(self.w.access, burger, [{"component": combo, "qty": D(1)}])

    def test_unit_is_locked_once_stock_has_moved(self):
        v = self.w.product(on_hand=1)
        r = self.w.owner_api.patch(f"/api/v1/products/{v.product_id}", {"unit": "kg"})
        self.assertEqual(r.json()["error"]["code"], "stock_history_exists")

    def test_image_upload_checks_content(self):
        import io
        import tempfile

        from django.core.files.uploadedfile import SimpleUploadedFile
        from PIL import Image

        v, url = self.w.product(), "/api/v1/products/{}/image"
        png = io.BytesIO()
        Image.new("RGB", (4, 4)).save(png, "PNG")
        with tempfile.TemporaryDirectory() as tmp, self.settings(MEDIA_ROOT=tmp):
            good = SimpleUploadedFile("photo.jpg", png.getvalue(), "text/html")
            r = self.w.owner_api.post(url.format(v.product_id), {"image": good}, format="multipart")
            self.assertEqual(r.status_code, 200, r.content)
            self.assertTrue(r.json()["image"].endswith(".png"))
            bad = SimpleUploadedFile("x.png", b"<script>", "image/png")
            r = self.w.owner_api.post(url.format(v.product_id), {"image": bad}, format="multipart")
            self.assertEqual(r.status_code, 400)


class LedgerTests(Base):
    def test_weighted_average_cost(self):
        v = self.w.product(cost="1.00")
        self.w.receive(v, 10, "2.00")
        self.w.receive(v, 30, "3.00")
        level = StockLevel.objects.get(variant=v)
        self.assertEqual(level.average_cost, D("2.7500"))
        out = stock.adjust(self.w.access, self.w.floor, type="wastage", reason="Broken", lines=[{"variant": v, "qty": D(4)}])
        self.assertEqual((out[0].qty, out[0].unit_cost), (D(-4), D("2.7500")))
        level.refresh_from_db()
        self.assertEqual(level.average_cost, D("2.7500"))
        r = self.w.owner_api.get("/api/v1/stock-levels/valuation").json()
        self.assertEqual(D(str(r["total_cost"])), D("99.00"))

    def test_cannot_go_negative_unless_allowed(self):
        v = self.w.product(on_hand=2)
        body = {"stock_location": str(self.w.floor.pk), "type": "adjustment", "reason": "x", "lines": [{"variant": str(v.pk), "qty": "-3"}]}
        self.assertEqual(self.post("stock-adjustments", body, 409)["error"]["code"], "insufficient_stock")
        self.w.owner_api.patch("/api/v1/business", {"allow_negative_stock": True})
        self.assertEqual(self.post("stock-adjustments", body)[0]["balance_after"], "-1.000")

    def test_opening_stock_only_once_and_reason_required(self):
        v = self.w.product()
        body = {"stock_location": str(self.w.floor.pk), "type": "opening", "lines": [{"variant": str(v.pk), "qty": "5"}]}
        self.post("stock-adjustments", body)
        self.post("stock-adjustments", body, 409)
        self.post("stock-adjustments", {**body, "type": "wastage"}, 422)

    def test_reservations_reduce_availability(self):
        v = self.w.product(on_hand=5)
        stock.reserve(self.w.access, self.w.floor, [(v, D(4))])
        with self.assertRaises(DomainError):
            stock.reserve(self.w.access, self.w.floor, [(v, D(2))])
        self.w.open_shift()
        self.assertEqual(self.w.sale([(v, 2)], [("cash_usd", "9.00")]).status_code, 409)
        Reservation.objects.update(expires_at=timezone.now())
        self.assertEqual(stock.release_expired(), 1)
        self.assertEqual(stock.release_expired(), 0)
        self.assertEqual(self.w.sale([(v, 2)], [("cash_usd", "9.00")]).status_code, 201)

    def test_transfer_moves_cost_and_writes_off_shortage(self):
        v = self.w.product(on_hand=10, cost="2.00")
        body = {"from_location": str(self.w.floor.pk), "to_location": str(self.w.annex_floor.pk), "lines": [{"variant": str(v.pk), "qty": "6"}]}
        t = self.post("stock-transfers", body)
        self.post(f"stock-transfers/{t['id']}/receive", status=409)
        self.post(f"stock-transfers/{t['id']}/dispatch", status=200)
        self.assertEqual((self.w.on_hand(v), self.w.on_hand(v, self.w.annex_floor)), (4, 0))
        self.post(f"stock-transfers/{t['id']}/receive", {"lines": [{"line": t["lines"][0]["id"], "qty": "5"}]}, 200)
        self.assertEqual(self.w.on_hand(v, self.w.annex_floor), 5)
        level = StockLevel.objects.get(variant=v, stock_location=self.w.annex_floor)
        self.assertEqual(level.average_cost, D("2"))
        self.assertTrue(StockMovement.objects.filter(type="wastage", reason="Transfer shortage", qty=-1).exists())

    def test_cancelling_a_transfer_in_transit_returns_the_goods(self):
        v = self.w.product(on_hand=10)
        body = {"from_location": str(self.w.floor.pk), "to_location": str(self.w.annex_floor.pk), "lines": [{"variant": str(v.pk), "qty": "6"}]}
        t = self.post("stock-transfers", body)
        self.post(f"stock-transfers/{t['id']}/dispatch", status=200)
        self.post(f"stock-transfers/{t['id']}/cancel", status=200)
        self.assertEqual(self.w.on_hand(v), 10)

    def test_count_posts_the_difference_even_if_trading_continues(self):
        v = self.w.product(on_hand=10)
        c = self.post("stock-counts", {"stock_location": str(self.w.floor.pk)})
        self.post(f"stock-counts/{c['id']}/lines", [{"variant": str(v.pk), "counted": "8"}], 200)
        self.w.open_shift()
        self.w.sale([(v, 1)], [("cash_usd", "4.50")])
        self.post(f"stock-counts/{c['id']}/post", status=200)
        self.assertEqual(self.w.on_hand(v), 7)  # 10 - 2 missing - 1 sold
        self.post(f"stock-counts/{c['id']}/post", status=409)

    def test_batches_leave_first_expiring_first_and_expired_is_not_sold(self):
        v = self.w.product("Milk", track_batches=True)
        today = timezone.localdate()
        with self.assertRaises(DomainError):
            self.w.receive(v, 5)
        for number, days, q in (("LATE", 30, 5), ("SOON", 3, 5), ("OLD", -1, 5)):
            self.w.receive(v, q, batch_number=number, expires_on=today + timedelta(days=days))
        self.w.open_shift()
        r = self.w.sale([(v, 7)], [("cash_usd", "31.50")])
        self.assertEqual(r.status_code, 201, r.content)
        used = {m.batch.number: m.qty for m in StockMovement.objects.filter(type="sale")}
        self.assertEqual(used, {"SOON": D(-5), "LATE": D(-2)})
        self.assertEqual(self.w.sale([(v, 4)], [("cash_usd", "18.00")]).json()["error"]["code"], "insufficient_batch_stock")

    def test_serial_numbers(self):
        v = self.w.product("Phone", price="100", track_serials=True)
        with self.assertRaises(DomainError):
            self.w.receive(v, 2, serials=["A"])
        self.w.receive(v, 2, serials=["A", "B"])
        with self.assertRaises(DomainError):
            self.w.receive(v, 1, serials=["A"])
        self.w.open_shift()
        line = {"variant": str(v.pk), "qty": "1"}
        self.assertEqual(self.w.sale([line], [("cash_usd", "100")]).json()["error"]["code"], "serials_required")
        r = self.w.sale([{**line, "serials": ["A"]}], [("cash_usd", "100")])
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(SerialNumber.objects.get(serial="A").status, "sold")
        self.assertEqual(self.w.sale([{**line, "serials": ["A"]}], [("cash_usd", "100")]).status_code, 409)

    def test_warehouse_without_a_shop(self):
        r = self.post("stock-locations", {"name": "Warehouse", "location": str(self.w.shop.location_id)})
        v = self.w.product()
        self.w.receive(v, 100, location=StockLocation.objects.get(pk=r["id"]))
        clerk = self.w.pos(self.w.employee("Stu", "stock_clerk", "5555"), "5555")
        self.assertEqual(clerk.get("/api/v1/stock-levels").json()["count"], 0)


class AlertTests(Base):
    def test_low_then_out_then_resolved(self):
        v = self.w.product(on_hand=10, reorder_level=5, reorder_qty=20)
        self.w.open_shift()
        self.w.sale([(v, 6)], [("cash_usd", "27")])
        self.assertEqual(StockAlert.objects.get().kind, "low")
        self.assertEqual(notify_low_stock(), 1)
        self.assertEqual(notify_low_stock(), 0)
        self.assertIn("4 left", mail.outbox[0].body)
        self.w.sale([(v, 4)], [("cash_usd", "18")])
        self.assertEqual(StockAlert.objects.get().kind, "out")
        self.assertEqual(notify_low_stock(), 1)
        self.w.receive(v, 50)
        self.assertIsNotNone(StockAlert.objects.get().resolved_at)


class PurchasingTests(Base):
    def test_order_to_receipt_to_payment(self):
        v = self.w.product(cost="3.00")
        s = Supplier.objects.create(business=self.w.business, name="Delta")
        body = {"supplier": str(s.pk), "stock_location": str(self.w.floor.pk), "lines": [{"variant": str(v.pk), "qty_ordered": "10", "unit_cost": "2.00"}]}
        po = self.post("purchase-orders", body)
        line = {"order_line": po["lines"][0]["id"], "qty": "4"}
        self.post("goods-receipts", {"order": po["id"], "lines": [line]}, 409)
        self.post(f"purchase-orders/{po['id']}/status", {"status": "sent"}, 200)
        self.post("goods-receipts", {"order": po["id"], "lines": [line]})
        self.assertEqual(self.w.owner_api.get(f"/api/v1/purchase-orders/{po['id']}").json()["status"], "partially_received")
        r = self.post("goods-receipts", {"order": po["id"], "lines": [{**line, "qty": "7"}]}, 409)
        self.assertEqual(r["error"]["code"], "over_receipt")
        self.post("goods-receipts", {"order": po["id"], "lines": [{**line, "qty": "6", "unit_cost": "2.50"}]})
        self.assertEqual(self.w.owner_api.get(f"/api/v1/purchase-orders/{po['id']}").json()["status"], "received")
        self.assertEqual(self.w.on_hand(v), 10)
        owed = lambda: self.w.owner_api.get(f"/api/v1/suppliers/{s.pk}").json()["balance_owed"]  # noqa: E731
        self.assertEqual(owed(), "23.00")
        self.post("supplier-returns", {"supplier": str(s.pk), "stock_location": str(self.w.floor.pk), "reason": "Damaged", "lines": [{"variant": str(v.pk), "qty": "1"}]})
        self.assertEqual(owed(), "20.70")  # returned at the 2.30 average cost
        self.post(f"suppliers/{s.pk}/payments", {"amount": "20.70", "method": "bank"})
        self.assertEqual(owed(), "0.00")


class InsightTests(Base):
    def history(self, v, *moves, location=None):
        """moves: (days ago, type, qty). Uses the ledger itself, back-dated."""
        now = timezone.now()
        for days, type, q in moves:
            stock.post(
                self.w.access, location or self.w.floor, [stock.Move(v, D(q), D("3"))], type,
                occurred_at=now - timedelta(days=days),
            )  # fmt: skip

    def find(self, **kw):
        return {(i["product_name"], i["kind"]): i for i in inventory_insights(self.w.access, **kw)}

    def test_dead_stock_suggests_the_shop_where_it_sells(self):
        dead, moving = self.w.product("Dead"), self.w.product("Slow here")
        self.history(dead, (100, "opening", 10))
        self.history(moving, (100, "opening", 40), (90, "sale", -1))
        self.history(moving, (60, "opening", 32), (5, "sale", -30), location=self.w.annex_floor)
        found = self.find(stock_location=self.w.floor)
        self.assertEqual(found["Dead", "no_sales"]["recommendation"]["action"], "clear")
        hint = found["Slow here", "no_sales"]["recommendation"]
        self.assertEqual((hint["action"], hint["target_stock_location"], hint["quantity"]), ("transfer", self.w.annex_floor.pk, D(28)))

    def test_new_stock_is_left_alone(self):
        self.history(self.w.product("New"), (5, "opening", 10))
        self.assertEqual(self.find(), {})

    def test_slowing_excess_and_thresholds_are_configurable(self):
        v = self.w.product("Fading")
        self.history(v, (119, "opening", 400), (60, "sale", -180), (3, "sale", -6))
        found = self.find()
        self.assertIn(("Fading", "slowing"), found)
        self.assertIn(("Fading", "excess"), found)
        policy = get_policy(self.w.business)
        policy.slow_ratio, policy.excess_cover_days = D("0.05"), 5000
        policy.min_sell_through = D("0.01")
        policy.save()
        self.assertEqual(self.find(), {})

    def test_low_sell_through(self):
        v = self.w.product("Sticky")
        self.history(v, (60, "opening", 100), (3, "sale", -5))
        policy = get_policy(self.w.business)
        policy.excess_cover_days = 5000
        policy.save()
        self.assertIn(("Sticky", "low_sell_through"), self.find())

    def test_expiring_batches_count_expected_sales(self):
        v = self.w.product("Yoghurt", track_batches=True)
        self.w.receive(v, 30, batch_number="B1", expires_on=timezone.now().date() + timedelta(days=5))
        stock.post(self.w.access, self.w.floor, [stock.Move(v, D(-15))], "sale")  # half a unit a day
        i = self.find()["Yoghurt", "expiring"]
        self.assertEqual((i["recommendation"]["action"], i["metrics"]["at_risk"]), ("discount", D(13)))

    def test_frequent_stockouts_raise_the_reorder_level(self):
        v = self.w.product("Popular", reorder_level=2)
        for days in (80, 50, 20):
            self.history(v, (days + 1, "opening", 30), (days, "sale", -30))
        i = self.find()["Popular", "frequent_stockout"]
        self.assertEqual(i["metrics"]["stockouts"], 3)
        self.assertGreater(i["recommendation"]["quantity"], 2)

    def test_endpoint_and_policy(self):
        self.history(self.w.product("Dead"), (100, "opening", 10))
        r = self.w.owner_api.get("/api/v1/inventory/insights?kind=no_sales").json()["results"]
        self.assertEqual(len(r), 1)
        self.assertEqual(self.w.owner_api.patch("/api/v1/inventory/insight-policy", {"no_sale_days": 200}).status_code, 200)
        r = self.w.owner_api.get("/api/v1/inventory/insights?kind=no_sales").json()["results"]
        self.assertEqual(r, [])
