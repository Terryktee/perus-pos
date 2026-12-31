import json

from django.http import HttpResponse
from django.shortcuts import render
from django.utils.crypto import constant_time_compare
from django.views.decorators.csrf import csrf_exempt
from drf_spectacular.utils import extend_schema
from rest_framework import serializers
from rest_framework.decorators import action
from rest_framework.exceptions import NotFound, PermissionDenied
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from perus.core.api import TenantReadViewSet, TenantSerializer, TenantViewSet, tenant_pk
from perus.core.errors import DomainError
from perus.customers.models import Customer
from perus.payments.api import PeriodInput
from perus.sales.models import Transaction

from . import services
from .channels import CHANNELS, WhatsAppChannel
from .models import BouncedAddress, ChannelAccount, Message, MessageEvent, Template

MANAGE = "cloud.manage_messaging"


class ChannelAccountSerializer(TenantSerializer):
    credentials = serializers.DictField(child=serializers.CharField(max_length=500), write_only=True, required=False)

    class Meta:
        model = ChannelAccount
        fields = ["id", "channel", "name", "sender", "credentials", "is_active", "created_at"]

    def validate(self, data):
        channel = data.get("channel") or self.instance.channel
        if self.instance and channel != self.instance.channel:
            raise serializers.ValidationError({"channel": "Add a new account to change channel."})
        given = data.get("credentials")
        if given is None and not self.instance and channel == "whatsapp":
            given = data["credentials"] = {}
        if given is not None and (given or channel == "whatsapp"):
            fields, extra = CHANNELS[channel].credential_fields, CHANNELS[channel].optional_fields
            filled = {k for k, v in given.items() if v}
            if set(fields) - filled or filled - {*fields, *extra}:
                also = f" and perhaps {', '.join(extra)}" if extra else ""
                raise serializers.ValidationError({"credentials": f"Expected {', '.join(fields)}{also}."})
        return data


class ChannelAccountViewSet(TenantViewSet):
    """Tenant-specific senders. Credentials are encrypted at rest and never returned."""

    plan_feature = "messaging"
    queryset = ChannelAccount.objects.all()
    serializer_class = ChannelAccountSerializer
    required_permissions = {"*": MANAGE}
    http_method_names = ["get", "post", "patch", "head", "options"]

    def _audit(self, verb, obj, changes=None):
        super()._audit(verb, obj, {"fields": sorted(changes)} if changes else None)  # never log secrets


class BouncedAddressSerializer(serializers.ModelSerializer):
    class Meta:
        model = BouncedAddress
        fields = ["id", "channel", "address", "reason", "customer", "created_at"]


class BouncedAddressViewSet(TenantViewSet):
    """Addresses mail came back from. Remove one after correcting it."""

    queryset = BouncedAddress.objects.all()
    serializer_class = BouncedAddressSerializer
    required_permissions = {"*": MANAGE}
    http_method_names = ["get", "delete", "head", "options"]
    search_fields = ["address"]


class TemplateSerializer(TenantSerializer):
    class Meta:
        model = Template
        fields = [
            "id", "name", "channel", "purpose", "language", "subject", "body", "provider_name", "is_active", "created_at",
        ]  # fmt: skip


class TemplateViewSet(TenantViewSet):
    queryset = Template.objects.all()
    serializer_class = TemplateSerializer
    required_permissions = {"list": (MANAGE, "pos.sell"), "retrieve": (MANAGE, "pos.sell"), "*": MANAGE}
    filterset_fields = ["channel", "purpose", "is_active"]
    search_fields = ["name", "body"]


class EventSerializer(serializers.ModelSerializer):
    class Meta:
        model = MessageEvent
        fields = ["status", "created_at"]


class MessageSerializer(serializers.ModelSerializer):
    events = EventSerializer(many=True)

    class Meta:
        model = Message
        fields = [
            "id", "channel", "template", "customer", "purpose", "recipient", "subject", "body", "status",
            "attempts", "error", "sent_at", "created_at", "events",
        ]  # fmt: skip


class SendInput(serializers.Serializer):
    template = tenant_pk(Template)
    customer = tenant_pk(Customer)
    variables = serializers.DictField(child=serializers.CharField(max_length=1000), required=False)
    dedupe_key = serializers.CharField(max_length=120, required=False)


