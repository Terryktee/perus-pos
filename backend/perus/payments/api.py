from decimal import Decimal

from django.http import Http404, HttpResponse
from django.shortcuts import render
from drf_spectacular.utils import extend_schema
from rest_framework import serializers
from rest_framework.decorators import action
from rest_framework.exceptions import NotFound
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from perus.businesses.models import Shop
from perus.core.api import TenantAPIView, TenantReadViewSet, TenantSerializer, TenantViewSet, tenant_pk
from perus.core.errors import DomainError

from . import services
from .models import PaymentIntent, PaymentRefund, ProviderAccount
from .providers import PROVIDERS, InvalidCallback, ProviderUnavailable

MANAGE = "cloud.manage_payments"


class ProviderAccountSerializer(TenantSerializer):
    credentials = serializers.DictField(child=serializers.CharField(max_length=200), write_only=True)

    class Meta:
        model = ProviderAccount
        fields = ["id", "provider", "name", "currency", "is_live", "credentials", "is_active", "priority", "created_at"]

    def validate(self, data):
        provider = data.get("provider") or self.instance.provider
        if self.instance and provider != self.instance.provider:
            raise serializers.ValidationError({"provider": "Add a new account to change provider."})
        if "credentials" in data:
            fields, extra = PROVIDERS[provider].credential_fields, PROVIDERS[provider].optional_fields
            given = {k for k, v in data["credentials"].items() if v}
            if set(fields) - given or given - set(fields) - set(extra):
                raise serializers.ValidationError({"credentials": f"Expected exactly: {', '.join(fields)}."})
        return data


class ProviderAccountViewSet(TenantViewSet):
    """Merchant accounts. Credentials are encrypted at rest and never returned."""

    queryset = ProviderAccount.objects.all()
    serializer_class = ProviderAccountSerializer
    required_permissions = {"*": MANAGE}
    http_method_names = ["get", "post", "patch", "head", "options"]
    audit_name = "provider_account"

    def _audit(self, verb, obj, changes=None):
        super()._audit(verb, obj, {"fields": sorted(changes)} if changes else None)  # never log secrets


class IntentSerializer(serializers.ModelSerializer):
    class Meta:
        model = PaymentIntent
        fields = [
            "id", "client_id", "shop", "method", "amount", "currency", "phone", "status", "reference",
            "provider_reference", "instructions", "failure", "confirmed_at", "created_at",
        ]  # fmt: skip


class IntentInput(serializers.Serializer):
    client_id = serializers.UUIDField()
    shop = tenant_pk(Shop)
    method = serializers.ChoiceField(choices=["ecocash", "innbucks", "card"])
    amount = serializers.DecimalField(14, 2, min_value=Decimal("0.01"))
    phone = serializers.RegexField(r"^0?7\d{8}$|^\+?2637\d{8}$", required=False)

    def validate_phone(self, value):
        digits = value.lstrip("+")
        return "0" + digits[3:] if digits.startswith("263") else digits.zfill(10)


class PaymentIntentViewSet(TenantReadViewSet):
    """Collect a wallet payment. Create, poll until `succeeded`, then use it as a tender."""

    queryset = PaymentIntent.objects.select_related("account", "business")
    shop_path = "shop"
    serializer_class = IntentSerializer
    required_permissions = {"*": ("pos.sell", MANAGE)}
    filterset_fields = {"status": ["exact"], "shop": ["exact"], "method": ["exact"], "created_at": ["gte", "lt"]}
    search_fields = ["reference", "provider_reference", "phone"]

    @extend_schema(request=IntentInput, responses={201: IntentSerializer})
    def create(self, request):
        s = IntentInput(data=request.data, context=self.get_serializer_context())
        s.is_valid(raise_exception=True)
        return Response(IntentSerializer(services.initiate(self.access, **s.validated_data)).data, status=201)

    @extend_schema(request=None, responses=IntentSerializer)
    @action(detail=True, methods=["post"])
    def refresh(self, request, pk=None):
        """Look the payment up at the provider now."""
        try:
            return Response(IntentSerializer(services.refresh(self.get_object())).data)
        except ProviderUnavailable as exc:
            raise DomainError("provider_unavailable", str(exc), status_code=503) from exc


