"""Checkout, returns, voids, shifts and approvals."""

import hashlib
import json
import uuid
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import timedelta
from decimal import Decimal
from typing import Any
from zoneinfo import ZoneInfo

from django.db import IntegrityError, transaction
from django.db.models import Sum
from django.utils import timezone
from rest_framework.exceptions import NotFound, PermissionDenied

from perus.audit.services import record
from perus.catalog.models import FRACTIONAL_UNITS
from perus.catalog.services import active_promotions, best_promotion, explode, resolve_prices
from perus.core.errors import DomainError, invalid
from perus.core.models import Sequence
from perus.core.money import ZERO, money, qty
from perus.customers import services as customers
from perus.integrations.events import emit
from perus.inventory import services as stock
from perus.inventory.models import Reservation, StockMovement

from .calculator import PricedLine, calculate, portion
from .models import (
    Approval,
    Cart,
    CashMovement,
    Shift,
    Tender,
    TenderReconciliation,
    Transaction,
    TransactionLine,
)

CASH = {"cash_usd": "USD", "cash_zig": "ZiG"}
WALLETS = {"ecocash", "innbucks"}
FAR_FUTURE_SKEW = timedelta(minutes=10)


# ---------------------------------------------------------------- approvals

APPROVAL_PERMISSION = {
    "discount": "pos.discount",
    "refund": "pos.refund",
    "void": "pos.void",
    "credit_sale": "pos.credit_sale",
    "price_override": "pos.price_override",
    "cash_out": "pos.cash_out",
}


def request_approval(access, *, shop, action, amount, target_id=None, reason=""):
    access.require_shop(shop)
    if not access.membership:
        raise PermissionDenied("Only employees can request approval.")
    approval = Approval.objects.create(
        business=access.business,
        shop=shop,
        action=action,
        amount=amount,
        target_id=target_id,
        reason=reason,
        requested_by=access.membership,
        expires_at=timezone.now() + timedelta(minutes=30),
    )
    record(access, "approval.requested", approval, {"action": action, "amount": str(amount)})
    return approval


@transaction.atomic
def decide_approval(access, approval, approve, *, approver=None):
    """`approver` is another employee who has just proved their PIN on the requesting till."""
    approval = Approval.objects.select_for_update().get(pk=approval.pk)
    approver = approver or access.membership
    if approver is None or "pos.approve" not in approver.permissions:
        raise PermissionDenied("This employee may not approve requests.")
    if APPROVAL_PERMISSION[approval.action] not in approver.permissions:
        raise PermissionDenied("This employee may not perform the requested action.")
    if approver.pk == approval.requested_by_id:
        raise PermissionDenied("Someone else has to approve your request.")
    if approval.status != "pending" or approval.expires_at <= timezone.now():
        raise DomainError("approval_closed", "This request has expired or was already decided.")
    approval.status = "approved" if approve else "rejected"
    approval.decided_by, approval.decided_at = approver, timezone.now()
    approval.save()
    record(access, f"approval.{approval.status}", approval, {"decided_by": approver.name})
    return approval


@dataclass
class Authority:
    """Collects what a checkout needs approval for, then checks it in one place."""

    access: Any
    offline: bool = False
    approvals: list = field(default_factory=list)
    flags: list = field(default_factory=list)
    used: list = field(default_factory=list)
    approver: Any = None  # supervisor who entered their PIN on an offline till

    def need(self, action, amount, target_id=None):
        for approval in self.approvals:
            row = Approval.objects.select_for_update().get(pk=approval.pk)
            if (
                row.status == "approved"
                and row.action == action
                and row.expires_at > timezone.now()
                and row.amount >= amount
                and (row.target_id is None or row.target_id == target_id)
            ):
                row.status = "used"
                row.save()
                self.used.append(row)
                return
        if self.offline and self.approver:
            who = self.approver
            if {"pos.approve", APPROVAL_PERMISSION[action]} <= set(who.permissions) and who != self.access.membership:
                now = timezone.now()
                self.used.append(Approval.objects.create(
                    business=self.access.business, shop=self.access.device.shop, action=action, amount=amount,
                    target_id=target_id, reason="Approved with a PIN on the till", requested_by=self.access.membership,
                    decided_by=who, decided_at=now, expires_at=now, status="used",
                ))  # fmt: skip
                return
        if self.offline:  # it already happened; accept the record and flag it for a manager
            self.flags.append(f"{action}_without_approval")
            return
        raise DomainError(
            "approval_required",
            f"A supervisor must approve this {action.replace('_', ' ')}.",
            {"action": action, "amount": str(amount), "target_id": str(target_id) if target_id else None},
            403,
        )