class SendReceiptInput(serializers.Serializer):
    transaction = tenant_pk(Transaction, shop_path="shop")
    template = tenant_pk(Template)
    customer = tenant_pk(Customer, required=False)


class BroadcastInput(serializers.Serializer):
    template = tenant_pk(Template)
    customers = tenant_pk(Customer, many=True, allow_empty=False)
    variables = serializers.DictField(child=serializers.CharField(max_length=1000), required=False)

    def validate_customers(self, value):
        if len(value) > 1000:
            raise serializers.ValidationError("Send to at most 1000 customers at a time.")
        return value


class MessageViewSet(TenantReadViewSet):
    """Communication history, and sending. Messages queue and the worker sends them."""

    queryset = Message.objects.prefetch_related("events")
    serializer_class = MessageSerializer
    required_permissions = {"receipt": ("pos.sell", MANAGE), "*": MANAGE}
    filterset_fields = {"customer": ["exact"], "channel": ["exact"], "status": ["exact"], "purpose": ["exact"], "created_at": ["gte", "lt"]}
    search_fields = ["recipient", "subject"]

    def _input(self, serializer_class):
        s = serializer_class(data=self.request.data, context=self.get_serializer_context())
        s.is_valid(raise_exception=True)
        return s.validated_data

    @extend_schema(request=SendInput, responses={201: MessageSerializer})
    def create(self, request):
        return Response(MessageSerializer(services.enqueue(self.access, **self._input(SendInput))).data, status=201)

    @extend_schema(request=SendReceiptInput, responses={201: MessageSerializer})
    @action(detail=False, methods=["post"])
    def receipt(self, request):
        data = self._input(SendReceiptInput)
        message = services.send_receipt(self.access, data["transaction"], data["template"], data.get("customer"))
        return Response(MessageSerializer(message).data, status=201)

    @extend_schema(request=BroadcastInput, responses={200: dict})
    @action(detail=False, methods=["post"])
    def broadcast(self, request):
        """Send one template to many customers. Those who have not opted in are skipped."""
        return Response(services.broadcast(self.access, **self._input(BroadcastInput)))


    @extend_schema(parameters=[PeriodInput], responses={200: dict})
    @action(detail=False)
    def stats(self, request):
        """What was sent, delivered, read, failed and suppressed in a period."""
        s = PeriodInput(data=request.query_params)
        s.is_valid(raise_exception=True)
        return Response(services.stats(self.business, **s.validated_data))


@csrf_exempt
def unsubscribe_page(request, token):
    """One click for mail programs (POST), one confirmation for people: link scanners only ever GET."""
    from django.core import signing

    try:
        services.UNSUBSCRIBE.unsign(token)
    except signing.BadSignature:
        return HttpResponse("This link is not valid.", status=404, content_type="text/plain")
    if request.method == "POST":
        services.unsubscribe(token)
    return render(request, "messaging/unsubscribe.html", {"done": request.method == "POST"})


class WhatsAppWebhookView(APIView):
    """Meta calls this. GET proves ownership; POST bodies are signed with the app secret."""

    authentication_classes = []
    permission_classes = [AllowAny]
    parser_classes = []
    throttle_scope = "webhook"

    def _account(self, pk):
        account = ChannelAccount.objects.select_related("business").filter(pk=pk, channel="whatsapp", is_active=True).first()
        if not account:
            raise NotFound()
        return account

    @extend_schema(responses={200: str})
    def get(self, request, pk):
        q, account = request.query_params, self._account(pk)
        if q.get("hub.mode") != "subscribe" or not constant_time_compare(
            q.get("hub.verify_token", ""), account.credentials["verify_token"]
        ):
            raise PermissionDenied("The verify token does not match.")
        return HttpResponse(q.get("hub.challenge", ""), content_type="text/plain")

    @extend_schema(request=None, responses={200: None})
    def post(self, request, pk):
        account, body = self._account(pk), request._request.body
        if not WhatsAppChannel(account).valid_signature(body, request.headers.get("X-Hub-Signature-256")):
            raise DomainError("invalid_signature", "The signature does not match.", status_code=400)
        try:
            payload = json.loads(body)
        except ValueError as exc:
            raise DomainError("invalid_body", "Expected JSON.", status_code=400) from exc
        services.handle_whatsapp(account, payload)
        return HttpResponse(status=200)
