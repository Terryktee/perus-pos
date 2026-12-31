from django.utils import timezone
from drf_spectacular.utils import extend_schema
from rest_framework import generics, serializers
from rest_framework.decorators import action
from rest_framework.response import Response

from perus.accounts.api import IsUser
from perus.core.api import TenantReadViewSet
from perus.core.errors import DomainError
from perus.core.platform import PlatformViewSet

from . import services
from .models import Announcement, Notification, Preference


class NotificationSerializer(serializers.ModelSerializer):
    class Meta:
        model = Notification
        fields = ["id", "kind", "title", "body", "link", "read_at", "created_at"]


class NotificationViewSet(TenantReadViewSet):
    """The caller's own notices."""

    queryset = Notification.objects.all()
    serializer_class = NotificationSerializer
    required_permissions = {"*": None}
    filterset_fields = {"read_at": ["isnull"], "kind": ["exact"]}

    def get_queryset(self):
        qs = super().get_queryset()
        if getattr(self, "swagger_fake_view", False):
            return qs
        return qs.filter(membership=self.access.membership)

    @extend_schema(request=None, responses={204: None})
    @action(detail=False, methods=["post"], url_path="read-all")
    def read_all(self, request):
        self.get_queryset().filter(read_at=None).update(read_at=timezone.now())
        return Response(status=204)

    @extend_schema(request=None, responses=NotificationSerializer)
    @action(detail=True, methods=["post"])
    def read(self, request, pk=None):
        row = self.get_object()
        row.read_at = row.read_at or timezone.now()
        row.save()
        return Response(NotificationSerializer(row).data)


class PreferenceSerializer(serializers.ModelSerializer):
    class Meta:
        model = Preference
        fields = ["product_announcements", "announcement_email", "support_email"]


class PreferenceView(generics.RetrieveUpdateAPIView):
    permission_classes = [IsUser]
    serializer_class = PreferenceSerializer
    http_method_names = ["get", "patch"]

    def get_object(self):
        return Preference.objects.get_or_create(user=self.request.user.user)[0]


class AnnouncementSerializer(serializers.ModelSerializer):
    industries = serializers.ListField(
        child=serializers.ChoiceField(choices=["retail", "restaurant", "boutique"]), required=False
    )

    class Meta:
        model = Announcement
        fields = [
            "id", "title", "body", "category", "link", "industries", "by_email", "publish_at", "published_at",
            "recipients", "created_at",
        ]  # fmt: skip
        read_only_fields = ["published_at", "recipients"]


class AnnouncementViewSet(PlatformViewSet):
    queryset = Announcement.objects.all()
    serializer_class = AnnouncementSerializer
    filterset_fields = ["category"]

    def perform_create(self, serializer):
        serializer.save(created_by=self.request.user.user)

    def perform_update(self, serializer):
        if serializer.instance.published_at:
            raise DomainError("already_published", "A published announcement cannot be changed.")
        serializer.save()

    @extend_schema(request=None, responses=AnnouncementSerializer)
    @action(detail=True, methods=["post"])
    def publish(self, request, pk=None):
        return Response(AnnouncementSerializer(services.publish(self.get_object())).data)
