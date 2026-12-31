from decimal import Decimal

from django.core.validators import MinValueValidator
from django.db import models

from perus.core.models import AppendOnlyModel, TenantModel


class Supplier(TenantModel):
    name = models.CharField(max_length=160)
    contact_name = models.CharField(max_length=120, blank=True)
    phone = models.CharField(max_length=32, blank=True)
    email = models.EmailField(blank=True)
    address = models.CharField(max_length=240, blank=True)
    payment_terms = models.CharField(max_length=80, blank=True)
    tax_number = models.CharField(max_length=40, blank=True)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["name"]


class SupplierProduct(TenantModel):
    """How a supplier refers to one of our variants, and what they last charged."""

    supplier = models.ForeignKey(Supplier, on_delete=models.CASCADE, related_name="items")
    variant = models.ForeignKey("catalog.ProductVariant", on_delete=models.CASCADE, related_name="supplier_items")
    supplier_sku = models.CharField(max_length=80, blank=True)
    unit_cost = models.DecimalField(max_digits=14, decimal_places=4, null=True, blank=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["supplier", "variant"], name="uniq_supplier_item")]


class PurchaseOrder(TenantModel):
    class Status(models.TextChoices):
        DRAFT = "draft"
        SENT = "sent"
        PARTIALLY_RECEIVED = "partially_received"
        RECEIVED = "received"
        CANCELLED = "cancelled"

    number = models.CharField(max_length=30)
    supplier = models.ForeignKey(Supplier, on_delete=models.PROTECT, related_name="orders")
    stock_location = models.ForeignKey("inventory.StockLocation", on_delete=models.PROTECT, related_name="+")
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.DRAFT)
    expected_on = models.DateField(null=True, blank=True)
    notes = models.TextField(blank=True)
    created_by = models.ForeignKey("accounts.Membership", null=True, on_delete=models.PROTECT, related_name="+")

    class Meta:
        ordering = ["-created_at"]
        constraints = [models.UniqueConstraint(fields=["business", "number"], name="uniq_po_number")]


class PurchaseOrderLine(TenantModel):
    order = models.ForeignKey(PurchaseOrder, on_delete=models.CASCADE, related_name="lines")
    variant = models.ForeignKey("catalog.ProductVariant", on_delete=models.PROTECT, related_name="+")
    qty_ordered = models.DecimalField(
        max_digits=14, decimal_places=3, validators=[MinValueValidator(Decimal("0.001"))]
    )
    qty_received = models.DecimalField(max_digits=14, decimal_places=3, default=0)
    unit_cost = models.DecimalField(max_digits=14, decimal_places=4, validators=[MinValueValidator(0)])


class GoodsReceipt(AppendOnlyModel):
    """Goods accepted from a supplier, with or without a purchase order."""

    number = models.CharField(max_length=30)
    supplier = models.ForeignKey(Supplier, on_delete=models.PROTECT, related_name="receipts")
    order = models.ForeignKey(PurchaseOrder, null=True, on_delete=models.PROTECT, related_name="receipts")
    stock_location = models.ForeignKey("inventory.StockLocation", on_delete=models.PROTECT, related_name="+")
    supplier_reference = models.CharField(max_length=80, blank=True)
    total = models.DecimalField(max_digits=14, decimal_places=2)
    received_by = models.ForeignKey("accounts.Membership", null=True, on_delete=models.PROTECT, related_name="+")

    class Meta:
        ordering = ["-created_at"]


class SupplierReturn(AppendOnlyModel):
    number = models.CharField(max_length=30)
    supplier = models.ForeignKey(Supplier, on_delete=models.PROTECT, related_name="returns")
    stock_location = models.ForeignKey("inventory.StockLocation", on_delete=models.PROTECT, related_name="+")
    reason = models.CharField(max_length=240)
    total = models.DecimalField(max_digits=14, decimal_places=2)
    created_by = models.ForeignKey("accounts.Membership", null=True, on_delete=models.PROTECT, related_name="+")

    class Meta:
        ordering = ["-created_at"]


class SupplierEntry(AppendOnlyModel):
    """Payables ledger. Positive amounts are owed to the supplier; the balance is their sum."""

    class Type(models.TextChoices):
        RECEIPT = "receipt"
        RETURN = "return"
        PAYMENT = "payment"
        ADJUSTMENT = "adjustment"

    supplier = models.ForeignKey(Supplier, on_delete=models.PROTECT, related_name="entries")
    type = models.CharField(max_length=12, choices=Type.choices)
    amount = models.DecimalField(max_digits=14, decimal_places=2)
    method = models.CharField(max_length=12, blank=True)
    reference = models.CharField(max_length=80, blank=True)
    membership = models.ForeignKey("accounts.Membership", null=True, on_delete=models.PROTECT, related_name="+")

    class Meta:
        ordering = ["-created_at"]


class Expense(TenantModel):
    shop = models.ForeignKey("businesses.Shop", on_delete=models.PROTECT, related_name="+")
    spent_on = models.DateField()
    category = models.CharField(max_length=80)
    description = models.CharField(max_length=240, blank=True)
    amount = models.DecimalField(
        max_digits=14, decimal_places=2, validators=[MinValueValidator(Decimal("0.01"))]
    )
    method = models.CharField(max_length=12)
    supplier = models.ForeignKey(Supplier, null=True, blank=True, on_delete=models.PROTECT, related_name="+")
    recorded_by = models.ForeignKey("accounts.Membership", null=True, on_delete=models.PROTECT, related_name="+")

    class Meta:
        ordering = ["-spent_on", "-created_at"]
