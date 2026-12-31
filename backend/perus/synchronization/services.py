"""Offline-first exchange with tills.

Push: operations are applied in order, each in its own transaction, at most once. A sale that already
happened is recorded even if it broke a rule; the breach is flagged for review. An operation that
cannot be recorded at all is stored as rejected, and does not block the ones after it.

Pull: everything a till needs to sell without a connection, or only what changed since a cursor.
"""

from datetime import timedelta
from decimal import Decimal
from types import SimpleNamespace

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, transaction
from django.utils import timezone
from rest_framework import serializers
from rest_framework.exceptions import APIException, ValidationError

from perus.accounts.models import Membership
from perus.audit.services import record
from perus.businesses.api import BusinessSerializer, ShopSerializer
from perus.businesses.models import LocalGateway
from perus.catalog import api as catalog
from perus.catalog.models import Component, Promotion
from perus.core.access import Access
from perus.core.api import tenant_pk
from perus.core.errors import DomainError, invalid
from perus.customers.api import CustomerSerializer, CustomerViewSet
from perus.customers.models import Customer
from perus.fiscalisation.services import till_view
from perus.inventory import services as stock
from perus.inventory.api import AdjustmentSerializer, StockLevelSerializer
from perus.inventory.models import StockLevel
from perus.payments.models import ProviderAccount
from perus.payments.providers import PROVIDERS
from perus.restaurants.api import FloorAreaSerializer
from perus.restaurants.models import FloorArea
from perus.sales import api as sales_api
from perus.sales import services as sales
from perus.sales.models import Shift, Transaction, TransactionLine

from .models import SyncOperation

OVERLAP = timedelta(seconds=10)


def _validated(serializer_class, payload, access):
    s = serializer_class(data=payload, context={"request": SimpleNamespace(access=access)})
    s.is_valid(raise_exception=True)
    return dict(s.validated_data)


class CloseShiftOperation(sales_api.CloseShiftInput):
    shift_client_id = serializers.UUIDField()


class TillFields(serializers.Serializer):
    """What only a till that worked on its own can say."""

    till_number = serializers.CharField(max_length=40, required=False)
    approver = tenant_pk(Membership, required=False, allow_null=True)


class TillLine(sales_api.SaleLineInput):
    promotion = tenant_pk(Promotion, required=False, allow_null=True)
    promotion_discount = serializers.DecimalField(14, 2, min_value=0, default=0)


class TillReturn(serializers.Serializer):
    """Line of an earlier sale, named the way a till knows it."""

    original_client_id = serializers.UUIDField()
    position = serializers.IntegerField(min_value=1)
    qty = serializers.DecimalField(14, 3, min_value=Decimal("0.001"))
    restock = serializers.BooleanField(default=True)

    def validate(self, data):
        business = self.context["request"].access.business
        line = TransactionLine.objects.filter(
            business=business, transaction__client_id=data.pop("original_client_id"), position=data.pop("position")
        ).first()
        if not line:
            raise invalid("unknown_sale", "The sale these goods came from has not been uploaded.")
        return {**data, "line": line}


class SaleOperation(TillFields, sales_api.CheckoutInput):
    lines = TillLine(many=True, required=False)
    returns = TillReturn(many=True, required=False)
    order_type = serializers.CharField(max_length=12, required=False, allow_blank=True)


class VoidOperation(TillFields, sales_api.VoidInput):
    original_client_id = serializers.UUIDField()


class CashOperation(sales_api.CashInput):
    approver = tenant_pk(Membership, required=False, allow_null=True)


class CustomerOperation(serializers.Serializer):
    id = serializers.UUIDField()
    name = serializers.CharField(max_length=160)
    phone = serializers.CharField(max_length=32, required=False, allow_blank=True)
    email = serializers.EmailField(required=False, allow_blank=True)
    notes = serializers.CharField(max_length=1000, required=False, allow_blank=True)


