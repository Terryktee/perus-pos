from decimal import Decimal

from django.db.models import Sum
from drf_spectacular.utils import extend_schema
from rest_framework import serializers
from rest_framework.decorators import action
from rest_framework.response import Response

from perus.accounts.services import check_pin
from perus.businesses.models import PAYMENT_METHODS, Shop
from perus.catalog.models import ModifierOption, ProductVariant
from perus.core.api import TenantAPIView, TenantReadViewSet, TenantViewSet, tenant_pk
from perus.core.errors import DomainError
from perus.customers.models import Customer
from perus.inventory.api import QTY
from perus.payments.models import PaymentIntent

from . import services
from .models import (
    Approval,
    Cart,
    CashMovement,
    Currency,
    Shift,
    Tender,
    TenderReconciliation,
    Transaction,
    TransactionLine,
)

SELL = "pos.sell"
MONEY = {"max_digits": 14, "decimal_places": 2}
SEE_SALES = ("pos.sell", "cloud.view_reports")


# ---------------------------------------------------------------- input


class DiscountSerializer(serializers.Serializer):
    type = serializers.ChoiceField(choices=["percent", "amount"])
    value = serializers.DecimalField(**MONEY, min_value=0)
    reason = serializers.CharField(max_length=160, required=False)

    def validate(self, data):
        if data["type"] == "percent" and data["value"] > 100:
            raise serializers.ValidationError({"value": "A percentage cannot exceed 100."})
        return data


class SaleLineInput(serializers.Serializer):
    variant = tenant_pk(ProductVariant)
    qty = serializers.DecimalField(**QTY, min_value=Decimal("0.001"))
    modifiers = tenant_pk(ModifierOption, many=True, required=False)
    discount = DiscountSerializer(required=False, allow_null=True)
    price_override = serializers.DecimalField(**MONEY, min_value=0, required=False, allow_null=True)
    serials = serializers.ListField(child=serializers.CharField(max_length=80), required=False)
    note = serializers.CharField(max_length=240, required=False, allow_blank=True)


class TenderInput(serializers.Serializer):
    method = serializers.ChoiceField(choices=PAYMENT_METHODS)
    amount = serializers.DecimalField(**MONEY, help_text="In the method's currency; negative for refunds")
    reference = serializers.CharField(max_length=80, required=False, allow_blank=True)
    intent = tenant_pk(PaymentIntent, required=False, allow_null=True)


class SettlementInput(serializers.Serializer):
    """Fields shared by every request that takes or returns money."""

    client_id = serializers.UUIDField(help_text="Generate once per sale and reuse it when retrying")
    tenders = TenderInput(many=True, required=False)
    change_method = serializers.ChoiceField(choices=["cash_usd", "cash_zig"], required=False)
    approvals = tenant_pk(Approval, many=True, required=False)
    note = serializers.CharField(max_length=240, required=False, allow_blank=True)


class ReturnLineInput(serializers.Serializer):
    line = tenant_pk(TransactionLine)
    qty = serializers.DecimalField(**QTY, min_value=Decimal("0.001"))
    restock = serializers.BooleanField(default=True, help_text="False when the goods cannot be resold")
    serials = serializers.ListField(child=serializers.CharField(max_length=80), required=False)


class CheckoutInput(SettlementInput):
    shop = tenant_pk(Shop)
    lines = SaleLineInput(many=True, required=False)
    returns = ReturnLineInput(many=True, required=False)
    customer = tenant_pk(Customer, required=False, allow_null=True)
    cart_discount = DiscountSerializer(required=False, allow_null=True)
    cart = tenant_pk(Cart, required=False, allow_null=True, shop_path="shop")
    expected_total = serializers.DecimalField(
        **MONEY, required=False, help_text="Refuse the sale if the server's total differs"
    )
    reason = serializers.CharField(max_length=240, required=False)

    def validate(self, data):
        cart = data.get("cart")
        if cart and not data.get("lines"):
            nested = SaleLineInput(data=cart.lines, many=True, context=self.context)
            nested.is_valid(raise_exception=True)
            data["lines"] = nested.validated_data
            if cart.cart_discount and not data.get("cart_discount"):
                discount = DiscountSerializer(data=cart.cart_discount)
                discount.is_valid(raise_exception=True)
                data["cart_discount"] = discount.validated_data
        return data


