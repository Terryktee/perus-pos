"""Real threads on real connections. Needs PostgreSQL, or a SQLite file:

    PERUS_TEST_DB_FILE=test.sqlite3 python manage.py test perus.core.tests.test_concurrency
"""

import threading
import uuid
from decimal import Decimal as D
from unittest import mock, skipUnless

from django.core import mail
from django.db import connection, connections, transaction
from django.db.models import Sum
from django.test import TransactionTestCase

from perus.accounts.models import AuthSession
from perus.core.testing import World
from perus.inventory.models import StockLevel, StockMovement
from perus.notifications import services as notifications
from perus.notifications.models import QueuedEmail
from perus.sales.models import CashMovement, Transaction


def memory_database():
    return connection.vendor == "sqlite" and connection.is_in_memory_db()


class ConcurrencyTests(TransactionTestCase):
    def setUp(self):
        if memory_database():
            self.skipTest("threads need PostgreSQL or PERUS_TEST_DB_FILE")
        self.w = World()

    def together(self, *calls):
        """Run every call at the same moment and return their responses."""
        barrier, results = threading.Barrier(len(calls)), [None] * len(calls)

        def run(i, call):
            try:
                barrier.wait()
                results[i] = call()
            except Exception as exc:  # shown by the assertion that follows
                results[i] = exc
            finally:
                connections.close_all()

        threads = [threading.Thread(target=run, args=x) for x in enumerate(calls)]
        [t.start() for t in threads]
        [t.join(60) for t in threads]
        for r in results:
            self.assertTrue(hasattr(r, "status_code"), repr(r))
        return sorted(r.status_code for r in results)

    def tills(self, n):
        apis = []
        for i in range(n):
            employee = self.w.employee(f"C{i}", "cashier", f"60{i}0")
            api = self.w.pos(employee, f"60{i}0", self.w.till(self.w.shop)[0])
            self.w.open_shift(client=api)
            apis.append(api)
        return apis

    def test_last_items_are_not_sold_twice(self):
        v = self.w.product(on_hand=3)
        codes = self.together(*[lambda a=a: self.w.sale([(v, 1)], [("cash_usd", "4.50")], a) for a in self.tills(6)])
        self.assertEqual(codes, [201] * 3 + [409] * 3)
        self.assertEqual(StockLevel.objects.get(variant=v).on_hand, 0)
        self.assertEqual(StockMovement.objects.filter(variant=v).aggregate(s=Sum("qty"))["s"], 0)
        numbers = list(Transaction.objects.values_list("number", flat=True))
        self.assertEqual(sorted(numbers), [f"KOP-MAIN-{n:06d}" for n in (1, 2, 3)])

    def test_same_sale_sent_at_once_is_recorded_once(self):
        v, cid = self.w.product(on_hand=10), str(uuid.uuid4())
        api = self.tills(1)[0]
        codes = self.together(*[lambda: self.w.sale([(v, 1)], [("cash_usd", "4.50")], api, client_id=cid)] * 5)
        self.assertEqual(codes, [200] * 4 + [201])
        self.assertEqual((Transaction.objects.count(), StockLevel.objects.get(variant=v).on_hand), (1, 9))

    def test_same_goods_are_not_refunded_twice(self):
        v = self.w.product(on_hand=10)
        self.w.open_shift()
        sale = self.w.sale([(v, 1)], [("cash_usd", "4.50")]).json()
        boss = self.w.pos(self.w.supervisor, "2222")
        back = [{"line": sale["lines"][0]["id"], "qty": "1"}]
        codes = self.together(*[lambda: self.w.sale([], [("cash_usd", "-4.50")], boss, returns=back, reason="x")] * 4)
        self.assertEqual(codes, [201] + [409] * 3)

    def test_opposite_lock_orders_do_not_deadlock(self):
        a, b = self.w.product("A", on_hand=50), self.w.product("B", on_hand=50)
        x, y = self.tills(2)
        for _ in range(3):
            codes = self.together(
                lambda: self.w.sale([(a, 1), (b, 1)], [("cash_usd", "9.00")], x),
                lambda: self.w.sale([(b, 1), (a, 1)], [("cash_usd", "9.00")], y),
            )
            self.assertEqual(codes, [201, 201])
        self.assertEqual({lv.on_hand for lv in StockLevel.objects.all()}, {D(44)})

    def test_credit_limit_holds(self):
        from perus.customers.models import Customer

        c = Customer.objects.create(business=self.w.business, name="R", credit_enabled=True, credit_limit=D("10"))
        v, boss = self.w.product(on_hand=50), self.w.pos(self.w.supervisor, "2222")
        codes = self.together(*[lambda: self.w.sale([(v, 1)], [("account", "4.50")], boss, customer=str(c.pk))] * 5)
        self.assertEqual(codes, [201, 201, 409, 409, 409])

    def test_one_open_shift(self):
        codes = self.together(*[lambda: self.w.till_api.post("/api/v1/shifts", {"floats": {"USD": "5"}})] * 4)
        self.assertEqual(codes, [201, 409, 409, 409])

    def test_refresh_token_works_once(self):
        from perus.accounts.services import open_session

        token = open_session(user=self.w.user)[1]["refresh_token"]
        codes = self.together(*[lambda: self.w.api().post("/api/v1/auth/refresh", {"refresh_token": token})] * 3)
        self.assertEqual(codes, [200, 401, 401])
        self.assertTrue(AuthSession.objects.exclude(revoked_at=None).exists())

    def test_a_transfer_leaves_and_arrives_once_while_selling_goes_on(self):
        v = self.w.product(on_hand=10)
        path = "/api/v1/stock-transfers"
        body = {"from_location": str(self.w.floor.pk), "to_location": str(self.w.annex_floor.pk),
                "lines": [{"variant": str(v.pk), "qty": "4"}]}  # fmt: skip
        pk = self.w.owner_api.post(path, body).json()["id"]
        sellers = self.tills(3)
        sell = [lambda a=a: self.w.sale([(v, 1)], [("cash_usd", "4.50")], a) for a in sellers]
        codes = self.together(*[lambda: self.w.owner_api.post(f"{path}/{pk}/dispatch")] * 3, *sell)
        self.assertEqual(codes, [200, 201, 201, 201, 409, 409])
        self.assertEqual(self.w.on_hand(v), 3)
        codes = self.together(*[lambda: self.w.owner_api.post(f"{path}/{pk}/receive")] * 3)
        self.assertEqual(codes, [200, 409, 409])
        self.assertEqual(self.w.on_hand(v, self.w.annex_floor), 4)
        self.assertEqual(StockMovement.objects.filter(variant=v).aggregate(s=Sum("qty"))["s"], 7)

    def test_crossing_transfers_do_not_deadlock(self):
        a, b = self.w.product("A", on_hand=20), self.w.product("B")
        self.w.receive(b, 20, location=self.w.annex_floor)
        path = "/api/v1/stock-transfers"

        def ready(source, target, variant):
            body = {"from_location": str(source.pk), "to_location": str(target.pk), "lines": [{"variant": str(variant.pk), "qty": "5"}]}
            return self.w.owner_api.post(path, body).json()["id"]

        there, back = ready(self.w.floor, self.w.annex_floor, a), ready(self.w.annex_floor, self.w.floor, b)
        for step in ("dispatch", "receive"):
            codes = self.together(*[lambda pk=pk, step=step: self.w.owner_api.post(f"{path}/{pk}/{step}") for pk in (there, back)])
            self.assertEqual(codes, [200, 200])
        self.assertEqual([self.w.on_hand(x, y) for x in (a, b) for y in (self.w.floor, self.w.annex_floor)], [15, 5, 5, 15])

    def test_a_sale_that_breaks_half_way_leaves_nothing(self):
        v, api = self.w.product(on_hand=5), self.tills(1)[0]
        cash = CashMovement.objects.count()
        api.raise_request_exception = False
        with mock.patch("perus.sales.services.emit", side_effect=RuntimeError("power cut")):
            self.assertEqual(self.w.sale([(v, 1)], [("cash_usd", "4.50")], api).status_code, 500)
        self.assertEqual((Transaction.objects.count(), self.w.on_hand(v), CashMovement.objects.count()), (0, 5, cash))
        # Not even the receipt number is used up, so there is no gap to explain.
        self.assertEqual(self.w.sale([(v, 1)], [("cash_usd", "4.50")], api).json()["number"], "KOP-MAIN-000001")

    def test_two_workers_send_an_email_once(self):
        QueuedEmail.objects.all().delete()
        for i in range(6):
            notifications.queue_email(f"p{i}@example.test", "Hello", "Text")
        barrier = threading.Barrier(2)

        def work():
            barrier.wait()
            notifications.send_emails()
            connections.close_all()

        threads = [threading.Thread(target=work) for _ in range(2)]
        [t.start() for t in threads]
        [t.join(60) for t in threads]
        self.assertEqual(sorted(m.to[0] for m in mail.outbox), [f"p{i}@example.test" for i in range(6)])