def _sale(access, payload, at):
    data = _validated(SaleOperation, {**payload, "shop": str(access.device.shop_id)}, access)
    return sales.checkout(access, request_hash=sales.fingerprint(payload), occurred_at=at, offline=True, **data)[0]


def _void(access, payload, at):
    data = _validated(VoidOperation, payload, access)
    original = Transaction.objects.filter(
        business=access.business, shop=access.device.shop, client_id=data.pop("original_client_id")
    ).first()
    if not original:
        raise invalid("unknown_sale", "The sale being voided has not been uploaded.")
    return sales.void(
        access, original, occurred_at=at, offline=True, request_hash=sales.fingerprint(payload), **data
    )[0]


def _open_shift(access, payload, at):
    return sales.open_shift(access, opened_at=at, **_validated(sales_api.OpenShiftInput, payload, access))


def _close_shift(access, payload, at):
    data = _validated(CloseShiftOperation, payload, access)
    shift = Shift.objects.filter(device=access.device, client_id=data.pop("shift_client_id")).first()
    if not shift:
        raise invalid("unknown_shift", "The shift being closed has not been uploaded.")
    return sales.close_shift(access, shift, closed_at=at, **data)


def _cash(access, payload, at):
    return sales.move_cash(access, at=at, offline=True, **_validated(CashOperation, payload, access))


def _customer(access, payload, at):
    data = _validated(CustomerOperation, payload, access)
    found = Customer.objects.filter(business=access.business, pk=data["id"]).first()
    if found:
        return found
    customer = Customer.objects.create(business=access.business, **data)
    record(access, "customer.created", customer)
    return customer


def _adjust(access, payload, at):
    access.require("cloud.manage_inventory")
    return stock.adjust(access, occurred_at=at, **_validated(AdjustmentSerializer, payload, access))[0]


HANDLERS = {
    "sale": _sale,
    "void": _void,
    "shift.open": _open_shift,
    "shift.close": _close_shift,
    "cash.move": _cash,
    "stock.adjust": _adjust,
    "customer.create": _customer,
}


def push(device, operations):
    results = [_apply(device, op) for op in operations]
    device.last_sync_at = timezone.now()
    device.save(update_fields=["last_sync_at", "updated_at"])
    return results


def _apply(device, op):
    row = SyncOperation.objects.filter(business=device.business, operation_id=op["id"]).first()
    if row and row.status != "rejected":
        return row
    # Permissions are those the employee has now. Someone suspended since the sale still made it.
    member = Membership.objects.filter(business=device.business, pk=op["employee_id"]).first()
    row = row or SyncOperation(business=device.business, device=device, operation_id=op["id"])
    row.type, row.payload, row.occurred_at, row.membership = op["type"], op["payload"], op["occurred_at"], member
    try:
        if member is None:
            raise invalid("unknown_employee", "The employee does not belong to this business.")
        access = Access(
            business=device.business, membership=member, device=device, permissions=frozenset(member.permissions),
            shop_ids=frozenset([device.shop_id]),
        )  # fmt: skip
        with transaction.atomic():
            result = HANDLERS[op["type"]](access, op["payload"], op["occurred_at"])
            row.status, row.result_id, row.error = "accepted", result.pk, None
            row.save()
    except (APIException, DjangoValidationError, IntegrityError) as exc:
        row.status, row.result_id, row.error = "rejected", None, _describe(exc)
        row.save()
    return row


def _describe(exc):
    if isinstance(exc, DomainError):
        return {"code": exc.code, "message": exc.message, "details": exc.details}
    if isinstance(exc, ValidationError):
        return {"code": "validation_error", "message": "The operation is not valid.", "details": exc.detail}
    if isinstance(exc, IntegrityError):
        return {"code": "integrity_conflict", "message": "It conflicts with an existing record.", "details": {}}
    return {"code": getattr(exc, "default_code", "invalid"), "message": str(exc), "details": {}}


# ---------------------------------------------------------------- pull


