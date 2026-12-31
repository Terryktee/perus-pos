import secrets
from decimal import Decimal

from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models
from django.db.models import Q

from perus.core.crypto import EncryptedJSONField
from perus.core.models import BaseModel, TenantModel

PAYMENT_METHODS = ["cash_usd", "cash_zig", "ecocash", "innbucks", "card", "bank", "account", "loyalty"]


def default_payment_methods():
    return ["cash_usd", "cash_zig", "card", "bank"]


class Business(BaseModel):
    """The tenant."""

    class Industry(models.TextChoices):
        RETAIL = "retail"
        RESTAURANT = "restaurant"
        BOUTIQUE = "boutique"

    industry = models.CharField(max_length=12, choices=Industry.choices)
    name = models.CharField(max_length=160)
    legal_name = models.CharField(max_length=160, blank=True)
    code = models.CharField(max_length=6, help_text="Prefix of receipt numbers, e.g. KFM")
    tagline = models.CharField(max_length=160, blank=True)
    email = models.EmailField(blank=True)
    phone = models.CharField(max_length=32, blank=True)
    address = models.CharField(max_length=240, blank=True)
    city = models.CharField(max_length=80, blank=True)
    country = models.CharField(max_length=80, default="Zimbabwe")
    timezone = models.CharField(max_length=64, default="Africa/Harare")
    vat_number = models.CharField(max_length=32, blank=True)
    tin = models.CharField(max_length=32, blank=True)
    is_active = models.BooleanField(default=True)

    # Money. The base currency is USD; ZiG amounts are converted at this rate when tendered.
    base_currency = models.CharField(max_length=3, default="USD", editable=False)
    zig_rate = models.DecimalField(
        max_digits=14, decimal_places=4, default=Decimal("1"), validators=[MinValueValidator(Decimal("0.0001"))]
    )
    tax_rate = models.DecimalField(
        max_digits=6,
        decimal_places=4,
        default=Decimal("0"),
        validators=[MinValueValidator(0), MaxValueValidator(1)],
        help_text="Default rate as a fraction, for products without a tax class",
    )
    prices_include_tax = models.BooleanField(default=True)
    enabled_payments = models.JSONField(default=default_payment_methods)
    receipt_footer = models.CharField(max_length=300, blank=True)

    # Policy
    delivery_enabled = models.BooleanField(default=False)
    cleaning_status_enabled = models.BooleanField(default=False)
    require_manager_for_refund = models.BooleanField(default=True)
    require_manager_for_discount_above = models.DecimalField(
        max_digits=5, decimal_places=2, default=Decimal("10"), help_text="Percent of the sale"
    )
    allow_negative_stock = models.BooleanField(default=False)
    auto_print_receipt = models.BooleanField(default=True)
    low_stock_email_alerts = models.BooleanField(default=True)
    allow_unverified_wallet_payments = models.BooleanField(
        default=False,
        help_text="Accept EcoCash/InnBucks on a typed reference. They stay unverified until reconciled.",
    )
    loyalty_points_per_unit = models.DecimalField(
        max_digits=8, decimal_places=2, default=Decimal("0"), validators=[MinValueValidator(0)]
    )
    loyalty_point_value = models.DecimalField(
        max_digits=8, decimal_places=4, default=Decimal("0"), validators=[MinValueValidator(0)]
    )


class Location(TenantModel):
    """A physical site (branch)."""

    name = models.CharField(max_length=120)
    code = models.CharField(max_length=8)
    city = models.CharField(max_length=80, blank=True)
    address = models.CharField(max_length=240, blank=True)
    phone = models.CharField(max_length=32, blank=True)
    manager = models.ForeignKey(
        "accounts.Membership", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    is_active = models.BooleanField(default=True)
    # Shared by the tills of this branch to recognise each other and encrypt their LAN traffic. Given only to
    # paired devices, and replaced whenever one of them is revoked.
    lan_key = EncryptedJSONField(null=True)

    class Meta:
        ordering = ["name"]
        constraints = [models.UniqueConstraint(fields=["business", "code"], name="uniq_location_code")]

    def current_lan_key(self):
        if not self.lan_key:
            self.rotate_lan_key()
        return self.lan_key["key"]

    def rotate_lan_key(self):
        self.lan_key = {"key": secrets.token_urlsafe(32)}
        self.save(update_fields=["lan_key", "updated_at"])


class LocalGateway(TenantModel):
    """The till that passes data between the tills of a branch over the LAN."""

    location = models.OneToOneField(Location, on_delete=models.CASCADE, related_name="gateway")
    name = models.CharField(max_length=120)
    device = models.OneToOneField(
        "devices.Device", null=True, blank=True, on_delete=models.CASCADE, related_name="gateway"
    )
    hardware_id = models.CharField(max_length=64, blank=True)
    ip = models.GenericIPAddressField(null=True, blank=True, help_text="Only when the till cannot be found by broadcast")
    version = models.CharField(max_length=20, blank=True)
    last_seen_at = models.DateTimeField(null=True, blank=True)


class Shop(TenantModel):
    """An operating unit in a location. Owns stock, tills, devices and transactions."""

    location = models.ForeignKey(Location, on_delete=models.PROTECT, related_name="shops")
    name = models.CharField(max_length=120)
    code = models.CharField(max_length=8)
    kind = models.CharField(max_length=60, blank=True)
    address = models.CharField(max_length=240, blank=True)
    phone = models.CharField(max_length=32, blank=True)
    manager = models.ForeignKey(
        "accounts.Membership", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    is_main = models.BooleanField(default=False)
    opening_hours = models.CharField(max_length=160, blank=True)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["name"]
        constraints = [
            models.UniqueConstraint(fields=["business", "code"], name="uniq_shop_code"),
            models.UniqueConstraint(fields=["business"], condition=Q(is_main=True), name="one_main_shop"),
        ]
