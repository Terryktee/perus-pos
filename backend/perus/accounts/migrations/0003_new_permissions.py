"""Give existing owners and managers the permissions that came with fiscalisation, billing and intelligence."""

from django.db import migrations

NEW = {
    "owner": ["cloud.manage_fiscalisation", "cloud.manage_subscription", "cloud.manage_intelligence"],
    "manager": ["cloud.manage_intelligence"],
}


def grant(apps, schema_editor):
    Membership = apps.get_model("accounts", "Membership")
    for m in Membership.objects.filter(role__in=NEW).iterator():
        missing = [p for p in NEW[m.role] if p not in m.permissions]
        if missing:
            m.permissions = [*m.permissions, *missing]
            m.save(update_fields=["permissions"])


class Migration(migrations.Migration):
    dependencies = [("accounts", "0002_initial")]
    operations = [migrations.RunPython(grant, migrations.RunPython.noop)]