class ProvidersView(TenantAPIView):
    """Which providers can be connected, and what each one needs and supports."""

    required_permissions = {"get": MANAGE}

    @extend_schema(responses={200: dict})
    def get(self, request):
        return Response({
            "providers": [
                {
                    "provider": key, "name": ProviderAccount.Provider(key).label, "methods": sorted(p.methods),
                    "fields": p.credential_fields, "optional_fields": p.optional_fields,
                    "refunds": "api" if p.supports_refunds else "manual",
                }
                for key, p in PROVIDERS.items()
            ]
        })  # fmt: skip


def pay_page(request, pk):
    """The page behind a card payment link or QR. The card form itself belongs to the gateway."""
    intent = PaymentIntent.objects.select_related("account", "business").filter(pk=pk, method="card").first()
    if not intent:
        raise Http404
    if request.GET.get("id") and intent.status == "pending":  # the gateway sends the customer back with an id
        try:
            intent = services.refresh(intent)
        except ProviderUnavailable:
            pass
    script = intent.instructions.get("script", "")
    origin = "/".join(script.split("/")[:3])
    response = render(request, "payments/pay.html", {"intent": intent, "returned": bool(request.GET.get("id"))})
    response["Content-Security-Policy"] = (
        f"default-src 'none'; script-src {origin} 'unsafe-inline' 'unsafe-eval'; style-src {origin} 'unsafe-inline'; "
        f"img-src {origin} data:; font-src {origin}; connect-src {origin}; frame-src https:; form-action https: 'self'; "
        "base-uri 'none'; frame-ancestors 'none'"
    )
    response["Referrer-Policy"] = "no-referrer"
    response["Cache-Control"] = "no-store"
    return response


class RefundSerializer(serializers.ModelSerializer):
    class Meta:
        model = PaymentRefund
        fields = [
            "id", "intent", "transaction", "amount", "status", "provider_reference", "note", "completed_by",
            "completed_at", "created_at",
        ]  # fmt: skip


class CompleteRefundInput(serializers.Serializer):
    succeeded = serializers.BooleanField()
    provider_reference = serializers.CharField(max_length=80, required=False)
    note = serializers.CharField(max_length=240, required=False)


class PaymentRefundViewSet(TenantReadViewSet):
    queryset = PaymentRefund.objects.all()
    shop_path = "transaction__shop"
    serializer_class = RefundSerializer
    required_permissions = {"*": MANAGE}
    filterset_fields = ["status", "intent"]

    @extend_schema(request=CompleteRefundInput, responses=RefundSerializer)
    @action(detail=True, methods=["post"])
    def complete(self, request, pk=None):
        """Record the outcome of a refund made in the provider's portal."""
        s = CompleteRefundInput(data=request.data)
        s.is_valid(raise_exception=True)
        return Response(RefundSerializer(services.complete_refund(self.access, self.get_object(), **s.validated_data)).data)


class PeriodInput(serializers.Serializer):
    start = serializers.DateTimeField()
    end = serializers.DateTimeField()

    def validate(self, data):
        if not 0 < (data["end"] - data["start"]).total_seconds() <= 31 * 86400:
            raise serializers.ValidationError("Choose a period of up to 31 days.")
        return data


class ReconcileView(TenantAPIView):
    required_permissions = {"post": MANAGE}

    @extend_schema(request=PeriodInput, responses={200: dict})
    def post(self, request):
        s = PeriodInput(data=request.data)
        s.is_valid(raise_exception=True)
        return Response(services.reconcile(self.access, **s.validated_data))


class PaymentCallbackView(APIView):
    """Provider callbacks. Authenticated by the provider's signature, not by a login."""

    authentication_classes = []
    permission_classes = [AllowAny]
    parser_classes = []
    throttle_scope = "webhook"

    @extend_schema(request=None, responses={200: None})
    def post(self, request, pk):
        intent = PaymentIntent.objects.select_related("account", "business").filter(pk=pk).first()
        if not intent:
            raise NotFound()
        try:
            services.handle_callback(intent, request._request.body, request.headers)
        except InvalidCallback as exc:
            raise DomainError("invalid_signature", str(exc), status_code=400) from exc
        return HttpResponse(status=200)
