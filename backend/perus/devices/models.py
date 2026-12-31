from django.db import models

from perus.core.models import TenantModel


class Device(TenantModel):
    """One computer bound to exactly one shop."""

    class Kind(models.TextChoices):
        POS = "pos"
        KDS = "kds"
        BACK_OFFICE = "back_office"

    class Status(models.TextChoices):
        PENDING = "pending"
        ACTIVE = "active"
        REVOKED = "revoked"

    shop = models.ForeignKey("businesses.Shop", on_delete=models.PROTECT, related_name="devices")
    name = models.CharField(max_length=120)
    kind = models.CharField(max_length=12, choices=Kind.choices, default=Kind.POS)
    status = models.CharField(max_length=8, choices=Status.choices, default=Status.PENDING)
    hardware_id = models.CharField(max_length=80, blank=True)
    platform = models.CharField(max_length=20, blank=True)
    app_version = models.CharField(max_length=20, blank=True)
    pairing_hash = models.CharField(max_length=64, blank=True, db_index=True)
    pairing_expires_at = models.DateTimeField(null=True, blank=True)
    token_hash = models.CharField(max_length=64, null=True, unique=True)
    token_issued_at = models.DateTimeField(null=True)
    paired_at = models.DateTimeField(null=True)
    registered_by = models.ForeignKey(
        "accounts.Membership", null=True, on_delete=models.SET_NULL, related_name="+"
    )
    last_seen_at = models.DateTimeField(null=True)
    last_sync_at = models.DateTimeField(null=True)
    telemetry = models.JSONField(default=dict, blank=True, help_text="Last reported queue sizes and database health")

    class Meta:
        ordering = ["name"]
