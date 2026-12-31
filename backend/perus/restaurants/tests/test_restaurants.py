import uuid
from decimal import Decimal as D

from django.test import TestCase

from perus.catalog.models import ModifierGroup, ModifierOption
from perus.catalog.services import set_components
from perus.core.testing import World
from perus.restaurants.models import FloorArea, KitchenTicket, OrderItem, Table
from perus.sales.models import Transaction


class RestaurantTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.w = w = World("Braai House", "restaurant", delivery_enabled=True, cleaning_status_enabled=True)
        cls.beef = w.product("Beef", unit="kg", cost="6.00", on_hand=10)
        cls.coke = w.product("Coke", price="1.50", cost="1.00", on_hand=20, prep_station="bar")
        cls.burger = w.product("Burger", price="8.00", kind="composite", prep_station="kitchen")
        set_components(w.access, cls.burger, [{"component": cls.beef, "qty": D("0.2")}])
        cls.sides = ModifierGroup.objects.create(business=w.business, name="Drink")
        cls.combo = ModifierOption.objects.create(
            business=w.business, group=cls.sides, name="Make it a combo", price=D("1.00"), variant=cls.coke
        )
        cls.burger.product.modifier_groups.add(cls.sides)
        area = FloorArea.objects.create(business=w.business, shop=w.shop, name="Patio")
        cls.t1, cls.t2 = (Table.objects.create(business=w.business, area=area, label=x) for x in ("1", "2"))
        cls.chef = w.employee("Chef", "kitchen", "4444")

    def setUp(self):
        self.w.open_shift()
        self.boss = self.w.pos(self.w.supervisor, "2222")
        self.kds = self.w.pos(self.chef, "4444", self.w.till(self.w.shop, "kds")[0])

    def call(self, url, body=None, status=200, api=None):
        r = (api or self.w.till_api).post(f"/api/v1/{url}", body or {})
        self.assertEqual(r.status_code, status, r.content)
        return r.json()

    def item(self, variant, q=1, **kw):
        return {"variant": str(variant.pk), "qty": str(q), **kw}

    def order(self, *items, type="dine_in", table="t1", status=201, **kw):
        body = {"shop": str(self.w.shop.pk), "type": type, "items": list(items), **kw}
        if table:
            body["table"] = str(getattr(self, table).pk)
        return self.call("orders", body, status)

    def pay(self, order, amount, status=201, **kw):
        body = {"client_id": str(uuid.uuid4()), "tenders": [{"method": "cash_usd", "amount": amount}], **kw}
        return self.call(f"orders/{order['id']}/pay", body, status)

    def table(self, name="t1"):
        return Table.objects.get(pk=getattr(self, name).pk).status

    def test_full_dine_in_flow_with_recipe_and_combo(self):
        o = self.order(self.item(self.burger, 2, modifiers=[str(self.combo.pk)], note="No onion"), self.item(self.coke))
        self.assertEqual(self.table(), "occupied")
        tickets = self.call(f"orders/{o['id']}/send", status=201)
        self.assertEqual({t["station"] for t in tickets}, {"kitchen", "bar"})
        self.assertEqual(self.call(f"orders/{o['id']}/send", status=201), [])
        kitchen = next(t for t in tickets if t["station"] == "kitchen")
        for s in ("preparing", "ready"):
            self.call(f"kitchen-tickets/{kitchen['id']}/status", {"status": s}, api=self.kds)
        t = self.pay(o, "19.50")
        self.assertEqual((t["total"], t["order_type"]), ("19.50", "dine_in"))
        self.assertEqual((self.w.on_hand(self.beef), self.w.on_hand(self.coke)), (D("9.6"), 17))
        self.assertEqual(self.table(), "cleaning")
        self.order(status=409)
        self.call(f"tables/{self.t1.pk}/status", {"status": "available"})
        self.order()

    def test_kitchen_staff_cannot_sell_and_waiters_cannot_run_the_kitchen(self):
        o = self.order(self.item(self.burger))
        ticket = self.call(f"orders/{o['id']}/send", status=201)[0]
        self.call(f"kitchen-tickets/{ticket['id']}/status", {"status": "ready"}, 403)
        self.assertEqual(self.kds.get("/api/v1/kitchen-tickets").json()["count"], 1)
        self.assertEqual(self.kds.get("/api/v1/orders").status_code, 403)

    def test_split_bill_by_item(self):
        o = self.order(self.item(self.burger, 2), self.item(self.coke))
        burger, coke = o["items"]
        cid = str(uuid.uuid4())
        first = {"items": [{"item": burger["id"], "qty": "1"}], "client_id": cid}
        t = self.pay(o, "8.00", **first)
        # A retry after a lost answer returns the same receipt although the order is still open.
        self.assertEqual(self.pay(o, "8.00", 200, **first)["id"], t["id"])
        self.assertEqual(self.table(), "occupied")
        self.call(f"orders/{o['id']}/cancel", {"reason": "x"}, 409, self.boss)
        self.pay(o, "1.50", items=[{"item": coke["id"], "qty": "1"}])
        self.pay(o, "1.50", 422, items=[{"item": coke["id"], "qty": "1"}])
        rest = {"client_id": str(uuid.uuid4())}
        t = self.pay(o, "8.00", **rest)
        self.assertEqual(self.table(), "cleaning")
        self.assertEqual(self.pay(o, "8.00", 200, **rest)["id"], t["id"])
        self.assertEqual(Transaction.objects.count(), 3)

    def test_failed_payment_leaves_the_order_untouched(self):
        o = self.order(self.item(self.burger))
        self.pay(o, "5.00", 422)
        self.assertEqual((OrderItem.objects.get().qty_paid, self.table()), (0, "occupied"))

    def test_price_is_fixed_when_ordered(self):
        o = self.order(self.item(self.burger))
        self.burger.price = D("9.00")
        self.burger.save()
        self.assertEqual(self.pay(o, "8.00")["total"], "8.00")

    def test_cancelling_sent_food_needs_authority(self):
        o = self.order(self.item(self.burger), self.item(self.coke))
        self.call(f"orders/{o['id']}/items/{o['items'][1]['id']}/cancel")  # still a draft: simply removed
        self.call(f"orders/{o['id']}/send", status=201)
        url = f"orders/{o['id']}/items/{o['items'][0]['id']}/cancel"
        self.call(url, {"reason": "Changed mind"}, 403)
        self.call(url, {"reason": "Changed mind"}, api=self.boss)
        self.assertEqual(KitchenTicket.objects.get().status, "cancelled")
        self.pay(o, "8.00", 422)
        self.call(f"orders/{o['id']}/cancel", {"reason": "Left"})

    def test_moving_tables(self):
        o = self.order(self.item(self.coke))
        self.call(f"orders/{o['id']}/move", {"table": str(self.t2.pk)})
        self.assertEqual((self.table("t1"), self.table("t2")), ("cleaning", "occupied"))

    def test_takeaway_and_delivery(self):
        self.order(self.item(self.coke), type="takeaway", status=422)  # takeaway has no table
        self.order(self.item(self.coke), type="takeaway", table=None)
        self.order(self.item(self.coke), type="delivery", table=None, status=422)
        o = self.order(self.item(self.coke), type="delivery", table=None, delivery_address="4 Kopje Rd")
        o = self.call(f"orders/{o['id']}/delivery", {"status": "dispatched", "courier": "Tino"})
        self.assertEqual((o["delivery_status"], o["courier"]), ("dispatched", "Tino"))

    def test_required_and_single_modifiers(self):
        self.sides.required = True
        self.sides.save()
        self.order(self.item(self.burger), status=422)
        water = ModifierOption.objects.create(business=self.w.business, group=self.sides, name="Water")
        self.order(self.item(self.burger, modifiers=[str(self.combo.pk), str(water.pk)]), status=422)
        self.order(self.item(self.coke, modifiers=[str(water.pk)]), status=422)

    def test_cooked_food_is_not_restocked(self):
        o = self.order(self.item(self.burger))
        t = self.pay(o, "8.00")
        returns = [{"line": t["lines"][0]["id"], "qty": "1"}]
        r = self.w.sale([], [("cash_usd", "-8.00")], self.boss, returns=returns, reason="Cold")
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(self.w.on_hand(self.beef), D("9.8"))
