import uuid
from decimal import Decimal

from django.core.validators import MaxValueValidator, MinValueValidator, RegexValidator
from django.db import models
from django.db.models import Q

from perus.core.models import BaseModel, TenantModel


class Unit(models.TextChoices):
    EACH = "each"
    KG = "kg"
    G = "g"
    LITRE = "litre"
    ML = "ml"
    PACK = "pack"
    DOZEN = "dozen"
    PORTION = "portion"
    BOTTLE = "bottle"


FRACTIONAL_UNITS = {Unit.KG, Unit.G, Unit.LITRE, Unit.ML}


def positive(max_digits=14, decimal_places=2, **kw):
    return models.DecimalField(
        max_digits=max_digits, decimal_places=decimal_places, validators=[MinValueValidator(0)], **kw
    )


# ------------------------------------------------ shared catalogue (no tenant, curated by Perus staff)


class GlobalProduct(BaseModel):
    name = models.CharField(max_length=200)
    brand = models.CharField(max_length=80, blank=True)
    category = models.CharField(max_length=80, blank=True)
    description = models.TextField(blank=True)
    image_url = models.URLField(blank=True)
    unit = models.CharField(max_length=8, choices=Unit.choices, default=Unit.EACH)
    manufacturer_reference = models.CharField(max_length=80, blank=True)
    attributes = models.JSONField(default=dict, blank=True)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["name"]


class GlobalVariant(BaseModel):
    product = models.ForeignKey(GlobalProduct, on_delete=models.CASCADE, related_name="variants")
    size = models.CharField(max_length=40, blank=True)
    color = models.CharField(max_length=40, blank=True)
    barcode = models.CharField(max_length=40, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["barcode"], condition=~Q(barcode=""), name="uniq_global_barcode")
        ]


# ------------------------------------------------ business-owned catalogue


class Category(TenantModel):
    name = models.CharField(max_length=80)
    color = models.CharField(max_length=9, blank=True)
    parent = models.ForeignKey("self", null=True, blank=True, on_delete=models.PROTECT, related_name="children")
    sort_order = models.PositiveSmallIntegerField(default=0)

    class Meta:
        ordering = ["sort_order", "name"]
        constraints = [models.UniqueConstraint(fields=["business", "name"], name="uniq_category")]


class Brand(TenantModel):
    name = models.CharField(max_length=80)

    class Meta:
        ordering = ["name"]
        constraints = [models.UniqueConstraint(fields=["business", "name"], name="uniq_brand")]


class TaxClass(TenantModel):
    class Kind(models.TextChoices):
        STANDARD = "standard"
        ZERO_RATED = "zero_rated"
        EXEMPT = "exempt"

    name = models.CharField(max_length=60)
    kind = models.CharField(max_length=10, choices=Kind.choices, default=Kind.STANDARD)
    rate = models.DecimalField(
        max_digits=6, decimal_places=4, validators=[MinValueValidator(0), MaxValueValidator(1)]
    )

    class Meta:
        ordering = ["name"]
        constraints = [
            models.UniqueConstraint(fields=["business", "name"], name="uniq_tax_class"),
            models.CheckConstraint(
                condition=Q(kind="standard") | Q(rate=0), name="untaxed_class_has_zero_rate"
            ),
        ]


def product_image_path(product, filename):
    ext = filename.rsplit(".", 1)[-1].lower()
    return f"products/{product.business_id}/{uuid.uuid4().hex}.{ext}"


