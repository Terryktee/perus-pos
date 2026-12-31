from decimal import Decimal

from django.db.models import F, Sum
from drf_spectacular.utils import OpenApiParameter, extend_schema
from rest_framework import serializers
from rest_framework.decorators import action
from rest_framework.response import Response

from perus.catalog.models import ProductVariant
from perus.core.api import TenantAPIView, TenantReadViewSet, TenantSerializer, TenantViewSet, tenant_pk
from perus.core.money import money

from . import services
from .insights import get_policy, inventory_insights
from .models import (
    Batch,
    InsightPolicy,
    Reservation,
    StockAlert,
    StockCount,
    StockCountLine,
    StockLevel,
    StockLocation,
    StockMovement,
    StockTransfer,
    StockTransferLine,
)

MANAGE = "cloud.manage_inventory"
VIEW = ("cloud.manage_inventory", "cloud.view_reports", "cloud.manage_products", "pos.sell")
QTY = {"max_digits": 14, "decimal_places": 3}


def stock_loc(**kw):
    return tenant_pk(StockLocation, shop_path="shop", **kw)


class StockLocationSerializer(TenantSerializer):
    class Meta:
        model = StockLocation
        fields = ["id", "location", "shop", "name", "is_default", "is_active"]
        read_only_fields = ["is_default"]

    def validate(self, data):
        shop = data.get("shop", getattr(self.instance, "shop", None))
        location = data.get("location", getattr(self.instance, "location", None))
        if shop and shop.location_id != location.pk:
            raise serializers.ValidationError({"shop": "The shop is at another location."})
        return data


class StockLocationViewSet(TenantViewSet):
    """Shop floors, back rooms and warehouses."""

    queryset = StockLocation.objects.all()
    shop_path = "shop"
    serializer_class = StockLocationSerializer
    search_fields = ["name"]
    required_permissions = {"list": VIEW, "retrieve": VIEW, "*": "cloud.manage_settings"}
    http_method_names = ["get", "post", "patch", "head", "options"]
    filterset_fields = ["location", "shop", "is_active"]


class StockLevelSerializer(TenantSerializer):
    sku = serializers.CharField(source="variant.sku", read_only=True)
    product = serializers.UUIDField(source="variant.product_id", read_only=True)
    product_name = serializers.CharField(source="variant.product.name", read_only=True)
    available = serializers.DecimalField(**QTY, read_only=True)
    threshold = serializers.DecimalField(**QTY, read_only=True)

    class Meta:
        model = StockLevel
        fields = [
            "id", "stock_location", "variant", "product", "sku", "product_name", "on_hand", "reserved",
            "available", "average_cost", "reorder_level", "threshold", "updated_at",
        ]  # fmt: skip
        read_only_fields = ["stock_location", "variant", "on_hand", "reserved", "average_cost"]


class StockLevelViewSet(TenantViewSet):
    """Balances. Only the reorder level can be edited; quantities change through the ledger."""

    queryset = StockLevel.objects.select_related("variant__product").order_by("variant__sku")
    shop_path = "stock_location__shop"
    serializer_class = StockLevelSerializer
    required_permissions = {"list": VIEW, "retrieve": VIEW, "valuation": VIEW[:2], "*": MANAGE}
    http_method_names = ["get", "patch", "head", "options"]
    filterset_fields = {
        "stock_location": ["exact"],
        "stock_location__shop": ["exact"],
        "variant": ["exact"],
        "variant__product": ["exact"],
        "on_hand": ["lte", "gte"],
    }
    search_fields = ["variant__sku", "variant__barcode", "variant__product__name"]

    @extend_schema(responses={200: dict}, filters=True)
    @action(detail=False, pagination_class=None)
    def valuation(self, request):
        """Stock value at weighted-average cost and at selling price, per stock location."""
        rows = (
            self.filter_queryset(self.get_queryset())
            .filter(on_hand__gt=0)
            .order_by()
            .values("stock_location", name=F("stock_location__name"))
            .annotate(
                cost=Sum(F("on_hand") * F("average_cost")),
                retail=Sum(F("on_hand") * F("variant__price")),
                units=Sum("on_hand"),
            )
        )
        result = [{**r, "cost": money(r["cost"]), "retail": money(r["retail"])} for r in rows]
        return Response(
            {
                "locations": result,
                "total_cost": sum((r["cost"] for r in result), Decimal(0)),
                "total_retail": sum((r["retail"] for r in result), Decimal(0)),
            }
        )


