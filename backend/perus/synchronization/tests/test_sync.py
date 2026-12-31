import uuid
from datetime import timedelta
from decimal import Decimal as D

from django.contrib.auth.hashers import check_password
from django.test import TestCase
from django.utils import timezone

from perus.core.testing import World
from perus.inventory.models import StockMovement
from perus.sales.models import Shift, Transaction
from perus.sales.services import expected_cash


class SyncTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.w = World()
        cls.v = cls.w.product(price="4.50", on_hand=5)
        cls.api = cls.w.api(cls.w.device_token, "Device")

    def op(self, type, payload, by=None, minutes=10, **kw):
        at = timezone.now() - timedelta(minutes=minutes)
        return {"id": str(uuid.uuid4()), "type": type, "employee_id": str((by or self.w.cashier).pk), "occurred_at": at.isoformat(), "payload": payload, **kw}

    def sale(self, q=1, tenders=None, by=None, minutes=10, **kw):
        total = str(D("4.50") * q)
        payload = {
            "client_id": str(uuid.uuid4()), "lines": [{"variant": str(self.v.pk), "qty": str(q)}],
            "tenders": tenders or [{"method": "cash_usd", "amount": total}], **kw,
        }  # fmt: skip
        return self.op("sale", payload, by, minutes)

    def shift(self):
        return self.op("shift.open", {"client_id": str(uuid.uuid4()), "floats": {"USD": "50"}}, minutes=60)

    def push(self, *ops, status=200):
        r = self.api.post("/api/v1/sync/push", {"operations": list(ops)})
        self.assertEqual(r.status_code, status, r.content)
        return r.json().get("results")

    def test_a_day_offline_uploaded_twice(self):
        shift, sale = self.shift(), self.sale(2)
        void = self.op("void", {"client_id": str(uuid.uuid4()), "original_client_id": sale["payload"]["client_id"], "reason": "Mistake"}, minutes=5)
        close = self.op("shift.close", {"shift_client_id": shift["payload"]["client_id"], "counted": {"USD": "54.50"}}, minutes=1)
        ops = [shift, sale, self.sale(1), void, close]
        first = self.push(*ops)
        self.assertEqual([(r["status"], r["error"]) for r in first], [("accepted", None)] * 5)
        self.assertEqual(self.push(*ops), first)
        self.assertEqual((Transaction.objects.count(), self.w.on_hand(self.v)), (3, 4))
        s = Shift.objects.get()
        self.assertEqual((expected_cash(s)["USD"], s.status), (D("54.50"), "closed"))
        self.assertEqual(s.reconciliation["USD"]["variance"], "0.00")
        t = Transaction.objects.get(client_id=sale["payload"]["client_id"])
        self.assertTrue(t.was_offline)
        self.assertLess(t.occurred_at, timezone.now() - timedelta(minutes=9))
        self.assertIn("void_without_approval", Transaction.objects.get(kind="void").review_flags)

    def test_goods_already_handed_over_are_recorded_and_flagged(self):
        r = self.push(self.shift(), self.sale(8))
        self.assertEqual(r[1]["status"], "accepted")
        self.assertEqual((Transaction.objects.get().review_flags, self.w.on_hand(self.v)), (["stock_went_negative"], -3))

    def test_old_till_price_is_kept_and_flagged(self):
        sale = self.sale(1, [{"method": "cash_usd", "amount": "4.00"}])
        sale["payload"]["lines"][0]["price_override"] = "4.00"
        self.push(self.shift(), sale)
        t = Transaction.objects.get()
        self.assertEqual((t.total, t.review_flags), (D("4.00"), ["price_differs"]))

    def test_unverified_wallet_payment_is_flagged(self):
        self.push(self.shift(), self.sale(1, [{"method": "ecocash", "amount": "4.50", "reference": "MP123"}]))
        t = Transaction.objects.get()
        self.assertEqual((t.review_flags, t.tenders.get().verification), (["wallet_payment_unverified"], "unverified"))

    def test_bad_operation_does_not_block_the_rest_and_can_be_retried(self):
        bad, shift = self.sale(1, [{"method": "cash_usd", "amount": "1.00"}]), self.shift()
        r = self.push(shift, bad, self.sale(1))
        self.assertEqual([x["status"] for x in r], ["accepted", "rejected", "accepted"])
        self.assertEqual(r[1]["error"]["code"], "payment_mismatch")
        bad["payload"]["tenders"][0]["amount"] = "4.50"
        self.assertEqual(self.push(bad)[0]["status"], "accepted")
        self.assertEqual(self.w.on_hand(self.v), 3)

    def test_rejected_work_is_visible_and_resolvable(self):
        self.push(self.op("sale", {"nonsense": 1}))
        rows = self.w.owner_api.get("/api/v1/sync-operations?status=rejected").json()["results"]
        self.assertEqual(rows[0]["payload"], {"nonsense": 1})
        r = self.w.owner_api.post(f"/api/v1/sync-operations/{rows[0]['id']}/resolve", {"resolution": "Re-keyed"})
        self.assertEqual(r.json()["status"], "resolved")

    def test_future_clock_and_other_businesses(self):
        r = self.push(self.shift(), self.sale(minutes=-120), self.sale(by=World("Other Shop").cashier))
        self.assertEqual([x["error"] and x["error"]["code"] for x in r], [None, "clock_skew", "unknown_employee"])

    def test_offline_return_names_the_sale_as_the_till_knows_it(self):
        sale = self.sale(2, till_number="T1-000001")
        cid = sale["payload"]["client_id"]
        back = self.op("sale", {
            "client_id": str(uuid.uuid4()), "reason": "Leaking", "approver": str(self.w.supervisor.pk), "till_number": "T1-000002",
            "returns": [{"original_client_id": cid, "position": 1, "qty": "1"}], "tenders": [{"method": "cash_usd", "amount": "-4.50"}],
        }, minutes=5)  # fmt: skip
        r = self.push(self.shift(), back, sale)
        self.assertEqual([x["error"] and x["error"]["code"] for x in r], [None, "unknown_sale", None])
        self.assertEqual(self.push(back)[0]["status"], "accepted")
        t = Transaction.objects.get(kind="refund")
        self.assertEqual((t.review_flags, t.approval.decided_by, t.till_number), ([], self.w.supervisor, "T1-000002"))
        found = self.api.get("/api/v1/sync/lookup?number=T1-000001").json()
        self.assertEqual((found["client_id"], found["returned"]), (cid, {"1": "1.000"}))
        self.assertEqual(self.api.get("/api/v1/sync/lookup?number=").status_code, 404)

    def test_an_approver_without_the_right_is_flagged(self):
        sale = self.sale(1, tenders=[{"method": "cash_usd", "amount": "2.25"}], approver=str(self.w.cashier.pk))
        sale["payload"]["lines"][0]["discount"] = {"type": "percent", "value": "50"}
        self.assertEqual(self.push(self.shift(), sale)[1]["status"], "accepted")
        self.assertEqual(Transaction.objects.get().review_flags, ["discount_without_approval"])

    def test_promotion_given_offline(self):
        promo = self.w.owner_api.post("/api/v1/promotions", {"name": "Tenth", "kind": "percent", "value": "10", "starts_at": timezone.now().isoformat()}).json()
        sale = self.sale(1, tenders=[{"method": "cash_usd", "amount": "4.05"}], expected_total="4.05")
        sale["payload"]["lines"][0].update(promotion=promo["id"], promotion_discount="0.45")
        self.push(self.shift(), sale)
        t = Transaction.objects.get()
        self.assertEqual((t.total, t.review_flags), (D("4.05"), []))

    def test_customer_added_on_the_till(self):
        pk = str(uuid.uuid4())
        new = self.op("customer.create", {"id": pk, "name": "Rudo", "phone": "077"})
        r = self.push(self.shift(), new, new, self.sale(customer=pk))
        self.assertEqual({x["status"] for x in r}, {"accepted"})
        self.assertEqual(str(Transaction.objects.get().customer_id), pk)

    def test_branch_key_reaches_paired_tills_and_changes_when_one_is_revoked(self):
        lan = lambda: self.api.get("/api/v1/sync/pull").json()["lan"]  # noqa: E731
        self.assertIsNone(lan())
        gateway = {"name": "Front till", "device": str(self.w.device.pk)}
        r = self.w.owner_api.patch(f"/api/v1/locations/{self.w.shop.location_id}", {"gateway": gateway})
        self.assertEqual(r.status_code, 200, r.content)
        self.assertNotIn("lan_key", r.json())
        first = lan()
        self.assertTrue(first["is_host"])
        self.assertEqual(lan()["key"], first["key"])
        other, _ = self.w.till(self.w.shop)
        self.w.owner_api.post(f"/api/v1/devices/{other.pk}/revoke")
        self.assertNotEqual(lan()["key"], first["key"])

    def test_only_devices_may_sync(self):
        self.assertEqual(self.w.till_api.get("/api/v1/sync/pull").status_code, 403)
        self.assertEqual(self.w.owner_api.post("/api/v1/sync/push", {"operations": []}).status_code, 403)

    def test_stock_operations_respect_permissions(self):
        p = {"stock_location": str(self.w.floor.pk), "type": "wastage", "reason": "x", "lines": [{"variant": str(self.v.pk), "qty": "1"}]}
        clerk = self.w.employee("Stu", "stock_clerk", "5555")
        r = self.push(self.op("stock.adjust", p), self.op("stock.adjust", p, clerk))
        self.assertEqual([x["status"] for x in r], ["rejected", "accepted"])
        self.assertEqual(StockMovement.objects.filter(type="wastage").count(), 1)

    def test_pull_full_then_changes_only(self):
        self.w.employee("Elsewhere", "cashier", "9999", shops=[self.w.annex])
        World("Other Shop").product("Secret")
        full = self.api.get("/api/v1/sync/pull").json()
        self.assertEqual([p["name"] for p in full["products"]["changed"]], ["Mazoe Orange 2L"])
        self.assertEqual({e["name"] for e in full["employees"] if "Owner" not in e["name"]}, {"Cathy", "Sam"})
        pin = next(e["pin_hash"] for e in full["employees"] if e["name"] == "Cathy")
        self.assertTrue(check_password("1111", pin))
        self.assertEqual(D(full["stock_levels"]["changed"][0]["on_hand"]), 5)
        later = (timezone.now() + timedelta(seconds=1)).isoformat()
        self.assertEqual(self.api.get("/api/v1/sync/pull", {"cursor": later}).json()["products"]["changed"], [])
        from perus.catalog.models import ProductVariant

        ProductVariant.objects.filter(pk=self.v.pk).update(price=D("5"), updated_at=timezone.now() + timedelta(seconds=5))
        changed = self.api.get("/api/v1/sync/pull", {"cursor": later}).json()["products"]["changed"]
        self.assertEqual(changed[0]["variants"][0]["price"], "5.00")

    def test_heartbeat(self):
        r = self.api.post("/api/v1/sync/heartbeat", {"pending_transactions": 3, "app_version": "1.2"})
        self.assertEqual(r.status_code, 204, r.content)
        d = self.w.owner_api.get(f"/api/v1/devices/{self.w.device.pk}").json()
        self.assertEqual(d["app_version"], "1.2")
