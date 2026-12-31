from decimal import Decimal

from django.core.validators import MinValueValidator
from django.db import models
from django.db.models import Q

from perus.core.models import TenantModel


class FloorArea(TenantModel):
    shop = models.ForeignKey("businesses.Shop", on_delete=models.CASCADE, related_name="floor_areas")
    name = models.CharField(max_length=60)
    sort_order = models.PositiveSmallIntegerField(default=0)

    class Meta:
        ordering = ["sort_order", "name"]


class Table(TenantModel):
    class Status(models.TextChoices):
        AVAILABLE = "available"
        OCCUPIED = "occupied"
        RESERVED = "reserved"
        CLEANING = "cleaning"

    class Shape(models.TextChoices):
        SQUARE = "square"
        ROUND = "round"
        RECT = "rect"

    area = models.ForeignKey(FloorArea, on_delete=models.PROTECT, related_name="tables")
    label = models.CharField(max_length=20)
    seats = models.PositiveSmallIntegerField(default=4)
    shape = models.CharField(max_length=6, choices=Shape.choices, default=Shape.SQUARE)
    x = models.PositiveSmallIntegerField(default=0)
    y = models.PositiveSmallIntegerField(default=0)
    w = models.PositiveSmallIntegerField(default=2)
    h = models.PositiveSmallIntegerField(default=2)
    status = models.CharField(max_length=9, choices=Status.choices, default=Status.AVAILABLE)
    reserved_for = models.CharField(max_length=120, blank=True)
    reserved_at = models.DateTimeField(null=True, blank=True)
    reserved_guests = models.PositiveSmallIntegerField(null=True, blank=True)

    class Meta:
        ordering = ["label"]
        constraints = [models.UniqueConstraint(fields=["area", "label"], name="uniq_table_label")]


class Order(TenantModel):
    class Type(models.TextChoices):
        DINE_IN = "dine_in"
        TAKEAWAY = "takeaway"
        COLLECTION = "collection"
        DELIVERY = "delivery"

    class Status(models.TextChoices):
        OPEN = "open"
        PAID = "paid"
        CANCELLED = "cancelled"

    class DeliveryStatus(models.TextChoices):
        PENDING = "pending"
        DISPATCHED = "dispatched"
        DELIVERED = "delivered"
        FAILED = "failed"

    shop = models.ForeignKey("businesses.Shop", on_delete=models.PROTECT, related_name="orders")
    number = models.PositiveIntegerField()
    type = models.CharField(max_length=10, choices=Type.choices)
    status = models.CharField(max_length=9, choices=Status.choices, default=Status.OPEN)
    client_id = models.UUIDField(null=True, blank=True)
    table = models.ForeignKey(Table, null=True, blank=True, on_delete=models.PROTECT, related_name="orders")
    guests = models.PositiveSmallIntegerField(null=True, blank=True)
    customer = models.ForeignKey(
        "customers.Customer", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    customer_name = models.CharField(max_length=120, blank=True)
    customer_phone = models.CharField(max_length=32, blank=True)
    delivery_address = models.CharField(max_length=300, blank=True)
    delivery_status = models.CharField(max_length=10, choices=DeliveryStatus.choices, blank=True)
    courier = models.CharField(max_length=120, blank=True)
    waiter = models.ForeignKey("accounts.Membership", null=True, on_delete=models.PROTECT, related_name="+")
    note = models.CharField(max_length=300, blank=True)
    cancel_reason = models.CharField(max_length=240, blank=True)

    class Meta:
        ordering = ["-created_at"]
        constraints = [
            models.UniqueConstraint(fields=["shop", "number"], name="uniq_order_number"),
            models.UniqueConstraint(fields=["business", "client_id"], name="uniq_order_client_id"),
            models.UniqueConstraint(fields=["table"], condition=Q(status="open"), name="one_open_order_per_table"),
        ]


class KitchenStatus(models.TextChoices):
    NEW = "new"
    PREPARING = "preparing"
    READY = "ready"
    COMPLETED = "completed"
    CANCELLED = "cancelled"


class KitchenTicket(TenantModel):
    order = models.ForeignKey(Order, on_delete=models.PROTECT, related_name="tickets")
    shop = models.ForeignKey("businesses.Shop", on_delete=models.PROTECT, related_name="+")
    number = models.PositiveIntegerField()
    station = models.CharField(max_length=20, blank=True)
    status = models.CharField(max_length=9, choices=KitchenStatus.choices, default=KitchenStatus.NEW)
    started_at = models.DateTimeField(null=True)
    ready_at = models.DateTimeField(null=True)
    completed_at = models.DateTimeField(null=True)

    class Meta:
        ordering = ["created_at"]


class OrderItem(TenantModel):
    order = models.ForeignKey(Order, on_delete=models.CASCADE, related_name="items")
    ticket = models.ForeignKey(KitchenTicket, null=True, on_delete=models.PROTECT, related_name="items")
    variant = models.ForeignKey("catalog.ProductVariant", on_delete=models.PROTECT, related_name="+")
    modifiers = models.ManyToManyField("catalog.ModifierOption", blank=True, related_name="+")
    qty = models.DecimalField(max_digits=14, decimal_places=3, validators=[MinValueValidator(Decimal("0.001"))])
    qty_paid = models.DecimalField(max_digits=14, decimal_places=3, default=0)
    price = models.DecimalField(max_digits=14, decimal_places=2, help_text="Fixed when ordered; excludes modifiers")
    course = models.CharField(max_length=12, blank=True)
    note = models.CharField(max_length=240, blank=True)
    status = models.CharField(max_length=9, choices=[("draft", "Draft"), *KitchenStatus.choices], default="draft")

    class Meta:
        ordering = ["created_at"]