class MovementSerializer(serializers.ModelSerializer):
    sku = serializers.CharField(source="variant.sku")
    variant_name = serializers.CharField(source="variant.full_name", read_only=True)

    class Meta:
        model = StockMovement
        fields = [
            "id", "stock_location", "variant", "sku", "variant_name", "type", "qty", "balance_after", "unit_cost", "batch",
            "serials", "reference", "source_id", "reason", "membership", "device", "occurred_at", "created_at",
        ]  # fmt: skip


class MovementViewSet(TenantReadViewSet):
    queryset = StockMovement.objects.select_related("variant__product")
    shop_path = "stock_location__shop"
    serializer_class = MovementSerializer
    required_permissions = {"*": VIEW[:2]}
    filterset_fields = {
        "stock_location": ["exact"],
        "variant": ["exact"],
        "variant__product": ["exact"],
        "type": ["exact"],
        "source_id": ["exact"],
        "occurred_at": ["gte", "lt"],
    }
    search_fields = ["reference", "variant__sku"]


class AdjustmentLineSerializer(serializers.Serializer):
    variant = tenant_pk(ProductVariant)
    qty = serializers.DecimalField(**QTY)
    unit_cost = serializers.DecimalField(14, 4, min_value=0, required=False)
    batch_number = serializers.CharField(max_length=60, required=False)
    expires_on = serializers.DateField(required=False)
    serials = serializers.ListField(child=serializers.CharField(max_length=80), required=False)

    def validate_qty(self, value):
        if not value:
            raise serializers.ValidationError("Quantity cannot be zero.")
        return value


class AdjustmentSerializer(serializers.Serializer):
    stock_location = stock_loc()
    type = serializers.ChoiceField(choices=[t.value for t in services.MANUAL_TYPES])
    reason = serializers.CharField(max_length=240, required=False)
    lines = AdjustmentLineSerializer(many=True, allow_empty=False)


class AdjustmentView(TenantAPIView):
    """Opening stock, corrections, damaged and expired stock."""

    required_permissions = {"post": MANAGE}

    @extend_schema(request=AdjustmentSerializer, responses={201: MovementSerializer(many=True)})
    def post(self, request):
        s = AdjustmentSerializer(data=request.data, context={"request": request})
        s.is_valid(raise_exception=True)
        posted = services.adjust(self.access, **s.validated_data)
        return Response(MovementSerializer(posted, many=True).data, status=201)


class BatchSerializer(serializers.ModelSerializer):
    variant_name = serializers.CharField(source="variant.full_name", read_only=True)
    on_hand = serializers.SerializerMethodField()

    class Meta:
        model = Batch
        fields = ["id", "variant", "variant_name", "number", "expires_on", "on_hand"]

    def get_on_hand(self, obj) -> dict:
        access = self.context["request"].access
        return {
            str(lv.stock_location_id): lv.on_hand
            for lv in obj.levels.select_related("stock_location")
            if access.can_use_shop(lv.stock_location.shop_id)
        }


class BatchViewSet(TenantReadViewSet):
    queryset = Batch.objects.select_related("variant__product").prefetch_related("levels__stock_location").order_by("expires_on")
    serializer_class = BatchSerializer
    required_permissions = {"*": VIEW}
    filterset_fields = {"variant": ["exact"], "expires_on": ["lte", "gte"]}
    search_fields = ["number"]


