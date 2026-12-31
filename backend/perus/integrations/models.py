from django.db import models

from perus.core.crypto import EncryptedJSONField
from perus.core.models import TenantModel


class ApiKey(TenantModel):
    name = models.CharField(max_length=80)
    prefix = models.CharField(max_length=12, help_text="Shown to help recognise the key")
    key_hash = models.CharField(max_length=64, unique=True)
    scopes = models.JSONField(default=list)
    shop = models.ForeignKey(
        "businesses.Shop", null=True, blank=True, on_delete=models.PROTECT, related_name="+",
        help_text="Limit the key to one shop",
    )  # fmt: skip
    created_by = models.ForeignKey("accounts.Membership", null=True, on_delete=models.PROTECT, related_name="+")
    expires_at = models.DateTimeField(null=True, blank=True)
    last_used_at = models.DateTimeField(null=True)
    revoked_at = models.DateTimeField(null=True)

    class Meta:
        ordering = ["-created_at"]


class WebhookEndpoint(TenantModel):
    url = models.URLField(max_length=500)
    description = models.CharField(max_length=160, blank=True)
    events = models.JSONField(default=list, help_text="Event names, or prefixes such as transaction.*")
    secret = EncryptedJSONField()
    is_active = models.BooleanField(default=True)
    consecutive_failures = models.PositiveIntegerField(default=0)
    disabled_reason = models.CharField(max_length=160, blank=True)

    class Meta:
        ordering = ["-created_at"]


class WebhookDelivery(TenantModel):
    class Status(models.TextChoices):
        QUEUED = "queued"
        DELIVERED = "delivered"
        FAILED = "failed"

    endpoint = models.ForeignKey(WebhookEndpoint, on_delete=models.CASCADE, related_name="deliveries")
    event = models.CharField(max_length=60)
    payload = models.JSONField()
    status = models.CharField(max_length=9, choices=Status.choices, default=Status.QUEUED)
    attempts = models.PositiveSmallIntegerField(default=0)
    next_attempt_at = models.DateTimeField(null=True, db_index=True)
    response_status = models.PositiveSmallIntegerField(null=True)
    error = models.CharField(max_length=240, blank=True)
    delivered_at = models.DateTimeField(null=True)

    class Meta:
        ordering = ["-created_at"]
