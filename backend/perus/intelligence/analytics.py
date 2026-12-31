"""Figures over Perus sales and imported data together.

Facts and estimates are kept apart: everything here except `forecast` and the reorder quantities is counted
from records. Profit is given only for the part of sales whose cost is known, with that share beside it.
All amounts exclude tax where the source tells us the tax.
"""

from collections import defaultdict
from datetime import datetime, time, timedelta
from decimal import Decimal
from statistics import median
from zoneinfo import ZoneInfo

from django.db.models import Count, DateField, DecimalField, F, Max, Min, Q, Sum, Value
from django.db.models.functions import Coalesce, TruncDate
from django.utils import timezone

from perus.core.money import ZERO, money
from perus.inventory.models import StockLevel
from perus.purchasing.models import Expense, GoodsReceipt, PurchaseOrderLine
from perus.sales.models import Transaction, TransactionLine

from .models import ExpenseFact, SaleFact, StockFact

MONEY = DecimalField(max_digits=18, decimal_places=2)
QTY = DecimalField(max_digits=18, decimal_places=3)
ASSUMED_LEAD_DAYS = 7


def _sum(expr, field=MONEY, **kw):
    return Coalesce(Sum(expr, output_field=field, **kw), Value(0), output_field=field)


class Data:
    """One caller's view: their business, their shops, one currency, optionally one source."""

    PERUS_DIMS = {
        "product": "variant__product__name", "category": "variant__product__category__name",
        "branch": "transaction__shop__name", "employee": "transaction__cashier__name",
        "customer": "transaction__customer__name",
    }  # fmt: skip

    def __init__(self, access, *, currency="USD", source=None):
        self.access, self.business, self.currency, self.source = access, access.business, currency, source
        self.zone = ZoneInfo(self.business.timezone)
        self.today = timezone.now().astimezone(self.zone).date()
        # Perus keeps its books in USD. Imported data belongs to the whole business, not to one shop.
        self.with_perus = currency == "USD" and source in (None, "perus")
        self.with_imports = access.shop_ids is None and source != "perus"
        self._days = {}

    def perus(self, start=None, end=None):
        rows = TransactionLine.objects.filter(self.access.shop_filter("transaction__shop"), business=self.business)
        if start:
            rows = rows.filter(transaction__occurred_at__gte=datetime.combine(start, time.min, self.zone))
        if end:
            rows = rows.filter(transaction__occurred_at__lt=datetime.combine(end + timedelta(days=1), time.min, self.zone))
        return (rows if self.with_perus else rows.none()).order_by()

    def imported(self, start=None, end=None):
        rows = SaleFact.objects.filter(business=self.business, currency=self.currency)
        if self.source and self.source != "perus":
            rows = rows.filter(source=self.source)
        if start:
            rows = rows.filter(sold_on__gte=start)
        if end:
            rows = rows.filter(sold_on__lte=end)
        return (rows if self.with_imports else rows.none()).order_by()

    # Each pair of aggregates has the same meaning for both origins.
    PERUS_SUMS = {
        "sales": _sum(F("total") - F("tax")), "quantity": _sum("qty", QTY),
        "costed_sales": _sum(F("total") - F("tax"), filter=~Q(cost=0)), "cost": _sum("cost"),
    }  # fmt: skip
    IMPORT_SUMS = {
        "sales": _sum("net_sales"), "quantity": _sum("quantity", QTY),
        "costed_sales": _sum("net_sales", filter=Q(cost__isnull=False)), "cost": _sum("cost"),
    }  # fmt: skip

    def grouped(self, start, end, perus_key, import_key):
        merged = defaultdict(lambda: {"sales": ZERO, "quantity": ZERO, "costed_sales": ZERO, "cost": ZERO})
        for rows in (
            self.perus(start, end).annotate(k=perus_key).values("k").annotate(**self.PERUS_SUMS),
            self.imported(start, end).annotate(k=import_key).values("k").annotate(**self.IMPORT_SUMS),
        ):
            for r in rows:
                into = merged[r["k"] or ""]
                for f in ("sales", "quantity", "costed_sales", "cost"):
                    into[f] += r[f]
        for row in merged.values():  # databases differ in how many decimals a sum has
            for f in ("sales", "costed_sales", "cost"):
                row[f] = money(row[f])
        return merged

    def by_day(self, start, end):
        """Asked for by several figures of one report, and read once."""
        if (start, end) not in self._days:
            day = TruncDate("transaction__occurred_at", tzinfo=self.zone, output_field=DateField())
            self._days[start, end] = self.grouped(start, end, day, F("sold_on"))
        return self._days[start, end]

    def daily(self, start, end, product=None):
        perus_day = TruncDate("transaction__occurred_at", tzinfo=self.zone)
        if product is None:
            rows = self.by_day(start, end)
        else:
            rows = defaultdict(lambda: {"sales": ZERO, "quantity": ZERO})
            a = self.perus(start, end).filter(variant__product__name=product).annotate(k=perus_day).values("k")
            b = self.imported(start, end).filter(product=product).annotate(k=F("sold_on")).values("k")
            for r in (*a.annotate(**self.PERUS_SUMS), *b.annotate(**self.IMPORT_SUMS)):
                rows[r["k"]]["sales"] += r["sales"]
                rows[r["k"]]["quantity"] += r["quantity"]
        empty = {"sales": ZERO, "quantity": ZERO}
        return [(d, rows.get(d, empty)) for d in days(start, end)]

    def span(self):
        sales = Transaction.objects.filter(self.access.shop_filter("shop"), business=self.business)
        a = (sales if self.with_perus else sales.none()).aggregate(a=Min("occurred_at"), b=Max("occurred_at"))
        b = self.imported().aggregate(a=Min("sold_on"), b=Max("sold_on"))
        found = [d.astimezone(self.zone).date() for d in a.values() if d] + [d for d in b.values() if d]
        return (min(found), max(found)) if found else (None, None)

    def expenses(self, start, end):
        own = Expense.objects.filter(self.access.shop_filter("shop"), business=self.business, spent_on__range=(start, end))
        other = ExpenseFact.objects.filter(business=self.business, currency=self.currency, spent_on__range=(start, end))
        if self.source and self.source != "perus":
            other = other.filter(source=self.source)
        a = own.aggregate(v=_sum("amount"))["v"] if self.with_perus else ZERO
        b = other.aggregate(v=_sum("amount"))["v"] if self.with_imports else ZERO
        return money(a + b)


