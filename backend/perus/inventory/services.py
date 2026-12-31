"""The stock ledger. Nothing else in the codebase changes a stock balance."""

from dataclasses import dataclass, field
from datetime import timedelta
from decimal import Decimal
from typing import Any

from django.db import transaction
from django.db.models import F, Q
from django.utils import timezone

from perus.audit.services import record
from perus.core.errors import DomainError, invalid
from perus.core.models import Sequence
from perus.core.money import ZERO, qty, unit_cost

from .models import (
    Batch,
    BatchLevel,
    Reservation,
    SerialNumber,
    StockAlert,
    StockCount,
    StockCountLine,
    StockLevel,
    StockLocation,
    StockMovement,
    StockTransfer,
    StockTransferLine,
)

Type = StockMovement.Type


@dataclass
class Move:
    variant: Any
    qty: Decimal  # signed
    unit_cost: Decimal | None = None
    batch: Batch | None = None
    serials: list = field(default_factory=list)


def default_location(shop):
    location = StockLocation.objects.filter(shop=shop, is_default=True, is_active=True).first()
    if not location:
        raise DomainError("no_stock_location", f"{shop.name} has no default stock location.")
    return location


def require_stock_location(access, location):
    from rest_framework.exceptions import NotFound

    if access.shop_ids is not None and location.shop_id not in access.shop_ids:
        raise NotFound("Stock location not found.")
    return location


def lock_levels(business, stock_location, variants):
    """Lock balances in id order so concurrent multi-line documents cannot deadlock."""
    ids = sorted({v.pk for v in variants})
    existing = set(
        StockLevel.objects.filter(stock_location=stock_location, variant__in=ids).values_list(
            "variant_id", flat=True
        )
    )
    StockLevel.objects.bulk_create(
        [
            StockLevel(business=business, stock_location=stock_location, variant_id=pk)
            for pk in ids
            if pk not in existing
        ],
        ignore_conflicts=True,
    )
    rows = (
        StockLevel.objects.select_for_update()
        .filter(stock_location=stock_location, variant__in=ids)
        .order_by("variant_id")
    )
    return {row.variant_id: row for row in rows}


@transaction.atomic
def post(
    access,
    stock_location,
    moves,
    type,
    *,
    reference="",
    source_id=None,
    reason="",
    occurred_at=None,
    allow_negative=False,
):
    """Post movements to the ledger and update balances, costs, batches, serials and alerts."""
    moves = [m for m in moves if qty(m.qty)]
    allow_negative = allow_negative or access.business.allow_negative_stock
    levels = lock_levels(access.business, stock_location, [m.variant for m in moves])
    posted = []
    for move in moves:
        if not move.variant.product.holds_stock:
            raise invalid("not_stocked", f"{move.variant.product.name} does not hold stock.")
        level = levels[move.variant.pk]
        change = qty(move.qty)
        if change < 0 and level.available + change < 0 and not allow_negative:
            raise DomainError(
                "insufficient_stock",
                f"Only {level.available.normalize():f} of {move.variant.product.name} available.",
                {"variant": str(move.variant.pk), "available": str(level.available), "requested": str(-change)},
            )
        if move.variant.product.track_serials:
            _move_serials(access.business, stock_location, move, type)
        for batch, part in _split_batches(access.business, stock_location, move, change, type, allow_negative):
            cost = unit_cost(level.average_cost or move.variant.cost)
            if part > 0:
                cost = unit_cost(cost if move.unit_cost is None else move.unit_cost)
                held = max(level.on_hand, ZERO)
                level.average_cost = unit_cost((held * level.average_cost + part * cost) / (held + part))
            level.on_hand += part
            posted.append(
                StockMovement.objects.create(
                    business=access.business,
                    stock_location=stock_location,
                    variant=move.variant,
                    type=type,
                    qty=part,
                    balance_after=level.on_hand,
                    unit_cost=cost,
                    batch=batch,
                    serials=move.serials,
                    reference=reference,
                    source_id=source_id,
                    reason=reason,
                    membership=access.membership,
                    device=access.device,
                    occurred_at=occurred_at or timezone.now(),
                )
            )
        level.save()
        _update_alert(level, move.variant)
    return posted


