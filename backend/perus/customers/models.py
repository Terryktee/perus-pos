from django.core.validators import MinValueValidator
from django.db import models

from perus.core.models import AppendOnlyModel, TenantModel


class Customer(TenantModel):
    name = models.CharField(max_length=160)
    phone = models.CharField(max_length=32, blank=True, db_index=True)
    email = models.EmailField(blank=True)
    address = models.CharField(max_length=240, blank=True)
    tax_number = models.CharField(max_length=40, blank=True)
    price_list = models.ForeignKey(
        "catalog.PriceList", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    credit_enabled = models.BooleanField(default=False)
    credit_limit = models.DecimalField(
        max_digits=14, decimal_places=2, default=0, validators=[MinValueValidator(0)]
    )
    notes = models.TextField(blank=True)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["name"]


class AccountEntry(AppendOnlyModel):
    """Receivables ledger. Positive amounts are owed by the customer; the balance is their sum."""

    class Type(models.TextChoices):
        SALE = "sale"
        PAYMENT = "payment"
        REFUND = "refund"
        ADJUSTMENT = "adjustment"

    customer = models.ForeignKey(Customer, on_delete=models.PROTECT, related_name="account_entries")
    type = models.CharField(max_length=12, choices=Type.choices)
    amount = models.DecimalField(max_digits=14, decimal_places=2)
    transaction = models.ForeignKey(
        "sales.Transaction", null=True, on_delete=models.PROTECT, related_name="account_entries"
    )
    method = models.CharField(max_length=12, blank=True)
    reference = models.CharField(max_length=80, blank=True)
    membership = models.ForeignKey("accounts.Membership", null=True, on_delete=models.PROTECT, related_name="+")

    class Meta:
        ordering = ["-created_at"]


class LoyaltyEntry(AppendOnlyModel):
    class Type(models.TextChoices):
        EARNED = "earned"
        REDEEMED = "redeemed"
        REVERSED = "reversed"
        ADJUSTMENT = "adjustment"

    customer = models.ForeignKey(Customer, on_delete=models.PROTECT, related_name="loyalty_entries")
    type = models.CharField(max_length=12, choices=Type.choices)
    points = models.IntegerField()
    transaction = models.ForeignKey("sales.Transaction", null=True, on_delete=models.PROTECT, related_name="+")
    reason = models.CharField(max_length=160, blank=True)
    membership = models.ForeignKey("accounts.Membership", null=True, on_delete=models.PROTECT, related_name="+")

    class Meta:
        ordering = ["-created_at"]


class Consent(AppendOnlyModel):
    """Consent history per channel. The newest row for a channel and purpose is the one in force."""

    class Channel(models.TextChoices):
        WHATSAPP = "whatsapp"
        EMAIL = "email"
        SMS = "sms", "SMS"

    class Purpose(models.TextChoices):
        TRANSACTIONAL = "transactional"
        MARKETING = "marketing"

    customer = models.ForeignKey(Customer, on_delete=models.PROTECT, related_name="consents")
    channel = models.CharField(max_length=10, choices=Channel.choices)
    purpose = models.CharField(max_length=14, choices=Purpose.choices)
    granted = models.BooleanField()
    source = models.CharField(max_length=80, help_text="Where consent was given, e.g. till, WhatsApp STOP")
    membership = models.ForeignKey("accounts.Membership", null=True, on_delete=models.PROTECT, related_name="+")

    class Meta:
        ordering = ["-created_at"]