class PreviewInput(serializers.Serializer):
    shop = tenant_pk(Shop)
    lines = SaleLineInput(many=True, allow_empty=False)
    customer = tenant_pk(Customer, required=False, allow_null=True)
    cart_discount = DiscountSerializer(required=False, allow_null=True)


class VoidInput(serializers.Serializer):
    client_id = serializers.UUIDField()
    reason = serializers.CharField(max_length=240)
    approvals = tenant_pk(Approval, many=True, required=False)


# ---------------------------------------------------------------- output


class LineSerializer(serializers.ModelSerializer):
    class Meta:
        model = TransactionLine
        exclude = ["business", "transaction", "created_at", "updated_at", "cost"]


class TenderSerializer(serializers.ModelSerializer):
    reconciled = serializers.SerializerMethodField()

    class Meta:
        model = Tender
        fields = [
            "id", "method", "currency", "amount", "currency_amount", "is_change", "reference", "intent",
            "verification", "reconciled",
        ]  # fmt: skip

    def get_reconciled(self, obj) -> bool | None:
        row = getattr(obj, "reconciliation", None)
        return row.matched if row else None


class TransactionSummarySerializer(serializers.ModelSerializer):
    status = serializers.SerializerMethodField()
    shop_name = serializers.CharField(source="shop.name", read_only=True)
    cashier_name = serializers.CharField(source="cashier.name", read_only=True, default=None)
    customer_name = serializers.CharField(source="customer.name", read_only=True, default=None)

    class Meta:
        model = Transaction
        fields = [
            "id", "number", "kind", "status", "shop", "device", "cashier", "shift", "customer", "original",
            "order", "order_type", "client_id", "till_number", "occurred_at", "created_at", "was_offline", "subtotal",
            "discount_total", "tax_total", "total", "reason", "note", "review_flags", "shop_name", "cashier_name",
            "customer_name",
        ]  # fmt: skip

    def get_status(self, obj) -> str:
        """Derived from linked corrections, because the record itself never changes."""
        corrections = list(obj.corrections.all())
        if any(c.kind == "void" for c in corrections):
            return "voided"
        if not corrections:
            return "completed"
        sold = obj.lines.filter(qty__gt=0).aggregate(v=Sum("qty"))["v"] or 0
        returned = (
            TransactionLine.objects.filter(original_line__transaction=obj).aggregate(v=Sum("qty"))["v"] or 0
        )
        return "refunded" if -returned >= sold else "partially_refunded"


class TransactionSerializer(TransactionSummarySerializer):
    lines = LineSerializer(many=True)
    tenders = TenderSerializer(many=True)

    class Meta(TransactionSummarySerializer.Meta):
        fields = [
            *TransactionSummarySerializer.Meta.fields, "prices_include_tax", "zig_rate", "approval", "lines", "tenders",
        ]  # fmt: skip


def raw_hash(request):
    return services.fingerprint(request.data)


