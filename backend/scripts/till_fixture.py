"""A business for the till's end-to-end tests. Needs PERUS_DEV_DB, so it can never touch a real database."""

import hashlib
import json
import os
import pathlib
import shutil
import tempfile

import django

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")


def main():
    if not os.environ.get("PERUS_DEV_DB") or os.environ.get("DATABASE_URL"):
        raise SystemExit("Set PERUS_DEV_DB to a throwaway file and leave DATABASE_URL unset.")
    django.setup()
    from django.core.management import call_command
    from django.db import connection

    # Migrating takes most of the time, so keep an empty migrated copy per set of migrations.
    target, root = os.environ["PERUS_DEV_DB"], pathlib.Path(__file__).parent.parent
    names = "".join(sorted(f"{p}{p.stat().st_mtime_ns}" for p in root.glob("perus/*/migrations/0*.py")))
    template = (
        pathlib.Path(tempfile.gettempdir())
        / f"perus-empty-{hashlib.sha256(names.encode()).hexdigest()[:12]}.sqlite3"
    )
    if template.exists():
        shutil.copyfile(template, target)
    else:
        call_command("migrate", verbosity=0)
        connection.cursor().execute("VACUUM INTO %s", [f"{template}.{os.getpid()}"])
        os.replace(f"{template}.{os.getpid()}", template)
    from decimal import Decimal as D

    from perus.accounts.services import open_session
    from perus.catalog.models import Category, Component, ModifierGroup, ModifierOption, TaxClass
    from perus.catalog.services import create_product
    from perus.core.testing import World
    from perus.devices import services as devices
    from perus.restaurants.models import FloorArea, Table

    def world(name, industry, tills, **settings):
        w = World(name, industry, **settings)
        paired = [devices.register(w.access, name=f"Till {n + 1}", shop=w.shop) for n in range(tills)]
        return w, {
            "token": open_session(user=w.user)[1]["access_token"], "business": str(w.business.pk), "shop": str(w.shop.pk),
            "location": str(w.shop.location_id),
            "staff": {"cashier": str(w.cashier.pk), "supervisor": str(w.supervisor.pk)},
            "tills": [{"id": str(d.pk), "code": code} for d, code in paired],
        }  # fmt: skip

    w, shop = world("Kopje Foods", "retail", 5)
    exempt = TaxClass.objects.create(business=w.business, name="Exempt", kind="exempt", rate=D(0))
    shop["variants"] = {
        "mazoe": w.product(on_hand=1000, barcode="6001234567895"),
        "sugar": w.product("Sugar", price="1.10", cost="0.80", on_hand=500, unit="kg", sold_by_weight=True),
        "bread": w.product("Bread", price="1.00", cost="0.70", on_hand=50, tax_class=exempt),
        "scarce": w.product("Scarce", price="2.00", on_hand=1),
    }
    r, cafe = world("Msasa Cafe", "restaurant", 5, cleaning_status_enabled=True)
    beef = r.product("Beef", price="0", cost="5", on_hand=100, unit="kg", sellable=False)
    burger = r.product(
        "Burger",
        price="6.00",
        kind="composite",
        prep_station="grill",
        category=Category.objects.create(business=r.business, name="Mains"),
    )
    Component.objects.create(business=r.business, parent=burger, component=beef, qty=D("0.2"))
    group = ModifierGroup.objects.create(business=r.business, name="Extras", multiple=True)
    cheese = ModifierOption.objects.create(business=r.business, group=group, name="Cheese", price=D("0.50"))
    burger.product.modifier_groups.add(group)
    area = FloorArea.objects.create(business=r.business, shop=r.shop, name="Patio")
    cafe["variants"] = {"burger": burger, "beef": beef, "cola": r.product("Cola", price="1.50", on_hand=100)}
    cafe["tables"] = [
        str(Table.objects.create(business=r.business, area=area, label=f"P{n}").pk) for n in (1, 2)
    ]
    cafe["cheese"] = {"optionId": str(cheese.pk), "groupId": str(group.pk), "name": "Cheese", "price": 0.5}
    b, wear = world("Ruva Boutique", "boutique", 1)
    type(b.user).objects.filter(pk=b.user.pk).update(is_platform_staff=True)
    dress = create_product(b.access, name="Wrap dress", variants=[
        {"size": size, "color": color, "price": D("40"), "cost": D("18"), "barcode": f"200000000{n:04d}"}
        for n, (size, color) in enumerate([("S", "Black"), ("M", "Black"), ("M", "Red")], 1)
    ])  # fmt: skip
    wear["variants"] = {f"{v.size}{v.color}": v for v in dress.variants.all()}
    for v in wear["variants"].values():
        b.receive(v, 5, "18")
    for body in (shop, cafe, wear):
        body["variants"] = {
            k: {"variant": str(v.pk), "product": str(v.product_id)} for k, v in body["variants"].items()
        }
    print(json.dumps({"shop": shop, "cafe": cafe, "wear": wear}))


if __name__ == "__main__":
    main()