def _lan(device):
    """How the tills of this branch find and trust each other."""
    gateway = LocalGateway.objects.filter(location=device.shop.location).first()
    if not gateway or not gateway.device_id:
        return None
    return {
        "key": device.shop.location.current_lan_key(), "name": gateway.name, "host_device": str(gateway.device_id),
        "is_host": gateway.device_id == device.pk, "ip": gateway.ip,
    }  # fmt: skip


def pull(device, since=None):
    now = timezone.now()
    access = Access(business=device.business, device=device, shop_ids=frozenset([device.shop_id]))
    context = {"request": SimpleNamespace(access=access, build_absolute_uri=lambda url=None: url)}
    own = {"business": device.business}

    def section(queryset, serializer, *, with_ids=True):
        changed = queryset.filter(updated_at__gte=since) if since else queryset
        body = {"changed": serializer(changed, many=True, context=context).data}
        if with_ids:  # these can be deleted, so a till drops anything not listed
            body["ids"] = [str(pk) for pk in queryset.order_by().values_list("pk", flat=True)]
        return body

    def models(view):
        return view.queryset.all().filter(**own)

    employees = [
        m
        for m in Membership.objects.filter(status="active", **own).exclude(pin_hash="")
        if m.can_use_device(device)
    ]
    data = {
        "cursor": (now - OVERLAP).isoformat(),  # overlap covers transactions still committing
        "full": since is None,
        "business": BusinessSerializer(device.business).data,
        "shop": ShopSerializer(device.shop, context=context).data,
        # PIN hashes are needed to sign in offline. Only staff of this till are included, and the till
        # must keep them in encrypted storage: a short PIN can be guessed from its hash.
        "employees": [
            {
                "id": str(m.pk),
                "name": m.name,
                "role": m.role,
                "permissions": m.permissions,
                "pin_hash": m.pin_hash,
                "credentials_updated_at": m.credentials_updated_at.isoformat(),
            }
            for m in employees
        ],
        "categories": section(models(catalog.CategoryViewSet), catalog.CategorySerializer),
        "tax_classes": section(models(catalog.TaxClassViewSet), catalog.TaxClassSerializer),
        "modifier_groups": section(models(catalog.ModifierGroupViewSet), catalog.ModifierGroupSerializer),
        "price_rules": section(models(catalog.PriceRuleViewSet), catalog.PriceRuleSerializer),
        "promotions": section(models(catalog.PromotionViewSet), catalog.PromotionSerializer),
        "customers": section(models(CustomerViewSet), CustomerSerializer, with_ids=False),
        "stock_levels": section(
            StockLevel.objects.filter(stock_location__shop=device.shop, **own).select_related("variant__product"),
            StockLevelSerializer, with_ids=False,
        ),
        "brands": section(models(catalog.BrandViewSet), catalog.BrandSerializer),
        "components": [
            {"parent": str(p), "component": str(c), "qty": str(q)}
            for p, c, q in Component.objects.filter(**own).values_list("parent", "component", "qty")
        ],
        "location": {"id": str(device.shop.location_id), "name": device.shop.location.name, "city": device.shop.location.city},
        "lan": _lan(device),
        "device": {"id": str(device.pk), "name": device.name, "kind": device.kind},
        "floor": FloorAreaSerializer(
            FloorArea.objects.filter(shop=device.shop, **own).prefetch_related("tables"), many=True, context=context
        ).data,
        "fiscal": till_view(device),
        "providers": [
            {"method": m, "provider": a.provider}
            for a in ProviderAccount.objects.filter(currency="USD", is_active=True, **own)
            for m in PROVIDERS[a.provider].methods
        ],
    }  # fmt: skip
    products = models(catalog.ProductViewSet)
    if since:
        products = products.filter(updated_at__gte=since) | products.filter(variants__updated_at__gte=since)
    data["products"] = {
        "changed": catalog.ProductSerializer(products.distinct(), many=True, context=context).data
    }
    device.last_sync_at = now
    device.save(update_fields=["last_sync_at", "updated_at"])
    return data