# ---------------------------------------------------------------- shifts


@transaction.atomic
def open_shift(access, *, floats, till_name="", client_id=None, opened_at=None):
    access.require("pos.open_till")
    if not access.device or access.device.kind != "pos":
        raise DomainError("device_required", "Shifts are opened on a till.")
    existing = client_id and Shift.objects.filter(business=access.business, client_id=client_id).first()
    if existing:
        return existing
    if Shift.objects.filter(device=access.device, status="open").exists():
        raise DomainError("shift_open", "This till already has an open shift.")
    now = opened_at or timezone.now()
    shift = Shift.objects.create(
        business=access.business,
        shop=access.device.shop,
        device=access.device,
        cashier=access.membership,
        till_name=till_name,
        client_id=client_id,
        opened_at=now,
    )
    for currency, value in floats.items():
        _cash(access, shift, "float", currency, value, "Opening float", at=now)
    record(access, "shift.opened", shift, {"floats": {k: str(v) for k, v in floats.items()}})
    return shift


def _cash(access, shift, type, currency, value, reason, *, txn=None, at=None, client_id=None):
    if not value and type != "float":
        return None
    return CashMovement.objects.create(
        business=access.business,
        shift=shift,
        type=type,
        currency=currency,
        amount=value,
        reason=reason[:240],
        transaction=txn,
        membership=access.membership,
        client_id=client_id,
        occurred_at=at or timezone.now(),
    )


def current_shift(access):
    if not access.device:
        return None
    return Shift.objects.select_for_update().filter(device=access.device, status="open").first()


@transaction.atomic
def move_cash(access, *, type, currency, amount, reason, approvals=(), client_id=None, at=None, offline=False,
              approver=None):  # fmt: skip
    existing = client_id and CashMovement.objects.filter(business=access.business, client_id=client_id).first()
    if existing:
        return existing
    shift = current_shift(access)
    if not shift:
        raise DomainError("no_open_shift", "Open a shift first.")
    if type == "pay_out":
        if not access.has("pos.cash_out"):
            Authority(access, offline, list(approvals), approver=approver).need("cash_out", amount)
        if not offline and expected_cash(shift)[currency] < amount:
            raise DomainError("insufficient_cash", "There is not that much cash in the drawer.")
    signed = amount if type == "pay_in" else -amount
    movement = _cash(access, shift, type, currency, signed, reason, client_id=client_id, at=at)
    record(access, f"cash.{type}", movement, {"amount": str(amount), "currency": currency, "reason": reason})
    return movement


def expected_cash(shift):
    totals = {"USD": ZERO, "ZiG": ZERO}
    for row in shift.movements.order_by().values("currency").annotate(v=Sum("amount")):
        totals[row["currency"]] = row["v"]
    return totals


@transaction.atomic
def close_shift(access, shift, *, counted, denominations=None, note="", closed_at=None):
    shift = Shift.objects.select_for_update().get(pk=shift.pk)
    if shift.status == "closed":
        raise DomainError("shift_closed", "This shift is already closed.")
    own = access.membership and shift.cashier_id == access.membership.pk
    if not own and not access.has("pos.approve"):
        raise PermissionDenied("Only the cashier or a supervisor can close this shift.")
    result = {}
    for currency, expected in expected_cash(shift).items():
        count = counted.get(currency)
        if count is None:
            if expected:
                raise invalid("count_required", f"Count the {currency} cash in the drawer.")
            count = ZERO
        result[currency] = {
            "expected": str(money(expected)),
            "counted": str(money(count)),
            "variance": str(money(count - expected)),
        }
    shift.status, shift.closed_by = "closed", access.membership
    shift.closed_at = closed_at or timezone.now()
    shift.reconciliation, shift.denominations, shift.closing_note = result, denominations or {}, note
    shift.save()
    record(access, "shift.closed", shift, result)
    emit(access.business, "shift.closed", {"id": str(shift.pk), "shop": str(shift.shop_id), **result})
    return shift


# ---------------------------------------------------------------- pricing a cart


@dataclass
class Priced:
    lines: list  # PricedLine
    items: list  # validated input rows
    totals: Any
    list_prices: list
    promotions: list


def tax_of(business, product):
    if product.tax_class:
        return product.tax_class.kind, product.tax_class.rate
    return "standard", business.tax_rate


