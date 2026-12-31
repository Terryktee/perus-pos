"""Perus's own billing. An unpaid subscription never stops a shop from selling or reading its records."""

from calendar import monthrange
from datetime import timedelta
from decimal import Decimal

from django.db import transaction
from django.db.models import Sum
from django.utils import timezone

from perus.core.errors import DomainError, invalid
from perus.core.money import ZERO, money

from .models import FEATURES, Invoice, InvoicePayment, Plan, Subscription, SubscriptionEvent

USABLE = ("trialing", "active", "grace")
INVOICE_AHEAD = timedelta(days=7)


def log(business, type, actor, **data):
    SubscriptionEvent.objects.create(business=business, type=type, actor=str(actor)[:160], data=data)


def add_interval(at, interval, count=1):
    months = at.month - 1 + count * (12 if interval == "year" else 1)
    year, month = at.year + months // 12, months % 12 + 1
    return at.replace(year=year, month=month, day=min(at.day, monthrange(year, month)[1]))


def start_trial(business, actor="System"):
    """Called when a business signs up. Without a default plan there is nothing to subscribe to."""
    plan = Plan.objects.filter(is_default=True, is_active=True).first()
    return _start(business, plan, "month", actor) if plan else None


def _start(business, plan, interval, actor):
    now = timezone.now()
    sub, new = Subscription.objects.get_or_create(
        business=business,
        defaults={
            "plan": plan, "interval": interval, "status": "trialing", "period_start": now,
            "period_end": now + timedelta(days=plan.trial_days),
        },
    )  # fmt: skip
    if new:
        log(business, "trial_started", actor, plan=plan.code, until=sub.period_end.isoformat())
    return sub


def usage(business):
    from perus.accounts.models import Membership
    from perus.businesses.models import Location, Shop
    from perus.devices.models import Device

    return {
        "locations": Location.objects.filter(business=business, is_active=True).count(),
        "shops": Shop.objects.filter(business=business, is_active=True).count(),
        "devices": Device.objects.filter(business=business).exclude(status="revoked").count(),
        "users": Membership.objects.filter(business=business).exclude(status="suspended").count(),
    }


def require_room(business, kind):
    """Refuse to add one more shop, till or employee than the plan allows."""
    sub = Subscription.objects.select_related("plan").filter(business=business).first()
    if not sub or not sub.enforced:
        return
    if sub.status not in USABLE:
        raise DomainError(
            "subscription_expired", "Renew your subscription to add more. Everything you have keeps working.",
            status_code=402,
        )  # fmt: skip
    limit = getattr(sub.plan, f"max_{kind}")
    if limit is not None and usage(business)[kind] >= limit:
        raise DomainError(
            "plan_limit", f"Your {sub.plan.name} plan allows {limit} {kind}. Upgrade to add more.",
            {"limit": limit, "kind": kind}, status_code=402,
        )  # fmt: skip


def has_feature(business, feature):
    sub = Subscription.objects.select_related("plan").filter(business=business).first()
    return not sub or not sub.enforced or (sub.status in USABLE and feature in sub.plan.features)


def require_feature(business, feature):
    assert feature in FEATURES
    if not has_feature(business, feature):
        raise DomainError(
            "feature_not_in_plan", "Your current plan does not include this.", {"feature": feature}, status_code=402
        )


def _invoice(sub, plan, interval, start, end, amount, description, renews):
    from perus.core.models import Sequence

    n = Sequence.next(sub.business, "subscription_invoice")
    return Invoice.objects.create(
        business=sub.business, number=f"SUB-{str(sub.business_id)[:8].upper()}-{n:04d}", plan=plan,
        description=description, interval=interval, amount=amount, currency=plan.currency, renews=renews,
        period_start=start, period_end=end, due_at=max(start, timezone.now()),
    )  # fmt: skip


def renewal_invoice(sub):
    plan = sub.next_plan or sub.plan
    price = plan.price(sub.interval)
    if price is None:
        raise invalid("interval_not_offered", f"{plan.name} is not sold per {sub.interval}.")
    existing = Invoice.objects.filter(business=sub.business, status="open", renews=True).first()
    if existing and (existing.plan_id, existing.interval, existing.amount) == (plan.pk, sub.interval, price):
        return existing
    if existing:
        existing.status = "void"
        existing.save()
    start = max(sub.period_end, timezone.now()) if sub.status in USABLE else timezone.now()
    return _invoice(
        sub, plan, sub.interval, start, add_interval(start, sub.interval), price,
        f"{plan.name}, 1 {sub.interval}", True,
    )  # fmt: skip


def _locked(business):
    sub = (
        Subscription.objects.select_for_update(of=("self",))
        .select_related("plan", "next_plan")
        .filter(business=business)
        .first()
    )
    if not sub:
        raise DomainError("no_subscription", "This business has no subscription.", status_code=404)
    return sub


