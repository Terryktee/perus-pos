import uuid
from pathlib import PurePath

from django.conf import settings
from django.core.files.storage import FileSystemStorage
from django.db import models

from perus.core.models import BaseModel, TenantModel


def private_storage():
    """Never served by the web server: only an authorised API call can read these files."""
    return FileSystemStorage(location=settings.PRIVATE_MEDIA_ROOT, base_url=None)


def attachment_path(attachment, filename):
    return f"support/{attachment.business_id}/{uuid.uuid4().hex}{PurePath(filename).suffix.lower()[:10]}"


class Ticket(TenantModel):
    class Category(models.TextChoices):
        BILLING = "billing"
        POS = "pos"
        SYNC = "sync"
        PAYMENTS = "payments"
        FISCALISATION = "fiscalisation"
        HARDWARE = "hardware"
        ACCOUNT = "account"
        INTELLIGENCE = "intelligence"
        OTHER = "other"

    class Priority(models.TextChoices):
        LOW = "low"
        NORMAL = "normal"
        HIGH = "high"
        URGENT = "urgent"

    class Status(models.TextChoices):
        OPEN = "open"
        IN_PROGRESS = "in_progress"
        WAITING = "waiting"  # for the customer
        RESOLVED = "resolved"
        CLOSED = "closed"

    number = models.PositiveBigIntegerField()
    subject = models.CharField(max_length=160)
    category = models.CharField(max_length=14, choices=Category.choices, default=Category.OTHER)
    priority = models.CharField(max_length=6, choices=Priority.choices, default=Priority.NORMAL)
    status = models.CharField(max_length=11, choices=Status.choices, default=Status.OPEN, db_index=True)
    opened_by = models.ForeignKey("accounts.Membership", on_delete=models.PROTECT, related_name="tickets")
    assignee = models.ForeignKey("accounts.User", null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    first_response_at = models.DateTimeField(null=True)
    resolved_at = models.DateTimeField(null=True)
    resolution = models.TextField(blank=True)

    class Meta:
        ordering = ["-updated_at"]
        constraints = [models.UniqueConstraint(fields=["business", "number"], name="uniq_ticket_number")]


class TicketMessage(TenantModel):
    ticket = models.ForeignKey(Ticket, on_delete=models.CASCADE, related_name="messages")
    membership = models.ForeignKey("accounts.Membership", null=True, on_delete=models.PROTECT, related_name="+")
    staff = models.ForeignKey("accounts.User", null=True, on_delete=models.PROTECT, related_name="+")
    body = models.TextField(max_length=10000)
    is_internal = models.BooleanField(default=False, help_text="Only Perus staff can see it")

    class Meta:
        ordering = ["created_at"]


class Attachment(TenantModel):
    message = models.ForeignKey(TicketMessage, on_delete=models.CASCADE, related_name="attachments")
    file = models.FileField(upload_to=attachment_path, storage=private_storage)
    name = models.CharField(max_length=160)
    size = models.PositiveIntegerField()


class TicketEvent(TenantModel):
    """Status, priority and assignment changes."""

    ticket = models.ForeignKey(Ticket, on_delete=models.CASCADE, related_name="events")
    actor = models.CharField(max_length=160)
    by_staff = models.BooleanField()
    change = models.JSONField()

    class Meta:
        ordering = ["created_at"]


class Article(BaseModel):
    class Kind(models.TextChoices):
        GUIDE = "guide"
        FAQ = "faq"
        TROUBLESHOOTING = "troubleshooting"

    slug = models.SlugField(max_length=80, unique=True)
    kind = models.CharField(max_length=15, choices=Kind.choices)
    title = models.CharField(max_length=160)
    body = models.TextField()
    topic = models.CharField(max_length=60, blank=True)
    is_published = models.BooleanField(default=False)
    sort_order = models.PositiveSmallIntegerField(default=0)

    class Meta:
        ordering = ["sort_order", "title"]


class Incident(BaseModel):
    """An outage or planned maintenance, written by Perus staff."""

    class Impact(models.TextChoices):
        MAINTENANCE = "maintenance"
        DEGRADED = "degraded"
        OUTAGE = "outage"

    title = models.CharField(max_length=160)
    body = models.TextField(blank=True)
    impact = models.CharField(max_length=11, choices=Impact.choices)
    component = models.CharField(max_length=60, blank=True)
    starts_at = models.DateTimeField()
    resolved_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-starts_at"]
