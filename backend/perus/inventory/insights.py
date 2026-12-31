"""Explains what is wrong with stock and what to do about it, using thresholds from InsightPolicy."""

from collections import defaultdict
from datetime import timedelta
from decimal import ROUND_CEILING, Decimal

from django.db.models import F, Q, Sum
from django.utils import timezone

from perus.core.money import ZERO, money

from .models import BatchLevel, InsightPolicy, StockLevel, StockMovement

INBOUND = ["opening", "purchase_received", "transfer_in"]


def get_policy(business):
    return InsightPolicy.objects.get_or_create(business=business)[0]


def _whole(value):
    return Decimal(value).to_integral_value(rounding=ROUND_CEILING)


def _n(value):
    return f"{Decimal(value).normalize():f}"


def inventory_insights(access, stock_location=None, now=None):
    now = now or timezone.now()
    policy = get_policy(access.business)
    window_start = now - timedelta(days=policy.window_days)
    baseline_start = window_start - timedelta(days=policy.baseline_days)

    levels = StockLevel.objects.filter(
        business=access.business, variant__is_active=True, variant__product__is_active=True
    ).select_related("variant__product", "stock_location")
    all_levels = list(levels)
    in_scope = [
        lv
        for lv in all_levels
        if (access.shop_ids is None or lv.stock_location.shop_id in access.shop_ids)
        and (stock_location is None or lv.stock_location_id == stock_location.pk)
    ]
    moves = StockMovement.objects.filter(business=access.business)
    trade = moves.filter(type__in=["sale", "refund"])

    def sold(start, end):
        rows = trade.filter(occurred_at__gte=start, occurred_at__lt=end)
        rows = rows.values("stock_location", "variant").annotate(total=Sum("qty"))
        return defaultdict(
            lambda: ZERO, {(r["stock_location"], r["variant"]): max(-r["total"], ZERO) for r in rows}
        )

    recent, baseline = sold(window_start, now), sold(baseline_start, window_start)
    sale_exists = {}
    for r in moves.filter(type="sale").values_list("stock_location", "variant", "occurred_at"):
        key = (r[0], r[1])
        sale_exists[key] = max(sale_exists.get(key, r[2]), r[2])
    stockouts = defaultdict(int)
    for loc, var in moves.filter(
        occurred_at__gte=baseline_start, balance_after__lte=0, qty__lt=0, balance_after__gt=F("qty")
    ).values_list("stock_location", "variant"):
        stockouts[(loc, var)] += 1
    inbound = defaultdict(list)
    for loc, var, q, at in (
        moves.filter(type__in=INBOUND, qty__gt=0)
        .order_by("-occurred_at")
        .values_list("stock_location", "variant", "qty", "occurred_at")
    ):
        inbound[(loc, var)].append((q, at))

    def stock_age(key, on_hand):
        """Age of the oldest unit still here, assuming first in, first out."""
        oldest, covered = None, ZERO
        for q, at in inbound[key]:
            oldest, covered = at, covered + q
            if covered >= on_hand:
                break
        return (now - oldest).days if oldest else 0

    def daily(key):
        return recent[key] / policy.window_days

    by_variant = defaultdict(list)
    for lv in all_levels:
        by_variant[lv.variant_id].append(lv)

    def better_shop(level):
        """Another location selling this faster that is running short of it."""
        here = daily((level.stock_location_id, level.variant_id))
        best = None
        for other in by_variant[level.variant_id]:
            rate = daily((other.stock_location_id, other.variant_id))
            if other.pk == level.pk or rate <= here:
                continue
            room = _whole(rate * policy.target_cover_days - other.on_hand)
            if room > 0 and (best is None or room > best[1]):
                best = (other.stock_location, room)
        return best

    results = []

    def add(level, kind, severity, metrics, action, text, quantity=None, target=None):
        results.append(
            {
                "kind": kind,
                "severity": severity,
                "variant": level.variant_id,
                "sku": level.variant.sku,
                "product_name": level.variant.product.name,
                "variant_label": level.variant.label,
                "stock_location": level.stock_location_id,
                "stock_location_name": level.stock_location.name,
                "on_hand": level.on_hand,
                "value_at_cost": money(max(level.on_hand, ZERO) * level.average_cost),
                "metrics": metrics,
                "recommendation": {
                    "action": action,
                    "text": text,
                    "quantity": quantity,
                    "target_stock_location": target.pk if target else None,
                },
            }
        )

    def move_or(level, surplus, action, text):
        found = better_shop(level)
        if found and surplus > 0:
            amount = min(found[1], surplus)
            message = f"Transfer {_n(amount)} to {found[0].name}, where this sells faster. Pause reordering here."
            return "transfer", message, amount, found[0]
        return action, text, None, None

    for level in in_scope:
        key = (level.stock_location_id, level.variant_id)
        rate, on_hand = daily(key), level.on_hand
        base_rate = baseline[key] / policy.baseline_days
        if stockouts[key] >= policy.stockout_count:
            demand = max(rate, base_rate)
            suggested = _whole(demand * policy.lead_time_days * Decimal("1.5"))
            add(
                level, "frequent_stockout", "high",
                {"stockouts": stockouts[key], "daily_sales": round(demand, 3), "reorder_level": level.threshold},
                "raise_reorder_level",
                f"Ran out {stockouts[key]} times. Raise the reorder level from {_n(level.threshold)} "
                f"to about {_n(max(suggested, level.threshold + 1))}.",
                max(suggested, level.threshold + 1),
            )  # fmt: skip
        if on_hand <= 0:
            continue
        age = stock_age(key, on_hand)
        mature = age >= policy.min_stock_age_days
        last_sale = sale_exists.get(key)
        idle = (now - last_sale).days if last_sale else age
        if mature and idle >= policy.no_sale_days:
            add(
                level, "no_sales", "high",
                {"days_without_sale": idle, "stock_age_days": age},
                *move_or(
                    level, on_hand, "clear",
                    f"No sale in {idle} days. Mark it down or bundle it to free the cash, and stop reordering.",
                ),
            )  # fmt: skip
            continue  # the remaining checks would only repeat this
        if mature and base_rate > 0 and rate < base_rate * policy.slow_ratio:
            add(
                level, "slowing", "medium",
                {"recent_daily": round(rate, 3), "baseline_daily": round(base_rate, 3)},
                "review",
                f"Selling {_n(round(100 - rate / base_rate * 100, 0))}% slower than usual. Check its price, "
                f"display and competitors, and cut the next order to match.",
            )  # fmt: skip
        surplus = _whole(on_hand - rate * policy.target_cover_days)
        if rate > 0 and on_hand / rate > policy.excess_cover_days:
            add(
                level, "excess", "medium",
                {"days_of_cover": int(on_hand / rate), "surplus": surplus},
                *move_or(
                    level, surplus, "pause_orders",
                    f"{int(on_hand / rate)} days of stock on hand. Pause orders and run {_n(surplus)} units "
                    f"down with a promotion or a supplier return.",
                ),
            )  # fmt: skip
        elif mature and (sell_through := recent[key] / (recent[key] + on_hand)) < policy.min_sell_through:
            add(
                level, "low_sell_through", "medium",
                {"sell_through": round(sell_through, 3), "stock_age_days": age},
                *move_or(
                    level, surplus, "promote",
                    f"Only {_n(round(sell_through * 100, 0))}% sold in {policy.window_days} days. Promote it "
                    f"before ordering more.",
                ),
            )  # fmt: skip

    results += _expiring(in_scope, policy, now, daily)
    rank = {"high": 0, "medium": 1, "low": 2}
    results.sort(key=lambda r: (rank[r["severity"]], -r["value_at_cost"]))
    return results