def _check_line(item):
    variant, options = item["variant"], item.get("modifiers", [])
    product = variant.product
    if not (variant.is_active and product.is_active and product.sellable):
        raise invalid("not_sellable", f"{product.name} is not for sale.")
    if item["qty"] % 1 and product.unit not in FRACTIONAL_UNITS and not product.sold_by_weight:
        raise invalid("whole_quantity_required", f"{product.name} is sold in whole units.")
    groups = {g.pk: g for g in product.modifier_groups.all()}
    chosen = defaultdict(int)
    for option in options:
        if option.group_id not in groups:
            raise invalid("invalid_modifier", f"{option.name} is not offered on {product.name}.")
        chosen[option.group_id] += 1
    for pk, group in groups.items():
        if group.required and not chosen[pk]:
            raise invalid("modifier_required", f"Choose {group.name} for {product.name}.")
        if not group.multiple and chosen[pk] > 1:
            raise invalid("too_many_modifiers", f"Choose only one {group.name}.")


def price_cart(business, shop, items, *, customer=None, cart_discount=None, locked=None, offline=False):
    """Price validated lines on the server. Client prices only count as an explicit override."""
    for item in items:
        _check_line(item)
    price_list = customer.price_list if customer else None
    prices = resolve_prices(business, shop, [(i["variant"], i["qty"]) for i in items], price_list)
    prices.update(locked or {})
    # An offline till already applied its promotions, so its own figures stand.
    promotions = [] if offline else active_promotions(business, shop)
    lines, list_prices, applied = [], [], []
    for item in items:
        variant = item["variant"]
        extras = sum((o.price for o in item.get("modifiers", [])), ZERO)
        # Restaurant orders keep the price that applied when the guest ordered.
        base = prices[variant.pk] if item.get("locked_price") is None else item["locked_price"]
        list_prices.append(base + extras)
        override = item.get("price_override")
        unit = (base if override is None else override) + extras
        if offline and item.get("promotion"):  # already given at the till
            promo, off = item["promotion"], min(item["promotion_discount"], money(unit * item["qty"]))
        elif override is not None:
            promo, off = None, ZERO
        else:
            promo, off = best_promotion(promotions, variant, unit, item["qty"])
        applied.append(promo)
        rate = tax_of(business, variant.product)[1]
        lines.append(PricedLine(item["qty"], unit, rate, item.get("discount"), off))
    totals = calculate(lines, cart_discount, business.prices_include_tax)
    return Priced(lines, items, totals, list_prices, applied)


# ---------------------------------------------------------------- checkout


def fingerprint(data):
    return hashlib.sha256(json.dumps(data, sort_keys=True, default=str).encode()).hexdigest()


def _existing(business, client_id, request_hash):
    txn = Transaction.objects.filter(business=business, client_id=client_id).first()
    if txn and txn.request_hash != request_hash:
        raise DomainError("client_id_reused", "This client_id was already used for a different sale.")
    return txn


def checkout(access, *, client_id, request_hash="", **data):
    """Record a sale, refund or exchange exactly once per client_id."""
    request_hash = request_hash or fingerprint([str(client_id)])
    found = _existing(access.business, client_id, request_hash)
    if found:
        return found, False
    try:
        with transaction.atomic():
            return _checkout(access, client_id=client_id, request_hash=request_hash, **data), True
    except IntegrityError:  # the same request won the race on another connection
        found = _existing(access.business, client_id, request_hash)
        if found:
            return found, False
        raise


