from django.db import models
from django.db.models import Q

from perus.core.crypto import EncryptedJSONField
from perus.core.models import AppendOnlyModel, TenantModel
from perus.customers.models import Consent


class ChannelAccount(TenantModel):
    """A business's own sender: its WhatsApp number, or its mail server."""

    channel = models.CharField(max_length=10, choices=Consent.Channel.choices)
    name = models.CharField(max_length=80)
    sender = models.CharField(max_length=160, blank=True, help_text="From name for email, number for WhatsApp")
    credentials = EncryptedJSONField(default=dict)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["channel"]
        constraints = [
            models.UniqueConstraint(
                fields=["business", "channel"], condition=Q(is_active=True), name="one_active_channel"
            )
        ]


class Template(TenantModel):
    """Message text with {{placeholders}}. WhatsApp also needs the name Meta approved it under."""

    name = models.CharField(max_length=80)
    channel = models.CharField(max_length=10, choices=Consent.Channel.choices)
    purpose = models.CharField(max_length=14, choices=Consent.Purpose.choices)
    language = models.CharField(max_length=10, default="en")
    subject = models.CharField(max_length=160, blank=True)
    body = models.TextField()
    provider_name = models.CharField(max_length=120, blank=True, help_text="Approved WhatsApp template name")
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["name"]
        constraints = [
            models.UniqueConstraint(fields=["business", "channel", "name", "language"], name="uniq_template")
        ]


class Message(TenantModel):
    """One outgoing message: the queue entry, and afterwards the communication history."""

    class Status(models.TextChoices):
        QUEUED = "queued"
        SENDING = "sending"
        SENT = "sent"
        DELIVERED = "delivered"
        READ = "read"
        FAILED = "failed"
        SUPPRESSED = "suppressed"

    channel = models.CharField(max_length=10, choices=Consent.Channel.choices)
    account = models.ForeignKey(ChannelAccount, null=True, on_delete=models.PROTECT, related_name="messages")
    template = models.ForeignKey(Template, null=True, on_delete=models.SET_NULL, related_name="+")
    customer = models.ForeignKey(
        "customers.Customer", null=True, on_delete=models.PROTECT, related_name="messages"
    )
    purpose = models.CharField(max_length=14, choices=Consent.Purpose.choices)
    recipient = models.CharField(max_length=254)
    subject = models.CharField(max_length=200, blank=True)
    body = models.TextField()
    variables = models.JSONField(default=dict)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.QUEUED)
    dedupe_key = models.CharField(max_length=120, null=True)
    attempts = models.PositiveSmallIntegerField(default=0)
    next_attempt_at = models.DateTimeField(null=True, db_index=True)
    provider_message_id = models.CharField(max_length=200, blank=True, db_index=True)
    error = models.CharField(max_length=300, blank=True)
    sent_at = models.DateTimeField(null=True)
    created_by = models.ForeignKey("accounts.Membership", null=True, on_delete=models.PROTECT, related_name="+")

    class Meta:
        ordering = ["-created_at"]
        constraints = [
            models.UniqueConstraint(fields=["business", "dedupe_key"], name="uniq_message_dedupe")
        ]


class BouncedAddress(TenantModel):
    """An address mail came back from because it does not exist. Nothing is sent to it until someone removes this."""

    channel = models.CharField(max_length=10, choices=Consent.Channel.choices)
    address = models.CharField(max_length=254)
    reason = models.CharField(max_length=240)
    customer = models.ForeignKey("customers.Customer", null=True, on_delete=models.SET_NULL, related_name="+")

    class Meta:
        ordering = ["-created_at"]
        constraints = [models.UniqueConstraint(fields=["business", "channel", "address"], name="uniq_bounced_address")]


class MessageEvent(AppendOnlyModel):
    message = models.ForeignKey(Message, on_delete=models.PROTECT, related_name="events")
    status = models.CharField(max_length=20)
    payload = models.JSONField(default=dict)

    class Meta:
        ordering = ["created_at"]