def _split_batches(business, stock_location, move, change, type, allow_negative):
    """Yield (batch, qty). Outbound stock leaves first-expiring-first-out."""
    if not move.variant.product.track_batches:
        return [(None, change)]
    levels = BatchLevel.objects.select_for_update().filter(stock_location=stock_location)
    if change > 0:
        if move.batch is None:
            raise invalid("batch_required", f"{move.variant.product.name} needs a batch number.")
        if move.batch.variant_id != move.variant.pk:
            raise invalid("wrong_batch", "The batch belongs to another product.")
        BatchLevel.objects.get_or_create(business=business, batch=move.batch, stock_location=stock_location)
        row = levels.get(batch=move.batch)
        row.on_hand += change
        row.save()
        return [(move.batch, change)]
    rows = levels.filter(batch__variant=move.variant, on_hand__gt=0).select_related("batch")
    if move.batch:
        rows = rows.filter(batch=move.batch)
    elif type == Type.SALE:
        rows = rows.filter(Q(batch__expires_on=None) | Q(batch__expires_on__gte=timezone.localdate()))
    remaining, parts = -change, []
    for row in rows.order_by(F("batch__expires_on").asc(nulls_last=True), "batch__created_at"):
        take = min(row.on_hand, remaining)
        row.on_hand -= take
        row.save()
        parts.append((row.batch, -take))
        remaining -= take
        if not remaining:
            break
    if remaining:
        if not allow_negative:
            raise DomainError(
                "insufficient_batch_stock",
                f"Not enough unexpired stock of {move.variant.product.name}.",
                {"variant": str(move.variant.pk), "short": str(remaining)},
            )
        parts.append((None, -remaining))
    return parts


def _move_serials(business, stock_location, move, type):
    name = move.variant.product.name
    serials = [s.strip() for s in move.serials]
    if len(set(serials)) != len(serials) or len(serials) != abs(move.qty):
        raise invalid("serials_required", f"Give one unique serial number per unit of {name}.")
    known = {
        s.serial: s
        for s in SerialNumber.objects.select_for_update().filter(variant=move.variant, serial__in=serials)
    }
    S = SerialNumber.Status
    for serial in serials:
        row = known.get(serial)
        if move.qty < 0:
            if not row or row.status != S.IN_STOCK or row.stock_location_id != stock_location.pk:
                raise DomainError("serial_not_in_stock", f"Serial {serial} of {name} is not in stock here.")
            row.status = {Type.SALE: S.SOLD, Type.TRANSFER_OUT: S.IN_TRANSIT}.get(type, S.REMOVED)
            row.stock_location = None
        else:
            if row and row.status == S.IN_STOCK:
                raise DomainError("serial_exists", f"Serial {serial} of {name} is already in stock.")
            row = row or SerialNumber(business=business, variant=move.variant, serial=serial)
            row.status, row.stock_location = S.IN_STOCK, stock_location
        row.save()


def _update_alert(level, variant):
    threshold = variant.reorder_level if level.reorder_level is None else level.reorder_level
    kind = None
    if threshold > 0 and variant.is_active:
        kind = "out" if level.on_hand <= 0 else "low" if level.on_hand <= threshold else None
    alert = StockAlert.objects.filter(
        stock_location=level.stock_location_id, variant=variant, resolved_at=None
    ).first()
    if kind is None:
        if alert:
            alert.resolved_at = timezone.now()
            alert.save()
        return
    if alert is None:
        alert = StockAlert(business=level.business, stock_location=level.stock_location, variant=variant)
    if alert.kind != kind:
        alert.notified_at = None  # low -> out deserves a fresh notice
    alert.kind, alert.on_hand, alert.threshold = kind, level.on_hand, threshold
    alert.save()


def get_batch(business, variant, number, expires_on=None):
    if not variant.product.track_batches or not number:
        return None
    batch, created = Batch.objects.get_or_create(
        business=business, variant=variant, number=number, defaults={"expires_on": expires_on}
    )
    if not created and expires_on and batch.expires_on != expires_on:
        raise DomainError("batch_expiry_mismatch", f"Batch {number} is recorded as expiring {batch.expires_on}.")
    return batch


# ---------------------------------------------------------------- adjustments

LOSS_TYPES = {Type.WASTAGE, Type.EXPIRED}
MANUAL_TYPES = [Type.OPENING, Type.ADJUSTMENT, Type.WASTAGE, Type.EXPIRED]