@skipUnless(connection.vendor == "postgresql", "about PostgreSQL")
class PostgresTests(TransactionTestCase):
    def test_a_lost_connection_is_replaced(self):
        """A database restart costs the request that was running, not the ones after it."""
        w = World()
        self.assertEqual(w.owner_api.get("/api/v1/products").status_code, 200)
        with connection.cursor() as cursor:
            cursor.execute("SELECT pg_backend_pid()")
            pid = cursor.fetchone()[0]
        self._terminate(pid)
        connection.close_if_unusable_or_obsolete()  # what Django does between requests
        self.assertEqual(w.owner_api.get("/api/v1/products").status_code, 200)

    def test_a_connection_lost_inside_a_sale_leaves_nothing(self):
        w = World()
        v = w.product(on_hand=5)
        with self.assertRaises(Exception), transaction.atomic():  # noqa: B017
            StockLevel.objects.filter(variant=v).update(on_hand=0)
            with connection.cursor() as cursor:
                cursor.execute("SELECT pg_backend_pid()")
                pid = cursor.fetchone()[0]
            self._terminate(pid)
            StockLevel.objects.count()
        connection.close()
        self.assertEqual(w.on_hand(v), 5)

    @staticmethod
    def _terminate(pid):
        def run():
            with connection.cursor() as cursor:  # a thread has its own connection
                cursor.execute("SELECT pg_terminate_backend(%s)", [pid])
            connections.close_all()

        t = threading.Thread(target=run)
        t.start()
        t.join(30)
