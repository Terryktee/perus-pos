import uuid

from django.db import models, transaction

from .errors import TenantMismatch


def new_id():
    return uuid.uuid4()


class BaseModel(models.Model):
    id = models.UUIDField(primary_key=True, default=new_id, editable=False)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)
    updated_at = models.DateTimeField(auto_now=True, db_index=True)

    class Meta:
        abstract = True


class TenantModel(BaseModel):
    """Row owned by exactly one business. Saving refuses links to another business's rows."""

    business = models.ForeignKey("businesses.Business", on_delete=models.PROTECT, related_name="+")

    class Meta:
        abstract = True

    def save(self, *args, **kwargs):
        self.check_tenant_links()
        super().save(*args, **kwargs)

    def check_tenant_links(self):
        for field in self._meta.concrete_fields:
            if not (field.many_to_one or field.one_to_one) or not issubclass(field.related_model, TenantModel):
                continue
            target_id = getattr(self, field.attname)
            if target_id is None:
                continue
            if field.is_cached(self):
                owner = getattr(self, field.name).business_id
            else:
                owner = (
                    field.related_model._base_manager.filter(pk=target_id)
                    .values_list("business_id", flat=True)
                    .first()
                )
            if owner != self.business_id:
                raise TenantMismatch(f"{type(self).__name__}.{field.name} belongs to another business")


class AppendOnlyQuerySet(models.QuerySet):
    def _refuse(self, *args, **kwargs):
        raise TypeError(f"{self.model.__name__} is append-only; post a linked correction instead.")

    update = delete = bulk_update = _refuse


class AppendOnlyModel(TenantModel):
    """Financial and stock ledger rows. They can be inserted, never changed or removed."""

    objects = AppendOnlyQuerySet.as_manager()

    class Meta:
        abstract = True

    def save(self, *args, **kwargs):
        if not self._state.adding:
            raise TypeError(f"{type(self).__name__} is append-only; post a linked correction instead.")
        super().save(*args, **kwargs)

    def delete(self, *args, **kwargs):
        raise TypeError(f"{type(self).__name__} is append-only; post a linked correction instead.")


class Sequence(models.Model):
    """Gap-free counters for human-readable numbers, incremented under a row lock."""

    business = models.ForeignKey("businesses.Business", on_delete=models.CASCADE, related_name="+")
    key = models.CharField(max_length=80)
    value = models.PositiveBigIntegerField(default=0)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["business", "key"], name="uniq_sequence")]

    @classmethod
    def next(cls, business, key):
        with transaction.atomic():
            cls.objects.get_or_create(business=business, key=key)
            row = cls.objects.select_for_update().get(business=business, key=key)
            row.value += 1
            row.save(update_fields=["value"])
            return row.value
