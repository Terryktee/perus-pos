from decimal import Decimal

from django.db.models import DecimalField, Sum, Value
from django.db.models.functions import Coalesce
from drf_spectacular.utils import extend_schema
from rest_framework import serializers
from rest_framework.decorators import action
from rest_framework.response import Response

from perus.businesses.models import PAYMENT_METHODS, Shop
from perus.catalog.models import ProductVariant
from perus.core.api import TenantReadViewSet, TenantSerializer, TenantViewSet, tenant_pk
from perus.inventory.api import QTY, stock_loc

from . import services
from .models import (
    Expense,
    GoodsReceipt,
    PurchaseOrder,
    PurchaseOrderLine,
    Supplier,
    SupplierEntry,
    SupplierProduct,
    SupplierReturn,
)

BUY = "cloud.manage_purchasing"
STOCK = (BUY, "cloud.manage_inventory")


class SupplierSerializer(TenantSerializer):
    balance_owed = serializers.DecimalField(14, 2, read_only=True, default=0)

    class Meta:
        model = Supplier
        fields = [
            "id", "name", "contact_name", "phone", "email", "address", "payment_terms", "tax_number",
            "is_active", "balance_owed", "created_at",
        ]  # fmt: skip


class SupplierEntrySerializer(serializers.ModelSerializer):
    class Meta:
        model = SupplierEntry
        fields = ["id", "type", "amount", "method", "reference", "membership", "created_at"]


class SupplierPaymentSerializer(serializers.Serializer):
    amount = serializers.DecimalField(14, 2, min_value=Decimal("0.01"))
    method = serializers.ChoiceField(choices=PAYMENT_METHODS[:6])
    reference = serializers.CharField(max_length=80, required=False)


class SupplierViewSet(TenantViewSet):
    queryset = Supplier.objects.annotate(
        balance_owed=Coalesce(Sum("entries__amount"), Value(0), output_field=DecimalField(max_digits=14, decimal_places=2))
    )
    serializer_class = SupplierSerializer
    required_permissions = {
        "list": (*STOCK, "cloud.manage_products"),
        "retrieve": (*STOCK, "cloud.manage_products"),
        "*": BUY,
    }
    http_method_names = ["get", "post", "patch", "head", "options"]
    filterset_fields = ["is_active"]
    search_fields = ["name", "contact_name", "phone"]

    @extend_schema(responses=SupplierEntrySerializer(many=True))
    @action(detail=True)
    def statement(self, request, pk=None):
        page = self.paginate_queryset(self.get_object().entries.all())
        return self.get_paginated_response(SupplierEntrySerializer(page, many=True).data)

    @extend_schema(request=SupplierPaymentSerializer, responses={201: SupplierEntrySerializer})
    @action(detail=True, methods=["post"])
    def payments(self, request, pk=None):
        s = SupplierPaymentSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        entry = services.pay_supplier(self.access, self.get_object(), **s.validated_data)
        return Response(SupplierEntrySerializer(entry).data, status=201)


class SupplierProductSerializer(TenantSerializer):
    variant_name = serializers.CharField(source="variant.full_name", read_only=True)

    class Meta:
        model = SupplierProduct
        fields = ["id", "supplier", "variant", "variant_name", "supplier_sku", "unit_cost"]


class SupplierProductViewSet(TenantViewSet):
    queryset = SupplierProduct.objects.select_related("variant__product").order_by("supplier", "supplier_sku")
    serializer_class = SupplierProductSerializer
    required_permissions = {"list": STOCK, "retrieve": STOCK, "*": BUY}
    filterset_fields = ["supplier", "variant"]
    search_fields = ["supplier_sku", "variant__sku"]


class OrderLineSerializer(TenantSerializer):
    variant_name = serializers.CharField(source="variant.full_name", read_only=True)

    class Meta:
        model = PurchaseOrderLine
        fields = ["id", "variant", "variant_name", "qty_ordered", "qty_received", "unit_cost"]
        read_only_fields = ["qty_received"]


class PurchaseOrderSerializer(TenantSerializer):
    lines = OrderLineSerializer(many=True, allow_empty=False)
    stock_location = stock_loc()

    class Meta:
        model = PurchaseOrder
        fields = [
            "id", "number", "supplier", "stock_location", "status", "expected_on", "notes", "lines",
            "created_by", "created_at",
        ]  # fmt: skip
        read_only_fields = ["number", "status", "created_by"]

    def create(self, data):
        return services.create_order(self.context["request"].access, **data)

    def update(self, order, data):
        return services.update_order(self.context["request"].access, order, **data)


class OrderStatusSerializer(serializers.Serializer):
    status = serializers.ChoiceField(choices=["sent", "cancelled"])


