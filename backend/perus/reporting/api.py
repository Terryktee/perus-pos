"""Read-only figures. Voided sales cancel themselves out because voids are negative rows."""

from datetime import datetime, time, timedelta
from decimal import Decimal
from zoneinfo import ZoneInfo

from django.db.models import Count, DecimalField, F, Q, Sum, Value
from django.db.models.functions import Coalesce, TruncDay, TruncHour
from django.utils import timezone
from drf_spectacular.utils import extend_schema
from rest_framework import serializers
from rest_framework.response import Response

from perus.businesses.models import Location, Shop
from perus.core.api import TenantAPIView, tenant_pk
from perus.core.money import ZERO, money
from perus.purchasing.models import Expense
from perus.sales.models import Shift, Tender, Transaction, TransactionLine

REPORTS = "cloud.view_reports"
DECIMAL = DecimalField(max_digits=16, decimal_places=2)


def total(expr, **kw):
    return Coalesce(Sum(expr, **kw), Value(0), output_field=DECIMAL)


class PeriodQuery(serializers.Serializer):
    """Dates are inclusive and in the business's own timezone."""

    start = serializers.DateField(source="first", required=False)
    end = serializers.DateField(source="last", required=False)
    shop = tenant_pk(Shop, required=False)
    location = tenant_pk(Location, required=False)

    def validate(self, data):
        today = timezone.now().astimezone(self.context["zone"]).date()
        data["last"] = data.get("last", today)
        data["first"] = data.get("first", data["last"])
        if not timedelta(0) <= data["last"] - data["first"] <= timedelta(days=366):
            raise serializers.ValidationError("Choose a period of up to 366 days.")
        return data


class BreakdownQuery(PeriodQuery):
    by = serializers.ChoiceField(
        choices=["product", "variant", "category", "size", "color", "shop", "location", "employee", "payment", "order_type", "table"]
    )
    limit = serializers.IntegerField(min_value=1, max_value=500, default=50)


class ReportView(TenantAPIView):
    required_permissions = {"get": REPORTS}
    query_class = PeriodQuery

    def query(self):
        self.zone = ZoneInfo(self.business.timezone)
        s = self.query_class(
            data=self.request.query_params, context={"request": self.request, "zone": self.zone}
        )
        s.is_valid(raise_exception=True)
        q = s.validated_data
        q["start"] = datetime.combine(q["first"], time.min, self.zone)
        q["end"] = datetime.combine(q["last"] + timedelta(days=1), time.min, self.zone)
        return q

    def transactions(self, q):
        rows = Transaction.objects.filter(
            self.access.shop_filter("shop"), business=self.business, occurred_at__gte=q["start"], occurred_at__lt=q["end"]
        )
        if q.get("shop"):
            rows = rows.filter(shop=q["shop"])
        if q.get("location"):
            rows = rows.filter(shop__location=q["location"])
        return rows


def summarise(rows):
    sold, back = Q(kind__in=["sale", "exchange"]), Q(kind="refund")
    t = rows.aggregate(
        gross_sales=total("total", filter=sold),
        voids=total("total", filter=Q(kind="void")),
        refunds=total("total", filter=back),
        net_sales=total("total"),
        tax=total("tax_total"),
        discounts=total("discount_total"),
        sale_count=Count("pk", filter=sold),
        void_count=Count("pk", filter=Q(kind="void")),
        refund_count=Count("pk", filter=back),
    )
    cost = TransactionLine.objects.filter(transaction__in=rows.order_by()).aggregate(v=total("cost"))["v"]
    count = t["sale_count"] - t["void_count"]
    t["gross_sales"] += t.pop("voids")
    t["transactions"] = count
    t["average_value"] = money(t["gross_sales"] / count) if count else ZERO
    t["cost_of_goods"] = cost
    t["gross_profit"] = t["net_sales"] - t["tax"] - cost
    t["refunds"] = -t["refunds"]
    del t["sale_count"]
    return t


class SummaryView(ReportView):
    """Headline figures, with the preceding period of equal length for comparison."""

    @extend_schema(parameters=[PeriodQuery], responses={200: dict})
    def get(self, request):
        q = self.query()
        current = self.transactions(q)
        days = (q["last"] - q["first"]).days + 1
        earlier = {
            **q,
            "start": datetime.combine(q["first"] - timedelta(days=days), time.min, self.zone),
            "end": q["start"],
        }
        spent = Expense.objects.filter(self.access.shop_filter("shop"), business=self.business)
        if q.get("shop"):
            spent = spent.filter(shop=q["shop"])
        if q.get("location"):
            spent = spent.filter(shop__location=q["location"])
        now, before = summarise(current), summarise(self.transactions(earlier))
        for t, last in ((now, q["last"]), (before, q["first"] - timedelta(days=1))):
            days_of = spent.filter(spent_on__gt=last - timedelta(days=days), spent_on__lte=last)
            t["expenses"] = days_of.aggregate(v=total("amount"))["v"]
        now["needs_review"] = current.exclude(review_flags=[]).count()
        return Response({"current": now, "previous": before})


