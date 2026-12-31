from decimal import Decimal

from drf_spectacular.utils import extend_schema
from rest_framework import serializers
from rest_framework.decorators import action
from rest_framework.exceptions import NotFound
from rest_framework.response import Response

from perus.businesses.models import Shop
from perus.core.api import TenantReadViewSet, TenantSerializer, TenantViewSet, tenant_pk
from perus.core.errors import DomainError
from perus.customers.models import Customer
from perus.inventory.api import QTY
from perus.sales.api import (
    DiscountSerializer,
    SaleLineInput,
    SettlementInput,
    TransactionSerializer,
    raw_hash,
)
from perus.sales.models import Approval

from . import services
from .models import FloorArea, KitchenTicket, Order, OrderItem, Table

FLOOR = {"list": ("pos.sell", "cloud.manage_settings"), "retrieve": ("pos.sell", "cloud.manage_settings"), "*": "cloud.manage_settings"}


class TableSerializer(TenantSerializer):
    area = tenant_pk(FloorArea, shop_path="shop")
    open_order = serializers.SerializerMethodField()

    class Meta:
        model = Table
        fields = [
            "id", "area", "label", "seats", "shape", "x", "y", "w", "h", "status", "reserved_for",
            "reserved_at", "reserved_guests", "open_order",
        ]  # fmt: skip
        read_only_fields = ["status", "reserved_for", "reserved_at", "reserved_guests"]

    def get_open_order(self, obj) -> str | None:
        pk = obj.orders.filter(status="open").values_list("pk", flat=True).first()
        return str(pk) if pk else None


class FloorAreaSerializer(TenantSerializer):
    shop = tenant_pk(Shop)
    tables = TableSerializer(many=True, read_only=True)

    class Meta:
        model = FloorArea
        fields = ["id", "shop", "name", "sort_order", "tables"]


class FloorAreaViewSet(TenantViewSet):
    """Floor plan: areas with their tables."""

    plan_feature = "restaurant"
    queryset = FloorArea.objects.prefetch_related("tables")
    shop_path = "shop"
    serializer_class = FloorAreaSerializer
    required_permissions = FLOOR
    filterset_fields = ["shop"]


class TableStatusInput(serializers.Serializer):
    status = serializers.ChoiceField(choices=["available", "reserved", "cleaning"])
    reserved_for = serializers.CharField(max_length=120, required=False)
    reserved_at = serializers.DateTimeField(required=False)
    reserved_guests = serializers.IntegerField(min_value=1, required=False)

    def validate(self, data):
        if data["status"] == "reserved" and not data.get("reserved_for"):
            raise serializers.ValidationError({"reserved_for": "Who is the reservation for?"})
        return data


class TableViewSet(TenantViewSet):
    queryset = Table.objects.select_related("area")
    shop_path = "area__shop"
    serializer_class = TableSerializer
    required_permissions = {**FLOOR, "set_status": "pos.sell"}
    filterset_fields = ["area", "area__shop", "status"]

    @extend_schema(request=TableStatusInput, responses=TableSerializer)
    @action(detail=True, methods=["post"], url_path="status", url_name="status")
    def set_status(self, request, pk=None):
        table = self.get_object()
        s = TableStatusInput(data=request.data)
        s.is_valid(raise_exception=True)
        if table.orders.filter(status="open").exists():
            raise DomainError("table_occupied", "Settle or move the open order first.")
        d = s.validated_data
        reserving = d["status"] == "reserved"
        table.status = d["status"]
        table.reserved_for = d.get("reserved_for", "") if reserving else ""
        table.reserved_at = d.get("reserved_at") if reserving else None
        table.reserved_guests = d.get("reserved_guests") if reserving else None
        table.save()
        return Response(self.get_serializer(table).data)


class OrderItemSerializer(serializers.ModelSerializer):
    name = serializers.CharField(source="variant.product.name")
    modifiers = serializers.SerializerMethodField()

    class Meta:
        model = OrderItem
        fields = [
            "id", "variant", "name", "qty", "qty_paid", "price", "modifiers", "course", "note", "status", "ticket",
        ]  # fmt: skip

    def get_modifiers(self, obj) -> list[dict]:
        return [{"id": str(m.pk), "name": m.name, "price": str(m.price)} for m in obj.modifiers.all()]


