from django.db import models
from django.db.models import Q

from perus.core.crypto import EncryptedJSONField
from perus.core.models import AppendOnlyModel, TenantModel


class ProviderAccount(TenantModel):
    """A business's own merchant account with a payment provider."""

    class Provider(models.TextChoices):
        PAYNOW = "paynow"
        ECOCASH = "ecocash", "EcoCash"
        ZIMSWITCH = "zimswitch", "ZimSwitch Online"

    provider = models.CharField(max_length=20, choices=Provider.choices)
    name = models.CharField(max_length=80)
    currency = models.CharField(max_length=3, default="USD")
    is_live = models.BooleanField(default=False, help_text="False while the merchant account is in test mode")
    credentials = EncryptedJSONField()
    is_active = models.BooleanField(default=True)
    priority = models.PositiveSmallIntegerField(default=10, help_text="Lowest first, when two can take a method")

    class Meta:
        ordering = ["priority", "name"]
        constraints = [
            models.UniqueConstraint(
                fields=["business", "provider", "currency"], condition=Q(is_active=True), name="one_active_provider"
            )
        ]


class PaymentIntent(TenantModel):
    """One attempt to collect money through a provider."""

    class Status(models.TextChoices):
        CREATED = "created"  # saved before the provider is called
        PENDING = "pending"  # waiting for the customer
        SUCCEEDED = "succeeded"
        FAILED = "failed"
        CANCELLED = "cancelled"
        REVIEW = "review"  # provider reports something we did not expect
        REFUNDED = "refunded"

    account = models.ForeignKey(ProviderAccount, on_delete=models.PROTECT, related_name="intents")
    shop = models.ForeignKey("businesses.Shop", on_delete=models.PROTECT, related_name="+")
    client_id = models.UUIDField()
    method = models.CharField(max_length=12)
    amount = models.DecimalField(max_digits=14, decimal_places=2)
    currency = models.CharField(max_length=3)
    phone = models.CharField(max_length=20, blank=True)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.CREATED, db_index=True)
    reference = models.CharField(max_length=40, unique=True, help_text="Our reference at the provider")
    provider_reference = models.CharField(max_length=80, blank=True)
    poll_url = models.URLField(max_length=500, blank=True)
    instructions = models.JSONField(default=dict, help_text="What the customer needs, e.g. an InnBucks code")
    failure = models.CharField(max_length=240, blank=True)
    created_by = models.ForeignKey("accounts.Membership", null=True, on_delete=models.PROTECT, related_name="+")
    confirmed_at = models.DateTimeField(null=True)
    next_check_at = models.DateTimeField(null=True, db_index=True)
    checks = models.PositiveSmallIntegerField(default=0)

    class Meta:
        ordering = ["-created_at"]
        constraints = [
            models.UniqueConstraint(fields=["business", "client_id"], name="uniq_intent_client_id")
        ]


class PaymentEvent(AppendOnlyModel):
    """Everything a provider told us, kept as evidence."""

    intent = models.ForeignKey(PaymentIntent, on_delete=models.PROTECT, related_name="events")
    source = models.CharField(max_length=10)  # initiate, callback, poll
    provider_status = models.CharField(max_length=60, blank=True)
    payload = models.JSONField(default=dict)

    class Meta:
        ordering = ["created_at"]


class PaymentRefund(TenantModel):
    class Status(models.TextChoices):
        QUEUED = "queued"  # the worker will ask the provider
        PENDING = "pending"  # asked, answer not known yet
        ACTION_REQUIRED = "action_required"  # must be made in the provider's own portal
        SUCCEEDED = "succeeded"
        FAILED = "failed"

    intent = models.ForeignKey(PaymentIntent, on_delete=models.PROTECT, related_name="refunds")
    transaction = models.ForeignKey("sales.Transaction", on_delete=models.PROTECT, related_name="+")
    amount = models.DecimalField(max_digits=14, decimal_places=2)
    status = models.CharField(max_length=16, choices=Status.choices)
    reference = models.CharField(max_length=40, null=True, unique=True, help_text="Our reference for this refund")
    attempts = models.PositiveSmallIntegerField(default=0)
    next_attempt_at = models.DateTimeField(null=True, db_index=True)
    provider_reference = models.CharField(max_length=80, blank=True)
    note = models.CharField(max_length=240, blank=True)
    completed_by = models.ForeignKey("accounts.Membership", null=True, on_delete=models.PROTECT, related_name="+")
    completed_at = models.DateTimeField(null=True)

    class Meta:
        ordering = ["-created_at"]
