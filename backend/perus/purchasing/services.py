from django.db import transaction

from perus.audit.services import record
from perus.core.errors import DomainError, invalid
from perus.core.models import Sequence
from perus.core.money import ZERO, money
from perus.inventory import services as stock
from perus.inventory.models import StockMovement

from .models import (
    GoodsReceipt,
    PurchaseOrder,
    PurchaseOrderLine,
    Supplier,
    SupplierEntry,
    SupplierProduct,
    SupplierReturn,
)


@transaction.atomic
def create_order(access, *, supplier, stock_location, lines, **data):
    stock.require_stock_location(access, stock_location)
    order = PurchaseOrder.objects.create(
        business=access.business,
        number=f"PO-{Sequence.next(access.business, 'po'):05d}",
        supplier=supplier,
        stock_location=stock_location,
        created_by=access.membership,
        **data,
    )
    _set_lines(order, lines)
    record(access, "purchase_order.created", order)
    return order


def _set_lines(order, lines):
    for line in lines:
        if not line["variant"].product.holds_stock:
            raise invalid("not_stocked", f"{line['variant'].product.name} does not hold stock.")
        PurchaseOrderLine.objects.create(business=order.business, order=order, **line)


def _locked(order, *statuses):
    row = PurchaseOrder.objects.select_for_update().get(pk=order.pk)
    if row.status not in statuses:
        raise DomainError("invalid_status", f"The purchase order is {row.status.replace('_', ' ')}.")
    return row


@transaction.atomic
def update_order(access, order, lines=None, **data):
    order = _locked(order, "draft")
    for key, value in data.items():
        setattr(order, key, value)
    stock.require_stock_location(access, order.stock_location)
    order.save()
    if lines is not None:
        order.lines.all().delete()
        _set_lines(order, lines)
    record(access, "purchase_order.updated", order)
    return order


@transaction.atomic
def set_status(access, order, status):
    """Mark as sent, or cancel an order nothing has been received against."""
    order = _locked(order, *({"sent": ["draft"], "cancelled": ["draft", "sent"]}[status]))
    order.status = status
    order.save()
    record(access, f"purchase_order.{status}", order)
    return order


@transaction.atomic
def receive(access, *, lines, order=None, supplier=None, stock_location=None, supplier_reference=""):
    """Accept goods into stock and record what we owe for them.

    With an order, every line names an order line. Receiving more than ordered is refused:
    book the extra as a separate receipt so that someone notices.
    """
    order_lines = {}
    if order:
        order = _locked(order, "sent", "partially_received")
        supplier, stock_location = order.supplier, order.stock_location
        order_lines = {ln.pk: ln for ln in order.lines.select_for_update()}
    if not supplier or not stock_location:
        raise invalid("missing_source", "Give a purchase order, or a supplier and stock location.")
    stock.require_stock_location(access, stock_location)
    moves, total = [], ZERO
    for line in lines:
        po_line = None
        if order:
            po_line = order_lines.get(line.get("order_line"))
            if po_line is None:
                raise invalid("unknown_line", "Each line must name a line of this purchase order.")
            if po_line.qty_received + line["qty"] > po_line.qty_ordered:
                raise DomainError(
                    "over_receipt",
                    "More goods than were ordered.",
                    {"line": str(po_line.pk), "outstanding": str(po_line.qty_ordered - po_line.qty_received)},
                )
            po_line.qty_received += line["qty"]
            po_line.save()
        variant = po_line.variant if po_line else line.get("variant")
        if variant is None:
            raise invalid("variant_required", "Each line needs a variant.")
        cost = line.get("unit_cost")
        if cost is None:
            cost = po_line.unit_cost if po_line else variant.cost
        batch = stock.get_batch(access.business, variant, line.get("batch_number"), line.get("expires_on"))
        moves.append(stock.Move(variant, line["qty"], cost, batch, line.get("serials", [])))
        total += money(line["qty"] * cost)
        SupplierProduct.objects.update_or_create(
            business=access.business, supplier=supplier, variant=variant, defaults={"unit_cost": cost}
        )
    receipt = GoodsReceipt.objects.create(
        business=access.business,
        number=f"GRN-{Sequence.next(access.business, 'grn'):05d}",
        supplier=supplier,
        order=order,
        stock_location=stock_location,
        supplier_reference=supplier_reference,
        total=total,
        received_by=access.membership,
    )
    stock.post(
        access,
        stock_location,
        moves,
        StockMovement.Type.PURCHASE_RECEIVED,
        reference=receipt.number,
        source_id=receipt.pk,
    )
    _entry(access, supplier, "receipt", total, reference=receipt.number)
    if order:
        done = all(ln.qty_received >= ln.qty_ordered for ln in order_lines.values())
        order.status = "received" if done else "partially_received"
        order.save()
    record(access, "goods.received", receipt, {"total": str(total)})
    return receipt


@transaction.atomic
def return_to_supplier(access, *, supplier, stock_location, reason, lines):
    stock.require_stock_location(access, stock_location)
    number = f"SR-{Sequence.next(access.business, 'supplier_return'):05d}"
    moves = []
    for line in lines:
        batch = stock.get_batch(access.business, line["variant"], line.get("batch_number"))
        moves.append(stock.Move(line["variant"], -line["qty"], batch=batch, serials=line.get("serials", [])))
    posted = stock.post(
        access, stock_location, moves, StockMovement.Type.SUPPLIER_RETURN, reference=number, reason=reason
    )
    total = sum((money(-m.qty * m.unit_cost) for m in posted), ZERO)
    doc = SupplierReturn.objects.create(
        business=access.business,
        number=number,
        supplier=supplier,
        stock_location=stock_location,
        reason=reason,
        total=total,
        created_by=access.membership,
    )
    _entry(access, supplier, "return", -total, reference=number)
    record(access, "goods.returned", doc, {"total": str(total)})
    return doc


def _entry(access, supplier, type, amount, **kw):
    return SupplierEntry.objects.create(
        business=access.business, supplier=supplier, type=type, amount=amount, membership=access.membership, **kw
    )


@transaction.atomic
def pay_supplier(access, supplier: Supplier, *, amount, method, reference=""):
    entry = _entry(access, supplier, "payment", -amount, method=method, reference=reference)
    record(access, "supplier.paid", supplier, {"amount": str(amount), "method": method})
    return entry