class TransactionViewSet(TenantReadViewSet):
    """Sales history, checkout and voids. Records can only be corrected by new, linked records."""

    queryset = Transaction.objects.select_related("shop", "cashier", "customer").prefetch_related("corrections")
    shop_path = "shop"
    serializer_class = TransactionSummarySerializer
    required_permissions = {
        "list": SEE_SALES,
        "retrieve": SEE_SALES,
        "receipt": SEE_SALES,
        "create": SELL,
        "preview": SELL,
        "void": SELL,  # the service asks for pos.void or an approval
    }
    filterset_fields = {
        "shop": ["exact"],
        "shop__location": ["exact"],
        "kind": ["exact"],
        "cashier": ["exact"],
        "customer": ["exact"],
        "device": ["exact"],
        "shift": ["exact"],
        "original": ["exact"],
        "was_offline": ["exact"],
        "occurred_at": ["gte", "lt"],
        "total": ["gte", "lte"],
    }
    search_fields = ["number", "customer__name", "customer__phone", "tenders__reference"]
    ordering_fields = ["occurred_at", "total"]

    def get_serializer_class(self):
        return TransactionSummarySerializer if self.action == "list" else TransactionSerializer

    def get_queryset(self):
        qs = super().get_queryset()
        if self.action != "list" and not getattr(self, "swagger_fake_view", False):
            qs = qs.prefetch_related("lines", "tenders__reconciliation")
        return qs

    @extend_schema(request=CheckoutInput, responses={201: TransactionSerializer})
    def create(self, request):
        """Record a sale, refund or exchange. Retrying with the same client_id returns the original."""
        s = CheckoutInput(data=request.data, context=self.get_serializer_context())
        s.is_valid(raise_exception=True)
        txn, created = services.checkout(self.access, request_hash=raw_hash(request), **s.validated_data)
        return Response(TransactionSerializer(txn).data, status=201 if created else 200)

    @extend_schema(request=PreviewInput, responses={200: dict})
    @action(detail=False, methods=["post"])
    def preview(self, request):
        """Price a cart with promotions, discounts and tax, without recording anything."""
        s = PreviewInput(data=request.data, context=self.get_serializer_context())
        s.is_valid(raise_exception=True)
        return Response(priced_response(services.preview(self.access, **s.validated_data)))

    @extend_schema(request=VoidInput, responses={201: TransactionSerializer})
    @action(detail=True, methods=["post"])
    def void(self, request, pk=None):
        s = VoidInput(data=request.data, context=self.get_serializer_context())
        s.is_valid(raise_exception=True)
        txn, created = services.void(
            self.access, self.get_object(), request_hash=raw_hash(request), **s.validated_data
        )
        return Response(TransactionSerializer(txn).data, status=201 if created else 200)

    @extend_schema(responses={200: dict})
    @action(detail=True)
    def receipt(self, request, pk=None):
        txn = self.get_object()
        return Response({"number": txn.number, "text": services.receipt_text(txn)})


def priced_response(priced):
    t = priced.totals
    return {
        "subtotal": str(t.subtotal),
        "discount_total": str(t.discount_total),
        "tax_total": str(t.tax_total),
        "total": str(t.total),
        "lines": [
            {
                "variant": str(i["variant"].pk),
                "qty": str(ln.qty),
                "list_price": str(listed),
                "unit_price": str(ln.unit_price),
                "promotion": p.name if p else None,
                "discount": str(ln.promotion_discount + ln.line_discount + ln.cart_discount),
                "tax": str(ln.tax),
                "total": str(ln.total),
            }
            for i, ln, listed, p in zip(
                priced.items, priced.lines, priced.list_prices, priced.promotions, strict=True
            )
        ],
    }


# ---------------------------------------------------------------- carts and quotations


class CartSerializer(serializers.ModelSerializer):
    class Meta:
        model = Cart
        fields = [
            "id", "kind", "status", "number", "label", "shop", "device", "cashier", "customer", "lines",
            "cart_discount", "totals", "valid_until", "transaction", "created_at", "updated_at",
        ]  # fmt: skip


class CartInput(PreviewInput):
    kind = serializers.ChoiceField(choices=Cart.Kind.choices, default="cart")
    status = serializers.ChoiceField(choices=["open", "suspended"], default="open")
    label = serializers.CharField(max_length=120, required=False, allow_blank=True)
    valid_until = serializers.DateTimeField(required=False)
    reserve_stock = serializers.BooleanField(default=False)


class CartViewSet(TenantViewSet):
    """Open carts, suspended sales and quotations. Complete one by naming it at checkout."""

    queryset = Cart.objects.all()
    shop_path = "shop"
    serializer_class = CartSerializer
    required_permissions = {"*": SELL}
    http_method_names = ["get", "post", "put", "delete", "head", "options"]
    filterset_fields = ["kind", "status", "shop", "customer", "cashier"]
    search_fields = ["number", "label", "customer__name"]

    def _save(self, request, cart=None):
        s = CartInput(data=request.data, context=self.get_serializer_context())
        s.is_valid(raise_exception=True)
        data = dict(s.validated_data)
        return services.save_cart(
            self.access, cart=cart, raw_lines=request.data["lines"], raw_discount=request.data.get("cart_discount"), **data
        )

    @extend_schema(request=CartInput, responses={201: CartSerializer})
    def create(self, request, *args, **kwargs):
        return Response(CartSerializer(self._save(request)).data, status=201)

    @extend_schema(request=CartInput, responses=CartSerializer)
    def update(self, request, *args, **kwargs):
        return Response(CartSerializer(self._save(request, self.get_object())).data)

    def perform_destroy(self, instance):
        services.cancel_cart(self.access, instance)


