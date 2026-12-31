from django.db import models
from django.db.models import Q

from perus.core.models import AppendOnlyModel, TenantModel


def money_field(**kw):
    return models.DecimalField(max_digits=14, decimal_places=2, **kw)


class Currency(models.TextChoices):
    USD = "USD"
    ZIG = "ZiG"


class Shift(TenantModel):
    """A cashier's till session. Money in and out lives in CashMovement."""

    class Status(models.TextChoices):
        OPEN = "open"
        CLOSED = "closed"

    shop = models.ForeignKey("businesses.Shop", on_delete=models.PROTECT, related_name="shifts")
    device = models.ForeignKey("devices.Device", on_delete=models.PROTECT, related_name="shifts")
    cashier = models.ForeignKey("accounts.Membership", on_delete=models.PROTECT, related_name="shifts")
    till_name = models.CharField(max_length=80, blank=True)
    status = models.CharField(max_length=6, choices=Status.choices, default=Status.OPEN)
    client_id = models.UUIDField(null=True)
    opened_at = models.DateTimeField()
    closed_at = models.DateTimeField(null=True)
    closed_by = models.ForeignKey("accounts.Membership", null=True, on_delete=models.PROTECT, related_name="+")
    # Frozen at close: {"USD": {"expected", "counted", "variance"}, "ZiG": {...}}
    reconciliation = models.JSONField(default=dict)
    denominations = models.JSONField(default=dict)
    closing_note = models.CharField(max_length=300, blank=True)

    class Meta:
        ordering = ["-opened_at"]
        constraints = [
            models.UniqueConstraint(fields=["device"], condition=Q(status="open"), name="one_open_shift"),
            models.UniqueConstraint(fields=["business", "client_id"], name="uniq_shift_client_id"),
        ]


class Approval(TenantModel):
    """A supervisor's decision on something the cashier may not do alone. Usable once."""

    class Action(models.TextChoices):
        DISCOUNT = "discount"
        REFUND = "refund"
        VOID = "void"
        CREDIT_SALE = "credit_sale"
        PRICE_OVERRIDE = "price_override"
        CASH_OUT = "cash_out"

    class Status(models.TextChoices):
        PENDING = "pending"
        APPROVED = "approved"
        REJECTED = "rejected"
        USED = "used"

    shop = models.ForeignKey("businesses.Shop", on_delete=models.PROTECT, related_name="+")
    action = models.CharField(max_length=16, choices=Action.choices)
    amount = money_field(help_text="The most this approval covers")
    target_id = models.UUIDField(null=True, blank=True, help_text="Transaction concerned, for refunds and voids")
    reason = models.CharField(max_length=240, blank=True)
    status = models.CharField(max_length=8, choices=Status.choices, default=Status.PENDING)
    requested_by = models.ForeignKey("accounts.Membership", on_delete=models.PROTECT, related_name="+")
    decided_by = models.ForeignKey("accounts.Membership", null=True, on_delete=models.PROTECT, related_name="+")
    decided_at = models.DateTimeField(null=True)
    expires_at = models.DateTimeField()

    class Meta:
        ordering = ["-created_at"]


