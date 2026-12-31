from decimal import Decimal

from drf_spectacular.utils import extend_schema
from rest_framework import serializers
from rest_framework.decorators import action
from rest_framework.response import Response

from perus.core.api import TenantAPIView, TenantReadViewSet
from perus.core.platform import PlatformReadViewSet, PlatformViewSet

from . import services
from .models import FEATURES, LIMITS, Invoice, InvoicePayment, Plan, Subscription, SubscriptionEvent

MANAGE = "cloud.manage_subscription"


class PlanSerializer(serializers.ModelSerializer):
    features = serializers.ListField(child=serializers.ChoiceField(choices=FEATURES), required=False)

    class Meta:
        model = Plan
        fields = [
            "id", "code", "name", "description", "currency", "monthly_price", "annual_price", "trial_days",
            "grace_days", *(f"max_{k}" for k in LIMITS), "features", "is_default", "is_active",
        ]  # fmt: skip


class SubscriptionSerializer(serializers.ModelSerializer):
    plan = PlanSerializer(read_only=True)
    next_plan = PlanSerializer(read_only=True)
    business_name = serializers.CharField(source="business.name", read_only=True)

    class Meta:
        model = Subscription
        fields = [
            "id", "business", "business_name", "plan", "interval", "status", "period_start", "period_end", "next_plan",
            "cancel_at_period_end", "enforced",
        ]  # fmt: skip


class InvoicePaymentSerializer(serializers.ModelSerializer):
    class Meta:
        model = InvoicePayment
        fields = ["id", "amount", "method", "reference", "received_on", "created_at"]


class InvoiceSerializer(serializers.ModelSerializer):
    payments = InvoicePaymentSerializer(many=True, read_only=True)
    plan_name = serializers.CharField(source="plan.name", read_only=True)
    business_name = serializers.CharField(source="business.name", read_only=True)

    class Meta:
        model = Invoice
        fields = [
            "id", "number", "business", "business_name", "plan_name", "description", "amount", "currency", "status",
            "period_start", "period_end", "due_at", "paid_at", "payments", "created_at",
        ]  # fmt: skip


class SubscriptionEventSerializer(serializers.ModelSerializer):
    class Meta:
        model = SubscriptionEvent
        fields = ["id", "type", "data", "actor", "created_at"]


class ChangePlanInput(serializers.Serializer):
    plan = serializers.PrimaryKeyRelatedField(queryset=Plan.objects.filter(is_active=True))
    interval = serializers.ChoiceField(choices=["month", "year"])


def subscription_body(business):
    sub = Subscription.objects.select_related("plan", "next_plan", "business").filter(business=business).first()
    return {
        "subscription": SubscriptionSerializer(sub).data if sub else None,
        "usage": services.usage(business),
        "plans": PlanSerializer(Plan.objects.filter(is_active=True), many=True).data,
    }


class SubscriptionView(TenantAPIView):
    """The business's own subscription, how much of it is used, and what else is on offer."""

    required_permissions = {"get": MANAGE, "post": MANAGE, "patch": MANAGE}

    @extend_schema(responses={200: dict})
    def get(self, request):
        return Response(subscription_body(self.business))

    @extend_schema(request=ChangePlanInput, responses={200: dict})
    def post(self, request):
        """Change plan. Upgrades apply now, downgrades at renewal."""
        s = ChangePlanInput(data=request.data)
        s.is_valid(raise_exception=True)
        invoice = services.change_plan(self.business, actor=self.access.actor_label, **s.validated_data)[1]
        body = subscription_body(self.business)
        return Response({**body, "invoice": InvoiceSerializer(invoice).data if invoice else None})

    @extend_schema(request=None, responses={200: dict})
    def patch(self, request):
        """`{"cancel_at_period_end": true}` stops the renewal; false withdraws that."""
        value = serializers.BooleanField().run_validation(request.data.get("cancel_at_period_end"))
        services.set_cancelled(self.business, value, self.access.actor_label)
        return Response(subscription_body(self.business))


class InvoiceViewSet(TenantReadViewSet):
    queryset = Invoice.objects.select_related("plan", "business").prefetch_related("payments")
    serializer_class = InvoiceSerializer
    required_permissions = {"*": MANAGE}
    filterset_fields = ["status"]


class SubscriptionEventViewSet(TenantReadViewSet):
    queryset = SubscriptionEvent.objects.all()
    serializer_class = SubscriptionEventSerializer
    required_permissions = {"*": MANAGE}


# ---------------------------------------------------------------- Perus staff


class PlatformPlanViewSet(PlatformViewSet):
    queryset = Plan.objects.all()
    serializer_class = PlanSerializer


class RecordPaymentInput(serializers.Serializer):
    amount = serializers.DecimalField(10, 2, min_value=Decimal("0.01"))
    method = serializers.ChoiceField(choices=["bank", "cash", "ecocash", "paynow", "card", "other"])
    reference = serializers.CharField(max_length=80)
    received_on = serializers.DateField()


class PlatformInvoiceViewSet(PlatformReadViewSet):
    queryset = Invoice.objects.select_related("plan", "business").prefetch_related("payments")
    serializer_class = InvoiceSerializer
    filterset_fields = ["status", "business"]
    search_fields = ["number", "business__name"]

    @extend_schema(request=RecordPaymentInput, responses=InvoiceSerializer)
    @action(detail=True, methods=["post"], url_path="record-payment")
    def record_payment(self, request, pk=None):
        s = RecordPaymentInput(data=request.data)
        s.is_valid(raise_exception=True)
        services.record_payment(self.get_object(), staff=request.user.user, **s.validated_data)
        return Response(InvoiceSerializer(self.get_object()).data)


class AdjustInput(serializers.Serializer):
    reason = serializers.CharField(max_length=240)
    period_end = serializers.DateTimeField(required=False)
    enforced = serializers.BooleanField(required=False)
    plan = serializers.PrimaryKeyRelatedField(queryset=Plan.objects.all(), required=False)


class PlatformSubscriptionViewSet(PlatformReadViewSet):
    queryset = Subscription.objects.select_related("plan", "next_plan", "business")
    serializer_class = SubscriptionSerializer
    filterset_fields = ["status", "plan"]
    search_fields = ["business__name"]

    @extend_schema(request=AdjustInput, responses=SubscriptionSerializer)
    @action(detail=True, methods=["post"])
    def adjust(self, request, pk=None):
        s = AdjustInput(data=request.data)
        s.is_valid(raise_exception=True)
        sub = services.adjust(self.get_object().business, request.user.user.email, **s.validated_data)
        return Response(SubscriptionSerializer(sub).data)

    @extend_schema(request=ChangePlanInput, responses=SubscriptionSerializer)
    @action(detail=True, methods=["post"], url_path="change-plan")
    def change_plan(self, request, pk=None):
        s = ChangePlanInput(data=request.data)
        s.is_valid(raise_exception=True)
        sub, _ = services.change_plan(self.get_object().business, actor=request.user.user.email, **s.validated_data)
        return Response(SubscriptionSerializer(sub).data)

    @extend_schema(responses=SubscriptionEventSerializer(many=True))
    @action(detail=True)
    def history(self, request, pk=None):
        rows = SubscriptionEvent.objects.filter(business=self.get_object().business)[:200]
        return Response(SubscriptionEventSerializer(rows, many=True).data)
