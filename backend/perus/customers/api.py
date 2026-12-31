from decimal import Decimal

from django.db.models import DecimalField, IntegerField, OuterRef, Subquery, Sum, Value
from django.db.models.functions import Coalesce
from drf_spectacular.utils import extend_schema
from rest_framework import serializers
from rest_framework.decorators import action
from rest_framework.response import Response

from perus.businesses.models import PAYMENT_METHODS
from perus.core.api import TenantSerializer, TenantViewSet

from . import services
from .models import AccountEntry, Consent, Customer, LoyaltyEntry


def _total(model, field, output):
    rows = model.objects.filter(customer=OuterRef("pk")).order_by().values("customer").annotate(v=Sum(field))
    return Coalesce(Subquery(rows.values("v")), Value(0), output_field=output)


class CustomerSerializer(TenantSerializer):
    balance = serializers.DecimalField(14, 2, read_only=True, default=0)
    loyalty_points = serializers.IntegerField(read_only=True, default=0)

    class Meta:
        model = Customer
        fields = [
            "id", "name", "phone", "email", "address", "tax_number", "price_list", "credit_enabled",
            "credit_limit", "balance", "loyalty_points", "notes", "is_active", "created_at",
        ]  # fmt: skip

    def validate(self, data):
        # Cashiers may add customers at the till, but not grant them credit or special prices.
        protected = {"credit_enabled", "credit_limit", "price_list"} & set(data)
        if protected and not self.context["request"].access.has("cloud.manage_customers"):
            raise serializers.ValidationError({f: "You may not set this." for f in protected})
        return data


class AccountEntrySerializer(serializers.ModelSerializer):
    class Meta:
        model = AccountEntry
        fields = ["id", "type", "amount", "transaction", "method", "reference", "membership", "created_at"]


class LoyaltyEntrySerializer(serializers.ModelSerializer):
    class Meta:
        model = LoyaltyEntry
        fields = ["id", "type", "points", "transaction", "reason", "created_at"]


class ConsentSerializer(serializers.ModelSerializer):
    class Meta:
        model = Consent
        fields = ["id", "channel", "purpose", "granted", "source", "membership", "created_at"]
        read_only_fields = ["membership"]


class SettleSerializer(serializers.Serializer):
    amount = serializers.DecimalField(14, 2, min_value=Decimal("0.01"))
    method = serializers.ChoiceField(choices=PAYMENT_METHODS[:6])
    reference = serializers.CharField(max_length=80, required=False)


class PointsSerializer(serializers.Serializer):
    points = serializers.IntegerField()
    reason = serializers.CharField(max_length=160)


class CustomerViewSet(TenantViewSet):
    queryset = Customer.objects.annotate(
        balance=_total(AccountEntry, "amount", DecimalField(max_digits=14, decimal_places=2)),
        loyalty_points=_total(LoyaltyEntry, "points", IntegerField()),
    )
    serializer_class = CustomerSerializer
    required_permissions = {
        "list": ("pos.sell", "cloud.manage_customers"),
        "retrieve": ("pos.sell", "cloud.manage_customers"),
        "create": ("pos.sell", "cloud.manage_customers"),
        "consents": ("pos.sell", "cloud.manage_customers"),
        "*": "cloud.manage_customers",
    }
    http_method_names = ["get", "post", "patch", "head", "options"]
    filterset_fields = ["is_active", "phone", "credit_enabled"]
    search_fields = ["name", "phone", "email"]
    ordering_fields = ["name", "created_at"]

    def _paged(self, rows, serializer):
        return self.get_paginated_response(serializer(self.paginate_queryset(rows), many=True).data)

    @extend_schema(responses=AccountEntrySerializer(many=True))
    @action(detail=True)
    def statement(self, request, pk=None):
        return self._paged(self.get_object().account_entries.all(), AccountEntrySerializer)

    @extend_schema(request=SettleSerializer, responses={201: AccountEntrySerializer})
    @action(detail=True, methods=["post"])
    def payments(self, request, pk=None):
        """Record a back-office payment towards the customer's account."""
        s = SettleSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        entry = services.settle(self.access, self.get_object(), **s.validated_data)
        return Response(AccountEntrySerializer(entry).data, status=201)

    @extend_schema(request=PointsSerializer, responses=LoyaltyEntrySerializer(many=True))
    @action(detail=True, methods=["get", "post"])
    def loyalty(self, request, pk=None):
        customer = self.get_object()
        if request.method == "POST":
            s = PointsSerializer(data=request.data)
            s.is_valid(raise_exception=True)
            services.adjust_points(self.access, customer, s.validated_data["points"], s.validated_data["reason"])
        return self._paged(customer.loyalty_entries.all(), LoyaltyEntrySerializer)

    @extend_schema(request=ConsentSerializer, responses=ConsentSerializer(many=True))
    @action(detail=True, methods=["get", "post"])
    def consents(self, request, pk=None):
        customer = self.get_object()
        if request.method == "POST":
            s = ConsentSerializer(data=request.data)
            s.is_valid(raise_exception=True)
            entry = services.set_consent(self.access, customer, **s.validated_data)
            return Response(ConsentSerializer(entry).data, status=201)
        return self._paged(customer.consents.all(), ConsentSerializer)
