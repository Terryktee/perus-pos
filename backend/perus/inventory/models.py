from decimal import Decimal

from django.core.validators import MinValueValidator
from django.db import models
from django.db.models import F, Q

from perus.core.models import AppendOnlyModel, TenantModel


def quantity(**kw):
    return models.DecimalField(max_digits=14, decimal_places=3, **kw)


class StockLocation(TenantModel):
    """Where stock physically sits: a shop floor, a shop's back room, or a standalone warehouse."""

    location = models.ForeignKey("businesses.Location", on_delete=models.PROTECT, related_name="stock_locations")
    shop = models.ForeignKey(
        "businesses.Shop", null=True, blank=True, on_delete=models.PROTECT, related_name="stock_locations"
    )
    name = models.CharField(max_length=120)
    is_default = models.BooleanField(default=False, help_text="Sales in the shop deduct from here")
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["name"]
        constraints = [
            models.UniqueConstraint(fields=["shop"], condition=Q(is_default=True), name="one_default_stock_loc")
        ]


class StockLevel(TenantModel):
    """Running balance, maintained only by the ledger service and always equal to its movements."""

    stock_location = models.ForeignKey(StockLocation, on_delete=models.PROTECT, related_name="levels")
    variant = models.ForeignKey("catalog.ProductVariant", on_delete=models.PROTECT, related_name="levels")
    on_hand = quantity(default=0)
    reserved = quantity(default=0)
    average_cost = models.DecimalField(max_digits=14, decimal_places=4, default=0)
    reorder_level = quantity(null=True, blank=True, help_text="Overrides the variant's reorder level here")

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["stock_location", "variant"], name="uniq_stock_level"),
            models.CheckConstraint(condition=Q(reserved__gte=0), name="reserved_not_negative"),
        ]

    @property
    def available(self):
        return self.on_hand - self.reserved

    @property
    def threshold(self):
        return self.variant.reorder_level if self.reorder_level is None else self.reorder_level


class Batch(TenantModel):
    variant = models.ForeignKey("catalog.ProductVariant", on_delete=models.PROTECT, related_name="batches")
    number = models.CharField(max_length=60)
    expires_on = models.DateField(null=True, blank=True, db_index=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["variant", "number"], name="uniq_batch")]


class BatchLevel(TenantModel):
    batch = models.ForeignKey(Batch, on_delete=models.PROTECT, related_name="levels")
    stock_location = models.ForeignKey(StockLocation, on_delete=models.PROTECT, related_name="+")
    on_hand = quantity(default=0)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["batch", "stock_location"], name="uniq_batch_level"),
            models.CheckConstraint(condition=Q(on_hand__gte=0), name="batch_not_negative"),
        ]


class SerialNumber(TenantModel):
    class Status(models.TextChoices):
        IN_STOCK = "in_stock"
        IN_TRANSIT = "in_transit"
        SOLD = "sold"
        REMOVED = "removed"

    variant = models.ForeignKey("catalog.ProductVariant", on_delete=models.PROTECT, related_name="serials")
    serial = models.CharField(max_length=80)
    status = models.CharField(max_length=10, choices=Status.choices)
    stock_location = models.ForeignKey(StockLocation, null=True, on_delete=models.PROTECT, related_name="+")

    class Meta:
        constraints = [models.UniqueConstraint(fields=["variant", "serial"], name="uniq_serial")]


class StockMovement(AppendOnlyModel):
    """The stock ledger."""

    class Type(models.TextChoices):
        OPENING = "opening"
        PURCHASE_RECEIVED = "purchase_received"
        SUPPLIER_RETURN = "supplier_return"
        SALE = "sale"
        REFUND = "refund"
        ADJUSTMENT = "adjustment"
        WASTAGE = "wastage"
        EXPIRED = "expired"
        TRANSFER_OUT = "transfer_out"
        TRANSFER_IN = "transfer_in"
        STOCK_TAKE = "stock_take"

    stock_location = models.ForeignKey(StockLocation, on_delete=models.PROTECT, related_name="movements")
    variant = models.ForeignKey("catalog.ProductVariant", on_delete=models.PROTECT, related_name="movements")
    type = models.CharField(max_length=20, choices=Type.choices)
    qty = quantity(help_text="Signed change")
    balance_after = quantity()
    unit_cost = models.DecimalField(max_digits=14, decimal_places=4)
    batch = models.ForeignKey(Batch, null=True, on_delete=models.PROTECT, related_name="movements")
    serials = models.JSONField(default=list, blank=True)
    reference = models.CharField(max_length=60, blank=True, help_text="Human number of the source document")
    source_id = models.UUIDField(null=True, db_index=True, help_text="Id of the source document")
    reason = models.CharField(max_length=240, blank=True)
    membership = models.ForeignKey("accounts.Membership", null=True, on_delete=models.PROTECT, related_name="+")
    device = models.ForeignKey("devices.Device", null=True, on_delete=models.PROTECT, related_name="+")
    occurred_at = models.DateTimeField(help_text="When it happened; earlier than created_at for offline tills")

    class Meta:
        ordering = ["-occurred_at", "-created_at"]
        indexes = [
            models.Index(fields=["business", "type", "occurred_at"]),
            models.Index(fields=["stock_location", "variant", "occurred_at"]),
        ]
        constraints = [models.CheckConstraint(condition=~Q(qty=0), name="movement_not_zero")]