# ---------------------------------------------------------------- shifts


class CashMovementSerializer(serializers.ModelSerializer):
    class Meta:
        model = CashMovement
        fields = ["id", "type", "currency", "amount", "reason", "transaction", "membership", "occurred_at"]


class ShiftSerializer(serializers.ModelSerializer):
    expected = serializers.SerializerMethodField()
    shop_name = serializers.CharField(source="shop.name", read_only=True)
    cashier_name = serializers.CharField(source="cashier.name", read_only=True, default=None)
    device_name = serializers.CharField(source="device.name", read_only=True)

    class Meta:
        model = Shift
        fields = [
            "id", "shop", "device", "cashier", "till_name", "status", "opened_at", "closed_at", "closed_by",
            "expected", "reconciliation", "denominations", "closing_note", "shop_name", "cashier_name", "device_name",
        ]  # fmt: skip

    def get_expected(self, obj) -> dict | None:
        """Hidden from cashiers while the shift is open, so that counts are blind."""
        access = self.context["request"].access
        if obj.status == "open" and not (access.has("pos.approve") or access.has("cloud.view_reports")):
            return None
        return {k: str(v) for k, v in services.expected_cash(obj).items()}


class CashAmounts(serializers.Serializer):
    USD = serializers.DecimalField(**MONEY, min_value=0, required=False)
    ZiG = serializers.DecimalField(**MONEY, min_value=0, required=False)


class OpenShiftInput(serializers.Serializer):
    client_id = serializers.UUIDField(required=False)
    till_name = serializers.CharField(max_length=80, required=False, allow_blank=True)
    floats = CashAmounts()


class CloseShiftInput(serializers.Serializer):
    counted = CashAmounts()
    denominations = serializers.DictField(child=serializers.IntegerField(min_value=0), required=False)
    note = serializers.CharField(max_length=300, required=False, allow_blank=True)


class CashInput(serializers.Serializer):
    client_id = serializers.UUIDField(required=False)
    type = serializers.ChoiceField(choices=["pay_in", "pay_out"])
    currency = serializers.ChoiceField(choices=Currency.choices, default="USD")
    amount = serializers.DecimalField(**MONEY, min_value=Decimal("0.01"))
    reason = serializers.CharField(max_length=240)
    approvals = tenant_pk(Approval, many=True, required=False)


class ShiftViewSet(TenantReadViewSet):
    queryset = Shift.objects.select_related("shop", "cashier", "device")
    shop_path = "shop"
    serializer_class = ShiftSerializer
    required_permissions = {
        "list": ("pos.open_till", "cloud.view_reports"),
        "retrieve": ("pos.open_till", "cloud.view_reports"),
        "movements": ("pos.approve", "cloud.view_reports"),
        "*": "pos.open_till",
    }
    filterset_fields = {"shop": ["exact"], "device": ["exact"], "cashier": ["exact"], "status": ["exact"], "opened_at": ["gte", "lt"]}

    @extend_schema(request=OpenShiftInput, responses={201: ShiftSerializer})
    def create(self, request):
        s = OpenShiftInput(data=request.data)
        s.is_valid(raise_exception=True)
        return Response(self.get_serializer(services.open_shift(self.access, **s.validated_data)).data, status=201)

    @extend_schema(request=CloseShiftInput, responses=ShiftSerializer)
    @action(detail=True, methods=["post"])
    def close(self, request, pk=None):
        s = CloseShiftInput(data=request.data)
        s.is_valid(raise_exception=True)
        shift = services.close_shift(self.access, self.get_object(), **s.validated_data)
        return Response(self.get_serializer(shift).data)

    @extend_schema(responses=CashMovementSerializer(many=True))
    @action(detail=True)
    def movements(self, request, pk=None):
        page = self.paginate_queryset(self.get_object().movements.all())
        return self.get_paginated_response(CashMovementSerializer(page, many=True).data)

    @extend_schema(request=CashInput, responses={201: CashMovementSerializer})
    @action(detail=False, methods=["post"])
    def cash(self, request):
        """Pay cash in to, or out of, this till's open shift."""
        s = CashInput(data=request.data, context=self.get_serializer_context())
        s.is_valid(raise_exception=True)
        return Response(CashMovementSerializer(services.move_cash(self.access, **s.validated_data)).data, status=201)


