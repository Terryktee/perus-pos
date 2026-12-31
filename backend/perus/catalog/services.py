from collections import defaultdict
from decimal import Decimal

from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from perus.audit.services import record
from perus.core.errors import DomainError, invalid
from perus.core.models import Sequence
from perus.core.money import ZERO, money, qty

from .models import (
    Brand,
    Category,
    Component,
    GlobalProduct,
    PriceRule,
    Product,
    ProductVariant,
    Promotion,
)


def next_sku(business):
    while True:
        sku = f"{business.code}-{Sequence.next(business, 'sku'):05d}"
        if not ProductVariant.objects.filter(business=business, sku=sku).exists():
            return sku


def _check_codes(business, sku, barcode, exclude=None):
    others = ProductVariant.objects.filter(business=business).exclude(pk=exclude)
    if sku and others.filter(sku=sku).exists():
        raise DomainError("sku_taken", f"SKU {sku} is already used.")
    if barcode and others.filter(barcode=barcode).exists():
        raise DomainError("barcode_taken", f"Barcode {barcode} is already used.")


def save_variant(product, data, instance=None):
    data = dict(data)
    if instance is None:
        data["sku"] = data.get("sku") or next_sku(product.business)
    _check_codes(product.business, data.get("sku"), data.get("barcode"), getattr(instance, "pk", None))
    variant = instance or ProductVariant(business=product.business, product=product)
    clash = (
        product.variants.exclude(pk=variant.pk)
        .filter(size=data.get("size", variant.size), color=data.get("color", variant.color))
        .exists()
    )
    if clash:
        raise DomainError("variant_exists", "This size and colour already exists for the product.")
    for key, value in data.items():
        setattr(variant, key, value)
    variant.save()
    return variant


@transaction.atomic
def create_product(access, *, variants, modifier_groups=(), **data):
    if not variants:
        raise invalid("variant_required", "A product needs a price: send at least one variant.")
    if data.get("track_batches") and data.get("track_serials"):
        raise invalid("invalid_tracking", "Track batches or serial numbers, not both.")
    if data.get("kind", Product.Kind.STANDARD) != Product.Kind.STANDARD:
        data.update(track_stock=False, track_batches=False, track_serials=False)
    product = Product.objects.create(business=access.business, **data)
    product.modifier_groups.set(modifier_groups)
    for v in variants:
        save_variant(product, v)
    record(access, "product.created", product)
    return product


@transaction.atomic
def generate_matrix(access, product, *, sizes, colors, price, cost=ZERO, reorder_level=ZERO):
    """Create every missing size × colour variant. Existing combinations are left untouched."""
    existing = set(product.variants.values_list("size", "color"))
    base = product.variants.values_list("sku", flat=True).first() or next_sku(product.business)
    created = []
    for color in colors or [""]:
        for size in sizes or [""]:
            if (size, color) in existing:
                continue
            suffix = "-".join("".join(c for c in p if c.isalnum())[:4].upper() for p in (color, size) if p)
            sku = f"{base}-{suffix}"
            if ProductVariant.objects.filter(business=product.business, sku=sku).exists():
                sku = next_sku(product.business)
            created.append(
                save_variant(
                    product,
                    {"size": size, "color": color, "sku": sku, "price": price, "cost": cost,
                     "reorder_level": reorder_level},
                )
            )  # fmt: skip
    record(access, "product.matrix_generated", product, {"created": len(created)})
    return created


@transaction.atomic
def adopt(access, global_product, *, variants, category=None, supplier=None, tax_class=None):
    """Copy a shared-catalogue product into the business with the business's own prices.

    Only the link is shared afterwards: catalogue edits never touch adopted products.
    """
    business = access.business
    if not global_product.is_active:
        raise invalid("catalogue_archived", "This catalogue product is no longer available.")
    if Product.objects.filter(business=business, catalogue_product=global_product).exists():
        raise DomainError("already_adopted", "This product is already in your inventory.")
    sources = {v.pk: v for v in global_product.variants.all()}
    rows = []
    for v in variants:
        source = sources.get(v.pop("global_variant"))
        if source is None:
            raise invalid("unknown_variant", "That variant does not belong to this catalogue product.")
        rows.append({"size": source.size, "color": source.color, "barcode": source.barcode, **v})
    if category is None and global_product.category:
        category = Category.objects.get_or_create(business=business, name=global_product.category)[0]
    brand = None
    if global_product.brand:
        brand = Brand.objects.get_or_create(business=business, name=global_product.brand)[0]
    return create_product(
        access,
        catalogue_product=global_product,
        name=global_product.name,
        description=global_product.description,
        unit=global_product.unit,
        category=category,
        brand=brand,
        supplier=supplier,
        tax_class=tax_class,
        variants=rows,
    )