class Product(TenantModel):
    """What the business sells or consumes. Prices, barcodes and stock live on its variants."""

    class Kind(models.TextChoices):
        STANDARD = "standard"  # holds its own stock
        SERVICE = "service"  # never holds stock
        COMPOSITE = "composite"  # bundle, combo or recipe: consumes its components

    catalogue_product = models.ForeignKey(
        GlobalProduct, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    name = models.CharField(max_length=200)
    description = models.TextField(blank=True)
    kind = models.CharField(max_length=10, choices=Kind.choices, default=Kind.STANDARD)
    category = models.ForeignKey(Category, null=True, blank=True, on_delete=models.PROTECT, related_name="products")
    brand = models.ForeignKey(Brand, null=True, blank=True, on_delete=models.PROTECT, related_name="products")
    tax_class = models.ForeignKey(TaxClass, null=True, blank=True, on_delete=models.PROTECT, related_name="+")
    supplier = models.ForeignKey(
        "purchasing.Supplier", null=True, blank=True, on_delete=models.PROTECT, related_name="products"
    )
    hs_code = models.CharField(
        max_length=8, blank=True, validators=[RegexValidator(r"^(\d{4}|\d{8})$", "Use 4 or 8 digits.")],
        help_text="Harmonised System code, needed on fiscal receipts of VAT payers",
    )
    unit = models.CharField(max_length=8, choices=Unit.choices, default=Unit.EACH)
    image = models.ImageField(upload_to=product_image_path, blank=True)
    track_stock = models.BooleanField(default=True)
    track_batches = models.BooleanField(default=False)
    track_serials = models.BooleanField(default=False)
    sellable = models.BooleanField(default=True, help_text="False for ingredients that are only consumed")
    sold_by_weight = models.BooleanField(default=False)
    prep_station = models.CharField(max_length=20, blank=True, help_text="kitchen, bar, grill…")
    modifier_groups = models.ManyToManyField("ModifierGroup", blank=True, related_name="products")
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["name"]
        indexes = [models.Index(fields=["business", "name"])]

    @property
    def holds_stock(self):
        return self.kind == self.Kind.STANDARD and self.track_stock


class ProductVariant(TenantModel):
    """The sellable, stockable unit. Every product has at least one."""

    product = models.ForeignKey(Product, on_delete=models.CASCADE, related_name="variants")
    size = models.CharField(max_length=40, blank=True)
    color = models.CharField(max_length=40, blank=True)
    sku = models.CharField(max_length=64)
    barcode = models.CharField(max_length=40, blank=True)
    price = positive(help_text="Standard selling price in USD")
    cost = positive(decimal_places=4, default=0, help_text="Standard cost, used until stock is received")
    reorder_level = positive(decimal_places=3, default=0)
    reorder_qty = positive(decimal_places=3, default=0)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["sku"]
        constraints = [
            models.UniqueConstraint(fields=["business", "sku"], name="uniq_sku"),
            models.UniqueConstraint(
                fields=["business", "barcode"], condition=~Q(barcode=""), name="uniq_barcode"
            ),
            models.UniqueConstraint(fields=["product", "size", "color"], name="uniq_variant_matrix"),
        ]

    @property
    def full_name(self):
        return " · ".join(p for p in (self.product.name, self.label) if p)

    @property
    def label(self):
        return " · ".join(p for p in (self.size, self.color) if p)


class Component(TenantModel):
    """Bill of materials line: one unit of `parent` consumes `qty` of `component`."""

    parent = models.ForeignKey(ProductVariant, on_delete=models.CASCADE, related_name="components")
    component = models.ForeignKey(ProductVariant, on_delete=models.PROTECT, related_name="used_in")
    qty = models.DecimalField(max_digits=14, decimal_places=3, validators=[MinValueValidator(Decimal("0.001"))])

    class Meta:
        constraints = [models.UniqueConstraint(fields=["parent", "component"], name="uniq_component")]


class ModifierGroup(TenantModel):
    name = models.CharField(max_length=80)
    multiple = models.BooleanField(default=False)
    required = models.BooleanField(default=False)

    class Meta:
        ordering = ["name"]


class ModifierOption(TenantModel):
    """A choice such as "Extra cheese". Linking a variant also deducts stock, e.g. a combo's drink."""

    group = models.ForeignKey(ModifierGroup, on_delete=models.CASCADE, related_name="options")
    name = models.CharField(max_length=80)
    price = positive(default=0)
    variant = models.ForeignKey(
        ProductVariant, null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    variant_qty = positive(decimal_places=3, default=1)

    class Meta:
        ordering = ["created_at"]


class PriceList(TenantModel):
    """A named price level, e.g. Wholesale. Customers can be assigned to one."""

    name = models.CharField(max_length=60)

    class Meta:
        ordering = ["name"]
        constraints = [models.UniqueConstraint(fields=["business", "name"], name="uniq_price_list")]


class PriceRule(TenantModel):
    """Overrides a variant's standard price by price list, shop, quantity break or date."""

    variant = models.ForeignKey(ProductVariant, on_delete=models.CASCADE, related_name="price_rules")
    price_list = models.ForeignKey(PriceList, null=True, blank=True, on_delete=models.CASCADE, related_name="rules")
    shop = models.ForeignKey("businesses.Shop", null=True, blank=True, on_delete=models.CASCADE, related_name="+")
    min_qty = positive(decimal_places=3, default=0)
    price = positive()
    starts_at = models.DateTimeField(null=True, blank=True)
    ends_at = models.DateTimeField(null=True, blank=True)


class Promotion(TenantModel):
    class Kind(models.TextChoices):
        PERCENT = "percent"
        AMOUNT = "amount"  # off each unit
        BUY_X_GET_Y = "buy_x_get_y"  # cheapest-equal units free, per line

    name = models.CharField(max_length=120)
    kind = models.CharField(max_length=12, choices=Kind.choices)
    value = positive(default=0)
    buy_qty = models.PositiveSmallIntegerField(default=0)
    get_qty = models.PositiveSmallIntegerField(default=0)
    products = models.ManyToManyField(Product, blank=True, related_name="promotions")
    categories = models.ManyToManyField(Category, blank=True, related_name="promotions")
    shops = models.ManyToManyField("businesses.Shop", blank=True, related_name="+")
    starts_at = models.DateTimeField()
    ends_at = models.DateTimeField(null=True, blank=True)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["-starts_at"]