class Cart(TenantModel):
    """Working document: an open or suspended cart, or a quotation. Never a financial record."""

    class Kind(models.TextChoices):
        CART = "cart"
        QUOTATION = "quotation"

    class Status(models.TextChoices):
        OPEN = "open"
        SUSPENDED = "suspended"
        COMPLETED = "completed"
        CANCELLED = "cancelled"

    kind = models.CharField(max_length=10, choices=Kind.choices, default=Kind.CART)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.OPEN)
    number = models.CharField(max_length=30, blank=True)
    label = models.CharField(max_length=120, blank=True)
    shop = models.ForeignKey("businesses.Shop", on_delete=models.PROTECT, related_name="+")
    device = models.ForeignKey("devices.Device", null=True, on_delete=models.PROTECT, related_name="+")
    cashier = models.ForeignKey("accounts.Membership", null=True, on_delete=models.PROTECT, related_name="+")
    customer = models.ForeignKey(
        "customers.Customer", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    lines = models.JSONField(default=list, help_text="Same shape as checkout lines; revalidated at checkout")
    cart_discount = models.JSONField(null=True, blank=True)
    quoted_prices = models.JSONField(default=dict, help_text="Prices honoured until valid_until")
    totals = models.JSONField(default=dict)
    valid_until = models.DateTimeField(null=True, blank=True)
    transaction = models.ForeignKey("Transaction", null=True, on_delete=models.PROTECT, related_name="+")

    class Meta:
        ordering = ["-updated_at"]


class Transaction(AppendOnlyModel):
    """An immutable financial record. Refunds, exchanges and voids are new, linked transactions.

    Amounts are signed from the business's point of view, so any set of rows can simply be summed.
    """

    class Kind(models.TextChoices):
        SALE = "sale"
        REFUND = "refund"
        EXCHANGE = "exchange"
        VOID = "void"

    number = models.CharField(max_length=40)
    kind = models.CharField(max_length=8, choices=Kind.choices)
    shop = models.ForeignKey("businesses.Shop", on_delete=models.PROTECT, related_name="transactions")
    device = models.ForeignKey("devices.Device", null=True, on_delete=models.PROTECT, related_name="+")
    cashier = models.ForeignKey(
        "accounts.Membership", null=True, on_delete=models.PROTECT, related_name="transactions"
    )
    shift = models.ForeignKey(Shift, null=True, on_delete=models.PROTECT, related_name="transactions")
    customer = models.ForeignKey(
        "customers.Customer", null=True, on_delete=models.PROTECT, related_name="transactions"
    )
    original = models.ForeignKey("self", null=True, on_delete=models.PROTECT, related_name="corrections")
    approval = models.ForeignKey(Approval, null=True, on_delete=models.PROTECT, related_name="+")
    order = models.ForeignKey(
        "restaurants.Order", null=True, on_delete=models.PROTECT, related_name="transactions"
    )
    order_type = models.CharField(max_length=12, blank=True)
    till_number = models.CharField(
        max_length=40, blank=True, db_index=True, help_text="Number the till printed when it sold on its own"
    )
    client_id = models.UUIDField(help_text="Chosen by the till; retries with the same id are safe")
    request_hash = models.CharField(max_length=64)
    occurred_at = models.DateTimeField(db_index=True)
    was_offline = models.BooleanField(default=False)
    subtotal = money_field()
    discount_total = money_field()
    tax_total = money_field()
    total = money_field()
    prices_include_tax = models.BooleanField()
    zig_rate = models.DecimalField(max_digits=14, decimal_places=4)
    reason = models.CharField(max_length=240, blank=True)
    note = models.CharField(max_length=240, blank=True)
    review_flags = models.JSONField(default=list, help_text="Offline sales that broke a rule at the till")

    class Meta:
        ordering = ["-occurred_at"]
        constraints = [
            models.UniqueConstraint(fields=["business", "client_id"], name="uniq_txn_client_id"),
            models.UniqueConstraint(fields=["business", "number"], name="uniq_txn_number"),
        ]
        indexes = [
            models.Index(fields=["business", "shop", "occurred_at"]),
            models.Index(fields=["business", "-occurred_at"], name="txn_business_newest"),
        ]


class TransactionLine(AppendOnlyModel):
    transaction = models.ForeignKey(Transaction, on_delete=models.PROTECT, related_name="lines")
    position = models.PositiveSmallIntegerField()
    variant = models.ForeignKey("catalog.ProductVariant", on_delete=models.PROTECT, related_name="sale_lines")
    original_line = models.ForeignKey("self", null=True, on_delete=models.PROTECT, related_name="returns")
    name = models.CharField(max_length=200)
    variant_label = models.CharField(max_length=90, blank=True)
    sku = models.CharField(max_length=64)
    unit = models.CharField(max_length=8)
    qty = models.DecimalField(max_digits=14, decimal_places=3, help_text="Negative for returned goods")
    list_price = money_field(help_text="Price before any override")
    unit_price = money_field(help_text="Including modifiers")
    modifiers = models.JSONField(default=list)
    gross = money_field()
    promotion = models.ForeignKey(
        "catalog.Promotion", null=True, on_delete=models.PROTECT, related_name="+"
    )
    promotion_discount = money_field(default=0)
    line_discount = money_field(default=0)
    cart_discount = money_field(default=0, help_text="This line's share of the cart discount")
    net = money_field(help_text="After all discounts")
    tax_kind = models.CharField(max_length=10, default="standard")
    tax_rate = models.DecimalField(max_digits=6, decimal_places=4)
    tax = money_field()
    total = money_field(help_text="What the customer pays for the line")
    cost = money_field(default=0, help_text="Cost of goods at the time of sale")
    serials = models.JSONField(default=list)
    note = models.CharField(max_length=240, blank=True)

    class Meta:
        ordering = ["position"]


class Tender(AppendOnlyModel):
    """Money received (positive) or given out (negative). A transaction's tenders sum to its total."""

    class Verification(models.TextChoices):
        NOT_REQUIRED = "not_required"  # cash, account, loyalty
        CONFIRMED = "confirmed"  # by the payment provider, server to server
        UNVERIFIED = "unverified"  # typed reference; must be reconciled

    transaction = models.ForeignKey(Transaction, on_delete=models.PROTECT, related_name="tenders")
    method = models.CharField(max_length=12)
    currency = models.CharField(max_length=3, choices=Currency.choices)
    amount = money_field(help_text="In USD")
    currency_amount = money_field(help_text="In the tendered currency")
    is_change = models.BooleanField(default=False)
    reference = models.CharField(max_length=80, blank=True)
    intent = models.OneToOneField(
        "payments.PaymentIntent", null=True, on_delete=models.PROTECT, related_name="tender"
    )
    verification = models.CharField(max_length=12, choices=Verification.choices)

    class Meta:
        ordering = ["created_at"]


class TenderReconciliation(AppendOnlyModel):
    """Someone matched an unverified tender against a bank or terminal statement."""

    tender = models.OneToOneField(Tender, on_delete=models.PROTECT, related_name="reconciliation")
    matched = models.BooleanField()
    note = models.CharField(max_length=240, blank=True)
    membership = models.ForeignKey("accounts.Membership", null=True, on_delete=models.PROTECT, related_name="+")


class CashMovement(AppendOnlyModel):
    class Type(models.TextChoices):
        FLOAT = "float"
        CASH_SALE = "cash_sale"
        CASH_REFUND = "cash_refund"
        PAY_IN = "pay_in"
        PAY_OUT = "pay_out"

    shift = models.ForeignKey(Shift, on_delete=models.PROTECT, related_name="movements")
    type = models.CharField(max_length=12, choices=Type.choices)
    currency = models.CharField(max_length=3, choices=Currency.choices)
    amount = money_field(help_text="Signed: positive goes into the drawer")
    reason = models.CharField(max_length=240, blank=True)
    transaction = models.ForeignKey(Transaction, null=True, on_delete=models.PROTECT, related_name="+")
    membership = models.ForeignKey("accounts.Membership", null=True, on_delete=models.PROTECT, related_name="+")
    client_id = models.UUIDField(null=True)
    occurred_at = models.DateTimeField()

    class Meta:
        ordering = ["occurred_at"]
        constraints = [
            models.UniqueConstraint(fields=["business", "client_id"], name="uniq_cash_client_id")
        ]