def _checkout(
    access,
    *,
    shop,
    client_id,
    request_hash,
    lines=(),
    returns=(),
    tenders=(),
    customer=None,
    cart_discount=None,
    cart=None,
    approvals=(),
    change_method="cash_usd",
    expected_total=None,
    occurred_at=None,
    offline=False,
    order=None,
    order_type="",
    locked_prices=None,
    reason="",
    note="",
    kind=None,
    till_number="",
    approver=None,
):
    access.require("pos.sell")
    access.require_shop(shop)
    if access.device and access.device.shop_id != shop.pk:
        raise NotFound("Shop not found.")
    if not lines and not returns:
        raise invalid("empty_sale", "Add at least one item.")
    now = timezone.now()
    occurred_at = occurred_at or now
    if occurred_at > now + FAR_FUTURE_SKEW:
        raise invalid("clock_skew", "The sale time is in the future. Check the till's clock.")
    business = access.business
    authority = Authority(access, offline, list(approvals), approver=approver)
    if cart:
        cart, locked_prices = _claim_cart(cart, shop, now)
        customer = customer or cart.customer

    priced = price_cart(
        business, shop, list(lines), customer=customer, cart_discount=cart_discount,
        locked=locked_prices, offline=offline,
    )  # fmt: skip
    returned, original = _price_returns(access, returns)
    if original and customer is None:
        customer = original.customer
    sale_total = priced.totals.total
    return_total = sum((r["total"] for r in returned), ZERO)
    total = sale_total + return_total
    if expected_total is not None and expected_total != total:
        if not offline:
            raise DomainError(
                "total_changed", "Prices have changed. Review the new total.", {"total": str(total)}
            )
        authority.flags.append("total_mismatch")

    if returned and not reason:
        raise invalid("reason_required", "Say why the goods are being returned.")
    _authorise(access, authority, priced, returned, original, kind)

    shift = current_shift(access)
    if original and kind != "void":
        kind = "exchange" if lines else "refund"
    kind = kind or "sale"
    txn = Transaction.objects.create(
        business=business,
        number=f"{business.code}-{shop.code}-{Sequence.next(business, f'receipt:{shop.pk}'):06d}",
        kind=kind,
        shop=shop,
        device=access.device,
        cashier=access.membership,
        shift=shift,
        customer=customer,
        original=original,
        approval=authority.used[0] if authority.used else None,
        order=order,
        order_type=order_type,
        client_id=client_id,
        till_number=till_number,
        request_hash=request_hash,
        occurred_at=occurred_at,
        was_offline=offline,
        subtotal=priced.totals.subtotal + sum((r["gross"] for r in returned), ZERO),
        discount_total=priced.totals.discount_total + sum((r["line_discount"] for r in returned), ZERO),
        tax_total=priced.totals.tax_total + sum((r["tax"] for r in returned), ZERO),
        total=total,
        prices_include_tax=business.prices_include_tax,
        zig_rate=business.zig_rate,
        reason=reason,
        note=note,
        review_flags=authority.flags,
    )
    if cart:
        stock.release(Reservation.objects.filter(source_id=cart.pk), Reservation.Status.FULFILLED)
        cart.status, cart.transaction = "completed", txn
        cart.save()
    costs = _deduct_stock(access, shop, txn, lines, offline)
    _write_lines(txn, priced, costs, returned)
    _restock(access, shop, txn, returned)
    _take_tenders(access, txn, tenders, total, change_method, shift, authority, offline)
    if customer:
        customers.earn(access, customer, total, txn)
    record(access, f"transaction.{kind}", txn, {"number": txn.number, "total": str(total), "flags": txn.review_flags})
    emit(business, f"transaction.{kind}", {"id": str(txn.pk), "number": txn.number, "shop": str(shop.pk), "total": str(total)})
    return txn


def _claim_cart(cart, shop, now):
    cart = Cart.objects.select_for_update().get(pk=cart.pk)
    if cart.status not in ("open", "suspended"):
        raise DomainError("cart_closed", f"This {cart.kind} is already {cart.status}.")
    if cart.shop_id != shop.pk:
        raise invalid("wrong_shop", f"This {cart.kind} belongs to another shop.")
    locked = {}
    if cart.kind == "quotation":
        if cart.valid_until and cart.valid_until < now:
            raise DomainError("quotation_expired", "This quotation has expired. Issue a new one.")
        locked = {uuid.UUID(k): Decimal(v) for k, v in cart.quoted_prices.items()}
    return cart, locked


def _authorise(access, authority, priced, returned, original, kind):
    business, totals = access.business, priced.totals
    supervisor = access.has("pos.approve")
    if totals.manual_discount > 0:
        percent = totals.manual_discount / totals.subtotal * 100 if totals.subtotal else ZERO
        over = percent > business.require_manager_for_discount_above
        if not access.has("pos.discount") or (over and not supervisor):
            authority.need("discount", totals.manual_discount)
    overridden = ZERO
    for item, line, listed in zip(priced.items, priced.lines, priced.list_prices, strict=True):
        if item.get("price_override") is not None and line.unit_price != listed:
            overridden += abs(money((line.unit_price - listed) * line.qty))
    if overridden and not access.has("pos.price_override"):
        if authority.offline:
            authority.flags.append("price_differs")
        else:
            authority.need("price_override", overridden)
    if returned:
        value = -sum((r["total"] for r in returned), ZERO)
        if kind == "void":
            if not access.has("pos.void"):
                authority.need("void", value, original.pk)
        elif not access.has("pos.refund") or (business.require_manager_for_refund and not supervisor):
            authority.need("refund", value, original.pk)


