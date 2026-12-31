from decimal import Decimal

from django.core.validators import MinValueValidator
from django.db import models
from django.db.models import Q

from perus.core.models import AppendOnlyModel, BaseModel, TenantModel

FEATURES = ["intelligence", "messaging", "integrations", "fiscalisation", "restaurant", "priority_support"]
LIMITS = ["locations", "shops", "devices", "users"]


class Plan(BaseModel):
    """What Perus sells. Created and priced by platform staff."""

    code = models.SlugField(max_length=40, unique=True)
    name = models.CharField(max_length=80)
    description = models.CharField(max_length=300, blank=True)
    currency = models.CharField(max_length=3, default="USD")
    monthly_price = models.DecimalField(
        max_digits=10, decimal_places=2, null=True, blank=True, validators=[MinValueValidator(Decimal(0))]
    )
    annual_price = models.DecimalField(
        max_digits=10, decimal_places=2, null=True, blank=True, validators=[MinValueValidator(Decimal(0))]
    )
    trial_days = models.PositiveSmallIntegerField(default=14)
    grace_days = models.PositiveSmallIntegerField(default=7)
    max_locations = models.PositiveIntegerField(null=True, blank=True, help_text="Empty means unlimited")
    max_shops = models.PositiveIntegerField(null=True, blank=True)
    max_devices = models.PositiveIntegerField(null=True, blank=True)
    max_users = models.PositiveIntegerField(null=True, blank=True)
    features = models.JSONField(default=list)
    is_default = models.BooleanField(default=False, help_text="New businesses start a trial of this plan")
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["monthly_price", "name"]
        constraints = [
            models.UniqueConstraint(fields=["is_default"], condition=Q(is_default=True), name="one_default_plan")
        ]

    def price(self, interval):
        return self.annual_price if interval == "year" else self.monthly_price


class Subscription(BaseModel):
    class Status(models.TextChoices):
        TRIALING = "trialing"
        ACTIVE = "active"
        GRACE = "grace"  # unpaid, everything still works
        EXPIRED = "expired"
        CANCELLED = "cancelled"

    class Interval(models.TextChoices):
        MONTH = "month"
        YEAR = "year"

    business = models.OneToOneField("businesses.Business", on_delete=models.PROTECT, related_name="subscription")
    plan = models.ForeignKey(Plan, on_delete=models.PROTECT, related_name="subscriptions")
    interval = models.CharField(max_length=5, choices=Interval.choices, default=Interval.MONTH)
    status = models.CharField(max_length=9, choices=Status.choices)
    period_start = models.DateTimeField()
    period_end = models.DateTimeField(help_text="Paid, or on trial, until")
    next_plan = models.ForeignKey(
        Plan, null=True, blank=True, on_delete=models.PROTECT, related_name="+", help_text="Takes over at renewal"
    )
    cancel_at_period_end = models.BooleanField(default=False)
    enforced = models.BooleanField(default=True, help_text="Off: limits are reported but never applied")

    class Meta:
        ordering = ["period_end"]


class Invoice(TenantModel):
    class Status(models.TextChoices):
        OPEN = "open"
        PAID = "paid"
        VOID = "void"

    number = models.CharField(max_length=30, unique=True)
    plan = models.ForeignKey(Plan, on_delete=models.PROTECT, related_name="+")
    description = models.CharField(max_length=200)
    interval = models.CharField(max_length=5, blank=True)
    amount = models.DecimalField(max_digits=10, decimal_places=2)
    currency = models.CharField(max_length=3)
    status = models.CharField(max_length=4, choices=Status.choices, default=Status.OPEN)
    renews = models.BooleanField(default=True, help_text="Paying it extends the subscription")
    period_start = models.DateTimeField()
    period_end = models.DateTimeField()
    due_at = models.DateTimeField()
    paid_at = models.DateTimeField(null=True)

    class Meta:
        ordering = ["-created_at"]


class InvoicePayment(AppendOnlyModel):
    """Money Perus staff confirmed they received. Nothing else marks an invoice as paid."""

    invoice = models.ForeignKey(Invoice, on_delete=models.PROTECT, related_name="payments")
    amount = models.DecimalField(max_digits=10, decimal_places=2)
    method = models.CharField(max_length=20)
    reference = models.CharField(max_length=80)
    received_on = models.DateField()
    recorded_by = models.ForeignKey("accounts.User", on_delete=models.PROTECT, related_name="+")

    class Meta:
        ordering = ["created_at"]
        constraints = [models.UniqueConstraint(fields=["method", "reference"], name="uniq_subscription_payment")]


class SubscriptionEvent(AppendOnlyModel):
    type = models.CharField(max_length=40)
    data = models.JSONField(default=dict)
    actor = models.CharField(max_length=160)

    class Meta:
        ordering = ["-created_at"]