class ReservationSerializer(TenantSerializer):
    variant_name = serializers.CharField(source="variant.full_name", read_only=True)
    stock_location = stock_loc()
    minutes = serializers.IntegerField(min_value=1, max_value=60 * 24 * 30, write_only=True, default=60)

    class Meta:
        model = Reservation
        fields = ["id", "stock_location", "variant", "variant_name", "qty", "status", "note", "minutes", "expires_at", "created_at"]
        read_only_fields = ["status", "expires_at"]

    def create(self, data):
        return services.reserve(
            self.context["request"].access,
            data["stock_location"],
            [(data["variant"], data["qty"])],
            minutes=data["minutes"],
            note=data.get("note", ""),
        )[0]


class ReservationViewSet(TenantViewSet):
    queryset = Reservation.objects.select_related("variant__product")
    shop_path = "stock_location__shop"
    serializer_class = ReservationSerializer
    required_permissions = {"*": ("pos.sell", MANAGE)}
    http_method_names = ["get", "post", "delete", "head", "options"]
    filterset_fields = ["status", "variant", "stock_location"]

    def perform_destroy(self, instance):
        services.release(Reservation.objects.filter(pk=instance.pk))
        self._audit("released", instance)


class TransferLineSerializer(TenantSerializer):
    variant_name = serializers.CharField(source="variant.full_name", read_only=True)

    class Meta:
        model = StockTransferLine
        fields = ["id", "variant", "variant_name", "qty", "qty_received", "serials"]
        read_only_fields = ["qty_received"]


class TransferSerializer(TenantSerializer):
    lines = TransferLineSerializer(many=True, allow_empty=False)
    from_location = stock_loc()

    class Meta:
        model = StockTransfer
        fields = [
            "id", "number", "from_location", "to_location", "status", "notes", "lines", "created_by",
            "created_at", "dispatched_at", "received_at",
        ]  # fmt: skip
        read_only_fields = ["number", "status", "created_by", "dispatched_at", "received_at"]

    def create(self, data):
        return services.create_transfer(self.context["request"].access, **data)


class ReceiveLineSerializer(serializers.Serializer):
    line = serializers.UUIDField()
    qty = serializers.DecimalField(**QTY, min_value=0)


class ReceiveTransferSerializer(serializers.Serializer):
    lines = ReceiveLineSerializer(many=True, required=False)


class TransferViewSet(TenantViewSet):
    queryset = StockTransfer.objects.prefetch_related("lines__variant__product")
    serializer_class = TransferSerializer
    required_permissions = {"*": MANAGE}
    http_method_names = ["get", "post", "head", "options"]
    filterset_fields = ["status", "from_location", "to_location"]
    search_fields = ["number"]

    def get_queryset(self):
        qs = super().get_queryset()
        if getattr(self, "swagger_fake_view", False) or self.access.shop_ids is None:
            return qs
        return qs.filter(
            self.access.shop_filter("from_location__shop") | self.access.shop_filter("to_location__shop")
        )

    def perform_create(self, serializer):
        serializer.save()  # audited by the service

    @extend_schema(request=None, responses=TransferSerializer)
    @action(detail=True, methods=["post"], url_path="dispatch", url_name="dispatch")
    def send(self, request, pk=None):
        return Response(self.get_serializer(services.dispatch_transfer(self.access, self.get_object())).data)

    @extend_schema(request=ReceiveTransferSerializer, responses=TransferSerializer)
    @action(detail=True, methods=["post"])
    def receive(self, request, pk=None):
        s = ReceiveTransferSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        received = {ln["line"]: ln["qty"] for ln in s.validated_data.get("lines", [])}
        transfer = services.receive_transfer(self.access, self.get_object(), received)
        return Response(self.get_serializer(transfer).data)

    @extend_schema(request=None, responses=TransferSerializer)
    @action(detail=True, methods=["post"])
    def cancel(self, request, pk=None):
        return Response(self.get_serializer(services.cancel_transfer(self.access, self.get_object())).data)


class CountLineSerializer(TenantSerializer):
    variant_name = serializers.CharField(source="variant.full_name", read_only=True)
    counted = serializers.DecimalField(**QTY, min_value=0)

    class Meta:
        model = StockCountLine
        fields = ["variant", "variant_name", "expected", "counted"]
        read_only_fields = ["expected"]