@transaction.atomic
def change_plan(business, plan, interval, actor):
    """Upgrades start at once and are charged for the days left. Downgrades start at renewal.

    A business from before there were plans starts here, with the trial the plan offers."""
    if not plan.is_active:
        raise invalid("plan_unavailable", "This plan is no longer sold.")
    price = plan.price(interval)
    if price is None:
        raise invalid("interval_not_offered", f"{plan.name} is not sold per {interval}.")
    _start(business, plan, interval, actor)
    sub = _locked(business)
    old_price = sub.plan.price(sub.interval) or ZERO
    before = {"plan": sub.plan.code, "interval": sub.interval}
    now, invoice = timezone.now(), None
    if sub.status in ("trialing", "expired", "cancelled"):
        sub.plan, sub.interval, sub.next_plan = plan, interval, None
        sub.cancel_at_period_end = False
        sub.save()
        invoice = renewal_invoice(sub)
    elif interval == sub.interval and price > old_price:
        whole = (sub.period_end - sub.period_start).total_seconds()
        left = max((sub.period_end - now).total_seconds(), 0)
        due = money((price - old_price) * Decimal(left) / Decimal(whole)) if whole else ZERO
        sub.plan, sub.next_plan = plan, None
        sub.save()
        if due:
            invoice = _invoice(
                sub, plan, interval, now, sub.period_end, due, f"Upgrade to {plan.name} until renewal", False
            )
    else:
        sub.next_plan = plan if plan.pk != sub.plan_id else None
        if interval != sub.interval:
            sub.next_plan, sub.interval = plan, interval
        sub.save()
    log(business, "plan_changed", actor, before=before, plan=plan.code, interval=interval,
        immediate=sub.plan_id == plan.pk)  # fmt: skip
    return sub, invoice


@transaction.atomic
def set_cancelled(business, cancelled, actor):
    sub = _locked(business)
    sub.cancel_at_period_end = cancelled
    sub.save()
    log(business, "cancellation_requested" if cancelled else "cancellation_withdrawn", actor)
    return sub


@transaction.atomic
def record_payment(invoice, *, amount, method, reference, received_on, staff):
    invoice = Invoice.objects.select_for_update().get(pk=invoice.pk)
    if invoice.status != "open":
        raise DomainError("invoice_not_open", "This invoice is not open.")
    paid = invoice.payments.aggregate(v=Sum("amount"))["v"] or ZERO
    if paid + amount > invoice.amount:
        raise invalid("overpayment", "This is more than is owed.", {"outstanding": str(invoice.amount - paid)})
    if InvoicePayment.objects.filter(method=method, reference=reference).exists():
        raise DomainError("reference_used", "A payment with this reference was already recorded.")
    payment = InvoicePayment.objects.create(
        business=invoice.business, invoice=invoice, amount=amount, method=method, reference=reference,
        received_on=received_on, recorded_by=staff,
    )  # fmt: skip
    log(invoice.business, "payment_recorded", staff.email, invoice=invoice.number, amount=str(amount), method=method,
        reference=reference)  # fmt: skip
    if paid + amount == invoice.amount:
        invoice.status, invoice.paid_at = "paid", timezone.now()
        invoice.save()
        if invoice.renews:
            _activate(_locked(invoice.business), invoice, staff.email)
    return payment


def _activate(sub, invoice, actor):
    now = timezone.now()
    start = sub.period_end if sub.status in USABLE and sub.period_end > now else now
    # Time already used in the grace period is part of what was just paid for.
    if sub.status == "grace":
        start = sub.period_end
    sub.plan, sub.next_plan, sub.interval = invoice.plan, None, invoice.interval
    if sub.status == "trialing" or start <= now:
        sub.period_start = start
    sub.period_end = add_interval(start, invoice.interval)
    sub.status = "active"
    sub.save()
    log(sub.business, "renewed", actor, until=sub.period_end.isoformat(), plan=sub.plan.code)


@transaction.atomic
def adjust(business, actor, *, reason, period_end=None, enforced=None, plan=None):
    """Platform staff override, for example a goodwill extension. Always leaves a trace."""
    sub = _locked(business)
    changes = {}
    if period_end is not None:
        changes["period_end"] = [sub.period_end.isoformat(), period_end.isoformat()]
        sub.period_end = period_end
        if period_end > timezone.now() and sub.status in ("grace", "expired", "cancelled"):
            sub.status = "active"
    if enforced is not None and enforced != sub.enforced:
        changes["enforced"] = [sub.enforced, enforced]
        sub.enforced = enforced
    if plan is not None and plan.pk != sub.plan_id:
        changes["plan"] = [sub.plan.code, plan.code]
        sub.plan, sub.next_plan = plan, None
    sub.save()
    log(business, "adjusted", actor, reason=reason, changes=changes)
    return sub


def advance_due():
    """Worker task: invoice ahead of renewal, then move unpaid subscriptions to grace and expiry."""
    now, done = timezone.now(), 0
    for pk in list(
        Subscription.objects.filter(status__in=USABLE, period_end__lte=now + INVOICE_AHEAD).values_list(
            "business_id", flat=True
        )
    ):
        with transaction.atomic():
            sub = _locked(pk)
            before = sub.status
            if sub.cancel_at_period_end:
                if sub.period_end <= now:
                    sub.status = "cancelled"
            else:
                if (sub.next_plan or sub.plan).price(sub.interval):
                    renewal_invoice(sub)
                if sub.period_end + timedelta(days=sub.plan.grace_days) <= now:
                    sub.status = "expired"
                elif sub.period_end <= now:
                    sub.status = "grace"
            if sub.status != before:
                sub.save()
                log(sub.business, f"status_{sub.status}", "System", before=before)
                _tell_owners(sub)
                done += 1
    return done


def _tell_owners(sub):
    from perus.notifications.services import notify_owners

    text = {
        "grace": f"Your payment is overdue. Everything keeps working for {sub.plan.grace_days} more days.",
        "expired": "Your subscription has expired. You can still sell and see all your records, but not add more.",
        "cancelled": "Your subscription has ended as you asked. Your records stay available.",
    }[sub.status]
    notify_owners(sub.business, "subscription", "Subscription update", text, "/cloud/subscription")