# ---------------------------------------------------------------- approvals


class ApprovalSerializer(serializers.ModelSerializer):
    shop = tenant_pk(Shop)

    class Meta:
        model = Approval
        fields = [
            "id", "shop", "action", "amount", "target_id", "reason", "status", "requested_by", "decided_by",
            "decided_at", "expires_at", "created_at",
        ]  # fmt: skip
        read_only_fields = ["status", "requested_by", "decided_by", "decided_at", "expires_at"]


class DecisionInput(serializers.Serializer):
    approve = serializers.BooleanField()
    employee_id = serializers.UUIDField(required=False, help_text="Supervisor approving at the till")
    pin = serializers.RegexField(r"^\d{4,8}$", required=False)


class ApprovalViewSet(TenantReadViewSet):
    queryset = Approval.objects.all()
    shop_path = "shop"
    serializer_class = ApprovalSerializer
    required_permissions = {"*": ("pos.sell", "pos.approve")}
    filterset_fields = ["status", "action", "shop", "requested_by"]

    @extend_schema(request=ApprovalSerializer, responses={201: ApprovalSerializer})
    def create(self, request):
        s = self.get_serializer(data=request.data)
        s.is_valid(raise_exception=True)
        approval = services.request_approval(self.access, **s.validated_data)
        return Response(self.get_serializer(approval).data, status=201)

    @extend_schema(request=DecisionInput, responses=ApprovalSerializer)
    @action(detail=True, methods=["post"], throttle_scope="auth")
    def decide(self, request, pk=None):
        """Decide as yourself, or let a supervisor enter their PIN on the requesting till."""
        approval = self.get_object()
        s = DecisionInput(data=request.data)
        s.is_valid(raise_exception=True)
        data, approver = s.validated_data, None
        if "employee_id" in data:
            if not self.access.device:
                raise DomainError("device_required", "PIN approval is only available on a till.")
            approver = check_pin(self.access.device, data["employee_id"], data.get("pin", ""))
        approval = services.decide_approval(self.access, approval, data["approve"], approver=approver)
        return Response(self.get_serializer(approval).data)


# ---------------------------------------------------------------- unverified payments


class ReconcileInput(serializers.ModelSerializer):
    tender = tenant_pk(Tender)

    class Meta:
        model = TenderReconciliation
        fields = ["tender", "matched", "note"]


class UnverifiedTenderSerializer(TenderSerializer):
    transaction_number = serializers.CharField(source="transaction.number")
    occurred_at = serializers.DateTimeField(source="transaction.occurred_at")

    class Meta(TenderSerializer.Meta):
        fields = [*TenderSerializer.Meta.fields, "transaction", "transaction_number", "occurred_at"]


class TenderReconciliationView(TenantAPIView):
    """Card-terminal, bank and typed-reference payments nobody has matched to a statement yet."""

    required_permissions = {"get": "cloud.manage_payments", "post": "cloud.manage_payments"}

    @extend_schema(responses=UnverifiedTenderSerializer(many=True))
    def get(self, request):
        rows = Tender.objects.filter(
            self.access.shop_filter("transaction__shop"),
            business=self.business, verification="unverified", reconciliation=None,
        ).select_related("transaction")  # fmt: skip
        return Response(UnverifiedTenderSerializer(rows[:200], many=True).data)

    @extend_schema(request=ReconcileInput, responses={201: UnverifiedTenderSerializer})
    def post(self, request):
        s = ReconcileInput(data=request.data, context={"request": request})
        s.is_valid(raise_exception=True)
        data = dict(s.validated_data)
        row = services.reconcile_tender(self.access, data.pop("tender"), **data)
        return Response(UnverifiedTenderSerializer(row.tender).data, status=201)