def days(start, end):
    return [start + timedelta(days=i) for i in range((end - start).days + 1)]


def profit(row):
    """Gross profit over the costed part only, or None when nothing has a cost."""
    known = bool(row["costed_sales"])
    gross = row["costed_sales"] - row["cost"] if known else None
    return {
        "gross_profit": gross,
        "margin": round(gross / row["costed_sales"], 4) if known else None,
        "cost_coverage": round(row["costed_sales"] / row["sales"], 4) if row["sales"] else None,
    }


def _total(rows):
    t = {"sales": money(ZERO), "quantity": ZERO, "costed_sales": money(ZERO), "cost": money(ZERO)}
    for r in rows.values():
        for f in t:
            t[f] += r[f]
    return t


def growth(now, before):
    return round((now - before) / before, 4) if before else None


def overview(data, start, end):
    length = (end - start).days + 1
    before = (start - timedelta(days=length), start - timedelta(days=1))
    now, earlier = _total(data.by_day(start, end)), _total(data.grouped(*before, *_constant()))
    documents = (
        data.perus(start, end).filter(transaction__kind__in=["sale", "exchange"]).aggregate(n=Count("transaction", distinct=True))["n"]
        + data.imported(start, end).exclude(document="").aggregate(n=Count("document", distinct=True))["n"]
    )
    series = data.daily(start, end)
    spent = data.expenses(start, end)
    result = {
        "period": {"start": start, "end": end}, "currency": data.currency,
        "sales": now["sales"], "quantity": now["quantity"], "receipts": documents,
        "average_receipt": money(now["sales"] / documents) if documents else None,
        "previous_sales": earlier["sales"], "growth": growth(now["sales"], earlier["sales"]),
        **profit(now), "expenses": spent,
        "series": [{"date": d, "sales": r["sales"], "quantity": r["quantity"]} for d, r in series],
        "weekdays": _weekdays(data, series),
    }  # fmt: skip
    # Net profit only means something when the cost of everything sold is known.
    complete = now["sales"] and now["costed_sales"] == now["sales"]
    result["net_profit"] = result["gross_profit"] - spent if complete else None
    return result


