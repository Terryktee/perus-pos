from django.db import models

from perus.core.models import BaseModel, TenantModel


class Notification(TenantModel):
    """An in-app notice for one employee."""

    membership = models.ForeignKey("accounts.Membership", on_delete=models.CASCADE, related_name="notifications")
    kind = models.CharField(max_length=20)  # subscription, support, announcement, stock, system
    title = models.CharField(max_length=160)
    body = models.TextField(blank=True)
    link = models.CharField(max_length=200, blank=True)
    announcement = models.ForeignKey("Announcement", null=True, on_delete=models.CASCADE, related_name="+")
    read_at = models.DateTimeField(null=True)

    class Meta:
        ordering = ["-created_at"]
        constraints = [
            models.UniqueConstraint(fields=["membership", "announcement"], name="one_notice_per_announcement")
        ]


class Preference(BaseModel):
    """What one person wants to hear from Perus. Security and billing notices are not optional."""

    user = models.OneToOneField("accounts.User", on_delete=models.CASCADE, related_name="notification_preference")
    product_announcements = models.BooleanField(default=True)
    announcement_email = models.BooleanField(default=False)
    support_email = models.BooleanField(default=True)


class Announcement(BaseModel):
    """News from Perus to businesses."""

    class Category(models.TextChoices):
        FEATURE = "feature"
        INTEGRATION = "integration"
        SERVICE = "service"
        MAINTENANCE = "maintenance"
        SUBSCRIPTION = "subscription"
        SECURITY = "security"

    MANDATORY = ("maintenance", "subscription", "security")

    title = models.CharField(max_length=160)
    body = models.TextField()
    category = models.CharField(max_length=12, choices=Category.choices)
    link = models.CharField(max_length=200, blank=True)
    industries = models.JSONField(default=list, blank=True, help_text="Empty means every industry")
    by_email = models.BooleanField(default=False)
    publish_at = models.DateTimeField(null=True, blank=True, help_text="Empty while it is a draft")
    published_at = models.DateTimeField(null=True, db_index=True)
    recipients = models.PositiveIntegerField(default=0)
    created_by = models.ForeignKey("accounts.User", null=True, on_delete=models.SET_NULL, related_name="+")

    class Meta:
        ordering = ["-created_at"]


class QueuedEmail(BaseModel):
    """Email from Perus itself to a user. Written with the change that caused it, sent by the worker."""

    to = models.EmailField()
    subject = models.CharField(max_length=200)
    body = models.TextField()
    attempts = models.PositiveSmallIntegerField(default=0)
    next_attempt_at = models.DateTimeField(null=True, db_index=True)
    sent_at = models.DateTimeField(null=True)
    error = models.CharField(max_length=240, blank=True)