def search_catalogue(term):
    qs = GlobalProduct.objects.filter(is_active=True).prefetch_related("variants")
    if term:
        qs = qs.filter(
            Q(name__icontains=term) | Q(brand__icontains=term) | Q(variants__barcode=term)
        ).distinct()
    return qs


# ---------------------------------------------------------------- bills of materials


@transaction.atomic
def set_components(access, parent, items):
    if parent.product.kind != Product.Kind.COMPOSITE:
        raise invalid("not_composite", "Only composite products have components.")
    for item in items:
        _refuse_cycle(parent, item["component"])
    parent.components.all().delete()
    for item in items:
        Component.objects.create(business=access.business, parent=parent, **item)
    record(access, "product.components_set", parent.product, {"count": len(items)})


def _refuse_cycle(parent, component):
    stack, seen = [component.pk], set()
    while stack:
        pk = stack.pop()
        if pk == parent.pk:
            raise invalid("component_cycle", "A product cannot contain itself.")
        if pk not in seen:
            seen.add(pk)
            stack.extend(Component.objects.filter(parent_id=pk).values_list("component_id", flat=True))


def explode(variant, quantity, modifiers=()):
    """Stock-holding variants consumed when `quantity` of `variant` is sold: {variant: qty}."""
    needs = defaultdict(lambda: ZERO)

    def walk(v, q):
        if v.product.holds_stock:
            needs[v] += q
        elif v.product.kind == Product.Kind.COMPOSITE:
            for c in v.components.select_related("component__product"):
                walk(c.component, q * c.qty)

    walk(variant, Decimal(quantity))
    for option in modifiers:
        if option.variant:
            walk(option.variant, quantity * option.variant_qty)
    return {v: qty(q) for v, q in needs.items() if qty(q)}


# ---------------------------------------------------------------- pricing


def resolve_prices(business, shop, items, price_list=None, now=None):
    """Unit prices for [(variant, qty)]. The most specific matching rule wins.

    Specificity: customer price list, then shop, then the largest quantity break reached.
    """
    now = now or timezone.now()
    totals = defaultdict(lambda: ZERO)
    for variant, q in items:
        totals[variant.pk] += abs(q)
    rules = defaultdict(list)
    for r in (
        PriceRule.objects.filter(business=business, variant__in=totals)
        .filter(Q(shop=None) | Q(shop=shop), Q(price_list=None) | Q(price_list=price_list))
        .filter(Q(starts_at=None) | Q(starts_at__lte=now), Q(ends_at=None) | Q(ends_at__gt=now))
    ):
        if totals[r.variant_id] >= r.min_qty:
            rules[r.variant_id].append(r)
    prices = {}
    for variant, _ in items:
        best = max(
            rules[variant.pk],
            key=lambda r: (r.price_list_id is not None, r.shop_id is not None, r.min_qty, r.created_at),
            default=None,
        )
        prices[variant.pk] = best.price if best else variant.price
    return prices


def active_promotions(business, shop, now=None):
    now = now or timezone.now()
    promos = (
        Promotion.objects.filter(business=business, is_active=True, starts_at__lte=now)
        .filter(Q(ends_at=None) | Q(ends_at__gt=now))
        .prefetch_related("products", "categories", "shops")
    )
    result = []
    for p in promos:
        shops = {s.pk for s in p.shops.all()}
        if not shops or shop.pk in shops:
            result.append((p, {x.pk for x in p.products.all()}, {c.pk for c in p.categories.all()}))
    return result


def best_promotion(promotions, variant, unit_price, quantity):
    """The single promotion worth most to the customer on this line, as (promotion, discount)."""
    best, best_value = None, ZERO
    gross = money(unit_price * quantity)
    for promo, product_ids, category_ids in promotions:
        targeted = product_ids or category_ids
        if targeted and variant.product_id not in product_ids and variant.product.category_id not in category_ids:
            continue
        if promo.kind == Promotion.Kind.PERCENT:
            value = money(gross * min(promo.value, Decimal(100)) / 100)
        elif promo.kind == Promotion.Kind.AMOUNT:
            value = min(money(promo.value * quantity), gross)
        elif promo.buy_qty and promo.get_qty:
            free = int(quantity // (promo.buy_qty + promo.get_qty)) * promo.get_qty
            value = money(unit_price * free)
        else:
            value = ZERO
        if value > best_value:
            best, best_value = promo, value
    return best, best_value