def _expiring(levels, policy, now, daily):
    today = now.date()
    by_key = {(lv.stock_location_id, lv.variant_id): lv for lv in levels}
    rows = (
        BatchLevel.objects.filter(
            stock_location__in={lv.stock_location_id for lv in levels},
            on_hand__gt=0,
            batch__expires_on__lte=today + timedelta(days=policy.expiry_days),
        )
        .filter(~Q(batch__expires_on=None))
        .select_related("batch")
        .order_by("batch__expires_on")
    )
    results, committed = [], defaultdict(lambda: ZERO)
    for row in rows:
        key = (row.stock_location_id, row.batch.variant_id)
        level = by_key.get(key)
        if level is None:
            continue
        days = (row.batch.expires_on - today).days
        # Earlier batches sell first, so they use up part of the expected sales.
        expected = max(daily(key) * max(days, 0) - committed[key], ZERO)
        at_risk = _whole(max(row.on_hand - expected, ZERO)) if days >= 0 else row.on_hand
        at_risk = min(at_risk, row.on_hand)
        committed[key] += row.on_hand
        if days < 0:
            action, severity = "write_off", "high"
            text = f"Batch {row.batch.number} expired. Remove {_n(row.on_hand)} from sale and record it as expired."
        elif at_risk > 0:
            action, severity = "discount", "high"
            text = (
                f"Batch {row.batch.number} expires in {days} days and about {_n(at_risk)} will not sell in time. "
                f"Discount it now or return it to the supplier."
            )
        else:
            action, severity = "rotate", "low"
            text = f"Batch {row.batch.number} should sell before it expires in {days} days. Keep it at the front."
        results.append(
            {
                "kind": "expiring",
                "severity": severity,
                "variant": level.variant_id,
                "sku": level.variant.sku,
                "product_name": level.variant.product.name,
                "variant_label": level.variant.label,
                "stock_location": level.stock_location_id,
                "stock_location_name": level.stock_location.name,
                "on_hand": row.on_hand,
                "value_at_cost": money(row.on_hand * level.average_cost),
                "metrics": {"batch": row.batch.number, "days_to_expiry": days, "at_risk": at_risk},
                "recommendation": {
                    "action": action, "text": text, "quantity": at_risk or None, "target_stock_location": None,
                },
            }
        )  # fmt: skip
    return results
