import uuid
from datetime import timedelta
from decimal import Decimal as D

from django.db.models import Sum
from django.test import TestCase
from django.utils import timezone

from perus.catalog.models import PriceList, PriceRule, Promotion
from perus.core.testing import World
from perus.customers.models import Customer
from perus.inventory.models import StockMovement
from perus.sales import services
from perus.sales.models import Approval, CashMovement, Shift, Tender, Transaction


class Base(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.w = World()
        cls.v = cls.w.product(price="4.50", cost="3.00", on_hand=100)

    def setUp(self):
        self.shift = self.w.open_shift()
        self.boss = self.w.pos(self.w.supervisor, "2222")

    def tearDown(self):
        """Every record must balance: tenders equal the total, lines equal the header."""
        for t in Transaction.objects.all():
            lines = list(t.lines.all())
            tenders = sum(x.amount for x in t.tenders.all())
            sums = [sum(getattr(ln, f) for ln in lines) for f in ("total", "tax", "gross")]
            self.assertEqual((tenders, *sums), (t.total, t.total, t.tax_total, t.subtotal))

    def ok(self, r, status=201):
        self.assertEqual(r.status_code, status, r.content)
        return r.json()

    def fails(self, r, code):
        self.assertEqual(r.json().get("error", {}).get("code"), code, r.content)
        return r.json()["error"]

    def drawer(self):
        return services.expected_cash(Shift.objects.get(pk=self.shift["id"]))

    def customer(self, **kw):
        return Customer.objects.create(business=self.w.business, name="Rudo", phone="0771234567", **kw)

    def refund(self, txn, q, tenders, client=None, **extra):
        returns = [{"line": txn["lines"][0]["id"], "qty": str(q)}]
        return self.w.sale([], tenders, client or self.boss, returns=returns, reason="Faulty", **extra)


class SaleTests(Base):
    def test_cash_sale(self):
        t = self.ok(self.w.sale([(self.v, 2)], [("cash_usd", "10.00")]))
        self.assertEqual((t["number"], t["total"], t["tax_total"], t["status"]), ("KOP-MAIN-000001", "9.00", "1.17", "completed"))
        self.assertEqual([x["amount"] for x in t["tenders"]], ["10.00", "-1.00"])
        self.assertEqual(self.w.on_hand(self.v), 98)
        self.assertEqual(self.drawer()["USD"], D("59.00"))
        self.assertEqual(Transaction.objects.get().lines.get().cost, D("6.00"))

    def test_split_payment_across_currencies(self):
        t = self.ok(self.w.sale([(self.v, 2)], [("cash_zig", "100.00"), {"method": "card", "amount": "5.00", "reference": "T123"}]))
        self.assertEqual({x["method"]: (x["amount"], x["verification"]) for x in t["tenders"]}, {"cash_zig": ("4.00", "not_required"), "card": ("5.00", "unverified")})
        self.assertEqual(self.drawer()["ZiG"], D("100.00"))

    def test_change_in_zig(self):
        self.ok(self.w.sale([(self.v, 1)], [("cash_usd", "5.00")], change_method="cash_zig"))
        self.assertEqual(self.drawer(), {"USD": D("55.00"), "ZiG": D("-12.50")})

    def test_bad_payments(self):
        self.fails(self.w.sale([(self.v, 1)], [("cash_usd", "4.00")]), "payment_mismatch")
        self.fails(self.w.sale([(self.v, 1)], [{"method": "card", "amount": "5.00", "reference": "X"}]), "change_without_cash")
        self.fails(self.w.sale([(self.v, 1)], [("card", "4.50")]), "reference_required")
        self.fails(self.w.sale([(self.v, 1)], [("cash_usd", "10"), ("cash_usd", "-5.50")]), "invalid_tender")
        self.fails(self.w.sale([(self.v, 1)], [{"method": "ecocash", "amount": "4.50", "reference": "typed"}]), "payment_not_confirmed")
        self.assertEqual((Transaction.objects.count(), self.w.on_hand(self.v)), (0, 100))

    def test_retry_returns_the_same_sale(self):
        cid = str(uuid.uuid4())
        first = self.ok(self.w.sale([(self.v, 1)], [("cash_usd", "4.50")], client_id=cid))
        again = self.ok(self.w.sale([(self.v, 1)], [("cash_usd", "4.50")], client_id=cid), 200)
        self.assertEqual(first["id"], again["id"])
        self.fails(self.w.sale([(self.v, 2)], [("cash_usd", "9.00")], client_id=cid), "client_id_reused")
        self.assertEqual(self.w.on_hand(self.v), 99)

    def test_insufficient_stock_leaves_no_trace(self):
        self.fails(self.w.sale([(self.v, 101)], [("cash_usd", "454.50")]), "insufficient_stock")
        self.assertEqual((Transaction.objects.count(), CashMovement.objects.filter(type="cash_sale").count()), (0, 0))
        self.assertEqual(self.ok(self.w.sale([(self.v, 1)], [("cash_usd", "4.50")]))["number"], "KOP-MAIN-000001")

    def test_client_cannot_change_the_price(self):
        line = {"variant": str(self.v.pk), "qty": "1", "price_override": "0.10"}
        self.fails(self.w.sale([line], [("cash_usd", "0.10")]), "approval_required")
        t = self.ok(self.w.sale([{**line, "price_override": "4.00"}], [("cash_usd", "4.00")], self.boss))
        self.assertEqual((t["lines"][0]["list_price"], t["lines"][0]["unit_price"]), ("4.50", "4.00"))

    def test_stale_total_is_refused(self):
        e = self.fails(self.w.sale([(self.v, 1)], [("cash_usd", "4.00")], expected_total="4.00"), "total_changed")
        self.assertEqual(e["details"]["total"], "4.50")

    def test_cash_needs_an_open_shift(self):
        self.ok(self.w.till_api.post(f"/api/v1/shifts/{self.shift['id']}/close", {"counted": {"USD": "50"}}), 200)
        self.fails(self.w.sale([(self.v, 1)], [("cash_usd", "4.50")]), "no_open_shift")

    def test_whole_units_only(self):
        self.fails(self.w.sale([(self.v, "0.5")], [("cash_usd", "2.25")]), "whole_quantity_required")
        beef = self.w.product("Mince", price="7.50", unit="kg", on_hand=10)
        self.assertEqual(self.ok(self.w.sale([(beef, "0.436")], [("cash_usd", "3.27")]))["total"], "3.27")

    def test_receipt(self):
        t = self.ok(self.w.sale([(self.v, 2)], [("cash_usd", "10.00")]))
        text = self.w.till_api.get(f"/api/v1/transactions/{t['id']}/receipt").json()["text"]
        for part in ("Kopje Foods", "KOP-MAIN-000001", "Mazoe Orange 2L", "9.00", "1.17", "Change", "USD 1.00"):
            self.assertIn(part, text)
        self.assertLessEqual(max(map(len, text.splitlines())), 42)


class PricingTests(Base):
    def total(self, q, **extra):
        r = self.w.till_api.post("/api/v1/transactions/preview", {"shop": str(self.w.shop.pk), "lines": [{"variant": str(self.v.pk), "qty": str(q)}], **extra})
        return self.ok(r, 200)["total"]

    def test_bulk_shop_and_customer_prices(self):
        b = self.w.business
        PriceRule.objects.create(business=b, variant=self.v, min_qty=10, price=D("4.00"))
        self.assertEqual((self.total(9), self.total(10)), ("40.50", "40.00"))
        PriceRule.objects.create(business=b, variant=self.v, shop=self.w.shop, price=D("4.40"))
        self.assertEqual(self.total(1), "4.40")
        PriceRule.objects.create(business=b, variant=self.v, shop=self.w.annex, price=D("1.00"))
        wholesale = PriceList.objects.create(business=b, name="Wholesale")
        PriceRule.objects.create(business=b, variant=self.v, price_list=wholesale, price=D("3.50"))
        c = self.customer(price_list=wholesale)
        self.assertEqual((self.total(1), self.total(1, customer=str(c.pk))), ("4.40", "3.50"))

    def test_scheduled_price(self):
        now = timezone.now()
        PriceRule.objects.create(business=self.w.business, variant=self.v, price=D("1"), starts_at=now + timedelta(days=1))
        PriceRule.objects.create(business=self.w.business, variant=self.v, price=D("2"), ends_at=now - timedelta(days=1))
        self.assertEqual(self.total(1), "4.50")

    def test_best_promotion_wins(self):
        now = timezone.now() - timedelta(days=1)
        kw = {"business": self.w.business, "starts_at": now}
        Promotion.objects.create(name="10%", kind="percent", value=10, **kw)
        Promotion.objects.create(name="3 for 2", kind="buy_x_get_y", buy_qty=2, get_qty=1, **kw)
        Promotion.objects.create(name="Ended", kind="percent", value=90, ends_at=now, **kw)
        other = Promotion.objects.create(name="Elsewhere", kind="percent", value=90, **kw)
        other.shops.set([self.w.annex])
        self.assertEqual((self.total(1), self.total(3)), ("4.05", "9.00"))


class ApprovalTests(Base):
    def discounted(self, percent, client=None, **extra):
        total = D("45.00") * (100 - D(percent)) / 100
        return self.w.sale([(self.v, 10)], [("cash_usd", f"{total:.2f}")], client, cart_discount={"type": "percent", "value": str(percent)}, **extra)

    def request(self, **kw):
        body = {"shop": str(self.w.shop.pk), "action": "discount", "amount": "9.00", "reason": "Regular", **kw}
        return self.ok(self.w.till_api.post("/api/v1/approvals", body))["id"]

    def decide(self, pk, employee, pin, client=None):
        body = {"approve": True, "employee_id": str(employee.pk), "pin": pin}
        return (client or self.w.till_api).post(f"/api/v1/approvals/{pk}/decide", body)

    def test_supervisor_pin_unlocks_one_discount(self):
        self.fails(self.discounted(20), "approval_required")
        pk = self.request()
        self.fails(self.discounted(20, approvals=[pk]), "approval_required")  # not decided yet
        self.assertEqual(self.decide(pk, self.w.supervisor, "9999").status_code, 401)
        self.assertEqual(self.decide(pk, self.w.cashier, "1111").status_code, 403)
        self.ok(self.decide(pk, self.w.supervisor, "2222"), 200)
        t = self.ok(self.discounted(20, approvals=[pk]))
        self.assertEqual((t["total"], t["approval"]), ("36.00", pk))
        self.fails(self.discounted(20, approvals=[pk]), "approval_required")  # used once

    def test_approval_covers_only_its_amount(self):
        pk = self.request(amount="5.00")
        self.ok(self.decide(pk, self.w.supervisor, "2222"), 200)
        self.fails(self.discounted(20, approvals=[pk]), "approval_required")

    def test_nobody_approves_their_own_request(self):
        body = {"shop": str(self.w.shop.pk), "action": "discount", "amount": "9.00"}
        pk = self.ok(self.boss.post("/api/v1/approvals", body))["id"]
        self.assertEqual(self.boss.post(f"/api/v1/approvals/{pk}/decide", {"approve": True}).status_code, 403)

    def test_expired_approval(self):
        pk = self.request()
        Approval.objects.update(expires_at=timezone.now())
        self.fails(self.decide(pk, self.w.supervisor, "2222"), "approval_closed")

    def test_supervisor_needs_no_approval(self):
        self.ok(self.discounted(20, self.boss))


class ReturnTests(Base):
    def test_partial_refunds_return_exactly_what_was_paid(self):
        """10.00 off three items cannot be split evenly, yet the refunds must sum to the sale."""
        t = self.ok(self.w.sale([(self.v, 3)], [("cash_usd", "3.50")], self.boss, cart_discount={"type": "amount", "value": "10.00"}))
        values = ["-1.17", "-1.16", "-1.17"]
        for value in values:
            r = self.ok(self.refund(t, 1, [("cash_usd", value)]))
            self.assertEqual((r["kind"], r["original"], r["total"]), ("refund", t["id"], value))
        self.fails(self.refund(t, 1, [("cash_usd", "-1.17")]), "return_exceeds_sale")
        totals = Transaction.objects.aggregate(total=Sum("total"), tax=Sum("tax_total"))
        # SQLite adds decimals as floats, so compare to the cent.
        self.assertEqual({k: round(v, 2) for k, v in totals.items()}, {"total": D(0), "tax": D(0)})
        self.assertEqual((self.w.on_hand(self.v), self.drawer()["USD"]), (100, D("50.00")))
        self.assertEqual(self.w.till_api.get(f"/api/v1/transactions/{t['id']}").json()["status"], "refunded")

    def test_refund_uses_the_price_paid_not_todays(self):
        t = self.ok(self.w.sale([(self.v, 2)], [("cash_usd", "9.00")]))
        self.v.price = D("9.99")
        self.v.save()
        self.ok(self.refund(t, 1, [("cash_usd", "-4.50")]))
        self.assertEqual(self.w.till_api.get(f"/api/v1/transactions/{t['id']}").json()["status"], "partially_refunded")

    def test_cashier_needs_approval_for_that_receipt(self):
        t = self.ok(self.w.sale([(self.v, 1)], [("cash_usd", "4.50")]))
        e = self.fails(self.refund(t, 1, [("cash_usd", "-4.50")], self.w.till_api), "approval_required")
        self.assertEqual(e["details"]["target_id"], t["id"])

    def test_unsellable_goods_are_not_restocked(self):
        t = self.ok(self.w.sale([(self.v, 1)], [("cash_usd", "4.50")]))
        returns = [{"line": t["lines"][0]["id"], "qty": "1", "restock": False}]
        self.ok(self.w.sale([], [("cash_usd", "-4.50")], self.boss, returns=returns, reason="Broken"))
        self.assertEqual(self.w.on_hand(self.v), 99)

    def test_exchange_charges_the_difference(self):
        t = self.ok(self.w.sale([(self.v, 1)], [("cash_usd", "4.50")]))
        dearer = self.w.product("Dress", price="6.00", on_hand=5)
        returns = [{"line": t["lines"][0]["id"], "qty": "1"}]
        x = self.ok(self.w.sale([(dearer, 1)], [("cash_usd", "1.50")], self.boss, returns=returns, reason="Wrong size"))
        self.assertEqual((x["kind"], x["total"], x["original"]), ("exchange", "1.50", t["id"]))
        self.assertEqual((self.w.on_hand(self.v), self.w.on_hand(dearer)), (100, 4))

    def test_even_exchange_needs_no_payment(self):
        t = self.ok(self.w.sale([(self.v, 1)], [("cash_usd", "4.50")]))
        same = self.w.product("Same price", price="4.50", on_hand=5)
        x = self.ok(self.w.sale([(same, 1)], [], self.boss, returns=[{"line": t["lines"][0]["id"], "qty": "1"}], reason="Colour"))
        self.assertEqual(x["total"], "0.00")

    def test_void_reverses_everything_once(self):
        t = self.ok(self.w.sale([(self.v, 2)], [("cash_usd", "5.00"), {"method": "card", "amount": "4.50", "reference": "T9"}]))
        body = {"client_id": str(uuid.uuid4()), "reason": "Wrong customer"}
        self.fails(self.w.till_api.post(f"/api/v1/transactions/{t['id']}/void", body), "approval_required")
        v = self.ok(self.boss.post(f"/api/v1/transactions/{t['id']}/void", body))
        self.assertEqual((v["kind"], v["total"]), ("void", "-9.00"))
        self.ok(self.boss.post(f"/api/v1/transactions/{t['id']}/void", body), 200)
        self.fails(self.boss.post(f"/api/v1/transactions/{t['id']}/void", {**body, "client_id": str(uuid.uuid4())}), "already_corrected")
        self.assertEqual((self.w.on_hand(self.v), self.drawer()["USD"]), (100, D("50.00")))
        self.assertEqual(self.w.till_api.get(f"/api/v1/transactions/{t['id']}").json()["status"], "voided")

    def test_void_only_on_the_same_day(self):
        t = self.ok(self.w.sale([(self.v, 1)], [("cash_usd", "4.50")]))
        Transaction._base_manager.update(occurred_at=timezone.now() - timedelta(days=1))
        self.fails(self.boss.post(f"/api/v1/transactions/{t['id']}/void", {"client_id": str(uuid.uuid4()), "reason": "x"}), "too_late_to_void")

    def test_return_goes_back_at_its_original_cost(self):
        t = self.ok(self.w.sale([(self.v, 1)], [("cash_usd", "4.50")]))
        self.w.receive(self.v, 100, "9.00")
        self.ok(self.refund(t, 1, [("cash_usd", "-4.50")]))
        self.assertEqual(StockMovement.objects.get(type="refund").unit_cost, D("3.0000"))


class CustomerTests(Base):
    def test_credit_sale_limits_and_settlement(self):
        c = self.customer(credit_enabled=True, credit_limit=D("10"))
        buy = lambda q, api=None: self.w.sale([(self.v, q)], [("account", f"{D('4.50') * q}")], api or self.boss, customer=str(c.pk))  # noqa: E731
        self.fails(buy(1, self.w.till_api), "approval_required")
        t = self.ok(buy(2))
        self.fails(buy(1), "credit_limit_exceeded")
        url = f"/api/v1/customers/{c.pk}"
        self.assertEqual(self.w.owner_api.get(url).json()["balance"], "9.00")
        self.fails(self.w.owner_api.post(f"{url}/payments", {"amount": "20", "method": "cash_usd"}), "overpayment")
        self.ok(self.w.owner_api.post(f"{url}/payments", {"amount": "4.50", "method": "cash_usd"}))
        self.ok(self.refund(t, 1, [("account", "-4.50")]))
        self.assertEqual(self.w.owner_api.get(url).json()["balance"], "0.00")

    def test_credit_must_be_enabled(self):
        self.fails(self.w.sale([(self.v, 1)], [("account", "4.50")], self.boss, customer=str(self.customer().pk)), "credit_not_enabled")
        self.fails(self.w.sale([(self.v, 1)], [("account", "4.50")], self.boss), "customer_required")

    def test_loyalty_earn_redeem_and_reverse(self):
        c = self.customer()
        points = lambda: self.w.owner_api.get(f"/api/v1/customers/{c.pk}").json()["loyalty_points"]  # noqa: E731
        t = self.ok(self.w.sale([(self.v, 40)], [("cash_usd", "180")], customer=str(c.pk)))
        self.assertEqual(points(), 180)
        self.ok(self.w.sale([(self.v, 1)], [("loyalty", "1.50"), ("cash_usd", "3.00")], customer=str(c.pk)))
        self.assertEqual(points(), 180 - 150 + 4)
        self.fails(self.w.sale([(self.v, 1)], [("loyalty", "4.50")], customer=str(c.pk)), "insufficient_points")
        self.ok(self.refund(t, 40, [("cash_usd", "-180")]))
        self.assertEqual(points(), 34 - 180)

    def test_cashier_can_add_customers_but_not_credit(self):
        self.ok(self.w.till_api.post("/api/v1/customers", {"name": "New", "phone": "0772"}))
        r = self.w.till_api.post("/api/v1/customers", {"name": "New", "credit_enabled": True})
        self.assertEqual(r.status_code, 400)


class CartTests(Base):
    def cart(self, q=2, **extra):
        body = {"shop": str(self.w.shop.pk), "lines": [{"variant": str(self.v.pk), "qty": str(q)}], **extra}
        return self.ok(self.w.till_api.post("/api/v1/carts", body))

    def test_suspend_and_resume(self):
        c = self.cart(status="suspended", label="Blue shirt")
        self.assertEqual(self.w.till_api.get("/api/v1/carts?status=suspended").json()["count"], 1)
        self.ok(self.w.sale([], [("cash_usd", "9.00")], cart=c["id"]))
        self.fails(self.w.sale([], [("cash_usd", "9.00")], cart=c["id"]), "cart_closed")

    def test_quotation_honours_its_price_and_reserved_stock(self):
        q = self.cart(99, kind="quotation", reserve_stock=True)
        self.assertEqual((q["number"], q["totals"]["total"]), ("QT-00001", "445.50"))
        self.v.price = D("6.00")
        self.v.save()
        self.fails(self.w.sale([(self.v, 2)], [("cash_usd", "12.00")]), "insufficient_stock")
        t = self.ok(self.w.sale([], [("cash_usd", "445.50")], cart=q["id"]))
        self.assertEqual(t["lines"][0]["unit_price"], "4.50")
        self.assertEqual(self.w.on_hand(self.v), 1)

    def test_expired_quotation(self):
        q = self.cart(kind="quotation", valid_until=(timezone.now() - timedelta(minutes=1)).isoformat())
        self.fails(self.w.sale([], [("cash_usd", "9.00")], cart=q["id"]), "quotation_expired")

    def test_cancelling_releases_stock(self):
        c = self.cart(100, reserve_stock=True)
        self.fails(self.w.sale([(self.v, 1)], [("cash_usd", "4.50")]), "insufficient_stock")
        self.assertEqual(self.w.till_api.delete(f"/api/v1/carts/{c['id']}").status_code, 204)
        self.ok(self.w.sale([(self.v, 1)], [("cash_usd", "4.50")]))


class ShiftTests(Base):
    def close(self, usd, client=None, **extra):
        return (client or self.w.till_api).post(f"/api/v1/shifts/{self.shift['id']}/close", {"counted": {"USD": usd}, **extra})

    def test_reconciliation(self):
        self.ok(self.w.sale([(self.v, 2)], [("cash_usd", "20.00")]))
        cash = lambda **kw: self.boss.post("/api/v1/shifts/cash", {"reason": "Milk", **kw})  # noqa: E731
        self.ok(cash(type="pay_out", amount="5.00"))
        self.ok(cash(type="pay_in", amount="1.00"))
        self.fails(cash(type="pay_out", amount="500"), "insufficient_cash")
        self.fails(self.w.till_api.post("/api/v1/shifts/cash", {"type": "pay_out", "amount": "1", "reason": "x"}), "approval_required")
        r = self.ok(self.close("54.50"), 200)
        self.assertEqual(r["reconciliation"]["USD"], {"expected": "55.00", "counted": "54.50", "variance": "-0.50"})
        self.fails(self.close("54.50"), "shift_closed")

    def test_cashier_counts_blind(self):
        self.assertIsNone(self.shift["expected"])
        r = self.boss.get(f"/api/v1/shifts/{self.shift['id']}").json()
        self.assertEqual(D(r["expected"]["USD"]), D("50"))

    def test_one_open_shift_per_till(self):
        self.fails(self.w.till_api.post("/api/v1/shifts", {"floats": {"USD": "1"}}), "shift_open")

    def test_other_cashiers_cannot_close_it(self):
        other = self.w.employee("Oth", "cashier", "7777")
        self.assertEqual(self.close("50", self.w.pos(other, "7777")).status_code, 403)
        self.ok(self.close("50", self.boss), 200)


class ReconciliationTests(Base):
    def test_unverified_card_payments_are_listed_until_matched(self):
        self.ok(self.w.sale([(self.v, 1)], [{"method": "card", "amount": "4.50", "reference": "T1"}]))
        url = "/api/v1/tender-reconciliation"
        rows = self.w.owner_api.get(url).json()
        self.assertEqual(len(rows), 1)
        self.ok(self.w.owner_api.post(url, {"tender": rows[0]["id"], "matched": True}))
        self.assertEqual(self.w.owner_api.get(url).json(), [])
        self.assertEqual(Tender.objects.get().verification, "unverified")