@transaction.atomic
def adjust(access, stock_location, *, type, lines, reason="", occurred_at=None):
    require_stock_location(access, stock_location)
    if type != Type.OPENING and not reason:
        raise invalid("reason_required", "Say why stock is being adjusted.")
    moves = []
    for line in lines:
        variant, change = line["variant"], line["qty"]
        if type in LOSS_TYPES:
            change = -abs(change)
        elif type == Type.OPENING:
            if change <= 0:
                raise invalid("invalid_quantity", "Opening stock must be above zero.")
            if StockMovement.objects.filter(stock_location=stock_location, variant=variant).exists():
                raise DomainError("already_opened", f"{variant.sku} already has stock history here.")
        batch = get_batch(access.business, variant, line.get("batch_number"), line.get("expires_on"))
        moves.append(Move(variant, change, line.get("unit_cost"), batch, line.get("serials", [])))
    posted = post(access, stock_location, moves, type, reason=reason, occurred_at=occurred_at)
    record(access, f"stock.{type}", stock_location, {"lines": len(moves), "reason": reason})
    return posted


# ---------------------------------------------------------------- reservations


@transaction.atomic
def reserve(access, stock_location, items, *, minutes=60, source_id=None, note=""):
    """Hold available stock. `items` is [(variant, qty)]."""
    require_stock_location(access, stock_location)
    levels = lock_levels(access.business, stock_location, [v for v, _ in items])
    held = []
    for variant, amount in items:
        if not variant.product.holds_stock:
            raise invalid("not_stocked", f"{variant.product.name} does not hold stock.")
        level = levels[variant.pk]
        if level.available < amount:
            raise DomainError(
                "insufficient_stock",
                f"Only {level.available.normalize():f} of {variant.product.name} available.",
                {"variant": str(variant.pk), "available": str(level.available)},
            )
        level.reserved += amount
        level.save()
        held.append(
            Reservation.objects.create(
                business=access.business,
                stock_location=stock_location,
                variant=variant,
                qty=amount,
                source_id=source_id,
                note=note,
                expires_at=timezone.now() + timedelta(minutes=minutes),
            )
        )
    return held


@transaction.atomic
def release(reservations, status=Reservation.Status.RELEASED):
    rows = reservations.filter(status=Reservation.Status.ACTIVE).order_by("variant_id")
    count = 0
    for r in rows.select_related("stock_location", "variant", "business"):
        level = lock_levels(r.business, r.stock_location, [r.variant])[r.variant_id]
        # Re-check under the lock: another request may have released it first.
        if not Reservation.objects.filter(pk=r.pk, status="active").update(status=status):
            continue
        level.reserved = max(level.reserved - r.qty, ZERO)
        level.save()
        count += 1
    return count


def release_expired():
    return release(Reservation.objects.filter(expires_at__lte=timezone.now()))


# ---------------------------------------------------------------- transfers


@transaction.atomic
def create_transfer(access, *, from_location, to_location, lines, notes=""):
    require_stock_location(access, from_location)
    if from_location == to_location:
        raise invalid("same_location", "Choose two different stock locations.")
    transfer = StockTransfer.objects.create(
        business=access.business,
        number=f"TR-{Sequence.next(access.business, 'transfer'):05d}",
        from_location=from_location,
        to_location=to_location,
        notes=notes,
        created_by=access.membership,
    )
    for line in lines:
        StockTransferLine.objects.create(business=access.business, transfer=transfer, **line)
    record(access, "transfer.created", transfer)
    return transfer


def _locked_transfer(transfer, status):
    row = StockTransfer.objects.select_for_update().get(pk=transfer.pk)
    if row.status != status:
        raise DomainError("invalid_status", f"The transfer is {row.status.replace('_', ' ')}.")
    return row


@transaction.atomic
def dispatch_transfer(access, transfer):
    transfer = _locked_transfer(transfer, "draft")
    require_stock_location(access, transfer.from_location)
    lines = transfer.lines.select_related("variant__product")
    post(
        access,
        transfer.from_location,
        [Move(ln.variant, -ln.qty, serials=ln.serials) for ln in lines],
        Type.TRANSFER_OUT,
        reference=transfer.number,
        source_id=transfer.pk,
    )
    transfer.status, transfer.dispatched_at = "in_transit", timezone.now()
    transfer.save()
    record(access, "transfer.dispatched", transfer)
    return transfer


def _in_transit_moves(transfer):
    """What left the source, with its cost and batch, ready to be received."""
    out = StockMovement.objects.filter(source_id=transfer.pk, type=Type.TRANSFER_OUT)
    return [
        Move(m.variant, -m.qty, m.unit_cost, m.batch, m.serials)
        for m in out.select_related("variant__product", "batch").order_by("created_at")
    ]


