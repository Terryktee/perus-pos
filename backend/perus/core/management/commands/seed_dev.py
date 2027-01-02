"""Development data for the three industries, using the same businesses' products as the web mock-up.

Everything goes through the real services, so the ledgers balance. Refuses to run outside DEBUG.
"""

import random
import uuid
from datetime import timedelta
from decimal import Decimal as D
from pathlib import Path

from django.conf import settings
from django.contrib.auth.hashers import make_password
from django.core.files.base import ContentFile
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone

from perus.accounts.models import Membership, User
from perus.accounts.permissions import ROLE_PERMISSIONS
from perus.businesses.models import Shop
from perus.businesses.services import onboard
from perus.catalog.models import (
    Category,
    GlobalProduct,
    GlobalVariant,
    ModifierGroup,
    ModifierOption,
    Product,
)
from perus.catalog.services import create_product, generate_matrix, set_components
from perus.core.access import Access
from perus.customers.models import Customer
from perus.devices import services as devices
from perus.inventory import services as stock
from perus.purchasing.models import Supplier
from perus.restaurants.models import FloorArea, Table
from perus.sales import services as sales

OWNER, PASSWORD = "owner@perus.test", "perus-dev-only"
STAFF = [("Tendai Cashier", "cashier", "1111"), ("Rudo Supervisor", "supervisor", "2222"), ("Farai Stock", "stock_clerk", "3333")]

# name, category, price, cost, unit, reorder level, barcode
RETAIL = [
    ("Tomatoes (loose)", "Fresh Produce", "1.60", "0.90", "kg", 15, ""),
    ("Lobels White Bread 700g", "Bakery", "1.10", "0.82", "each", 30, "6001000000019"),
    ("Dairibord Fresh Milk 2L", "Dairy & Eggs", "2.60", "1.90", "each", 24, "6001000000026"),
    ("Irvine's Large Eggs 30s", "Dairy & Eggs", "5.50", "4.10", "each", 12, "6001000000033"),
    ("Beef Mince (Butchery)", "Meat & Poultry", "7.50", "5.20", "kg", 8, ""),
    ("Gold Star Roller Meal 10kg", "Pantry & Staples", "7.50", "5.90", "each", 20, "6001000000040"),
    ("Zimgold Cooking Oil 2L", "Pantry & Staples", "4.90", "3.80", "each", 20, "6001000000057"),
    ("Mazoe Orange Crush 2L", "Beverages", "4.50", "3.30", "each", 24, "6001000000064"),
    ("Coca-Cola 2L", "Beverages", "2.20", "1.50", "each", 36, "6001000000071"),
    ("Geisha Bath Soap 175g", "Personal Care", "0.75", "0.48", "each", 30, "6001000000088"),
]
# name, cost, unit
INGREDIENTS = [("Beef (assorted cuts)", "9.50", "kg"), ("Whole Chicken", "5.00", "each"), ("Roller Meal", "0.75", "kg"), ("Burger Buns", "0.25", "each")]
# name, category, price, station, modifier groups, recipe
MENU = [
    ("Sadza & Beef Stew", "Traditional", "6.00", "kitchen", [], {"Roller Meal": "0.25", "Beef (assorted cuts)": "0.2"}),
    ("T-Bone Steak 350g", "Grills", "14.00", "grill", ["Doneness", "Choice of side"], {"Beef (assorted cuts)": "0.35"}),
    ("Peri-Peri Half Chicken", "Grills", "9.00", "grill", ["Choice of side"], {"Whole Chicken": "0.5"}),
    ("Classic Beef Burger", "Burgers & Wraps", "7.00", "grill", ["Add-ons"], {"Burger Buns": "1", "Beef (assorted cuts)": "0.18"}),
]
MODIFIERS = [
    ("Doneness", False, True, [("Medium rare", "0"), ("Medium", "0"), ("Well done", "0")]),
    ("Choice of side", False, True, [("Chips", "0"), ("Sadza", "0"), ("Rice", "0")]),
    ("Add-ons", True, False, [("Extra cheese", "0.80"), ("Bacon", "1.20")]),
]
# name, category, price, cost, sizes, colours
BOUTIQUE = [
    ("Chiedza Wrap Dress", "Dresses", "48", "19", ["XS", "S", "M", "L", "XL"], ["Terracotta", "Emerald", "Black"]),
    ("Linen Camp Shirt", "Tops & Shirts", "32", "12.50", ["S", "M", "L", "XL"], ["White", "Sand", "Navy"]),
    ("Slim Stretch Chino", "Trousers & Skirts", "38", "14", ["30", "32", "34", "36"], ["Khaki", "Navy"]),
    ("Leather Ankle Boots", "Shoes", "85", "38", ["37", "38", "39", "40"], ["Black", "Tan"]),
]