class OrderItemInput(SaleLineInput):
    course = serializers.ChoiceField(choices=["starter", "main", "dessert", "drink"], required=False)
    discount = None
    price_override = None
    serials = None


class TicketSerializer(serializers.ModelSerializer):
    order_number = serializers.IntegerField(source="order.number")
    order_type = serializers.CharField(source="order.type")
    table = serializers.CharField(source="order.table.label", default=None)
    items = OrderItemSerializer(many=True)

    class Meta:
        model = KitchenTicket
        fields = [
            "id", "number", "shop", "station", "status", "order", "order_number", "order_type", "table",
            "items", "created_at", "started_at", "ready_at", "completed_at",
        ]  # fmt: skip


class OrderSerializer(TenantSerializer):
    shop = tenant_pk(Shop)
    table = tenant_pk(Table, shop_path="area__shop", required=False, allow_null=True)
    items = OrderItemSerializer(many=True, read_only=True)

    class Meta:
        model = Order
        fields = [
            "id", "client_id", "shop", "number", "type", "status", "table", "guests", "customer", "customer_name",
            "customer_phone", "delivery_address", "delivery_status", "courier", "waiter", "note",
            "cancel_reason", "items", "created_at",
        ]  # fmt: skip
        read_only_fields = ["number", "status", "waiter", "cancel_reason", "delivery_status", "courier"]
        validators = []


class OrderCreateSerializer(OrderSerializer):
    items = OrderItemInput(many=True, required=False)


class OrderUpdateSerializer(TenantSerializer):
    class Meta:
        model = Order
        fields = ["guests", "customer", "customer_name", "customer_phone", "delivery_address", "note"]


class CancelInput(serializers.Serializer):
    reason = serializers.CharField(max_length=240)
    approvals = tenant_pk(Approval, many=True, required=False)


class CancelItemInput(serializers.Serializer):
    reason = serializers.CharField(max_length=240, required=False)
    approvals = tenant_pk(Approval, many=True, required=False)


class MoveInput(serializers.Serializer):
    table = tenant_pk(Table, shop_path="area__shop")


class SplitItemInput(serializers.Serializer):
    item = serializers.UUIDField()
    qty = serializers.DecimalField(**QTY, min_value=Decimal("0.001"))


class PayInput(SettlementInput):
    items = SplitItemInput(many=True, required=False, help_text="Omit to pay everything outstanding")
    customer = tenant_pk(Customer, required=False)
    cart_discount = DiscountSerializer(required=False)


class DeliveryInput(serializers.Serializer):
    status = serializers.ChoiceField(choices=Order.DeliveryStatus.choices)
    courier = serializers.CharField(max_length=120, required=False)