def _price_returns(access, returns):
    """Value returned goods at exactly what was paid for them, never at today's price."""
    if not returns:
        return [], None
    ids = [r["line"].pk for r in returns]
    if len(set(ids)) != len(ids):
        raise invalid("duplicate_line", "Return each original line once.")
    originals = {r["line"].transaction_id for r in returns}
    if len(originals) != 1:
        raise invalid("mixed_originals", "Return goods from one receipt at a time.")
    # Lock the original so that two tills cannot return the same goods.
    original = Transaction.objects.select_for_update().get(pk=originals.pop())
    access.require_shop(original.shop)
    done = {
        r["original_line"]: -r["v"]
        for r in TransactionLine.objects.filter(original_line__in=ids)
        .order_by()
        .values("original_line")
        .annotate(v=Sum("qty"))
    }
    rows = []
    for r in returns:
        line, taking = r["line"], qty(r["qty"])
        already = done.get(line.pk, ZERO)
        if line.qty <= 0 or taking <= 0 or already + taking > line.qty:
            raise DomainError(
                "return_exceeds_sale",
                f"Only {max(line.qty - already, ZERO).normalize():f} of {line.name} can still be returned.",
                {"line": str(line.pk), "returnable": str(max(line.qty - already, ZERO))},
            )
        part = {f: -portion(getattr(line, f), already, taking, line.qty) for f in ("gross", "net", "tax", "cost")}
        part["total"] = part["net"] if original.prices_include_tax else part["net"] + part["tax"]
        part["line_discount"] = part["gross"] - part["net"]
        rows.append({**part, "line": line, "qty": taking, "restock": r.get("restock", True), "serials": r.get("serials", [])})
    return rows, original


def _deduct_stock(access, shop, txn, lines, offline):
    """Post the goods sold and return the cost of each line."""
    moves, owners = [], []
    for i, item in enumerate(lines):
        needs = explode(item["variant"], item["qty"], item.get("modifiers", []))
        for variant, amount in needs.items():
            serials = item.get("serials", []) if variant.pk == item["variant"].pk else []
            moves.append(stock.Move(variant, -amount, serials=serials))
            owners.append(i)
    costs = [ZERO] * len(lines)
    if not moves:
        return costs
    location = stock.default_location(shop)
    # Lock everything once, in a fixed order, before posting line by line.
    stock.lock_levels(access.business, location, [m.variant for m in moves])
    for move, i in zip(moves, owners, strict=True):
        posted = stock.post(
            access, location, [move], StockMovement.Type.SALE, reference=txn.number, source_id=txn.pk,
            occurred_at=txn.occurred_at, allow_negative=offline,
        )  # fmt: skip
        costs[i] += sum((-m.qty * m.unit_cost for m in posted), ZERO)
        if offline and posted[-1].balance_after < 0:
            _flag_later(txn, "stock_went_negative")
    return [money(c) for c in costs]


def _flag_later(txn, flag):
    # The row was inserted moments ago in this same database transaction; nobody has seen it yet.
    if flag not in txn.review_flags:
        txn.review_flags.append(flag)
        Transaction._base_manager.filter(pk=txn.pk).update(review_flags=txn.review_flags)


def _write_lines(txn, priced, costs, returned):
    position = 0
    for item, ln, listed, promo, cost in zip(
        priced.items, priced.lines, priced.list_prices, priced.promotions, costs, strict=True
    ):
        variant = item["variant"]
        position += 1
        TransactionLine.objects.create(
            business=txn.business,
            transaction=txn,
            position=position,
            variant=variant,
            name=variant.product.name,
            variant_label=variant.label,
            sku=variant.sku,
            unit=variant.product.unit,
            qty=ln.qty,
            list_price=listed,
            unit_price=ln.unit_price,
            modifiers=[
                {"id": str(o.pk), "group": o.group.name, "name": o.name, "price": str(o.price)}
                for o in item.get("modifiers", [])
            ],
            gross=ln.gross,
            promotion=promo,
            promotion_discount=ln.promotion_discount,
            line_discount=ln.line_discount,
            cart_discount=ln.cart_discount,
            net=ln.net,
            tax_kind=tax_of(txn.business, variant.product)[0],
            tax_rate=ln.tax_rate,
            tax=ln.tax,
            total=ln.total,
            cost=cost,
            serials=item.get("serials", []),
            note=item.get("note", ""),
        )
    for r in returned:
        position += 1
        src = r["line"]
        TransactionLine.objects.create(
            business=txn.business,
            transaction=txn,
            position=position,
            variant=src.variant,
            original_line=src,
            name=src.name,
            variant_label=src.variant_label,
            sku=src.sku,
            unit=src.unit,
            qty=-r["qty"],
            list_price=src.list_price,
            unit_price=src.unit_price,
            modifiers=src.modifiers,
            gross=r["gross"],
            line_discount=r["line_discount"],
            net=r["net"],
            tax_kind=src.tax_kind,
            tax_rate=src.tax_rate,
            tax=r["tax"],
            total=r["total"],
            # Goods that are not resold remain a cost to the business.
            cost=r["cost"] if r["restock"] else ZERO,
            serials=r["serials"],
        )


