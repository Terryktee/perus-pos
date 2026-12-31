from collections import defaultdict

from django.db import transaction
from django.db.models import F
from django.utils import timezone

from perus.audit.services import record
from perus.catalog.services import resolve_prices
from perus.core.errors import DomainError, invalid
from perus.core.models import Sequence
from perus.integrations.events import emit
from perus.sales import services as sales

from .models import KitchenTicket, Order, OrderItem, Table


def _open(order):
    row = Order.objects.select_for_update().get(pk=order.pk)
    if row.status != "open":
        raise DomainError("order_closed", f"This order is already {row.status}.")
    return row


def _seat(order, table):
    table = Table.objects.select_for_update().select_related("area").get(pk=table.pk)
    if table.area.shop_id != order.shop_id:
        raise invalid("wrong_shop", "That table is in another shop.")
    if Order.objects.filter(table=table, status="open").exclude(pk=order.pk).exists():
        raise DomainError("table_occupied", f"Table {table.label} already has an open order.")
    if table.status == "cleaning":
        raise DomainError("table_not_ready", f"Table {table.label} is being cleaned.")
    table.status, table.reserved_for, table.reserved_at, table.reserved_guests = "occupied", "", None, None
    table.save()
    return table


def _vacate(order, *, clean=True):
    if order.table_id:
        needs_cleaning = clean and order.business.cleaning_status_enabled
        Table.objects.filter(pk=order.table_id).update(status="cleaning" if needs_cleaning else "available")


@transaction.atomic
def create_order(access, *, shop, type, table=None, items=(), client_id=None, **data):
    access.require_shop(shop)
    existing = client_id and Order.objects.filter(business=access.business, client_id=client_id).first()
    if existing:
        return existing
    if (type == "dine_in") != bool(table):
        raise invalid("table_mismatch", "Dine-in orders need a table; other orders cannot have one.")
    if type == "delivery":
        if not access.business.delivery_enabled:
            raise invalid("delivery_disabled", "Delivery is not enabled for this business.")
        if not data.get("delivery_address"):
            raise invalid("address_required", "Delivery orders need an address.")
        data["delivery_status"] = "pending"
    order = Order(
        business=access.business, shop=shop, type=type, client_id=client_id, waiter=access.membership,
        number=Sequence.next(access.business, f"order:{shop.pk}"), **data,
    )  # fmt: skip
    if table:
        order.table = _seat(order, table)
    order.save()
    if items:
        add_items(access, order, items)
    record(access, "order.created", order, {"number": order.number, "type": type})
    return order


@transaction.atomic
def add_items(access, order, items):
    order = _open(order)
    for item in items:
        sales._check_line(item)
    prices = resolve_prices(
        access.business, order.shop, [(i["variant"], i["qty"]) for i in items],
        order.customer.price_list if order.customer else None,
    )  # fmt: skip
    for item in items:
        row = OrderItem.objects.create(
            business=access.business, order=order, variant=item["variant"], qty=item["qty"],
            price=prices[item["variant"].pk], note=item.get("note", ""), course=item.get("course", ""),
        )  # fmt: skip
        row.modifiers.set(item.get("modifiers", []))
    return order


@transaction.atomic
def remove_item(access, order, item, reason="", approvals=()):
    """Drafts can simply be dropped. Food already sent to the kitchen needs authority to cancel."""
    order = _open(order)
    item = OrderItem.objects.select_for_update().get(pk=item.pk, order=order)
    if item.qty_paid:
        raise DomainError("already_paid", "This item was already paid for. Refund it instead.")
    if item.status == "draft":
        item.delete()
        return
    if item.status == "cancelled":
        return
    if not reason:
        raise invalid("reason_required", "Say why the item is being cancelled.")
    if not access.has("pos.void"):
        sales.Authority(access, approvals=list(approvals)).need("void", item.price * item.qty, order.pk)
    item.status = "cancelled"
    item.save()
    if item.ticket and not item.ticket.items.exclude(status="cancelled").exists():
        item.ticket.status = "cancelled"
        item.ticket.save()
    record(access, "order.item_cancelled", order, {"item": item.variant.product.name, "reason": reason})


@transaction.atomic
def send_to_kitchen(access, order):
    """Create one ticket per preparation station for everything not yet sent."""
    order = _open(order)
    stations = defaultdict(list)
    for item in order.items.filter(status="draft").select_related("variant__product"):
        stations[item.variant.product.prep_station].append(item)
    tickets = []
    for station, items in stations.items():
        ticket = KitchenTicket.objects.create(
            business=order.business, order=order, shop=order.shop, station=station,
            number=Sequence.next(order.business, f"ticket:{order.shop_id}"),
        )  # fmt: skip
        for item in items:
            item.ticket, item.status = ticket, "new"
            item.save()
        tickets.append(ticket)
        emit(order.business, "kitchen.ticket_created", {"id": str(ticket.pk), "station": station, "order": order.number})
    return tickets