def _constant():
    return Value("all"), Value("all")


def _weekdays(data, series):
    """The average per weekday, from the first day with data until yesterday: today is not finished."""
    by, first = defaultdict(list), data.span()[0]
    for d, r in series:
        if not first or d < first or (d >= data.today and first < data.today):
            continue
        by[d.weekday()].append(r["sales"])
    return [{"weekday": w, "average": money(sum(v, ZERO) / len(v)), "days": len(v)} for w, v in sorted(by.items())]


def breakdown(data, start, end, by, limit=50):
    if by in ("week", "month"):
        merged = defaultdict(lambda: {"sales": ZERO, "quantity": ZERO, "costed_sales": ZERO, "cost": ZERO})
        for d, r in data.by_day(start, end).items():
            key = d.strftime("%Y-%m") if by == "month" else (d - timedelta(days=d.weekday())).isoformat()
            for f in r:
                merged[key][f] += r[f]
        ordered = sorted(merged.items())
    else:
        merged = data.grouped(start, end, F(data.PERUS_DIMS[by]), F(by))
        ordered = sorted(merged.items(), key=lambda kv: -kv[1]["sales"])
    total = _total(merged)["sales"]
    return {
        "total": total, "count": len(ordered),
        "results": [
            {"label": k or "Not recorded", "sales": r["sales"], "quantity": r["quantity"],
             "share": round(r["sales"] / total, 4) if total else None, **profit(r)}
            for k, r in ordered[:limit]
        ],
    }  # fmt: skip


# ---------------------------------------------------------------- estimates


def _mean(v):
    return sum(v) / len(v) if v else 0.0


def _flat(history, horizon):
    return [_mean(history[-28:])] * horizon


def _weekday(history, horizon):
    return [_mean(history[-7 * 4 + (i % 7) :: 7][:4]) for i in range(horizon)]


def _weekday_trend(history, horizon):
    recent, prior = _mean(history[-14:]), _mean(history[-28:-14])
    slope = (recent / prior) if prior else 1.0
    slope = 1 + max(-0.3, min(0.3, slope - 1)) / 2  # damped: two weeks do not make a trend
    return [v * slope for v in _weekday(history, horizon)]


METHODS = {"average": _flat, "same_weekday": _weekday, "same_weekday_trend": _weekday_trend}
MIN_DAYS = 42


def forecast(data, *, horizon=14, product=None, measure="sales"):
    """Estimate the next days. Every method is first tried on days we already know; the best one is used."""
    first, _ = data.span()
    end = data.today - timedelta(days=1)  # today is not finished
    if not first:
        return {"available": False, "reason": "There are no sales to learn from yet."}
    series = data.daily(max(first, end - timedelta(days=182)), end, product) if first <= end else []
    values = [float(r[measure]) for _, r in series]
    while values and not values[0]:
        values.pop(0)
    if len(values) < MIN_DAYS or sum(1 for v in values if v) < 14:
        return {
            "available": False, "days": len(values),
            "reason": f"A forecast needs {MIN_DAYS} days of history with sales on at least 14 of them. There are {len(values)}.",
        }  # fmt: skip
    folds = [k for k in (28, 21, 14, 7) if len(values) - k >= 28]
    scores = {}
    for name, method in METHODS.items():
        errors, actual = [], 0.0
        for k in folds:
            known, future = values[:-k], values[-k:][:7]
            errors += [abs(a - b) for a, b in zip(future, method(known, 7), strict=False)]
            actual += sum(abs(v) for v in future)
        scores[name] = (sum(errors) / actual if actual else 9.99, sorted(errors))
    best = min(scores, key=lambda n: scores[n][0])
    wape, errors = scores[best]
    spread = errors[int(len(errors) * 0.8) - 1] if errors else 0.0
    points = METHODS[best](values, horizon)
    places = Decimal("0.01") if measure == "sales" else Decimal("0.001")

    def d(v):
        return Decimal(max(v, 0)).quantize(places)

    return {
        "available": True, "estimate": True, "measure": measure, "product": product, "method": best,
        "typical_error": round(wape, 3), "confidence": "high" if wape < 0.2 else "medium" if wape < 0.4 else "low",
        "tested_on_days": 7 * len(folds), "history_days": len(values),
        "note": "The range held for 80% of the days this method was tested on. Holidays and promotions are not known to it.",
        "points": [
            {"date": data.today + timedelta(days=i), "value": d(v), "low": d(v - spread), "high": d(v + spread)}
            for i, v in enumerate(points)
        ],
        "total": d(sum(points)),
    }  # fmt: skip


