from django.http import FileResponse
from django.utils import timezone
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema, extend_schema_field
from rest_framework import serializers, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import NotFound
from rest_framework.parsers import JSONParser, MultiPartParser
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from perus.accounts.models import User
from perus.core.api import TenantReadViewSet
from perus.core.platform import PlatformReadViewSet, PlatformViewSet

from . import services
from .models import Article, Attachment, Incident, Ticket, TicketEvent, TicketMessage

SEE_ALL = "cloud.manage_settings"


class AttachmentSerializer(serializers.ModelSerializer):
    class Meta:
        model = Attachment
        fields = ["id", "name", "size"]


class TicketMessageSerializer(serializers.ModelSerializer):
    author = serializers.SerializerMethodField()
    from_support = serializers.SerializerMethodField()
    attachments = AttachmentSerializer(many=True)

    class Meta:
        model = TicketMessage
        fields = ["id", "author", "from_support", "body", "is_internal", "attachments", "created_at"]

    def get_author(self, obj) -> str:
        return obj.staff.name if obj.staff_id else obj.membership.name

    def get_from_support(self, obj) -> bool:
        return bool(obj.staff_id)


class TicketEventSerializer(serializers.ModelSerializer):
    class Meta:
        model = TicketEvent
        fields = ["actor", "by_staff", "change", "created_at"]


class SupportTicketSerializer(serializers.ModelSerializer):
    opened_by_name = serializers.CharField(source="opened_by.name", read_only=True)

    class Meta:
        model = Ticket
        fields = [
            "id", "number", "subject", "category", "priority", "status", "opened_by_name", "first_response_at",
            "resolved_at", "resolution", "created_at", "updated_at",
        ]  # fmt: skip


class SupportTicketDetailSerializer(SupportTicketSerializer):
    messages = serializers.SerializerMethodField()

    class Meta(SupportTicketSerializer.Meta):
        fields = [*SupportTicketSerializer.Meta.fields, "messages"]

    @extend_schema_field(TicketMessageSerializer(many=True))
    def get_messages(self, ticket):
        rows = ticket.messages.filter(is_internal=False).select_related("staff", "membership")
        return TicketMessageSerializer(rows.prefetch_related("attachments"), many=True).data


class Files(serializers.ListField):
    child = serializers.FileField()


class OpenTicketInput(serializers.Serializer):
    subject = serializers.CharField(max_length=160)
    body = serializers.CharField(max_length=10000)
    category = serializers.ChoiceField(choices=Ticket.Category.choices, required=False)
    priority = serializers.ChoiceField(choices=Ticket.Priority.choices, required=False)
    files = Files(required=False)


class ReplyInput(serializers.Serializer):
    body = serializers.CharField(max_length=10000)
    files = Files(required=False)


def validated(schema, request):
    s = schema(data=request.data)
    s.is_valid(raise_exception=True)
    return s.validated_data


def send(attachment):
    # Always a download, never shown inline, so an uploaded file cannot run as a page of ours.
    return FileResponse(
        attachment.file.open("rb"), as_attachment=True, filename=attachment.name, content_type="application/octet-stream"
    )


class TicketViewSet(TenantReadViewSet):
    """Support tickets. Staff see their own; people who manage the business see all of them."""

    queryset = Ticket.objects.select_related("opened_by")
    serializer_class = SupportTicketSerializer
    required_permissions = {"*": None}
    parser_classes = [JSONParser, MultiPartParser]
    filterset_fields = ["status", "category", "priority"]
    search_fields = ["subject", "messages__body"]

    def get_queryset(self):
        qs = super().get_queryset()
        if getattr(self, "swagger_fake_view", False) or self.access.has(SEE_ALL):
            return qs.distinct()
        return qs.filter(opened_by=self.access.membership).distinct()

    @extend_schema(responses=SupportTicketDetailSerializer)
    def retrieve(self, request, pk=None):
        return Response(SupportTicketDetailSerializer(self.get_object()).data)

    @extend_schema(request=OpenTicketInput, responses={201: SupportTicketDetailSerializer})
    def create(self, request):
        ticket = services.open_ticket(self.access, **validated(OpenTicketInput, request))
        return Response(SupportTicketDetailSerializer(ticket).data, status=201)

    @extend_schema(request=ReplyInput, responses=SupportTicketDetailSerializer)
    @action(detail=True, methods=["post"])
    def reply(self, request, pk=None):
        ticket = self.get_object()
        services.customer_reply(self.access, ticket, **validated(ReplyInput, request))
        return Response(SupportTicketDetailSerializer(self.get_object()).data)

    @extend_schema(request=None, responses=SupportTicketDetailSerializer)
    @action(detail=True, methods=["post"])
    def close(self, request, pk=None):
        return Response(SupportTicketDetailSerializer(services.customer_close(self.access, self.get_object())).data)

    @extend_schema(responses={200: OpenApiTypes.BINARY})
    @action(detail=True, url_path=r"attachments/(?P<file_id>[0-9a-f-]{36})")
    def attachment(self, request, pk=None, file_id=None):
        row = Attachment.objects.filter(
            pk=file_id, message__ticket=self.get_object(), message__is_internal=False
        ).first()
        if not row:
            raise NotFound()
        return send(row)


