from django.db import models

from perus.core.models import TenantModel


class SyncOperation(TenantModel):
    """One thing a till did, uploaded once it had a connection. Kept so nothing disappears silently."""

    class Status(models.TextChoices):
        ACCEPTED = "accepted"
        REJECTED = "rejected"  # stored with its payload for a person to resolve; the till may retry
        RESOLVED = "resolved"

    device = models.ForeignKey("devices.Device", on_delete=models.PROTECT, related_name="operations")
    operation_id = models.UUIDField()
    type = models.CharField(max_length=20)
    status = models.CharField(max_length=8, choices=Status.choices)
    membership = models.ForeignKey("accounts.Membership", null=True, on_delete=models.PROTECT, related_name="+")
    occurred_at = models.DateTimeField(null=True)
    payload = models.JSONField()
    result_id = models.UUIDField(null=True)
    error = models.JSONField(null=True)
    resolution = models.CharField(max_length=240, blank=True)

    class Meta:
        ordering = ["-created_at"]
        constraints = [models.UniqueConstraint(fields=["business", "operation_id"], name="uniq_sync_operation")]