def _restock(access, shop, txn, returned):
    """Put returned goods back at the cost, and into the batch, they left with."""
    from perus.catalog.models import ModifierOption

    rows = [r for r in returned if r["restock"]]
    if not rows:
        return
    location = stock.default_location(shop)
    sold = defaultdict(list)
    for m in StockMovement.objects.filter(source_id=txn.original_id, type="sale").select_related("batch"):
        sold[m.variant_id].append(m)
    for r in rows:
        line = r["line"]
        options = ModifierOption.objects.filter(pk__in=[m["id"] for m in line.modifiers]).select_related("variant__product")
        for variant, amount in explode(line.variant, r["qty"], options).items():
            if not sold[variant.pk]:
                continue  # it was not deducted when sold, so there is nothing to give back
            # Made-to-order food cannot go back to being ingredients.
            if line.variant.pk != variant.pk and txn.business.industry == "restaurant":
                continue
            source = sold[variant.pk][0]
            batch = source.batch
            if variant.product.track_batches and batch is None:
                batch = stock.get_batch(access.business, variant, f"RET-{txn.number}")
            stock.post(
                access, location, [stock.Move(variant, amount, source.unit_cost, batch, r["serials"])],
                StockMovement.Type.REFUND, reference=txn.number, source_id=txn.pk, reason=txn.reason,
                occurred_at=txn.occurred_at,
            )  # fmt: skip


def _take_tenders(access, txn, tenders, total, change_method, shift, authority, offline):
    business, rate = access.business, txn.zig_rate
    paid, cash_in = ZERO, ZERO
    rows = []
    for t in tenders:
        method, value = t["method"], money(t["amount"])
        if method not in business.enabled_payments:
            raise invalid("method_disabled", f"{method} payments are not enabled.")
        if (total >= 0) != (value >= 0) or not value:
            raise invalid("invalid_tender", "Payments must be positive for sales and negative for refunds.")
        currency = "ZiG" if method == "cash_zig" else "USD"
        base = money(value / rate) if currency == "ZiG" else value
        paid += base
        cash_in += base if method in CASH else ZERO
        rows.append((t, method, currency, value, base))
    change = paid - total if total >= 0 else ZERO
    if (total >= 0 and change < 0) or (total < 0 and paid != total):
        raise invalid("payment_mismatch", "The payments do not match the total.", {"total": str(total), "paid": str(paid)})
    if change and change > cash_in:
        raise invalid("change_without_cash", "Only cash can be over-tendered.")
    needs_drawer = any(m in CASH for _, m, *_ in rows)
    if needs_drawer and access.device and not shift:
        raise DomainError("no_open_shift", "Open a shift before taking or refunding cash.")
    for t, method, currency, value, base in rows:
        intent, verification = _verify(access, txn, t, method, base, authority)
        Tender.objects.create(
            business=business, transaction=txn, method=method, currency=currency, amount=base,
            currency_amount=value, reference=t.get("reference", ""), intent=intent if base > 0 else None,
            verification=verification,
        )  # fmt: skip
        if method == "account":
            if not txn.customer:
                raise invalid("customer_required", "Choose the customer whose account to use.")
            if base > 0 and not access.has("pos.credit_sale"):
                authority.need("credit_sale", base)
            customers.charge(access, txn.customer, base, txn, enforce_limit=not offline)
        elif method == "loyalty":
            if not txn.customer:
                raise invalid("customer_required", "Choose the customer whose points to use.")
            if base < 0:
                raise invalid("invalid_tender", "Refunds cannot be paid out in loyalty points.")
            customers.redeem(access, txn.customer, base, txn)
        elif method in CASH and shift:
            verb = "cash_sale" if base > 0 else "cash_refund"
            _cash(access, shift, verb, currency, value, f"Receipt {txn.number}", txn=txn, at=txn.occurred_at)
        elif base < 0 and intent:
            from perus.payments.services import request_refund

            request_refund(access, intent, -base, txn)
    if change:
        currency = CASH[change_method]
        value = money(change * rate) if currency == "ZiG" else change
        Tender.objects.create(
            business=business, transaction=txn, method=change_method, currency=currency, amount=-change,
            currency_amount=-value, is_change=True, verification="not_required",
        )  # fmt: skip
        if shift:
            _cash(access, shift, "cash_sale", currency, -value, f"Change {txn.number}", txn=txn, at=txn.occurred_at)