# ---------------------------------------------------------------- Perus staff


class PlatformTicketSerializer(SupportTicketSerializer):
    business_name = serializers.CharField(source="business.name", read_only=True)
    assignee_name = serializers.CharField(source="assignee.name", read_only=True, default=None)

    class Meta(SupportTicketSerializer.Meta):
        fields = [*SupportTicketSerializer.Meta.fields, "business", "business_name", "assignee", "assignee_name"]


class PlatformTicketDetailSerializer(PlatformTicketSerializer):
    messages = TicketMessageSerializer(many=True)
    events = TicketEventSerializer(many=True)

    class Meta(PlatformTicketSerializer.Meta):
        fields = [*PlatformTicketSerializer.Meta.fields, "messages", "events"]


class StaffReplyInput(ReplyInput):
    internal = serializers.BooleanField(default=False)


class StaffUpdateInput(serializers.Serializer):
    status = serializers.ChoiceField(choices=Ticket.Status.choices, required=False)
    priority = serializers.ChoiceField(choices=Ticket.Priority.choices, required=False)
    category = serializers.ChoiceField(choices=Ticket.Category.choices, required=False)
    assignee = serializers.PrimaryKeyRelatedField(
        queryset=User.objects.filter(is_active=True), required=False, allow_null=True
    )
    resolution = serializers.CharField(max_length=5000, required=False)


class PlatformTicketViewSet(PlatformReadViewSet):
    queryset = Ticket.objects.select_related("opened_by", "business", "assignee")
    serializer_class = PlatformTicketSerializer
    parser_classes = [JSONParser, MultiPartParser]
    filterset_fields = {
        "status": ["exact"], "category": ["exact"], "priority": ["exact"], "business": ["exact"],
        "assignee": ["exact", "isnull"],
    }  # fmt: skip
    search_fields = ["subject", "business__name"]

    def _detail(self, ticket):
        return Response(PlatformTicketDetailSerializer(ticket).data)

    @extend_schema(responses=PlatformTicketDetailSerializer)
    def retrieve(self, request, pk=None):
        return self._detail(self.get_object())

    @extend_schema(request=StaffUpdateInput, responses=PlatformTicketDetailSerializer)
    def partial_update(self, request, pk=None):
        services.staff_update(request.user.user, self.get_object(), **validated(StaffUpdateInput, request))
        return self._detail(self.get_object())

    @extend_schema(request=StaffReplyInput, responses=PlatformTicketDetailSerializer)
    @action(detail=True, methods=["post"])
    def reply(self, request, pk=None):
        services.staff_reply(request.user.user, self.get_object(), **validated(StaffReplyInput, request))
        return self._detail(self.get_object())

    @extend_schema(responses={200: OpenApiTypes.BINARY})
    @action(detail=True, url_path=r"attachments/(?P<file_id>[0-9a-f-]{36})")
    def attachment(self, request, pk=None, file_id=None):
        row = Attachment.objects.filter(pk=file_id, message__ticket=self.get_object()).first()
        if not row:
            raise NotFound()
        return send(row)


class ArticleSerializer(serializers.ModelSerializer):
    class Meta:
        model = Article
        fields = ["id", "slug", "kind", "title", "body", "topic", "is_published", "sort_order", "updated_at"]


class PlatformArticleViewSet(PlatformViewSet):
    queryset = Article.objects.all()
    search_fields = ["title", "body", "topic"]
    serializer_class = ArticleSerializer


class ArticleViewSet(viewsets.ReadOnlyModelViewSet):
    """Knowledge base, FAQ and troubleshooting. Readable without signing in, so it works when sign-in fails."""

    permission_classes = [AllowAny]
    authentication_classes = []
    queryset = Article.objects.filter(is_published=True)
    serializer_class = ArticleSerializer
    lookup_field = "slug"
    filterset_fields = ["kind", "topic"]
    search_fields = ["title", "body"]


class IncidentSerializer(serializers.ModelSerializer):
    class Meta:
        model = Incident
        fields = ["id", "title", "body", "impact", "component", "starts_at", "resolved_at"]


class PlatformIncidentViewSet(PlatformViewSet):
    queryset = Incident.objects.all()
    serializer_class = IncidentSerializer


class StatusView(APIView):
    """Current and recent incidents."""

    permission_classes = [AllowAny]
    authentication_classes = []

    @extend_schema(responses={200: dict})
    def get(self, request):
        now = timezone.now()
        current = Incident.objects.filter(resolved_at=None, starts_at__lte=now)
        worst = next((i for i in ("outage", "degraded", "maintenance") if current.filter(impact=i).exists()), None)
        return Response({
            "status": worst or "operational",
            "current": IncidentSerializer(current, many=True).data,
            "planned": IncidentSerializer(Incident.objects.filter(resolved_at=None, starts_at__gt=now), many=True).data,
            "recent": IncidentSerializer(Incident.objects.exclude(resolved_at=None)[:10], many=True).data,
        })  # fmt: skip