# The clothes have none: the till draws those in the colour that is chosen.
PICTURES = {
    "Tomatoes (loose)": "tomato", "Lobels White Bread 700g": "bread", "Dairibord Fresh Milk 2L": "milk",
    "Irvine's Large Eggs 30s": "egg", "Beef Mince (Butchery)": "steak", "Gold Star Roller Meal 10kg": "maize",
    "Zimgold Cooking Oil 2L": "sunflower", "Mazoe Orange Crush 2L": "orange", "Coca-Cola 2L": "drink",
    "Geisha Bath Soap 175g": "soap", "Beef (assorted cuts)": "steak", "Whole Chicken": "hen", "Roller Meal": "maize",
    "Burger Buns": "bread", "Coca-Cola 330ml": "drink", "Sadza & Beef Stew": "stew", "T-Bone Steak 350g": "steak",
    "Peri-Peri Half Chicken": "chicken", "Classic Beef Burger": "burger",
}  # fmt: skip


class Command(BaseCommand):
    help = "Create development data: a retailer, a restaurant and a boutique."

    def add_arguments(self, parser):
        parser.add_argument("--if-empty", action="store_true", help="Do nothing when the data is there already")

    @transaction.atomic
    def handle(self, *args, **options):
        if not settings.DEV:
            raise CommandError("seed_dev only runs with DJANGO_DEBUG=1: it creates accounts with a known password.")
        if User.objects.filter(email=OWNER).exists():
            if options["if_empty"]:
                self.pictures()
                return
            raise CommandError(f"{OWNER} already exists. Delete the development database to seed again.")
        self.rng = random.Random(7)
        self.user = User.objects.create_user(
            OWNER, PASSWORD, name="Demo Owner", email_verified_at=timezone.now(), is_platform_staff=True
        )
        for name, category, *_, barcode in RETAIL:
            if barcode:
                gp = GlobalProduct.objects.create(name=name, category=category)
                GlobalVariant.objects.create(product=gp, barcode=barcode)

        self.business("Kopje Fresh Market", "retail", "Harare CBD", ["Main Shop", "Butchery"], self.retail)
        self.business("Msasa Grill & Cafe", "restaurant", "Avondale", ["Restaurant", "Cafe"], self.restaurant)
        self.business("Ndoro Threads", "boutique", "Sam Levy", ["Boutique", "Menswear"], self.boutique)
        self.pictures()
        self.stdout.write(f"\nSign in: {OWNER} / {PASSWORD}")
        self.stdout.write("PINs: " + ", ".join(f"{role} {pin}" for _, role, pin in STAFF))

    def pictures(self):
        """For the products that have none yet, so data made by an older version gets them too."""
        mine = Membership.objects.filter(user__email=OWNER).values("business")
        for product in Product.objects.filter(business__in=mine, name__in=PICTURES, image=""):
            file = Path(__file__).parent / "sample_pictures" / f"{PICTURES[product.name]}.webp"
            product.image.save(file.name, ContentFile(file.read_bytes()))

    def business(self, name, industry, location, shops, products):
        restaurant = industry == "restaurant"
        tenant, owner = onboard(
            self.user,
            business={
                "name": name, "industry": industry, "tax_rate": D("0.155"), "zig_rate": D("26.8"),
                "loyalty_points_per_unit": D(1), "loyalty_point_value": D("0.01"), "delivery_enabled": restaurant,
                "enabled_payments": ["cash_usd", "cash_zig", "card", "ecocash", "innbucks", "account", "loyalty"],
            },
            location={"name": location},
            shops=[{"name": s} for s in shops],
        )  # fmt: skip
        self.access = Access(tenant, owner, permissions=frozenset(owner.permissions))
        self.shop = Shop.objects.get(business=tenant, is_main=True)
        self.floor = stock.default_location(self.shop)
        extra = [("Chipo Kitchen", "kitchen", "4444"), ("Blessing Waiter", "waiter", "5555")] if restaurant else []
        for person, role, pin in STAFF + extra:
            m = Membership.objects.create(
                business=tenant, name=person, role=role, scope="shop", pin_hash=make_password(pin),
                permissions=ROLE_PERMISSIONS[role],
            )  # fmt: skip
            m.shops.set([self.shop])
        Supplier.objects.create(business=tenant, name="Demo Supplier", payment_terms="30 days")
        customer = Customer.objects.create(
            business=tenant, name="Nyasha Dube", phone="0771234567", credit_enabled=True, credit_limit=D(100)
        )
        self.categories = {}
        sellable = products()
        self.history(sellable, customer)
        _, code = devices.register(self.access, name="Till 1", shop=self.shop)
        self.stdout.write(f"{name}: X-Business-ID {tenant.pk}, till pairing code {code}")

    def category(self, name):
        if name not in self.categories:
            self.categories[name] = Category.objects.create(business=self.access.business, name=name)
        return self.categories[name]

    def stock_up(self, variants, low, high):
        lines = [{"variant": v, "qty": D(self.rng.randint(low, high)), "unit_cost": v.cost} for v in variants]
        stock.adjust(self.access, self.floor, type="opening", lines=lines, occurred_at=timezone.now() - timedelta(days=30))

    def retail(self):
        made = []
        for name, category, price, cost, unit, reorder, barcode in RETAIL:
            variant = {"price": D(price), "cost": D(cost), "barcode": barcode, "reorder_level": D(reorder)}
            made.append(
                create_product(
                    self.access, name=name, category=self.category(category), unit=unit, sold_by_weight=unit == "kg",
                    variants=[variant],
                ).variants.get()
            )  # fmt: skip
        self.stock_up(made, 60, 140)
        return [(v, []) for v in made]

    def restaurant(self):
        tenant, stocked = self.access.business, {}
        for name, cost, unit in INGREDIENTS:
            stocked[name] = create_product(
                self.access, name=name, category=self.category("Ingredients"), unit=unit, sellable=False,
                variants=[{"price": D(0), "cost": D(cost)}],
            ).variants.get()  # fmt: skip
        coke = create_product(
            self.access, name="Coca-Cola 330ml", category=self.category("Cold Drinks"), prep_station="bar",
            variants=[{"price": D("1.50"), "cost": D("0.50"), "reorder_level": D(24)}],
        ).variants.get()  # fmt: skip
        self.stock_up([*stocked.values(), coke], 80, 120)
        groups = {}
        for name, multiple, required, options in MODIFIERS:
            groups[name] = ModifierGroup.objects.create(business=tenant, name=name, multiple=multiple, required=required)
            for option, price in options:
                ModifierOption.objects.create(business=tenant, group=groups[name], name=option, price=D(price))
        made = [(coke, [])]
        for name, category, price, station, mods, recipe in MENU:
            v = create_product(
                self.access, name=name, category=self.category(category), kind="composite", unit="portion",
                prep_station=station, modifier_groups=[groups[m] for m in mods], variants=[{"price": D(price)}],
            ).variants.get()  # fmt: skip
            set_components(self.access, v, [{"component": stocked[k], "qty": D(q)} for k, q in recipe.items()])
            made.append((v, [groups[m].options.first() for m in mods if groups[m].required]))
        area = FloorArea.objects.create(business=tenant, shop=self.shop, name="Main floor")
        for i in range(8):
            Table.objects.create(
                business=tenant, area=area, label=str(i + 1), seats=4, x=(i % 4) * 3, y=(i // 4) * 3
            )
        return made

    def boutique(self):
        made = []
        for name, category, price, cost, sizes, colors in BOUTIQUE:
            first = {"size": sizes[0], "color": colors[0], "price": D(price), "cost": D(cost), "reorder_level": D(2)}
            product = create_product(self.access, name=name, category=self.category(category), variants=[first])
            generate_matrix(
                self.access, product, sizes=sizes, colors=colors, price=D(price), cost=D(cost), reorder_level=D(2)
            )
            made += product.variants.all()
        self.stock_up(made, 14, 24)
        return [(v, []) for v in made]

    def history(self, sellable, customer):
        """Two weeks of ordinary sales, so that reports and insights have something to say."""
        for day in range(14, 0, -1):
            for n in range(self.rng.randint(3, 6)):
                lines = [
                    {"variant": v, "qty": D(1), "modifiers": options}
                    for v, options in self.rng.sample(sellable, self.rng.randint(1, 3))
                ]
                total = sales.preview(self.access, shop=self.shop, lines=lines).totals.total
                sales.checkout(
                    self.access, client_id=uuid.uuid4(), shop=self.shop, lines=lines,
                    tenders=[{"method": "cash_usd", "amount": total}], customer=customer if n == 0 else None,
                    occurred_at=timezone.now() - timedelta(days=day, hours=n),
                )  # fmt: skip