def anomalies(data, start, end):
    """Days far from the usual for that weekday, by median absolute deviation."""
    first, _ = data.span()
    if not first:
        return []
    since = max(first, start - timedelta(days=84))
    series = data.daily(since, min(end, data.today - timedelta(days=1)))
    by = defaultdict(list)
    for d, r in series:
        by[d.weekday()].append(float(r["sales"]))
    found = []
    for d, r in series:
        same, value = by[d.weekday()], float(r["sales"])
        if d < start or len(same) < 6:
            continue
        mid = median(same)
        spread = median(abs(v - mid) for v in same) * 1.4826
        if spread and abs(value - mid) > 3.5 * spread:
            found.append({
                "date": d, "sales": r["sales"], "usual": money(Decimal(mid)), "direction": "high" if value > mid else "low",
            })  # fmt: skip
    return found


def lead_times(business):
    """Median days from order to first delivery, per product, where orders were recorded."""
    found = defaultdict(list)
    lines = PurchaseOrderLine.objects.filter(business=business, order__receipts__isnull=False).values_list(
        "variant__product__name", "order__created_at", "order__receipts__created_at"
    )
    for name, ordered, received in lines:
        found[name].append(max((received - ordered).days, 0))
    return {k: median(v) for k, v in found.items()}


def stock(data, window=90, cover=14):
    """Every product's stock against how fast it sells, with a suggested order quantity."""
    start = data.today - timedelta(days=window)
    first, _ = data.span()
    seen_days = min(window, (data.today - first).days) if first else 0
    sold = data.grouped(start, data.today - timedelta(days=1), F("variant__product__name"), F("product"))
    items = {}
    if data.with_perus:
        levels = StockLevel.objects.filter(data.access.shop_filter("stock_location__shop"), business=data.business)
        for r in levels.values(p=F("variant__product__name"), c=F("variant__product__category__name")).annotate(
            q=_sum("on_hand", QTY), v=_sum(F("on_hand") * F("average_cost")), n=Count("pk", filter=Q(average_cost=0) & ~Q(on_hand=0)),
        ):  # fmt: skip
            items[r["p"]] = {"product": r["p"], "category": r["c"] or "", "on_hand": r["q"], "value": None if r["n"] else r["v"]}
    if data.with_imports:
        counts = StockFact.objects.filter(business=data.business, currency=data.currency)
        if data.source and data.source != "perus":
            counts = counts.filter(source=data.source)
        latest = {}
        for f in counts.order_by("counted_on", "created_at"):
            latest[(f.source_id, f.product, f.branch)] = f
        for f in latest.values():
            row = items.setdefault(f.product, {"product": f.product, "category": f.category, "on_hand": ZERO, "value": ZERO})
            row["on_hand"] += f.quantity
            known = f.unit_cost is not None and row["value"] is not None
            row["value"] = row["value"] + money(f.quantity * f.unit_cost) if known else None
    leads, rows = lead_times(data.business), []
    for name, row in items.items():
        quantity = sold[name]["quantity"] if name in sold else ZERO
        rate = quantity / seen_days if seen_days and quantity > 0 else ZERO
        lead = leads.get(name)
        cover_days = int(row["on_hand"] / rate) if rate and row["on_hand"] > 0 else None
        horizon = Decimal(lead if lead is not None else ASSUMED_LEAD_DAYS)
        if row["on_hand"] <= 0:
            state = "out_of_stock" if rate else "none"
        elif not rate:
            state = "dead" if seen_days >= 60 else "no_sales"
        elif cover_days <= horizon:
            state = "running_out"
        elif cover_days > 180:
            state = "excess"
        elif cover_days > 90:
            state = "slow"
        else:
            state = "healthy"
        wanted = (rate * (horizon + cover) - max(row["on_hand"], ZERO)).quantize(Decimal(1), rounding="ROUND_CEILING")
        cost = sold[name]["cost"] if name in sold else ZERO
        rows.append({
            **row, "sold": quantity, "per_day": rate.quantize(Decimal("0.001")) if rate else ZERO, "days_of_cover": cover_days,
            "state": state, "lead_days": lead, "lead_time_assumed": lead is None,
            "suggested_order": max(wanted, ZERO) if state in ("out_of_stock", "running_out") else ZERO,
            "turnover": round(cost / row["value"] * 365 / seen_days, 2) if cost and row["value"] and seen_days >= 30 else None,
        })  # fmt: skip
    order = ["out_of_stock", "running_out", "dead", "excess", "slow", "no_sales", "healthy", "none"]
    rows.sort(key=lambda r: (order.index(r["state"]), -r["sold"]))
    known = [r["value"] for r in rows if r["value"] is not None]
    return {
        "history_days": seen_days, "valuation": sum(known, ZERO), "products_without_cost": len(rows) - len(known),
        "states": {s: sum(1 for r in rows if r["state"] == s) for s in order}, "results": rows,
    }  # fmt: skip


