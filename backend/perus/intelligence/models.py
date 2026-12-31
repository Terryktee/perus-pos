"""Data from other systems, kept in layers.

ImportRun + its file: exactly what was received. RawRow: each source row, never modified.
SaleFact, ExpenseFact, StockFact: cleaned and standardised, each pointing back to its RawRow.
"""

from django.conf import settings
from django.core.files.storage import FileSystemStorage
from django.db import models

from perus.core.crypto import EncryptedJSONField
from perus.core.models import TenantModel


def private_storage():
    return FileSystemStorage(location=settings.PRIVATE_MEDIA_ROOT, base_url=None)


class Dataset(models.TextChoices):
    SALES = "sales"
    EXPENSES = "expenses"
    STOCK = "stock"


class DataSource(TenantModel):
    """Another system, or a kind of file, together with how its columns map to Perus fields."""

    class Kind(models.TextChoices):
        FILE = "file"  # uploaded by hand
        API = "api"  # pushed with an API key
        WEBHOOK = "webhook"  # pushed, signed with a shared secret
        URL = "url"  # fetched on a schedule

    name = models.CharField(max_length=80)
    system = models.CharField(max_length=80, blank=True, help_text="For example Sage, Excel, another POS")
    kind = models.CharField(max_length=8, choices=Kind.choices, default=Kind.FILE)
    dataset = models.CharField(max_length=10, choices=Dataset.choices, default=Dataset.SALES)
    mapping = models.JSONField(default=dict, help_text="Perus field -> column name")
    options = models.JSONField(default=dict, help_text="date_order, currency, decimal")
    url = models.URLField(max_length=500, blank=True)
    secret = EncryptedJSONField(null=True, help_text="Webhook signing secret or URL authorisation header")
    every_hours = models.PositiveSmallIntegerField(null=True)
    next_run_at = models.DateTimeField(null=True, db_index=True)
    last_error = models.CharField(max_length=240, blank=True)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["name"]
        constraints = [models.UniqueConstraint(fields=["business", "name"], name="uniq_data_source")]


class ImportRun(TenantModel):
    class Status(models.TextChoices):
        PREVIEW = "preview"  # uploaded, nothing in the figures yet
        APPLIED = "applied"
        REVERTED = "reverted"
        FAILED = "failed"

    source = models.ForeignKey(DataSource, on_delete=models.PROTECT, related_name="runs")
    filename = models.CharField(max_length=200, blank=True)
    file = models.FileField(upload_to="imports/%Y/%m/", storage=private_storage, blank=True)
    sha256 = models.CharField(max_length=64)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.PREVIEW)
    columns = models.JSONField(default=list)
    mapping = models.JSONField(default=dict)
    options = models.JSONField(default=dict)
    replace = models.BooleanField(default=False, help_text="Full refresh: replaced what the source held before")
    total_rows = models.PositiveIntegerField(default=0)
    valid_rows = models.PositiveIntegerField(default=0)
    duplicate_rows = models.PositiveIntegerField(default=0)
    error_rows = models.PositiveIntegerField(default=0)
    warnings = models.JSONField(default=list)
    created_by = models.ForeignKey("accounts.Membership", null=True, on_delete=models.PROTECT, related_name="+")
    applied_at = models.DateTimeField(null=True)

    class Meta:
        ordering = ["-created_at"]


class RawRow(TenantModel):
    class Status(models.TextChoices):
        NEW = "new"
        VALID = "valid"
        DUPLICATE = "duplicate"
        ERROR = "error"

    run = models.ForeignKey(ImportRun, on_delete=models.CASCADE, related_name="rows")
    number = models.PositiveIntegerField(help_text="Row number in the file, counting the heading as 1")
    data = models.JSONField()
    status = models.CharField(max_length=9, choices=Status.choices, default=Status.NEW)
    problems = models.JSONField(default=list)

    class Meta:
        ordering = ["number"]
        constraints = [models.UniqueConstraint(fields=["run", "number"], name="uniq_raw_row")]


class Fact(TenantModel):
    source = models.ForeignKey(DataSource, on_delete=models.PROTECT, related_name="+")
    raw = models.OneToOneField(RawRow, on_delete=models.CASCADE, related_name="+")
    key = models.CharField(max_length=64, help_text="Identifies the record within its source")
    currency = models.CharField(max_length=3, default="USD")
    branch = models.CharField(max_length=120, blank=True)

    class Meta:
        abstract = True


class SaleFact(Fact):
    sold_on = models.DateField()
    document = models.CharField(max_length=80, blank=True)
    product = models.CharField(max_length=200)
    sku = models.CharField(max_length=80, blank=True)
    category = models.CharField(max_length=120, blank=True)
    employee = models.CharField(max_length=120, blank=True)
    customer = models.CharField(max_length=160, blank=True)
    quantity = models.DecimalField(max_digits=14, decimal_places=3)
    net_sales = models.DecimalField(max_digits=16, decimal_places=2)
    cost = models.DecimalField(max_digits=16, decimal_places=2, null=True, help_text="Unknown stays unknown")

    class Meta:
        indexes = [models.Index(fields=["business", "sold_on"])]
        constraints = [models.UniqueConstraint(fields=["source", "key"], name="uniq_sale_fact")]


class ExpenseFact(Fact):
    spent_on = models.DateField()
    category = models.CharField(max_length=120)
    supplier = models.CharField(max_length=160, blank=True)
    description = models.CharField(max_length=240, blank=True)
    amount = models.DecimalField(max_digits=16, decimal_places=2)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["source", "key"], name="uniq_expense_fact")]


class StockFact(Fact):
    """How much of a product a source said there was on a day."""

    counted_on = models.DateField()
    product = models.CharField(max_length=200)
    sku = models.CharField(max_length=80, blank=True)
    category = models.CharField(max_length=120, blank=True)
    quantity = models.DecimalField(max_digits=14, decimal_places=3)
    unit_cost = models.DecimalField(max_digits=14, decimal_places=4, null=True)
    reorder_level = models.DecimalField(max_digits=14, decimal_places=3, null=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["source", "key"], name="uniq_stock_fact")]


FACTS = {"sales": SaleFact, "expenses": ExpenseFact, "stock": StockFact}


class ReportSchedule(TenantModel):
    class Frequency(models.TextChoices):
        DAILY = "daily"
        WEEKLY = "weekly"
        MONTHLY = "monthly"

    name = models.CharField(max_length=80)
    frequency = models.CharField(max_length=8, choices=Frequency.choices)
    format = models.CharField(max_length=4, choices=[("pdf", "PDF"), ("xlsx", "Excel")], default="pdf")
    recipients = models.JSONField(default=list)
    next_run_at = models.DateTimeField(db_index=True)
    last_sent_at = models.DateTimeField(null=True)
    last_error = models.CharField(max_length=240, blank=True)
    is_active = models.BooleanField(default=True)
    created_by = models.ForeignKey("accounts.Membership", on_delete=models.PROTECT, related_name="+")

    class Meta:
        ordering = ["name"]