def _verify(access, txn, tender, method, base, authority):
    """Decide how far a payment can be trusted. A client's word is never enough to call it confirmed."""
    if method in CASH or method in {"account", "loyalty"}:
        return None, "not_required"
    intent = tender.get("intent")
    if intent:
        from perus.payments.models import PaymentIntent

        intent = PaymentIntent.objects.select_for_update().get(pk=intent.pk)
        if intent.method != method or intent.shop_id != txn.shop_id and base > 0:
            raise invalid("wrong_payment", "This payment was taken for something else.")
        if base > 0:
            if intent.status != "succeeded":
                raise DomainError(
                    "payment_not_confirmed", "The provider has not confirmed this payment.", {"status": intent.status}
                )
            if intent.amount != base or Tender.objects.filter(intent=intent).exists():
                raise DomainError("payment_already_used", "This payment does not match or was already used.")
        elif not Tender.objects.filter(intent=intent, transaction=txn.original_id).exists():
            raise invalid("wrong_payment", "Refund to the payment that was used for the original sale.")
        return intent, "confirmed" if base > 0 else "unverified"
    if not tender.get("reference"):
        raise invalid("reference_required", f"A {method} payment needs a provider confirmation or a reference.")
    if base > 0 and method in WALLETS and not access.business.allow_unverified_wallet_payments:
        if not authority.offline:
            raise DomainError(
                "payment_not_confirmed", "Take wallet payments through the provider so they can be confirmed."
            )
        _flag_later(txn, "wallet_payment_unverified")
    return None, "unverified"


# ---------------------------------------------------------------- voids


def void(access, original, *, client_id, reason, approvals=(), request_hash="", offline=False, occurred_at=None,
         till_number="", approver=None):  # fmt: skip
    """Reverse a whole sale on the day it was made, giving back each payment the way it came."""
    if original.kind != "sale":
        raise invalid("not_voidable", "Only sales can be voided.")
    zone = ZoneInfo(access.business.timezone)
    at = occurred_at or timezone.now()
    if original.occurred_at.astimezone(zone).date() != at.astimezone(zone).date():
        raise DomainError("too_late_to_void", "Sales can only be voided on the same day. Refund it instead.")
    found = Transaction.objects.filter(business=access.business, client_id=client_id).first()
    if not found and original.corrections.exists():
        raise DomainError("already_corrected", "This sale has already been refunded or voided.")
    totals = defaultdict(lambda: ZERO)
    tenders = []
    for t in original.tenders.all():
        if t.method in CASH:
            totals[t.method] += t.currency_amount  # net of change
        elif t.method == "loyalty":
            raise invalid("not_voidable", "Sales paid with loyalty points cannot be voided. Refund to cash instead.")
        else:
            tenders.append(
                {"method": t.method, "amount": -t.amount, "reference": t.reference or original.number, "intent": t.intent}
            )
    tenders += _cash_reversals(original, totals)
    return checkout(
        access,
        shop=original.shop,
        client_id=client_id,
        request_hash=request_hash,
        returns=[{"line": ln, "qty": ln.qty, "serials": ln.serials} for ln in original.lines.all()],
        tenders=[t for t in tenders if t["amount"]],
        approvals=approvals,
        reason=reason,
        kind="void",
        offline=offline,
        occurred_at=occurred_at,
        till_number=till_number,
        approver=approver,
    )


def _cash_reversals(original, totals):
    """Cash to hand back. If change was given in the other currency, settle the net in USD."""
    if all(v >= 0 for v in totals.values()):
        return [{"method": m, "amount": -v} for m, v in totals.items()]
    net = sum((t.amount for t in original.tenders.all() if t.method in CASH), ZERO)
    return [{"method": "cash_usd", "amount": -net}]


# ---------------------------------------------------------------- quotations and carts


def preview(access, *, shop, lines, customer=None, cart_discount=None, **_):
    access.require_shop(shop)
    return price_cart(access.business, shop, list(lines), customer=customer, cart_discount=cart_discount)