def customers(data, start, end, limit=100):
    """Who comes back. Only sales with a named customer count, and the share of those is given."""
    seen = defaultdict(lambda: {"sales": ZERO, "visits": set(), "first": None, "last": None})
    rows = [
        *data.perus(start, end).filter(transaction__customer__isnull=False)
        .annotate(d=TruncDate("transaction__occurred_at", tzinfo=data.zone))
        .values(c=F("transaction__customer__name"), k=F("transaction"), kind=F("transaction__kind"), day=F("d")).annotate(v=_sum(F("total") - F("tax"))),
        *data.imported(start, end).exclude(customer="")
        .values(c=F("customer"), k=F("document"), day=F("sold_on")).annotate(v=_sum("net_sales")),
    ]  # fmt: skip
    for r in rows:
        c = seen[r["c"]]
        c["sales"] += r["v"]
        if r.get("kind") in ("refund", "void"):  # lowers what they spent, but is not a visit
            continue
        c["visits"].add((r["k"] or r["day"], r["day"]))
        c["first"] = min(filter(None, (c["first"], r["day"])))
        c["last"] = max(filter(None, (c["last"], r["day"])))
    total = _total(data.by_day(start, end))["sales"]
    named = sum((c["sales"] for c in seen.values()), ZERO)
    seen = {k: c for k, c in seen.items() if c["visits"]}
    result, segments = [], defaultdict(int)
    top = sorted((c["sales"] for c in seen.values()), reverse=True)
    big = top[max(len(top) // 5 - 1, 0)] if top else ZERO
    for name, c in seen.items():
        n, idle = len(c["visits"]), (min(end, data.today) - c["last"]).days
        usual = (c["last"] - c["first"]).days / (n - 1) if n > 1 else None
        if n == 1:
            segment = "new" if idle <= 30 else "one_time"
        elif usual is not None and idle > max(3 * usual, 30):
            segment = "lapsing"
        else:
            segment = "best" if c["sales"] >= big else "regular"
        segments[segment] += 1
        result.append({
            "customer": name, "sales": c["sales"], "visits": n, "average": money(c["sales"] / n), "first": c["first"],
            "last": c["last"], "days_between_visits": round(usual, 1) if usual is not None else None, "segment": segment,
        })  # fmt: skip
    repeat = sum(1 for r in result if r["visits"] > 1)
    result.sort(key=lambda r: -r["sales"])
    return {
        "customers": len(result), "repeat": repeat, "repeat_rate": round(repeat / len(result), 4) if result else None,
        "named_share": round(named / total, 4) if total else None, "segments": dict(segments), "results": result[:limit],
    }  # fmt: skip


def suppliers(data, start, end):
    if not data.with_perus or data.access.shop_ids is not None:
        return {"results": []}
    span = (datetime.combine(start, time.min, data.zone), datetime.combine(end + timedelta(days=1), time.min, data.zone))
    receipts = GoodsReceipt.objects.filter(business=data.business, created_at__gte=span[0], created_at__lt=span[1])
    waits = defaultdict(list)
    late = defaultdict(list)
    for supplier, ordered, expected, received in receipts.exclude(order=None).values_list(
        "supplier", "order__created_at", "order__expected_on", "created_at"
    ):
        waits[supplier].append(max((received - ordered).days, 0))
        if expected:
            late[supplier].append(received.astimezone(data.zone).date() > expected)
    prices = defaultdict(lambda: defaultdict(list))
    lines = PurchaseOrderLine.objects.filter(business=data.business, order__created_at__gte=span[0], order__created_at__lt=span[1])
    for supplier, product, cost in lines.exclude(order__status__in=["draft", "cancelled"]).order_by("order__created_at").values_list(
        "order__supplier", "variant__product__name", "unit_cost"
    ):
        prices[supplier][product].append(cost)
    return {
        "results": [
            {
                "supplier": r["supplier__name"], "deliveries": r["n"], "purchases": r["v"],
                "lead_days": median(waits[r["supplier"]]) if waits[r["supplier"]] else None,
                "late_share": round(sum(late[r["supplier"]]) / len(late[r["supplier"]]), 4) if late[r["supplier"]] else None,
                "price_changes": [
                    {"product": p, "from": c[0], "to": c[-1]} for p, c in prices[r["supplier"]].items() if c[0] != c[-1]
                ],
            }
            for r in receipts.order_by().values("supplier", "supplier__name").annotate(n=Count("pk"), v=_sum("total")).order_by("-v")
        ]
    }  # fmt: skip


def quality(data, start, end):
    """What limits the figures, in words."""
    notes = []
    first, last = data.span()
    if not first:
        return {"from": None, "to": None, "notes": ["There is no sales data yet."]}
    total = _total(data.by_day(start, end))
    if total["sales"] and total["costed_sales"] < total["sales"]:
        share = 100 - int(total["costed_sales"] / total["sales"] * 100)
        notes.append(f"{share}% of sales have no cost, so they are left out of profit.")
    idle = sum(1 for _, r in data.daily(max(first, start), min(end, last)) if not r["sales"])
    if idle:
        notes.append(f"{idle} days in this period have no sales. Check that nothing is missing.")
    if last < data.today - timedelta(days=7):
        notes.append(f"The latest sale is from {last:%d %B %Y}.")
    others = SaleFact.objects.filter(business=data.business).exclude(currency=data.currency).order_by()
    if data.with_imports and others.exists():
        codes = sorted(set(others.values_list("currency", flat=True)))
        notes.append(f"Sales in {', '.join(codes)} are shown separately, not converted.")
    return {"from": first, "to": last, "notes": notes}


def insights(data, start, end):
    """Short findings, each with the record count or figures behind it."""
    found = []

    def add(kind, level, title, detail, link=""):
        found.append({"kind": kind, "level": level, "title": title, "detail": detail, "view": link})

    o = overview(data, start, end)
    if o["growth"] is not None and abs(o["growth"]) >= Decimal("0.1"):
        up = o["growth"] > 0
        add("trend", "good" if up else "warning", f"Sales are {'up' if up else 'down'} {abs(o['growth']):.0%}",
            f"{o['sales']} {o['currency']} against {o['previous_sales']} in the period before.", "sales")  # fmt: skip
    s = stock(data)
    names = lambda state: [r["product"] for r in s["results"] if r["state"] == state]  # noqa: E731
    for state, level, title in (
        ("out_of_stock", "critical", "sold out but still in demand"), ("running_out", "warning", "will run out before a delivery can arrive"),
        ("dead", "warning", "have not sold in 60 days or more"), ("excess", "info", "have more than six months of stock"),
    ):  # fmt: skip
        hit = names(state)
        if hit:
            add("stock", level, f"{len(hit)} product{'s' if len(hit) > 1 else ''} {title}", ", ".join(hit[:5]), "stock")
    for r in breakdown(data, start, end, "product", 500)["results"]:
        if r["gross_profit"] is not None and r["gross_profit"] < 0 and r["cost_coverage"] == 1:
            add("margin", "critical", f"{r['label']} sold below cost", f"Lost {-r['gross_profit']} {o['currency']} in this period.", "profit")
    for a in anomalies(data, start, end)[-3:]:
        add("anomaly", "info", f"Unusually {a['direction']} sales on {a['date']:%d %b}", f"{a['sales']} against a usual {a['usual']}.", "sales")
    c = customers(data, start, end)
    if c["segments"].get("lapsing"):
        add("customers", "info", f"{c['segments']['lapsing']} regular customers have stopped coming", "They used to come more often.", "customers")
    return found