class PurchaseOrderViewSet(TenantViewSet):
    queryset = PurchaseOrder.objects.prefetch_related("lines__variant__product")
    shop_path = "stock_location__shop"
    serializer_class = PurchaseOrderSerializer
    required_permissions = {"list": STOCK, "retrieve": STOCK, "*": BUY}
    http_method_names = ["get", "post", "patch", "head", "options"]
    filterset_fields = ["status", "supplier", "stock_location"]
    search_fields = ["number", "supplier__name"]

    def perform_create(self, serializer):
        serializer.save()  # audited by the service

    perform_update = perform_create

    @extend_schema(request=OrderStatusSerializer, responses=PurchaseOrderSerializer)
    @action(detail=True, methods=["post"], url_path="status", url_name="status")
    def set_status(self, request, pk=None):
        s = OrderStatusSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        services.set_status(self.access, self.get_object(), s.validated_data["status"])
        return Response(self.get_serializer(self.get_object()).data)


class ReceiptLineSerializer(serializers.Serializer):
    order_line = serializers.UUIDField(required=False)
    variant = tenant_pk(ProductVariant, required=False)
    qty = serializers.DecimalField(**QTY, min_value=Decimal("0.001"))
    unit_cost = serializers.DecimalField(14, 4, min_value=0, required=False)
    batch_number = serializers.CharField(max_length=60, required=False)
    expires_on = serializers.DateField(required=False)
    serials = serializers.ListField(child=serializers.CharField(max_length=80), required=False)


class GoodsReceiptInputSerializer(serializers.Serializer):
    order = tenant_pk(PurchaseOrder, required=False)
    supplier = tenant_pk(Supplier, required=False)
    stock_location = stock_loc(required=False)
    supplier_reference = serializers.CharField(max_length=80, required=False)
    lines = ReceiptLineSerializer(many=True, allow_empty=False)


class ReceiptSerializer(serializers.ModelSerializer):
    class Meta:
        model = GoodsReceipt
        fields = [
            "id", "number", "supplier", "order", "stock_location", "supplier_reference", "total",
            "received_by", "created_at",
        ]  # fmt: skip


class GoodsReceiptViewSet(TenantReadViewSet):
    queryset = GoodsReceipt.objects.all()
    shop_path = "stock_location__shop"
    serializer_class = ReceiptSerializer
    required_permissions = {"*": STOCK}
    filterset_fields = ["supplier", "order", "stock_location"]
    search_fields = ["number", "supplier_reference"]

    @extend_schema(request=GoodsReceiptInputSerializer, responses={201: ReceiptSerializer})
    def create(self, request):
        s = GoodsReceiptInputSerializer(data=request.data, context=self.get_serializer_context())
        s.is_valid(raise_exception=True)
        return Response(ReceiptSerializer(services.receive(self.access, **s.validated_data)).data, status=201)


class ReturnLineSerializer(serializers.Serializer):
    variant = tenant_pk(ProductVariant)
    qty = serializers.DecimalField(**QTY, min_value=Decimal("0.001"))
    batch_number = serializers.CharField(max_length=60, required=False)
    serials = serializers.ListField(child=serializers.CharField(max_length=80), required=False)


class SupplierReturnInputSerializer(serializers.Serializer):
    supplier = tenant_pk(Supplier)
    stock_location = stock_loc()
    reason = serializers.CharField(max_length=240)
    lines = ReturnLineSerializer(many=True, allow_empty=False)


class SupplierReturnSerializer(serializers.ModelSerializer):
    class Meta:
        model = SupplierReturn
        fields = ["id", "number", "supplier", "stock_location", "reason", "total", "created_by", "created_at"]


class SupplierReturnViewSet(TenantReadViewSet):
    queryset = SupplierReturn.objects.all()
    shop_path = "stock_location__shop"
    serializer_class = SupplierReturnSerializer
    required_permissions = {"*": STOCK}
    filterset_fields = ["supplier"]

    @extend_schema(request=SupplierReturnInputSerializer, responses={201: SupplierReturnSerializer})
    def create(self, request):
        s = SupplierReturnInputSerializer(data=request.data, context=self.get_serializer_context())
        s.is_valid(raise_exception=True)
        doc = services.return_to_supplier(self.access, **s.validated_data)
        return Response(SupplierReturnSerializer(doc).data, status=201)


class ExpenseSerializer(TenantSerializer):
    shop = tenant_pk(Shop)
    method = serializers.ChoiceField(choices=PAYMENT_METHODS[:6])

    class Meta:
        model = Expense
        fields = [
            "id", "shop", "spent_on", "category", "description", "amount", "method", "supplier",
            "recorded_by", "created_at",
        ]  # fmt: skip
        read_only_fields = ["recorded_by"]

    def create(self, data):
        return super().create({**data, "recorded_by": self.context["request"].access.membership})


class ExpenseViewSet(TenantViewSet):
    queryset = Expense.objects.all()
    shop_path = "shop"
    serializer_class = ExpenseSerializer
    required_permissions = {"list": (BUY, "cloud.view_reports"), "retrieve": (BUY, "cloud.view_reports"), "*": BUY}
    filterset_fields = {"shop": ["exact"], "category": ["exact"], "spent_on": ["gte", "lte"]}
    search_fields = ["description", "category"]

