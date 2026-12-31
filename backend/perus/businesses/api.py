from zoneinfo import available_timezones

from drf_spectacular.utils import extend_schema
from rest_framework import serializers
from rest_framework.response import Response
from rest_framework.views import APIView

from perus.accounts.api import IsUser
from perus.audit.services import record
from perus.core.api import TenantAPIView, TenantSerializer, TenantViewSet, tenant_pk
from perus.devices.models import Device
from perus.subscriptions.services import require_room

from . import services
from .models import PAYMENT_METHODS, Business, LocalGateway, Location, Shop

READ_ANY = {"list": None, "retrieve": None}


class BusinessSerializer(serializers.ModelSerializer):
    enabled_payments = serializers.ListField(
        child=serializers.ChoiceField(choices=PAYMENT_METHODS), required=False, allow_empty=False
    )

    class Meta:
        model = Business
        exclude = ["is_active"]
        read_only_fields = ["base_currency"]

    def validate_timezone(self, value):
        if value not in available_timezones():
            raise serializers.ValidationError("Unknown timezone.")
        return value

    def validate_code(self, value):
        if not value.isalnum():
            raise serializers.ValidationError("Use letters and digits only.")
        return value.upper()


class BusinessView(TenantAPIView):
    """The current business: profile, currency, tax and policy settings."""

    required_permissions = {"get": None, "patch": "cloud.manage_settings"}

    @extend_schema(responses=BusinessSerializer)
    def get(self, request):
        return Response(BusinessSerializer(self.business).data)

    @extend_schema(request=BusinessSerializer, responses=BusinessSerializer)
    def patch(self, request):
        s = BusinessSerializer(self.business, data=request.data, partial=True)
        s.is_valid(raise_exception=True)
        before = {k: str(getattr(self.business, k)) for k in s.validated_data}
        obj = s.save()
        changes = {k: [v, str(getattr(obj, k))] for k, v in before.items() if v != str(getattr(obj, k))}
        record(self.access, "business.updated", obj, changes)
        return Response(s.data)


class GatewaySerializer(serializers.ModelSerializer):
    device = tenant_pk(Device, shop_path="shop", required=False, allow_null=True)

    class Meta:
        model = LocalGateway
        fields = ["id", "name", "device", "hardware_id", "ip", "version", "last_seen_at"]
        read_only_fields = ["last_seen_at"]

    def to_representation(self, gateway):
        out = super().to_representation(gateway)
        if gateway.device:  # the host is a till, and tills report themselves
            seen = gateway.device.last_seen_at
            out |= {"last_seen_at": seen and serializers.DateTimeField().to_representation(seen), "version": gateway.device.app_version}
        return out


class LocationSerializer(TenantSerializer):
    gateway = GatewaySerializer(required=False, allow_null=True)

    class Meta:
        model = Location
        fields = ["id", "name", "code", "city", "address", "phone", "manager", "is_active", "gateway", "created_at"]

    def create(self, data):
        require_room(self.context["request"].access.business, "locations")
        gateway = data.pop("gateway", None)
        location = super().create(data)
        self._gateway(location, gateway)
        return location

    def update(self, location, data):
        given = "gateway" in data
        gateway = data.pop("gateway", None)
        location = super().update(location, data)
        if given:
            self._gateway(location, gateway)
        return location

    def validate_gateway(self, gateway):
        device = gateway and gateway.get("device")
        if device and self.instance and device.shop.location_id != self.instance.pk:
            raise serializers.ValidationError("Choose a till at this branch.")
        return gateway

    def _gateway(self, location, gateway):
        if gateway is None:
            LocalGateway.objects.filter(location=location).delete()
        else:
            LocalGateway.objects.update_or_create(
                location=location, defaults={**gateway, "business": location.business}
            )
        location.refresh_from_db()


class LocationViewSet(TenantViewSet):
    queryset = Location.objects.select_related("gateway")
    serializer_class = LocationSerializer
    required_permissions = {**READ_ANY, "*": "cloud.manage_settings"}
    filterset_fields = ["is_active", "city"]
    search_fields = ["name", "code", "city"]


class ShopSerializer(TenantSerializer):
    code = serializers.RegexField(r"^[A-Za-z0-9]{1,8}$", required=False)

    class Meta:
        model = Shop
        fields = [
            "id", "location", "name", "code", "kind", "address", "phone", "manager", "is_main",
            "opening_hours", "is_active", "created_at",
        ]  # fmt: skip
        read_only_fields = ["is_main"]

    def create(self, data):
        return services.create_shop(self.context["request"].access, **data)


class ShopViewSet(TenantViewSet):
    queryset = Shop.objects.all()
    shop_path = "pk"
    serializer_class = ShopSerializer
    required_permissions = {**READ_ANY, "*": "cloud.manage_settings"}
    filterset_fields = ["location", "is_active"]
    search_fields = ["name", "code"]

    def perform_create(self, serializer):
        serializer.save()  # audited by the service


class OnboardLocationSerializer(serializers.ModelSerializer):
    code = serializers.RegexField(r"^[A-Za-z0-9]{1,8}$", required=False)

    class Meta:
        model = Location
        fields = ["name", "code", "city", "address", "phone"]


class OnboardShopSerializer(serializers.ModelSerializer):
    code = serializers.RegexField(r"^[A-Za-z0-9]{1,8}$", required=False)

    class Meta:
        model = Shop
        fields = ["name", "code", "kind", "opening_hours"]


class OnboardBusinessSerializer(BusinessSerializer):
    code = serializers.RegexField(r"^[A-Za-z0-9]{1,6}$", required=False)


class OnboardingSerializer(serializers.Serializer):
    business = OnboardBusinessSerializer()
    location = OnboardLocationSerializer()
    shops = OnboardShopSerializer(many=True, allow_empty=False)


class OnboardingResultSerializer(serializers.Serializer):
    business = BusinessSerializer()
    membership_id = serializers.UUIDField()


class OnboardingView(APIView):
    permission_classes = [IsUser]

    @extend_schema(request=OnboardingSerializer, responses={201: OnboardingResultSerializer})
    def post(self, request):
        s = OnboardingSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        business, owner = services.onboard(request.user.user, **s.validated_data)
        body = OnboardingResultSerializer({"business": business, "membership_id": owner.id})
        return Response(body.data, status=201)
