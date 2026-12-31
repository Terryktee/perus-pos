from urllib.parse import urlsplit

from django.utils import timezone
from drf_spectacular.utils import extend_schema
from rest_framework import serializers
from rest_framework.decorators import action
from rest_framework.response import Response

from perus.accounts.permissions import API_KEY_SCOPES
from perus.audit.services import record
from perus.businesses.models import Shop
from perus.core.api import TenantReadViewSet, TenantSerializer, TenantViewSet, tenant_pk
from perus.core.crypto import hash_token, new_token

from .events import EVENTS, subscribed
from .models import ApiKey, WebhookDelivery, WebhookEndpoint

MANAGE = "cloud.manage_integrations"


class ApiKeySerializer(TenantSerializer):
    scopes = serializers.ListField(child=serializers.ChoiceField(choices=API_KEY_SCOPES), allow_empty=False)
    shop = tenant_pk(Shop, required=False, allow_null=True)

    class Meta:
        model = ApiKey
        fields = [
            "id", "name", "prefix", "scopes", "shop", "created_by", "expires_at", "last_used_at", "revoked_at", "created_at",
        ]  # fmt: skip
        read_only_fields = ["prefix", "created_by", "last_used_at", "revoked_at"]

    def validate(self, data):
        access = self.context["request"].access
        beyond = set(data["scopes"]) - access.permissions
        if beyond:
            raise serializers.ValidationError({"scopes": "You cannot grant scopes you do not hold."})
        if access.shop_ids is not None and not data.get("shop"):
            raise serializers.ValidationError({"shop": "Choose one of your shops."})
        return data


class ApiKeyCreatedSerializer(ApiKeySerializer):
    key = serializers.CharField(read_only=True, help_text="Shown once")

    class Meta(ApiKeySerializer.Meta):
        fields = [*ApiKeySerializer.Meta.fields, "key"]


class ApiKeyViewSet(TenantViewSet):
    plan_feature = "integrations"
    queryset = ApiKey.objects.all()
    serializer_class = ApiKeySerializer
    required_permissions = {"*": MANAGE}
    http_method_names = ["get", "post", "delete", "head", "options"]

    @extend_schema(responses={201: ApiKeyCreatedSerializer})
    def create(self, request, *args, **kwargs):
        s = self.get_serializer(data=request.data)
        s.is_valid(raise_exception=True)
        raw = new_token("pk")
        key = s.save(key_hash=hash_token(raw), prefix=raw[:9], created_by=self.access.membership)
        record(self.access, "api_key.created", key, {"scopes": key.scopes})
        return Response({**s.data, "key": raw}, status=201)

    def perform_destroy(self, instance):
        instance.revoked_at = instance.revoked_at or timezone.now()
        instance.save()
        self._audit("revoked", instance)


class WebhookEndpointSerializer(TenantSerializer):
    events = serializers.ListField(child=serializers.CharField(max_length=60), allow_empty=False)

    class Meta:
        model = WebhookEndpoint
        fields = [
            "id", "url", "description", "events", "is_active", "consecutive_failures", "disabled_reason", "created_at",
        ]  # fmt: skip
        read_only_fields = ["consecutive_failures", "disabled_reason"]

    def validate_url(self, value):
        parts = urlsplit(value)
        if parts.scheme != "https" or parts.username or parts.password:
            raise serializers.ValidationError("Use an https address without credentials.")
        return value  # the address itself is checked at every delivery, when it is resolved

    def validate_events(self, value):
        unknown = [p for p in value if not any(subscribed([p], e) for e in EVENTS)]
        if unknown:
            raise serializers.ValidationError(f"Unknown events: {', '.join(unknown)}.")
        return value

    def update(self, instance, data):
        if data.get("is_active"):
            instance.consecutive_failures, instance.disabled_reason = 0, ""
        return super().update(instance, data)


class WebhookCreatedSerializer(WebhookEndpointSerializer):
    secret = serializers.CharField(read_only=True, help_text="Shown once; verifies X-Perus-Signature")

    class Meta(WebhookEndpointSerializer.Meta):
        fields = [*WebhookEndpointSerializer.Meta.fields, "secret"]


class DeliverySerializer(serializers.ModelSerializer):
    class Meta:
        model = WebhookDelivery
        fields = [
            "id", "endpoint", "event", "payload", "status", "attempts", "next_attempt_at", "response_status",
            "error", "delivered_at", "created_at",
        ]  # fmt: skip


class WebhookEndpointViewSet(TenantViewSet):
    plan_feature = "integrations"
    queryset = WebhookEndpoint.objects.all()
    serializer_class = WebhookEndpointSerializer
    required_permissions = {"*": MANAGE}

    @extend_schema(responses={201: WebhookCreatedSerializer})
    def create(self, request, *args, **kwargs):
        s = self.get_serializer(data=request.data)
        s.is_valid(raise_exception=True)
        secret = new_token("whsec")
        endpoint = s.save(secret=secret)
        record(self.access, "webhook.created", endpoint, {"url": endpoint.url})
        return Response({**s.data, "secret": secret}, status=201)

    @extend_schema(responses={200: list[str]})
    @action(detail=False, pagination_class=None)
    def events(self, request):
        return Response(EVENTS)


class WebhookDeliveryViewSet(TenantReadViewSet):
    queryset = WebhookDelivery.objects.all()
    serializer_class = DeliverySerializer
    required_permissions = {"*": MANAGE}
    filterset_fields = ["endpoint", "status", "event"]

    @extend_schema(request=None, responses=DeliverySerializer)
    @action(detail=True, methods=["post"])
    def retry(self, request, pk=None):
        delivery = self.get_object()
        delivery.status, delivery.attempts, delivery.next_attempt_at = "queued", 0, timezone.now()
        delivery.save()
        return Response(DeliverySerializer(delivery).data)
