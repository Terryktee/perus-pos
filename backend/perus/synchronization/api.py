from django.db.models import Q, Sum
from django.utils import timezone
from drf_spectacular.utils import OpenApiParameter, extend_schema
from rest_framework import serializers
from rest_framework.decorators import action
from rest_framework.exceptions import NotFound
from rest_framework.response import Response
from rest_framework.views import APIView

from perus.accounts.api import IsDevice
from perus.core.api import TenantReadViewSet
from perus.core.errors import DomainError
from perus.sales.api import TransactionSerializer
from perus.sales.models import Transaction, TransactionLine

from . import services
from .models import SyncOperation


class OperationInput(serializers.Serializer):
    id = serializers.UUIDField()
    type = serializers.ChoiceField(choices=list(services.HANDLERS))
    employee_id = serializers.UUIDField()
    occurred_at = serializers.DateTimeField()
    payload = serializers.DictField()


class PushInput(serializers.Serializer):
    operations = OperationInput(many=True, allow_empty=False, max_length=200)


class OperationResult(serializers.ModelSerializer):
    class Meta:
        model = SyncOperation
        fields = ["operation_id", "type", "status", "result_id", "error"]


class PushView(APIView):
    """Upload what happened offline, oldest first. Safe to repeat."""

    permission_classes = [IsDevice]

    @extend_schema(request=PushInput, responses=OperationResult(many=True))
    def post(self, request):
        s = PushInput(data=request.data)
        s.is_valid(raise_exception=True)
        rows = services.push(request.user.device, s.validated_data["operations"])
        return Response({"results": OperationResult(rows, many=True).data})


class PullView(APIView):
    permission_classes = [IsDevice]

    @extend_schema(parameters=[OpenApiParameter("cursor", str)], responses={200: dict})
    def get(self, request):
        """Configuration, catalogue, staff and stock for this till. Send back `cursor` next time."""
        since = None
        if request.query_params.get("cursor"):
            since = serializers.DateTimeField().run_validation(request.query_params["cursor"])
        return Response(services.pull(request.user.device, since))


class LookupView(APIView):
    permission_classes = [IsDevice]

    @extend_schema(parameters=[OpenApiParameter("number", str, required=True)], responses=TransactionSerializer)
    def get(self, request):
        """Find a sale made on any till of the business by the number on its receipt, to refund or exchange it."""
        device, number = request.user.device, request.query_params.get("number", "").strip()
        sale = Transaction.objects.filter(business=device.business, kind__in=["sale", "exchange"]).filter(
            Q(number=number) | Q(till_number=number) if number else Q(pk=None)
        )
        row = sale.prefetch_related("lines", "tenders", "corrections").first()
        if not row:
            raise NotFound("No sale has this number.")
        returned = TransactionLine.objects.filter(original_line__transaction=row).order_by()
        done = returned.values("original_line__position").annotate(q=Sum("qty"))
        body = TransactionSerializer(row, context={"request": request}).data
        return Response({**body, "returned": {str(r["original_line__position"]): f"{-r['q']:.3f}" for r in done}})


class HeartbeatInput(serializers.Serializer):
    app_version = serializers.CharField(max_length=20, required=False)
    pending_transactions = serializers.IntegerField(min_value=0)
    pending_stock_movements = serializers.IntegerField(min_value=0, default=0)
    lan = serializers.ChoiceField(choices=["connected", "unavailable", "not_configured"], required=False)
    local_db = serializers.DictField(required=False)


class HeartbeatView(APIView):
    permission_classes = [IsDevice]

    @extend_schema(request=HeartbeatInput, responses={204: None})
    def post(self, request):
        s = HeartbeatInput(data=request.data)
        s.is_valid(raise_exception=True)
        device, data = request.user.device, dict(s.validated_data)
        device.app_version = data.pop("app_version", device.app_version)
        device.telemetry = {**data, "reported_at": timezone.now().isoformat()}
        device.last_seen_at = timezone.now()
        device.save(update_fields=["app_version", "telemetry", "last_seen_at", "updated_at"])
        return Response(status=204)


class SyncOperationSerializer(serializers.ModelSerializer):
    device_name = serializers.CharField(source="device.name", read_only=True)
    employee_name = serializers.CharField(source="membership.name", read_only=True, default=None)

    class Meta:
        model = SyncOperation
        fields = [
            "id", "operation_id", "device", "type", "status", "membership", "occurred_at", "payload", "result_id",
            "error", "resolution", "created_at", "device_name", "employee_name",
        ]  # fmt: skip


class ResolveInput(serializers.Serializer):
    resolution = serializers.CharField(max_length=240)


class SyncOperationViewSet(TenantReadViewSet):
    """What tills uploaded. Filter by status=rejected to find work that needs a person."""

    queryset = SyncOperation.objects.select_related("device", "membership")
    shop_path = "device__shop"
    serializer_class = SyncOperationSerializer
    required_permissions = {"*": "cloud.manage_devices"}
    filterset_fields = {"device": ["exact"], "status": ["exact"], "type": ["exact"], "occurred_at": ["gte", "lt"]}

    @extend_schema(request=ResolveInput, responses=SyncOperationSerializer)
    @action(detail=True, methods=["post"])
    def resolve(self, request, pk=None):
        s = ResolveInput(data=request.data)
        s.is_valid(raise_exception=True)
        row = self.get_object()
        if row.status != "rejected":
            raise DomainError("invalid_status", "Only rejected operations can be resolved.")
        row.status, row.resolution = "resolved", s.validated_data["resolution"]
        row.save()
        from perus.audit.services import record

        record(self.access, "sync.resolved", row, {"resolution": row.resolution})
        return Response(SyncOperationSerializer(row).data)