FLOW = {"new": 0, "preparing": 1, "ready": 2, "completed": 3}


@transaction.atomic
def set_ticket_status(access, ticket, status):
    ticket = KitchenTicket.objects.select_for_update().get(pk=ticket.pk)
    if ticket.status == "cancelled" or FLOW[status] < FLOW[ticket.status] - 1:
        raise DomainError("invalid_status", f"A {ticket.status} ticket cannot become {status}.")
    now = timezone.now()
    if status == "preparing":
        ticket.started_at = ticket.started_at or now
        ticket.ready_at = None  # recalled from ready
    elif status == "ready":
        ticket.ready_at, ticket.completed_at = now, None
    elif status == "completed":
        ticket.completed_at = now
    ticket.status = status
    ticket.save()
    ticket.items.exclude(status="cancelled").update(status=status)
    emit(ticket.business, "kitchen.ticket_updated", {"id": str(ticket.pk), "status": status})
    return ticket


@transaction.atomic
def move_to_table(access, order, table):
    order = _open(order)
    if order.table_id == table.pk:
        return order
    new = _seat(order, table)
    _vacate(order)
    order.table, order.type = new, "dine_in"
    order.save()
    record(access, "order.moved", order, {"table": new.label})
    return order


@transaction.atomic
def cancel_order(access, order, reason, approvals=()):
    order = _open(order)
    if order.items.filter(qty_paid__gt=0).exists():
        raise DomainError("already_paid", "Part of this order was already paid. Refund it instead.")
    sent = list(order.items.exclude(status__in=["draft", "cancelled"]))
    if sent and not access.has("pos.void"):
        value = sum(i.price * i.qty for i in sent)
        sales.Authority(access, approvals=list(approvals)).need("void", value, order.pk)
    order.items.update(status="cancelled")
    order.tickets.exclude(status="completed").update(status="cancelled")
    order.status, order.cancel_reason = "cancelled", reason
    order.save()
    _vacate(order, clean=bool(sent))
    record(access, "order.cancelled", order, {"reason": reason})
    return order


def outstanding(order):
    return order.items.exclude(status="cancelled").filter(qty_paid__lt=F("qty"))


@transaction.atomic
def pay_order(access, order, *, items=None, client_id, **settlement):
    """Pay for the whole order, or split the bill by naming items and quantities."""
    from perus.sales.models import Transaction

    order = Order.objects.select_for_update().get(pk=order.pk)
    if Transaction.objects.filter(business=access.business, client_id=client_id).exists():
        # A repeat of a payment already taken: answer with that receipt, whatever is still unpaid.
        request_hash = settlement.get("request_hash", "")
        return *sales.checkout(access, client_id=client_id, request_hash=request_hash), order
    order = _open(order)
    due = {
        i.pk: i
        for i in outstanding(order)
        .select_for_update()
        .select_related("variant__product")
        .prefetch_related("modifiers__variant__product", "modifiers__group")
    }
    wanted = {pk: i.qty - i.qty_paid for pk, i in due.items()} if items is None else {}
    for row in items or ():
        item = due.get(row["item"])
        if item is None or row["qty"] > item.qty - item.qty_paid:
            raise invalid("nothing_due", "That item is not on this order or is already paid.")
        wanted[item.pk] = row["qty"]
    if not wanted:
        raise invalid("nothing_due", "There is nothing left to pay on this order.")
    lines = [
        {
            "variant": due[pk].variant,
            "qty": q,
            "modifiers": list(due[pk].modifiers.all()),
            "locked_price": due[pk].price,
            "note": due[pk].note,
        }
        for pk, q in wanted.items()
    ]
    txn, created = sales.checkout(
        access, client_id=client_id, shop=order.shop, lines=lines, order=order, order_type=order.type,
        customer=settlement.pop("customer", None) or order.customer, **settlement,
    )  # fmt: skip
    if created:
        for pk, q in wanted.items():
            due[pk].qty_paid += q
            due[pk].save()
        if not outstanding(order).exists():
            order.status = "paid"
            order.save()
            order.tickets.filter(status="ready").update(status="completed", completed_at=timezone.now())
            _vacate(order)
    return txn, created, order


@transaction.atomic
def set_delivery_status(access, order, status, courier=None):
    order = Order.objects.select_for_update().get(pk=order.pk)
    if order.type != "delivery" or order.status == "cancelled":
        raise invalid("not_a_delivery", "This order is not an active delivery.")
    order.delivery_status = status
    if courier is not None:
        order.courier = courier
    order.save()
    record(access, "order.delivery", order, {"status": status})
    emit(order.business, "order.delivery_updated", {"id": str(order.pk), "status": status})
    return order
