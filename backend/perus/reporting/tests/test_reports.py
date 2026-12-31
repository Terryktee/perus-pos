import uuid
from datetime import datetime, timedelta
from decimal import Decimal as D
from unittest.mock import patch
from zoneinfo import ZoneInfo

from django.core.management import call_command
from django.test import TestCase
from django.utils import timezone

from perus.core.testing import World
from perus.sales.models import Transaction


class ReportTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.w = w = World()
        cls.v = w.product(price="11.50", cost="6.00", on_hand=100)
        cls.free = w.product("Bread", price="1.00", cost="0.50", on_hand=100)
        w.open_shift()
        boss = w.pos(w.supervisor, "2222")
        sale = w.sale([(cls.v, 2), (cls.free, 3)], [("cash_usd", "26.00")]).json()
        w.sale([(cls.v, 1)], [{"method": "card", "amount": "11.50", "reference": "A"}])
        gone = w.sale([(cls.v, 5)], [("cash_usd", "57.50")]).json()
        boss.post(f"/api/v1/transactions/{gone['id']}/void", {"client_id": str(uuid.uuid4()), "reason": "x"})
        returns = [{"line": sale["lines"][0]["id"], "qty": "1"}]
        r = w.sale([], [("cash_usd", "-11.50")], boss, returns=returns, reason="x")
        assert r.status_code == 201, r.content

    def get(self, name, api=None, status=200, **q):
        r = (api or self.w.owner_api).get(f"/api/v1/reports/{name}", q)
        self.assertEqual(r.status_code, status, r.content)
        return r.json()

    def assertMoney(self, data, **expected):
        self.assertEqual({k: D(str(data[k])) for k in expected}, {k: D(v) for k, v in expected.items()})

    def test_summary(self):
        s = self.get("summary")["current"]
        # sold 26.00 + 11.50, refunded 11.50, the voided 57.50 disappears; cost 2×6 + 3×0.50
        self.assertMoney(s, gross_sales="37.50", refunds="11.50", net_sales="26.00", tax="3.39", cost_of_goods="13.50", gross_profit="9.11")
        self.assertEqual((s["transactions"], s["average_value"]), (2, "18.75"))

    def test_the_period_before_has_its_own_expenses(self):
        from perus.purchasing.models import Expense

        for day, amount in ("2026-03-01", 7), ("2026-03-02", 5), ("2026-02-28", 90):
            Expense.objects.create(business=self.w.business, shop=self.w.shop, spent_on=day, category="Rent", amount=amount, method="cash_usd")
        s = self.get("summary", start="2026-03-02", end="2026-03-02")
        self.assertEqual([D(s[k]["expenses"]) for k in ("current", "previous")], [5, 7])

    def test_money_is_never_a_json_number(self):
        def numbers(node):
            if isinstance(node, dict | list):
                return [n for x in (node.values() if isinstance(node, dict) else node) for n in numbers(x)]
            return [node] if isinstance(node, float) else []

        pages = ["reports/summary", "reports/series", "reports/tax", "reports/breakdown?by=product", "reports/cash"]
        for url in [*pages, "stock-levels/valuation", "inventory/insights", "transactions", "customers"]:
            r = self.w.owner_api.get(f"/api/v1/{url}")
            self.assertEqual((r.status_code, numbers(r.json())), (200, []), url)

    def test_breakdowns_agree_with_the_summary(self):
        for by in ("product", "variant", "category", "shop", "location", "employee", "payment", "order_type"):
            with self.subTest(by):
                self.assertMoney(self.get("breakdown", by=by), total="26.00")
        rows = {r["label"]: r for r in self.get("breakdown", by="payment")["results"]}
        self.assertMoney(rows["card"], value="11.50")
        rows = {r["label"]: r for r in self.get("breakdown", by="product")["results"]}
        self.assertMoney(rows["Mazoe Orange 2L"], value="23.00", quantity="2", profit="8.00")

    def test_series_and_tax_agree(self):
        self.assertEqual(sum(D(str(p["value"])) for p in self.get("series")["points"]), D("26.00"))
        self.assertMoney(self.get("tax")["totals"], tax="3.39", gross="26.00", taxable="22.61")

    def test_days_follow_the_business_timezone(self):
        """23:30 on the 1st in Harare is still the 1st, though it is 21:30 UTC."""
        zone = ZoneInfo("Africa/Harare")
        Transaction._base_manager.update(occurred_at=datetime(2026, 3, 2, 0, 30, tzinfo=zone))
        self.assertMoney(self.get("summary", start="2026-03-01", end="2026-03-01")["current"], net_sales="0")
        self.assertMoney(self.get("summary", start="2026-03-02", end="2026-03-02")["current"], net_sales="26.00")
        self.assertMoney(self.get("summary", start="2026-03-03", end="2026-03-03")["previous"], net_sales="26.00")
        self.assertEqual(len(self.get("series", start="2026-03-01", end="2026-03-07")["points"]), 7)

    def test_scope_and_validation(self):
        manager = self.w.employee("Ann", "manager", "8888", shops=[self.w.annex])
        api = self.w.pos(manager, "8888", self.w.till(self.w.annex)[0])
        self.assertMoney(self.get("summary", api)["current"], net_sales="0")
        self.get("summary", self.w.till_api, 403)
        self.get("breakdown", status=400, by="nonsense")
        self.get("summary", status=400, start="2020-01-01")
        self.assertMoney(self.get("summary", shop=str(self.w.annex.pk))["current"], net_sales="0")

    def test_cash_report(self):
        shift = self.w.owner_api.get("/api/v1/shifts").json()["results"][0]
        self.w.till_api.post(f"/api/v1/shifts/{shift['id']}/close", {"counted": {"USD": "64.00"}})
        r = self.get("cash", end=(timezone.now() + timedelta(days=1)).date().isoformat(), start=timezone.now().date().isoformat())
        self.assertMoney(r["total_variance"], USD="-0.50")

    def test_worker_runs_every_task(self):
        # Closing the connection would discard the transaction this test runs in.
        close = patch("perus.core.management.commands.run_worker.close_old_connections")
        with close, self.assertNoLogs("perus.worker", "ERROR"):
            call_command("run_worker", once=True)
