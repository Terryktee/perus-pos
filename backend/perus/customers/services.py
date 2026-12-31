from decimal import ROUND_CEILING, ROUND_FLOOR

from django.db import transaction
from django.db.models import Sum

from perus.audit.services import record
from perus.core.errors import DomainError, invalid
from perus.core.money import ZERO

from .models import AccountEntry, Consent, Customer, LoyaltyEntry


def lock(customer):
    """Serialise balance checks for one customer."""
    return Customer.objects.select_for_update().get(pk=customer.pk)


def balance(customer):
    return customer.account_entries.aggregate(v=Sum("amount"))["v"] or ZERO


def points(customer):
    return customer.loyalty_entries.aggregate(v=Sum("points"))["v"] or 0


def charge(access, customer, amount, txn, *, enforce_limit=True):
    """Put a sale (or, when negative, its refund) on the customer's account."""
    customer = lock(customer)
    if amount > 0 and enforce_limit:
        if not customer.credit_enabled:
            raise DomainError("credit_not_enabled", f"{customer.name} may not buy on account.")
        available = customer.credit_limit - balance(customer)
        if amount > available:
            raise DomainError(
                "credit_limit_exceeded",
                f"This exceeds the credit available to {customer.name}.",
                {"available": str(max(available, ZERO))},
            )
    AccountEntry.objects.create(
        business=access.business,
        customer=customer,
        type="sale" if amount > 0 else "refund",
        amount=amount,
        transaction=txn,
        membership=access.membership,
    )


@transaction.atomic
def settle(access, customer, *, amount, method, reference=""):
    customer = lock(customer)
    owed = balance(customer)
    if amount > owed:
        raise invalid("overpayment", "The payment is more than the customer owes.", {"balance": str(owed)})
    entry = AccountEntry.objects.create(
        business=access.business,
        customer=customer,
        type="payment",
        amount=-amount,
        method=method,
        reference=reference,
        membership=access.membership,
    )
    record(access, "customer.payment", customer, {"amount": str(amount), "method": method})
    return entry


def redeem(access, customer, amount, txn):
    business = access.business
    if not business.loyalty_point_value:
        raise invalid("loyalty_disabled", "Loyalty redemption is not set up.")
    customer = lock(customer)
    needed = int((amount / business.loyalty_point_value).to_integral_value(rounding=ROUND_CEILING))
    if needed > points(customer):
        raise DomainError("insufficient_points", "Not enough loyalty points.", {"needed": needed})
    _points(access, customer, "redeemed", -needed, txn)


def _points(access, customer, type, amount, txn, reason=""):
    if amount:
        LoyaltyEntry.objects.create(
            business=access.business,
            customer=customer,
            type=type,
            points=amount,
            transaction=txn,
            reason=reason,
            membership=access.membership,
        )


def earn(access, customer, amount, txn):
    earned = int((amount * access.business.loyalty_points_per_unit).to_integral_value(rounding=ROUND_FLOOR))
    _points(access, customer, "earned" if earned > 0 else "reversed", earned, txn)


@transaction.atomic
def adjust_points(access, customer, amount, reason):
    customer = lock(customer)
    if points(customer) + amount < 0:
        raise invalid("insufficient_points", "The balance cannot go below zero.")
    _points(access, customer, "adjustment", amount, None, reason)
    record(access, "customer.points_adjusted", customer, {"points": amount, "reason": reason})


def set_consent(access, customer, *, channel, purpose, granted, source):
    entry = Consent.objects.create(
        business=access.business,
        customer=customer,
        channel=channel,
        purpose=purpose,
        granted=granted,
        source=source,
        membership=access.membership,
    )
    record(access, "customer.consent", customer, {"channel": channel, "purpose": purpose, "granted": granted})
    return entry


def has_consent(customer, channel, purpose):
    """Silence is not consent: marketing needs an explicit opt-in, and so does WhatsApp."""
    latest = customer.consents.filter(channel=channel, purpose=purpose).order_by("-created_at").first()
    if latest:
        return latest.granted
    return purpose == Consent.Purpose.TRANSACTIONAL and channel == Consent.Channel.EMAIL
