# ruff: noqa: E402
"""Times the busiest requests over 30 000 sales, and counts their queries. Takes about four minutes on a small PC.

    python scripts/performance.py

Works on a new SQLite file in the temporary folder, or on an empty PostgreSQL database named by DATABASE_URL.
"""

import os
import random
import sys
import tempfile
import time
import uuid
from datetime import timedelta

os.environ.update(
    DJANGO_DEBUG="1",
    PERUS_DEV_DB=os.path.join(tempfile.gettempdir(), "perus_perf.sqlite3"),
    DJANGO_SETTINGS_MODULE="config.settings",
    THROTTLE_USER="100000/min",
)
sys.path.insert(0, os.getcwd())
for s in ("", "-wal", "-shm"):
    try:
        os.remove(os.environ["PERUS_DEV_DB"] + s)
    except FileNotFoundError:
        pass
import django  # noqa: E402

django.setup()
from django.core.management import call_command
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

call_command("migrate", verbosity=0)
from django.conf import settings

settings.ALLOWED_HOSTS.append("testserver")
import logging

logging.disable(logging.ERROR)
from perus.core.testing import World
from perus.sales.models import Tender, Transaction, TransactionLine

w = World()
vs = [w.product(f"Product {i}", price="4.50", on_hand=5) for i in range(300)]
w.receive(vs[0], 5000)
w.open_shift()
r = w.sale([(vs[0], 1)], [("cash_usd", "4.50")])
assert r.status_code == 201
base = Transaction.objects.get()
line, tender = base.lines.get(), base.tenders.get()
rng, now, N = random.Random(1), timezone.now(), 30000
tx, ln, tn = [], [], []


def copy(o, **kw):
    n = type(o)(**{f.attname: getattr(o, f.attname) for f in o._meta.concrete_fields})
    n.pk = uuid.uuid4()
    for k, v in kw.items():
        setattr(n, k, v)
    return n


for i in range(N):
    at = now - timedelta(minutes=rng.uniform(0, 90 * 1440))
    t = copy(base, number=f"X{i}", client_id=uuid.uuid4(), occurred_at=at)
    tx.append(t)
    for p in range(3):
        v = rng.choice(vs)
        ln.append(copy(line, transaction_id=t.pk, position=p, variant_id=v.pk, name=v.product.name))
    tn.append(copy(tender, transaction_id=t.pk))
for M, rows in ((Transaction, tx), (TransactionLine, ln), (Tender, tn)):
    M.objects.bulk_create(rows, batch_size=500)
day = timezone.localdate()
q = f"start={day - timedelta(days=30)}&end={day}"
long = f"start={day - timedelta(days=89)}&end={day}"


def show(name, f, times=5):
    f()
    took = []
    for _ in range(times):
        with CaptureQueriesContext(connection) as c:
            a = time.perf_counter()
            r = f()
            took.append(time.perf_counter() - a)
        assert r.status_code < 300, (name, r.status_code, r.content[:300])
    print(f"{name:44} {sorted(took)[times // 2] * 1000:7.0f} ms {len(c):4} queries")


def g(u):
    return lambda: w.owner_api.get("/api/v1/" + u)


print(N, "sales,", N * 3, "lines")
show("checkout of 1 product", lambda: w.sale([(vs[0], 1)], [("cash_usd", "4.50")]))
show("checkout of 20 products", lambda: w.sale([(v, 1) for v in vs[1:21]], [("cash_usd", "90.00")]), 2)
show("sales, first page of 50", g("transactions"))
show("sales, page 500", g("transactions?page=500"))
show("find a sale by number", g("transactions?search=X29999"))
show("products, 50", g("products"))
show("stock levels", g("stock-levels"))
show("summary, 30 days", g(f"reports/summary?{q}"))
show("summary, 90 days", g(f"reports/summary?{long}"))
show("by product, 90 days", g(f"reports/breakdown?by=product&{long}"))
show("intelligence overview, 90 days", g(f"intelligence/overview?{long}"), 3)
show("forecast", g("intelligence/forecast?horizon=14"), 3)
