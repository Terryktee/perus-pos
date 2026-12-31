from rest_framework import serializers

from perus.core.api import TenantReadViewSet

from .models import AuditEvent


class AuditEventSerializer(serializers.ModelSerializer):
    class Meta:
        model = AuditEvent
        fields = ["id", "created_at", "actor", "membership", "device", "action", "object_type", "object_id", "data"]


class AuditEventViewSet(TenantReadViewSet):
    queryset = AuditEvent.objects.all()
    serializer_class = AuditEventSerializer
    required_permissions = {"*": "cloud.view_audit"}
    filterset_fields = {
        "action": ["exact", "startswith"],
        "membership": ["exact"],
        "object_id": ["exact"],
        "created_at": ["gte", "lt"],
    }
    search_fields = ["actor", "action"]