class OrderViewSet(TenantViewSet):
    queryset = Order.objects.prefetch_related("items__variant__product", "items__modifiers")
    shop_path = "shop"
    serializer_class = OrderSerializer
    required_permissions = {"*": "pos.sell"}
    http_method_names = ["get", "post", "patch", "head", "options"]
    filterset_fields = {"shop": ["exact"], "status": ["exact"], "type": ["exact"], "table": ["exact"], "waiter": ["exact"], "delivery_status": ["exact"], "created_at": ["gte", "lt"]}
    search_fields = ["=number", "customer_name", "customer_phone"]

    def _input(self, serializer_class, **kw):
        s = serializer_class(data=self.request.data, context=self.get_serializer_context(), **kw)
        s.is_valid(raise_exception=True)
        return s.validated_data

    def _fresh(self, status=200):
        return Response(OrderSerializer(self.get_object(), context=self.get_serializer_context()).data, status)

    @extend_schema(request=OrderCreateSerializer, responses={201: OrderSerializer})
    def create(self, request, *args, **kwargs):
        order = services.create_order(self.access, **self._input(OrderCreateSerializer))
        self.kwargs["pk"] = order.pk
        return self._fresh(201)

    @extend_schema(request=OrderUpdateSerializer, responses=OrderSerializer)
    def partial_update(self, request, *args, **kwargs):
        s = OrderUpdateSerializer(
            self.get_object(), data=request.data, partial=True, context=self.get_serializer_context()
        )
        s.is_valid(raise_exception=True)
        s.save()
        return self._fresh()

    @extend_schema(request=OrderItemInput(many=True), responses=OrderSerializer)
    @action(detail=True, methods=["post"])
    def items(self, request, pk=None):
        services.add_items(self.access, self.get_object(), self._input(OrderItemInput, many=True))
        return self._fresh()

    @extend_schema(request=CancelItemInput, responses=OrderSerializer)
    @action(detail=True, methods=["post"], url_path=r"items/(?P<item_id>[0-9a-f-]{36})/cancel", url_name="cancel-item")
    def cancel_item(self, request, pk=None, item_id=None):
        order = self.get_object()
        item = order.items.filter(pk=item_id).first()
        if not item:
            raise NotFound("Order item not found.")
        services.remove_item(self.access, order, item, **self._input(CancelItemInput))
        return self._fresh()

    @extend_schema(request=None, responses={201: TicketSerializer(many=True)})
    @action(detail=True, methods=["post"])
    def send(self, request, pk=None):
        """Send everything not yet sent to the kitchen, as one ticket per station."""
        tickets = services.send_to_kitchen(self.access, self.get_object())
        return Response(TicketSerializer(tickets, many=True).data, status=201)

    @extend_schema(request=MoveInput, responses=OrderSerializer)
    @action(detail=True, methods=["post"])
    def move(self, request, pk=None):
        services.move_to_table(self.access, self.get_object(), self._input(MoveInput)["table"])
        return self._fresh()

    @extend_schema(request=CancelInput, responses=OrderSerializer)
    @action(detail=True, methods=["post"])
    def cancel(self, request, pk=None):
        services.cancel_order(self.access, self.get_object(), **self._input(CancelInput))
        return self._fresh()

    @extend_schema(request=PayInput, responses={201: TransactionSerializer})
    @action(detail=True, methods=["post"])
    def pay(self, request, pk=None):
        """Pay the bill, or part of it: name items to split by item, or send several tenders."""
        txn, created, _ = services.pay_order(
            self.access, self.get_object(), request_hash=raw_hash(request), **self._input(PayInput)
        )
        return Response(TransactionSerializer(txn).data, status=201 if created else 200)

    @extend_schema(request=DeliveryInput, responses=OrderSerializer)
    @action(detail=True, methods=["post"])
    def delivery(self, request, pk=None):
        services.set_delivery_status(self.access, self.get_object(), **self._input(DeliveryInput))
        return self._fresh()


class TicketStatusInput(serializers.Serializer):
    status = serializers.ChoiceField(choices=["new", "preparing", "ready", "completed"])


class KitchenTicketViewSet(TenantReadViewSet):
    """Kitchen display feed. Poll with ?status__in=new,preparing,ready&updated_at__gte=…"""

    queryset = KitchenTicket.objects.select_related("order__table").prefetch_related(
        "items__variant__product", "items__modifiers"
    )
    shop_path = "shop"
    serializer_class = TicketSerializer
    required_permissions = {"list": ("pos.kitchen", "pos.sell"), "retrieve": ("pos.kitchen", "pos.sell"), "*": "pos.kitchen"}
    filterset_fields = {"shop": ["exact"], "station": ["exact"], "status": ["exact", "in"], "updated_at": ["gte"]}

    @extend_schema(request=TicketStatusInput, responses=TicketSerializer)
    @action(detail=True, methods=["post"], url_path="status", url_name="status")
    def set_status(self, request, pk=None):
        s = TicketStatusInput(data=request.data)
        s.is_valid(raise_exception=True)
        services.set_ticket_status(self.access, self.get_object(), s.validated_data["status"])
        return Response(self.get_serializer(self.get_object()).data)