class Reservation(TenantModel):
    class Status(models.TextChoices):
        ACTIVE = "active"
        RELEASED = "released"
        FULFILLED = "fulfilled"

    stock_location = models.ForeignKey(StockLocation, on_delete=models.PROTECT, related_name="+")
    variant = models.ForeignKey("catalog.ProductVariant", on_delete=models.PROTECT, related_name="+")
    qty = quantity(validators=[MinValueValidator(Decimal("0.001"))])
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.ACTIVE)
    source_id = models.UUIDField(null=True, db_index=True)
    note = models.CharField(max_length=160, blank=True)
    expires_at = models.DateTimeField(db_index=True)

    class Meta:
        ordering = ["-created_at"]


class StockTransfer(TenantModel):
    class Status(models.TextChoices):
        DRAFT = "draft"
        IN_TRANSIT = "in_transit"
        RECEIVED = "received"
        CANCELLED = "cancelled"

    number = models.CharField(max_length=30)
    from_location = models.ForeignKey(StockLocation, on_delete=models.PROTECT, related_name="transfers_out")
    to_location = models.ForeignKey(StockLocation, on_delete=models.PROTECT, related_name="transfers_in")
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.DRAFT)
    notes = models.CharField(max_length=300, blank=True)
    created_by = models.ForeignKey("accounts.Membership", null=True, on_delete=models.PROTECT, related_name="+")
    dispatched_at = models.DateTimeField(null=True)
    received_at = models.DateTimeField(null=True)

    class Meta:
        ordering = ["-created_at"]
        constraints = [
            models.UniqueConstraint(fields=["business", "number"], name="uniq_transfer_number"),
            models.CheckConstraint(
                condition=~Q(from_location=F("to_location")), name="transfer_between_two_locations"
            ),
        ]


class StockTransferLine(TenantModel):
    transfer = models.ForeignKey(StockTransfer, on_delete=models.CASCADE, related_name="lines")
    variant = models.ForeignKey("catalog.ProductVariant", on_delete=models.PROTECT, related_name="+")
    qty = quantity(validators=[MinValueValidator(Decimal("0.001"))])
    qty_received = quantity(null=True)
    serials = models.JSONField(default=list, blank=True)


class StockCount(TenantModel):
    class Status(models.TextChoices):
        OPEN = "open"
        POSTED = "posted"
        CANCELLED = "cancelled"

    number = models.CharField(max_length=30)
    stock_location = models.ForeignKey(StockLocation, on_delete=models.PROTECT, related_name="counts")
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.OPEN)
    created_by = models.ForeignKey("accounts.Membership", null=True, on_delete=models.PROTECT, related_name="+")
    posted_by = models.ForeignKey("accounts.Membership", null=True, on_delete=models.PROTECT, related_name="+")
    posted_at = models.DateTimeField(null=True)

    class Meta:
        ordering = ["-created_at"]


class StockCountLine(TenantModel):
    count = models.ForeignKey(StockCount, on_delete=models.CASCADE, related_name="lines")
    variant = models.ForeignKey("catalog.ProductVariant", on_delete=models.PROTECT, related_name="+")
    expected = quantity(help_text="System balance at the moment the item was counted")
    counted = quantity(null=True, validators=[MinValueValidator(0)])

    class Meta:
        constraints = [models.UniqueConstraint(fields=["count", "variant"], name="uniq_count_line")]


class StockAlert(TenantModel):
    class Kind(models.TextChoices):
        LOW = "low"
        OUT = "out"

    stock_location = models.ForeignKey(StockLocation, on_delete=models.CASCADE, related_name="+")
    variant = models.ForeignKey("catalog.ProductVariant", on_delete=models.CASCADE, related_name="+")
    kind = models.CharField(max_length=4, choices=Kind.choices)
    on_hand = quantity()
    threshold = quantity()
    notified_at = models.DateTimeField(null=True)
    resolved_at = models.DateTimeField(null=True, db_index=True)

    class Meta:
        ordering = ["-created_at"]
        constraints = [
            models.UniqueConstraint(
                fields=["stock_location", "variant"], condition=Q(resolved_at=None), name="one_open_alert"
            )
        ]


class InsightPolicy(TenantModel):
    """Thresholds behind the inventory insights. Every one can be tuned per business."""

    window_days = models.PositiveSmallIntegerField(default=30, help_text="Recent sales window")
    baseline_days = models.PositiveSmallIntegerField(default=90, help_text="History compared against")
    no_sale_days = models.PositiveSmallIntegerField(default=45)
    min_stock_age_days = models.PositiveSmallIntegerField(default=30, help_text="Ignore stock newer than this")
    slow_ratio = models.DecimalField(
        max_digits=4, decimal_places=2, default=Decimal("0.50"), help_text="Recent ÷ baseline sales rate"
    )
    min_sell_through = models.DecimalField(
        max_digits=4, decimal_places=2, default=Decimal("0.15"), help_text="Sold ÷ (sold + on hand) in the window"
    )
    excess_cover_days = models.PositiveSmallIntegerField(default=120)
    target_cover_days = models.PositiveSmallIntegerField(default=30)
    expiry_days = models.PositiveSmallIntegerField(default=30)
    stockout_count = models.PositiveSmallIntegerField(default=3, help_text="Stockouts in the baseline period")
    lead_time_days = models.PositiveSmallIntegerField(default=7)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["business"], name="one_insight_policy")]
