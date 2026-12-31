from datetime import timedelta

from django.utils import timezone
from drf_spectacular.utils import extend_schema
from rest_framework import serializers
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.views import APIView

from perus.accounts.api import IsDevice
from perus.core.api import TenantAPIView, TenantReadViewSet, TenantSerializer, TenantViewSet, tenant_pk
from perus.devices.models import Device
from perus.payments.api import PeriodInput

from . import services
from .models import FiscalDay, FiscalDevice, FiscalReceipt

MANAGE = "cloud.manage_fiscalisation"


class FiscalDeviceSerializer(TenantSerializer):
    device = tenant_pk(Device, shop_path="shop")
    device_name = serializers.CharField(source="device.name", read_only=True)
    shop = serializers.UUIDField(source="device.shop_id", read_only=True)
    activation_key = serializers.RegexField(r"^[A-Za-z0-9]{8}$", write_only=True)
    certificate_valid_till = serializers.SerializerMethodField()

    class Meta:
        model = FiscalDevice
        fields = [
            "id", "device", "device_name", "shop", "environment", "fdms_device_id", "serial_no", "model_name",
            "model_version", "activation_key", "status", "config", "config_at", "day_status", "queued", "last_error",
            "last_report_at", "certificate_valid_till", "created_at",
        ]  # fmt: skip
        read_only_fields = [
            "status", "config", "config_at", "day_status", "queued", "last_error", "last_report_at",
        ]  # fmt: skip

    def get_certificate_valid_till(self, obj) -> str | None:
        return obj.config.get("certificateValidTill")

    def create(self, data):
        return services.provision(self.context["request"].access, **data)


class SuspendInput(serializers.Serializer):
    reason = serializers.CharField(max_length=240)


class ActivationInput(serializers.Serializer):
    activation_key = serializers.RegexField(r"^[A-Za-z0-9]{8}$")


class FiscalDeviceViewSet(TenantViewSet):
    """ZIMRA fiscal devices, one per till. The activation key is never returned here."""

    plan_feature = "fiscalisation"
    queryset = FiscalDevice.objects.select_related("device")
    shop_path = "device__shop"
    serializer_class = FiscalDeviceSerializer
    required_permissions = {"*": MANAGE}
    http_method_names = ["get", "post", "head", "options"]
    filterset_fields = ["status", "environment", "device__shop"]

    def perform_create(self, serializer):
        serializer.save()  # audited by the service

    def _change(self, request, schema, change):
        s = schema(data=request.data)
        s.is_valid(raise_exception=True)
        return Response(self.get_serializer(change(self.get_object(), s.validated_data)).data)

    @extend_schema(request=SuspendInput, responses=FiscalDeviceSerializer)
    @action(detail=True, methods=["post"])
    def suspend(self, request, pk=None):
        return self._change(
            request, SuspendInput, lambda f, d: services.set_status(self.access, f, suspended=True, **d)
        )

    @extend_schema(request=SuspendInput, responses=FiscalDeviceSerializer)
    @action(detail=True, methods=["post"])
    def resume(self, request, pk=None):
        return self._change(
            request, SuspendInput, lambda f, d: services.set_status(self.access, f, suspended=False, **d)
        )

    @extend_schema(request=ActivationInput, responses=FiscalDeviceSerializer)
    @action(detail=True, methods=["post"], url_path="reset-activation")
    def reset_activation(self, request, pk=None):
        return self._change(
            request, ActivationInput, lambda f, d: services.reset_activation(self.access, f, d["activation_key"])
        )


class FiscalDaySerializer(serializers.ModelSerializer):
    class Meta:
        model = FiscalDay
        exclude = ["business", "signature", "updated_at"]


class FiscalDayViewSet(TenantReadViewSet):
    queryset = FiscalDay.objects.all()
    shop_path = "fiscal_device__device__shop"
    serializer_class = FiscalDaySerializer
    required_permissions = {"*": MANAGE}
    filterset_fields = {"fiscal_device": ["exact"], "status": ["exact"], "opened_at": ["gte", "lt"]}


class FiscalReceiptSerializer(serializers.ModelSerializer):
    verification_code = serializers.CharField(read_only=True)
    fdms_device_id = serializers.IntegerField(source="fiscal_device.fdms_device_id", read_only=True)
    day_number = serializers.IntegerField(source="day.number", read_only=True)

    class Meta:
        model = FiscalReceipt
        exclude = ["business", "updated_at"]


