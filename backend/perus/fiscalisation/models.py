from django.db import models

from perus.core.crypto import EncryptedJSONField
from perus.core.models import TenantModel


class FiscalDevice(TenantModel):
    """A ZIMRA fiscal device hosted by one till.

    The cloud holds the registration details and what the till reported. It never holds the signing key.
    """

    class Environment(models.TextChoices):
        TEST = "test"
        PRODUCTION = "production"

    class Status(models.TextChoices):
        PENDING = "pending"  # waiting for the till to register with FDMS
        REGISTERED = "registered"
        SUSPENDED = "suspended"

    device = models.OneToOneField("devices.Device", on_delete=models.PROTECT, related_name="fiscal")
    environment = models.CharField(max_length=10, choices=Environment.choices, default=Environment.TEST)
    fdms_device_id = models.PositiveIntegerField(help_text="Device ID issued by ZIMRA")
    serial_no = models.CharField(max_length=20, help_text="As given to ZIMRA")
    model_name = models.CharField(max_length=100, help_text="As registered with ZIMRA")
    model_version = models.CharField(max_length=40, help_text="As registered with ZIMRA")
    activation_key = EncryptedJSONField(null=True, help_text="Erased once the till has registered")
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.PENDING)

    # Reported by the till
    certificate = models.TextField(blank=True)
    config = models.JSONField(default=dict, help_text="Last getConfig answer: taxpayer, taxes, limits")
    config_at = models.DateTimeField(null=True)
    day_status = models.CharField(max_length=24, blank=True)
    queued = models.PositiveIntegerField(default=0, help_text="Signed receipts not yet accepted by FDMS")
    last_error = models.JSONField(null=True)
    last_report_at = models.DateTimeField(null=True)

    class Meta:
        ordering = ["fdms_device_id"]
        constraints = [
            models.UniqueConstraint(fields=["environment", "fdms_device_id"], name="uniq_fdms_device"),
        ]


class FiscalDay(TenantModel):
    fiscal_device = models.ForeignKey(FiscalDevice, on_delete=models.PROTECT, related_name="days")
    number = models.PositiveIntegerField()
    opened_at = models.DateTimeField()
    closed_at = models.DateTimeField(null=True)
    status = models.CharField(max_length=24)  # FDMS FiscalDayStatus
    counters = models.JSONField(default=list)
    receipt_count = models.PositiveIntegerField(default=0)
    hash = models.CharField(max_length=64, blank=True)
    signature = models.TextField(blank=True)
    signature_valid = models.BooleanField(null=True)
    error = models.CharField(max_length=60, blank=True)

    class Meta:
        ordering = ["-opened_at"]
        constraints = [models.UniqueConstraint(fields=["fiscal_device", "number"], name="uniq_fiscal_day")]


class FiscalReceipt(TenantModel):
    """What a till signed. The signed part never changes; only its submission state moves forward."""

    class Status(models.TextChoices):
        QUEUED = "queued"  # signed, not yet accepted by FDMS
        SUBMITTED = "submitted"
        INVALID = "invalid"  # accepted by FDMS with validation errors
        REJECTED = "rejected"

    SIGNED_FIELDS = ("type", "currency", "global_no", "counter", "total", "hash", "signature", "payload")

    fiscal_device = models.ForeignKey(FiscalDevice, on_delete=models.PROTECT, related_name="receipts")
    day = models.ForeignKey(FiscalDay, on_delete=models.PROTECT, related_name="receipts")
    client_id = models.UUIDField(help_text="client_id of the sale, refund or void")
    transaction = models.OneToOneField(
        "sales.Transaction", null=True, on_delete=models.PROTECT, related_name="fiscal_receipt"
    )
    original = models.ForeignKey("self", null=True, on_delete=models.PROTECT, related_name="notes")
    type = models.CharField(max_length=13)
    currency = models.CharField(max_length=3)
    counter = models.PositiveIntegerField()
    global_no = models.PositiveIntegerField()
    invoice_no = models.CharField(max_length=50)
    issued_at = models.DateTimeField()
    total = models.DecimalField(max_digits=21, decimal_places=2)
    payload = models.JSONField()
    previous_hash = models.CharField(max_length=64, blank=True)
    hash = models.CharField(max_length=64)
    signature = models.TextField()
    signature_valid = models.BooleanField(help_text="Checked by the cloud against the till's certificate")
    qr_url = models.CharField(max_length=200)
    status = models.CharField(max_length=9, choices=Status.choices, default=Status.QUEUED, db_index=True)
    fdms_receipt_id = models.BigIntegerField(null=True)
    fdms_response = models.JSONField(null=True)
    submitted_at = models.DateTimeField(null=True)
    error = models.JSONField(null=True)

    class Meta:
        ordering = ["-issued_at", "-global_no"]
        constraints = [
            models.UniqueConstraint(fields=["fiscal_device", "client_id"], name="uniq_fiscal_client_id"),
            models.UniqueConstraint(fields=["day", "counter"], name="uniq_fiscal_counter"),
            models.UniqueConstraint(fields=["fiscal_device", "global_no", "day"], name="uniq_fiscal_global_no"),
        ]

    @property
    def verification_code(self):
        code = self.qr_url[-16:]
        return "-".join(code[i : i + 4] for i in range(0, 16, 4))