class CountSerializer(TenantSerializer):
    lines = CountLineSerializer(many=True, read_only=True)
    stock_location = stock_loc()

    class Meta:
        model = StockCount
        fields = [
            "id", "number", "stock_location", "status", "lines", "created_by", "posted_by", "created_at", "posted_at",
        ]  # fmt: skip
        read_only_fields = ["number", "status", "created_by", "posted_by", "posted_at"]

    def create(self, data):
        return services.open_count(self.context["request"].access, data["stock_location"])


class StockCountViewSet(TenantViewSet):
    queryset = StockCount.objects.prefetch_related("lines__variant__product")
    shop_path = "stock_location__shop"
    serializer_class = CountSerializer
    required_permissions = {"*": MANAGE}
    http_method_names = ["get", "post", "head", "options"]
    filterset_fields = ["status", "stock_location"]

    def perform_create(self, serializer):
        serializer.save()  # audited by the service

    @extend_schema(request=CountLineSerializer(many=True), responses=CountSerializer)
    @action(detail=True, methods=["post"])
    def lines(self, request, pk=None):
        s = CountLineSerializer(data=request.data, many=True, context=self.get_serializer_context())
        s.is_valid(raise_exception=True)
        services.record_count(self.access, self.get_object(), s.validated_data)
        return Response(self.get_serializer(self.get_object()).data)

    @extend_schema(request=None, responses=CountSerializer)
    @action(detail=True, methods=["post"], url_path="post", url_name="post")
    def post_count(self, request, pk=None):
        services.post_count(self.access, self.get_object())
        return Response(self.get_serializer(self.get_object()).data)


class AlertSerializer(serializers.ModelSerializer):
    sku = serializers.CharField(source="variant.sku")
    product_name = serializers.CharField(source="variant.product.name")
    suggested_order = serializers.SerializerMethodField()

    class Meta:
        model = StockAlert
        fields = [
            "id", "stock_location", "variant", "sku", "product_name", "kind", "on_hand", "threshold",
            "suggested_order", "created_at", "resolved_at",
        ]  # fmt: skip

    def get_suggested_order(self, obj) -> str:
        return str(max(obj.variant.reorder_qty, obj.threshold - obj.on_hand))


class AlertViewSet(TenantReadViewSet):
    queryset = StockAlert.objects.select_related("variant__product")
    shop_path = "stock_location__shop"
    serializer_class = AlertSerializer
    required_permissions = {"*": VIEW[:3]}
    filterset_fields = {"kind": ["exact"], "stock_location": ["exact"], "resolved_at": ["isnull"]}


class InsightPolicySerializer(serializers.ModelSerializer):
    class Meta:
        model = InsightPolicy
        exclude = ["id", "business", "created_at", "updated_at"]
        extra_kwargs = {f: {"min_value": 1} for f in ("window_days", "baseline_days", "target_cover_days")}


class InsightPolicyView(TenantAPIView):
    required_permissions = {"get": VIEW[:2], "patch": MANAGE}

    @extend_schema(responses=InsightPolicySerializer)
    def get(self, request):
        return Response(InsightPolicySerializer(get_policy(self.business)).data)

    @extend_schema(request=InsightPolicySerializer, responses=InsightPolicySerializer)
    def patch(self, request):
        s = InsightPolicySerializer(get_policy(self.business), data=request.data, partial=True)
        s.is_valid(raise_exception=True)
        s.save()
        return Response(s.data)


class InsightView(TenantAPIView):
    """Slow, excess, expiring and frequently missing stock, each with a recommended action."""

    required_permissions = {"get": VIEW[:2]}

    @extend_schema(
        parameters=[OpenApiParameter("stock_location", str), OpenApiParameter("kind", str)], responses={200: dict}
    )
    def get(self, request):
        location = None
        if request.query_params.get("stock_location"):
            f = stock_loc()
            f._context = {"request": request}
            location = f.run_validation(request.query_params["stock_location"])
        found = inventory_insights(self.access, location)
        kind = request.query_params.get("kind")
        return Response({"results": [r for r in found if not kind or r["kind"] == kind]})