class FiscalReceiptViewSet(TenantReadViewSet):
    queryset = FiscalReceipt.objects.select_related("fiscal_device", "day")
    shop_path = "fiscal_device__device__shop"
    serializer_class = FiscalReceiptSerializer
    required_permissions = {"*": MANAGE}
    filterset_fields = {
        "fiscal_device": ["exact"], "status": ["exact"], "type": ["exact"], "transaction": ["exact"],
        "signature_valid": ["exact"], "issued_at": ["gte", "lt"],
    }  # fmt: skip
    search_fields = ["invoice_no", "qr_url"]


class FiscalReconcileView(TenantAPIView):
    required_permissions = {"post": MANAGE}

    @extend_schema(request=PeriodInput, responses={200: dict})
    def post(self, request):
        """Sales without a fiscal receipt, receipts ZIMRA has not accepted, and totals that differ."""
        s = PeriodInput(data=request.data)
        s.is_valid(raise_exception=True)
        return Response(services.reconcile(self.access, **s.validated_data))


# ---------------------------------------------------------------- till side


class DayReport(serializers.Serializer):
    number = serializers.IntegerField(min_value=1)
    opened_at = serializers.DateTimeField()
    local_date = serializers.DateField(help_text="Date used in the day signature")
    closed_at = serializers.DateTimeField(required=False, allow_null=True)
    status = serializers.ChoiceField(
        choices=["FiscalDayOpened", "FiscalDayCloseInitiated", "FiscalDayCloseFailed", "FiscalDayClosed"]
    )
    counters = serializers.ListField(child=serializers.DictField(), default=list)
    receipt_count = serializers.IntegerField(min_value=0, default=0)
    hash = serializers.CharField(max_length=64, required=False, allow_blank=True)
    signature = serializers.CharField(max_length=1000, required=False, allow_blank=True)
    error = serializers.CharField(max_length=60, required=False, allow_blank=True)


class ReceiptReport(serializers.Serializer):
    client_id = serializers.UUIDField()
    original_client_id = serializers.UUIDField(required=False, allow_null=True)
    day_number = serializers.IntegerField(min_value=1)
    global_no = serializers.IntegerField(min_value=1)
    issued_at = serializers.DateTimeField()
    payload = serializers.DictField()
    previous_hash = serializers.CharField(max_length=64, required=False, allow_blank=True, allow_null=True)
    hash = serializers.CharField(max_length=64)
    signature = serializers.CharField(max_length=1000)
    qr_url = serializers.CharField(max_length=200)
    status = serializers.ChoiceField(choices=FiscalReceipt.Status.choices)
    fdms_receipt_id = serializers.IntegerField(required=False, allow_null=True)
    fdms_response = serializers.DictField(required=False, allow_null=True)
    submitted_at = serializers.DateTimeField(required=False, allow_null=True)
    error = serializers.DictField(required=False, allow_null=True)

    def validate(self, data):
        needed = {
            "receiptType", "receiptCurrency", "receiptCounter", "receiptGlobalNo", "invoiceNo", "receiptDate",
            "receiptTotal", "receiptTaxes",
        }  # fmt: skip
        missing = needed - data["payload"].keys()
        if missing:
            raise serializers.ValidationError({"payload": f"Missing: {', '.join(sorted(missing))}."})
        if data["payload"]["receiptGlobalNo"] != data["global_no"]:
            raise serializers.ValidationError({"global_no": "Does not match the signed receipt."})
        if data["issued_at"] > timezone.now() + timedelta(days=1):
            raise serializers.ValidationError({"issued_at": "Is in the future."})
        return data


class FiscalReport(serializers.Serializer):
    certificate = serializers.CharField(max_length=10000, required=False)
    config = serializers.DictField(required=False)
    day_status = serializers.CharField(max_length=24, required=False, allow_blank=True)
    queued = serializers.IntegerField(min_value=0, required=False)
    last_error = serializers.DictField(required=False, allow_null=True)
    days = DayReport(many=True, required=False)
    receipts = ReceiptReport(many=True, required=False)


class TillFiscalView(APIView):
    """Used by the till that hosts the fiscal device."""

    permission_classes = [IsDevice]

    @extend_schema(responses={200: dict})
    def get(self, request):
        return Response(services.till_view(request.user.device))

    @extend_schema(request=FiscalReport, responses={200: dict})
    def post(self, request):
        """Report registration, fiscal days and signed receipts. Safe to repeat."""
        s = FiscalReport(data=request.data)
        s.is_valid(raise_exception=True)
        rows = services.report(request.user.device, s.validated_data)
        return Response({
            "receipts": [
                {"client_id": r.client_id, "status": r.status, "signature_valid": r.signature_valid,
                 "transaction": r.transaction_id}
                for r in rows
            ]
        })  # fmt: skip
