from drf_spectacular.utils import extend_schema
from rest_framework import serializers
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.views import APIView

from perus.accounts.api import IsDevice, PublicAuthView
from perus.accounts.services import revoke_sessions
from perus.businesses.models import Shop
from perus.core.api import TenantSerializer, TenantViewSet, tenant_pk
from perus.core.errors import DomainError

from . import services
from .models import Device


class DeviceSerializer(TenantSerializer):
    shop = tenant_pk(Shop)

    class Meta:
        model = Device
        fields = [
            "id", "shop", "name", "kind", "status", "hardware_id", "platform", "app_version", "paired_at",
            "registered_by", "last_seen_at", "last_sync_at", "telemetry", "created_at",
        ]  # fmt: skip
        read_only_fields = [
            "status", "hardware_id", "platform", "app_version", "paired_at", "registered_by",
            "last_seen_at", "last_sync_at", "telemetry",
        ]  # fmt: skip


class DeviceCreatedSerializer(serializers.Serializer):
    device = DeviceSerializer()
    pairing_code = serializers.CharField()


class DeviceViewSet(TenantViewSet):
    queryset = Device.objects.all()
    shop_path = "shop"
    serializer_class = DeviceSerializer
    required_permissions = {"*": "cloud.manage_devices"}
    http_method_names = ["get", "post", "patch", "head", "options"]
    filterset_fields = ["shop", "status", "kind", "shop__location"]
    search_fields = ["name", "hardware_id"]

    @extend_schema(responses={201: DeviceCreatedSerializer})
    def create(self, request, *args, **kwargs):
        s = self.get_serializer(data=request.data)
        s.is_valid(raise_exception=True)
        device, code = services.register(self.access, **s.validated_data)
        return Response({"device": self.get_serializer(device).data, "pairing_code": code}, status=201)

    def perform_update(self, serializer):
        moving = serializer.validated_data.get("shop", serializer.instance.shop) != serializer.instance.shop
        if moving and serializer.instance.shifts.filter(status="open").exists():
            raise DomainError("shift_open", "Close the open shift before moving this device.")
        super().perform_update(serializer)
        if moving:
            revoke_sessions(serializer.instance.sessions.all(), "device_moved")

    @extend_schema(request=None, responses=DeviceSerializer)
    @action(detail=True, methods=["post"])
    def revoke(self, request, pk=None):
        return Response(self.get_serializer(services.revoke(self.access, self.get_object())).data)

    @extend_schema(request=None, responses=DeviceCreatedSerializer)
    @action(detail=True, methods=["post"], url_path="pairing-code")
    def pairing_code(self, request, pk=None):
        device = self.get_object()
        code = services.reissue_pairing(self.access, device)
        return Response({"device": self.get_serializer(device).data, "pairing_code": code})


class PairSerializer(serializers.Serializer):
    pairing_code = serializers.CharField(max_length=20)
    hardware_id = serializers.CharField(max_length=80, required=False)
    platform = serializers.CharField(max_length=20, required=False)
    app_version = serializers.CharField(max_length=20, required=False)


class DeviceTokenSerializer(serializers.Serializer):
    device_token = serializers.CharField()
    device_id = serializers.UUIDField(required=False)
    business_id = serializers.UUIDField(required=False)
    shop_id = serializers.UUIDField(required=False)


class PairView(PublicAuthView):
    serializer_class = PairSerializer

    @extend_schema(responses=DeviceTokenSerializer)
    def post(self, request):
        data = self.validated(request)
        device, token = services.pair(data.pop("pairing_code"), **data)
        return Response(
            {
                "device_token": token,
                "device_id": device.id,
                "business_id": device.business_id,
                "shop_id": device.shop_id,
            }
        )


class RotateDeviceTokenView(APIView):
    permission_classes = [IsDevice]
    throttle_scope = "auth"

    @extend_schema(request=None, responses=DeviceTokenSerializer)
    def post(self, request):
        return Response({"device_token": services.rotate_token(request.user.device)})