@transaction.atomic
def receive_transfer(access, transfer, received=None):
    """Receive in full, or pass {line_id: qty}. Shortfalls are written off with a reason."""
    transfer = _locked_transfer(transfer, "in_transit")
    require_stock_location(access, transfer.to_location)
    received = received or {}
    shortages = []
    lines = list(transfer.lines.select_related("variant__product"))
    unknown = set(received) - {ln.pk for ln in lines}
    if unknown:
        raise invalid("unknown_line", "A received line does not belong to this transfer.")
    for line in lines:
        line.qty_received = received.get(line.pk, line.qty)
        if not 0 <= line.qty_received <= line.qty:
            raise invalid("invalid_quantity", "Received quantity must be between 0 and the quantity sent.")
        if line.qty_received < line.qty:
            if line.variant.product.track_serials:
                raise invalid("serials_required", "Receive serialised items in full, then write off by serial.")
            shortages.append(Move(line.variant, line.qty_received - line.qty))
        line.save()
    kw = {"reference": transfer.number, "source_id": transfer.pk}
    post(access, transfer.to_location, _in_transit_moves(transfer), Type.TRANSFER_IN, **kw)
    if shortages:
        post(access, transfer.to_location, shortages, Type.WASTAGE, reason="Transfer shortage", **kw)
    transfer.status, transfer.received_at = "received", timezone.now()
    transfer.save()
    record(access, "transfer.received", transfer, {"short_lines": len(shortages)})
    return transfer


@transaction.atomic
def cancel_transfer(access, transfer):
    row = StockTransfer.objects.select_for_update().get(pk=transfer.pk)
    require_stock_location(access, row.from_location)
    if row.status == "in_transit":  # the goods come back
        post(
            access,
            row.from_location,
            _in_transit_moves(row),
            Type.TRANSFER_IN,
            reference=row.number,
            source_id=row.pk,
            reason="Transfer cancelled",
        )
    elif row.status != "draft":
        raise DomainError("invalid_status", f"The transfer is {row.status}.")
    row.status = "cancelled"
    row.save()
    record(access, "transfer.cancelled", row)
    return row


# ---------------------------------------------------------------- stock counts


@transaction.atomic
def open_count(access, stock_location):
    require_stock_location(access, stock_location)
    count = StockCount.objects.create(
        business=access.business,
        number=f"SC-{Sequence.next(access.business, 'count'):05d}",
        stock_location=stock_location,
        created_by=access.membership,
    )
    record(access, "stock_count.opened", count)
    return count


def _open_count(count):
    row = StockCount.objects.select_for_update().get(pk=count.pk)
    if row.status != "open":
        raise DomainError("invalid_status", f"The stock count is {row.status}.")
    return row


@transaction.atomic
def record_count(access, count, lines):
    """Save counted quantities, remembering the balance at this moment.

    Trading can continue during a count: only the difference found is posted, not the raw figure.
    """
    count = _open_count(count)
    levels = lock_levels(access.business, count.stock_location, [ln["variant"] for ln in lines])
    for line in lines:
        variant = line["variant"]
        if not variant.product.holds_stock:
            raise invalid("not_stocked", f"{variant.product.name} does not hold stock.")
        if variant.product.track_serials:
            raise invalid("serials_required", f"Adjust {variant.product.name} by serial number instead.")
        StockCountLine.objects.update_or_create(
            count=count,
            variant=variant,
            defaults={
                "business": access.business,
                "expected": levels[variant.pk].on_hand,
                "counted": line["counted"],
            },
        )
    return count


@transaction.atomic
def post_count(access, count):
    count = _open_count(count)
    require_stock_location(access, count.stock_location)
    moves = []
    for line in count.lines.select_related("variant__product"):
        difference = line.counted - line.expected
        batch = None
        if difference > 0 and line.variant.product.track_batches:
            batch = get_batch(access.business, line.variant, f"{count.number}-FOUND")
        moves.append(Move(line.variant, difference, batch=batch))
    post(
        access,
        count.stock_location,
        moves,
        Type.STOCK_TAKE,
        reference=count.number,
        source_id=count.pk,
        reason="Stock count",
        allow_negative=True,
    )
    count.status, count.posted_by, count.posted_at = "posted", access.membership, timezone.now()
    count.save()
    record(access, "stock_count.posted", count)
    return count