class SeriesView(ReportView):
    """Net sales per hour for a single day, per day otherwise."""

    @extend_schema(parameters=[PeriodQuery], responses={200: dict})
    def get(self, request):
        q = self.query()
        single = q["first"] == q["last"]
        bucket = (TruncHour if single else TruncDay)("occurred_at", tzinfo=self.zone)
        found = {
            r["bucket"].astimezone(self.zone): r
            for r in self.transactions(q)
            .order_by()
            .annotate(bucket=bucket)
            .values("bucket")
            .annotate(value=total("total"), count=Count("pk", filter=Q(kind__in=["sale", "exchange"])))
        }
        points, at = [], q["start"]
        while at < q["end"]:
            row = found.get(at, {"value": ZERO, "count": 0})
            points.append({"at": at.isoformat(), "value": row["value"], "count": row["count"]})
            at += timedelta(hours=1) if single else timedelta(days=1)
        return Response({"interval": "hour" if single else "day", "points": points})


class BreakdownView(ReportView):
    query_class = BreakdownQuery
    LINES = {
        "product": ("variant__product", "variant__product__name"),
        "variant": ("variant", "sku"),
        "category": ("variant__product__category", "variant__product__category__name"),
        "size": ("variant__size", "variant__size"),
        "color": ("variant__color", "variant__color"),
    }
    SALES = {
        "shop": ("shop", "shop__name"),
        "location": ("shop__location", "shop__location__name"),
        "employee": ("cashier", "cashier__name"),
        "order_type": ("order_type", "order_type"),
        "table": ("order__table", "order__table__label"),
    }

    @extend_schema(parameters=[BreakdownQuery], responses={200: dict})
    def get(self, request):
        q = self.query()
        rows, by = self.transactions(q), q["by"]
        if by in self.LINES:
            key, label = self.LINES[by]
            data = (
                TransactionLine.objects.filter(transaction__in=rows.order_by())
                .order_by()
                .values(key=F(key), label=F(label))
                .annotate(value=total("total"), quantity=Sum("qty"), count=Count("pk"), profit=total(F("total") - F("tax") - F("cost")))
            )
        elif by == "payment":
            data = (
                Tender.objects.filter(transaction__in=rows.order_by())
                .order_by()
                .values(key=F("method"), label=F("method"))
                .annotate(value=total("amount"), count=Count("pk", filter=Q(is_change=False)))
            )
        else:
            key, label = self.SALES[by]
            data = (
                rows.order_by().values(key=F(key), label=F(label)).annotate(value=total("total"), count=Count("pk"))
            )
        data = [r for r in data.order_by("-value")]
        overall = sum((r["value"] for r in data), ZERO)
        for r in data:
            r["label"] = r["label"] or "Other"
            r["share"] = round(r["value"] / overall, 4) if overall else Decimal(0)
        return Response({"total": overall, "results": data[: q["limit"]]})


class TaxView(ReportView):
    """Sales and tax per rate, for VAT returns."""

    @extend_schema(parameters=[PeriodQuery], responses={200: dict})
    def get(self, request):
        lines = TransactionLine.objects.filter(transaction__in=self.transactions(self.query()).order_by())
        rows = lines.order_by().values("tax_kind", "tax_rate").annotate(tax=total("tax"), gross=total("total"))
        rows = [{**r, "taxable": r["gross"] - r["tax"]} for r in rows.order_by("tax_kind", "tax_rate")]
        totals = {k: sum((r[k] for r in rows), ZERO) for k in ("taxable", "tax", "gross")}
        return Response({"rates": rows, "totals": totals})


class CashView(ReportView):
    """Closed shifts with their cash variances."""

    @extend_schema(parameters=[PeriodQuery], responses={200: dict})
    def get(self, request):
        q = self.query()
        shifts = Shift.objects.filter(
            self.access.shop_filter("shop"), business=self.business, status="closed",
            closed_at__gte=q["start"], closed_at__lt=q["end"],
        ).select_related("cashier", "shop")  # fmt: skip
        if q.get("shop"):
            shifts = shifts.filter(shop=q["shop"])
        if q.get("location"):
            shifts = shifts.filter(shop__location=q["location"])
        variance = {"USD": ZERO, "ZiG": ZERO}
        results = []
        for s in shifts:
            for currency, r in s.reconciliation.items():
                variance[currency] += Decimal(r["variance"])
            results.append(
                {"shift": s.pk, "shop": s.shop.name, "cashier": s.cashier.name, "opened_at": s.opened_at,
                 "closed_at": s.closed_at, "reconciliation": s.reconciliation}
            )  # fmt: skip
        return Response({"total_variance": variance, "shifts": results})