@transaction.atomic
def save_cart(access, *, cart=None, raw_lines, raw_discount, lines, shop, kind="cart", customer=None,
              cart_discount=None, label="", status="open", valid_until=None, reserve_stock=False):  # fmt: skip
    priced = preview(access, shop=shop, lines=lines, customer=customer, cart_discount=cart_discount)
    if cart:
        cart = Cart.objects.select_for_update().get(pk=cart.pk)
        if cart.status not in ("open", "suspended"):
            raise DomainError("cart_closed", f"This {cart.kind} is already {cart.status}.")
        stock.release(Reservation.objects.filter(source_id=cart.pk))
    else:
        cart = Cart(business=access.business, kind=kind, device=access.device, cashier=access.membership)
        if kind == "quotation":
            cart.number = f"QT-{Sequence.next(access.business, 'quotation'):05d}"
    cart.shop, cart.customer, cart.label, cart.status = shop, customer, label, status
    cart.lines, cart.cart_discount = raw_lines, raw_discount
    t = priced.totals
    cart.totals = {
        k: str(getattr(t, k)) for k in ("subtotal", "discount_total", "tax_total", "total")
    }
    if cart.kind == "quotation":
        cart.valid_until = valid_until or timezone.now() + timedelta(days=14)
        extras = [sum((o.price for o in i.get("modifiers", [])), ZERO) for i in priced.items]
        cart.quoted_prices = {
            str(i["variant"].pk): str(p - x)
            for i, p, x in zip(priced.items, priced.list_prices, extras, strict=True)
        }
    cart.save()
    if reserve_stock:
        needs = defaultdict(lambda: ZERO)
        for item in lines:
            for variant, amount in explode(item["variant"], item["qty"], item.get("modifiers", [])).items():
                needs[variant] += amount
        minutes = 24 * 60
        if cart.valid_until:
            minutes = max(int((cart.valid_until - timezone.now()).total_seconds() // 60), 1)
        stock.reserve(
            access, stock.default_location(shop), list(needs.items()), minutes=minutes, source_id=cart.pk,
            note=cart.number or label,
        )  # fmt: skip
    return cart


@transaction.atomic
def cancel_cart(access, cart):
    cart = Cart.objects.select_for_update().get(pk=cart.pk)
    if cart.status not in ("open", "suspended"):
        raise DomainError("cart_closed", f"This {cart.kind} is already {cart.status}.")
    stock.release(Reservation.objects.filter(source_id=cart.pk))
    cart.status = "cancelled"
    cart.save()
    record(access, f"{cart.kind}.cancelled", cart)
    return cart


# ---------------------------------------------------------------- reconciliation and receipts


@transaction.atomic
def reconcile_tender(access, tender, *, matched, note=""):
    if tender.verification != "unverified":
        raise invalid("not_reconcilable", "Only unverified payments need reconciling.")
    if TenderReconciliation.objects.filter(tender=tender).exists():
        raise DomainError("already_reconciled", "This payment was already reconciled.")
    row = TenderReconciliation.objects.create(
        business=access.business, tender=tender, matched=matched, note=note, membership=access.membership
    )
    record(access, "tender.reconciled", tender, {"matched": matched, "note": note})
    return row


METHOD_LABELS = {
    "cash_usd": "Cash USD", "cash_zig": "Cash ZiG", "ecocash": "EcoCash", "innbucks": "InnBucks",
    "bank": "Bank transfer", "loyalty": "Loyalty points",
}  # fmt: skip


def receipt_text(txn, width=42):
    """Plain-text receipt for thermal printers, email and WhatsApp."""
    b, shop = txn.business, txn.shop
    at = txn.occurred_at.astimezone(ZoneInfo(b.timezone))

    def row(left, right):
        return f"{left[: width - len(right) - 1]:<{width - len(right)}}{right}"

    out = [b.name.center(width).rstrip(), shop.name.center(width).rstrip()]
    out += [f"{label} {value}".center(width).rstrip() for label, value in (("VAT", b.vat_number), ("TIN", b.tin)) if value]
    out += ["-" * width, row(txn.number, f"{at:%d %b %Y %H:%M}")]
    if txn.kind != "sale":
        out.append(f"{txn.kind.upper()} of {txn.original.number}")
    if txn.cashier:
        out.append(f"Served by {txn.cashier.name}")
    out.append("-" * width)
    for ln in txn.lines.all():
        name = f"{ln.name} ({ln.variant_label})" if ln.variant_label else ln.name
        out.append(name[:width])
        out += [f"  + {m['name']}"[:width] for m in ln.modifiers]
        out.append(row(f"  {ln.qty.normalize():f} x {ln.unit_price}", str(ln.gross)))
    out.append("-" * width)
    if txn.discount_total:
        out += [row("Subtotal", str(txn.subtotal)), row("Discount", str(-txn.discount_total))]
    out.append(row("TOTAL USD", str(txn.total)))
    out.append(row("Tax included" if txn.prices_include_tax else "Tax", str(txn.tax_total)))
    for t in txn.tenders.all():
        label = "Change" if t.is_change else METHOD_LABELS.get(t.method, t.method.title())
        out.append(row(label, f"{t.currency} {abs(t.currency_amount) if t.is_change else t.currency_amount}"))
    if b.receipt_footer:
        out += ["-" * width, b.receipt_footer]
    return "\n".join(out)
