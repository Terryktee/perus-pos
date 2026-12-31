"""Payment lifecycle. Only a message from the provider can move an intent to `succeeded`."""

import logging
import secrets
from datetime import timedelta

from django.conf import settings
from django.db import transaction
from django.db.models import Q, Sum
from django.utils import timezone

from perus.audit.services import record
from perus.core.access import system_access
from perus.core.errors import DomainError, invalid
from perus.core.money import ZERO
from perus.integrations.events import emit

from .models import PaymentEvent, PaymentIntent, PaymentRefund, ProviderAccount
from .providers import PROVIDERS, InvalidCallback, ProviderError, ProviderUnavailable, get_provider

log = logging.getLogger(__name__)
OPEN = ["created", "pending"]
GIVE_UP_AFTER = timedelta(hours=24)


def _event(intent, source, result):
    PaymentEvent.objects.create(
        business_id=intent.business_id, intent=intent, source=source,
        provider_status=result.provider_status, payload=result.raw,
    )  # fmt: skip


def initiate(access, *, shop, client_id, method, amount, phone="", currency="USD"):
    """Ask the provider to collect money. The intent is saved first, so nothing is ever lost."""
    access.require_shop(shop)
    existing = PaymentIntent.objects.filter(business=access.business, client_id=client_id).first()
    if existing:
        if (existing.method, existing.amount, existing.shop_id) != (method, amount, shop.pk):
            raise DomainError("client_id_reused", "This client_id was already used for a different payment.")
        return existing
    if method not in access.business.enabled_payments:
        raise invalid("method_disabled", f"{method} payments are not enabled.")
    accounts = ProviderAccount.objects.filter(business=access.business, currency=currency, is_active=True)
    account = next((a for a in accounts if method in PROVIDERS[a.provider].methods), None)
    if not account:
        raise DomainError("provider_not_configured", f"No payment provider is set up for {method} in {currency}.")
    intent = PaymentIntent.objects.create(
        business=access.business, account=account, shop=shop, client_id=client_id, method=method,
        amount=amount, currency=currency, phone=phone, created_by=access.membership,
        reference=f"{access.business.code}-{secrets.token_hex(8).upper()}",
        next_check_at=timezone.now() + timedelta(seconds=PROVIDERS[account.provider].min_poll_seconds),
    )  # fmt: skip
    # The provider is called outside any transaction, so no lock is held while we wait for it.
    callback = f"{settings.PUBLIC_API_URL}/api/v1/webhooks/payments/{intent.pk}"
    try:
        result = get_provider(account).initiate(intent, callback, f"{settings.FRONTEND_URL}/pos")
    except ProviderError as exc:
        intent.status, intent.failure, intent.next_check_at = "failed", str(exc)[:240], None
        intent.save()
        return intent
    except ProviderUnavailable as exc:
        # The customer may still have been prompted, so this is unknown, not failed.
        log.warning("Payment %s initiation uncertain: %s", intent.reference, exc)
        intent.failure = str(exc)[:240]
        if get_provider(account).can_look_up(intent):
            intent.status = "pending"  # the worker finds out what happened
        else:
            intent.status, intent.next_check_at = "review", None
        intent.save()
        return intent
    intent.poll_url, intent.instructions = result.poll_url, result.instructions
    intent.save(update_fields=["poll_url", "instructions", "updated_at"])
    return apply_result(intent, result, "initiate")


@transaction.atomic
def apply_result(intent, result, source):
    """Apply what the provider said. Repeated and out-of-order messages are harmless."""
    intent = PaymentIntent.objects.select_for_update().get(pk=intent.pk)
    _event(intent, source, result)
    if result.provider_reference:
        intent.provider_reference = result.provider_reference
    new = result.status
    if result.reference and result.reference != intent.reference:
        new, intent.failure = "review", "The provider answered about a different payment."
    elif new == "succeeded" and result.amount != intent.amount:
        new, intent.failure = "review", f"The provider confirmed {result.amount}, not {intent.amount}."
    before = intent.status
    allowed = {
        "created": {"pending", "succeeded", "failed", "cancelled", "review", "refunded"},
        "pending": {"succeeded", "failed", "cancelled", "review", "refunded"},
        "review": {"succeeded", "failed", "cancelled", "refunded"},
        "failed": {"succeeded", "review"},  # the customer paid after all; never lose that
        "cancelled": {"succeeded", "review"},
        "succeeded": {"refunded", "review"},
        "refunded": set(),
    }
    if new in allowed[before]:
        intent.status = new
        if new == "succeeded":
            intent.confirmed_at, intent.failure = timezone.now(), ""
        if new not in OPEN:
            intent.next_check_at = None
    intent.save()
    if intent.status != before:
        access = system_access(intent.business)
        record(access, f"payment.{intent.status}", intent, {"reference": intent.reference, "source": source})
        emit(
            intent.business,
            f"payment.{intent.status}",
            {"id": str(intent.pk), "reference": intent.reference, "amount": str(intent.amount)},
        )
    return intent


def refresh(intent):
    """Ask the provider for the truth."""
    provider = get_provider(intent.account)
    if not provider.can_look_up(intent):
        return intent
    result = provider.lookup(intent)
    return apply_result(intent, result, "poll")


def handle_callback(intent, body, headers):
    """Authenticate a callback, then confirm it with our own lookup before believing in the money."""
    provider = get_provider(intent.account)
    if not provider.authenticates_callbacks:
        # Anyone could have sent this, so it is only a reason to ask the provider sooner.
        PaymentIntent.objects.filter(pk=intent.pk, status__in=OPEN).update(next_check_at=timezone.now())
        return intent
    result = provider.parse_callback(body, headers)
    if result.status != "succeeded":
        return apply_result(intent, result, "callback")
    try:
        return refresh(intent) if intent.poll_url else apply_result(intent, result, "callback")
    except ProviderUnavailable:
        PaymentIntent.objects.filter(pk=intent.pk, status__in=[*OPEN, "review"]).update(
            next_check_at=timezone.now() + timedelta(seconds=30)
        )
        return intent


def poll_due(limit=50):
    """Worker task: chase payments whose callback never came, with growing gaps."""
    now, done = timezone.now(), 0
    due = PaymentIntent.objects.filter(next_check_at__lte=now).select_related("account", "business")
    for intent in due.order_by("next_check_at")[:limit]:
        delay = min(PROVIDERS[intent.account.provider].min_poll_seconds * 2 ** min(intent.checks, 9), 3600)
        PaymentIntent.objects.filter(pk=intent.pk).update(
            checks=intent.checks + 1, next_check_at=now + timedelta(seconds=delay)
        )
        try:
            intent = refresh(intent)
        except (ProviderUnavailable, InvalidCallback) as exc:
            log.warning("Payment %s lookup failed: %s", intent.reference, exc)
        if intent.status in OPEN and now - intent.created_at > GIVE_UP_AFTER:
            PaymentIntent.objects.filter(pk=intent.pk, status__in=OPEN).update(
                status="review", failure="The provider never gave a final answer.", next_check_at=None
            )
        done += 1
    return done


# ---------------------------------------------------------------- refunds


def request_refund(access, intent, amount, txn):
    """Called inside checkout, after the goods side of a refund has been accepted."""
    intent = PaymentIntent.objects.select_for_update().get(pk=intent.pk)
    already = (
        intent.refunds.exclude(status="failed").aggregate(v=Sum("amount"))["v"] or ZERO
    )
    if already + amount > intent.amount:
        raise DomainError(
            "refund_exceeds_payment", "This is more than was paid.", {"refundable": str(intent.amount - already)}
        )
    if PROVIDERS[intent.account.provider].supports_refunds:
        # The worker calls the provider: that must not happen while this transaction is open.
        return PaymentRefund.objects.create(
            business=access.business, intent=intent, transaction=txn, amount=amount, status="queued",
            reference=f"RF-{secrets.token_hex(10).upper()}", next_attempt_at=timezone.now(),
        )  # fmt: skip
    return PaymentRefund.objects.create(
        business=access.business, intent=intent, transaction=txn, amount=amount, status="action_required",
        note=f"Refund this in the {intent.account.get_provider_display()} portal, then record its reference.",
    )  # fmt: skip


def refund_due(limit=20):
    """Worker task: ask providers for queued refunds. A refund is requested once, then only looked up."""
    now, done = timezone.now(), 0
    due = PaymentRefund.objects.filter(status__in=["queued", "pending"], next_attempt_at__lte=now)
    for r in due.select_related("intent__account", "intent__business", "business")[:limit]:
        asked = r.status == "pending"
        # Marked as asked before the call, so a crash can never lead to a second request.
        if not PaymentRefund.objects.filter(pk=r.pk, status=r.status, next_attempt_at=r.next_attempt_at).update(
            status="pending", attempts=r.attempts + 1, next_attempt_at=now + timedelta(minutes=2 ** min(r.attempts, 6))
        ):
            continue
        provider = get_provider(r.intent.account)
        try:
            if asked:
                result = provider.lookup_refund(r.intent, r.reference)
            else:
                result = provider.refund(r.intent, r.amount, r.reference)
        except ProviderError as exc:
            _close_refund(r, "action_required", note=f"{exc} Make this refund in the provider's portal."[:240])
        except ProviderUnavailable as exc:
            log.warning("Refund %s uncertain: %s", r.reference, exc)
            if now - r.created_at > GIVE_UP_AFTER:
                _close_refund(
                    r, "action_required", note="The provider never confirmed this. Check its portal before refunding again."
                )
        else:
            _event(r.intent, "refund", result)
            if result.status in ("succeeded", "refunded"):
                _close_refund(r, "succeeded", reference=result.provider_reference)
        done += 1
    return done


def _close_refund(refund, status, *, reference="", note=""):
    PaymentRefund.objects.filter(pk=refund.pk, status="pending").update(
        status=status, provider_reference=reference, note=note, next_attempt_at=None,
        completed_at=timezone.now() if status == "succeeded" else None,
    )  # fmt: skip
    record(system_access(refund.business), f"payment_refund.{status}", refund, {"reference": reference, "note": note})


@transaction.atomic
def complete_refund(access, refund, *, succeeded, provider_reference="", note=""):
    refund = PaymentRefund.objects.select_for_update().get(pk=refund.pk)
    if refund.status != "action_required":
        raise DomainError("invalid_status", "This refund was already completed.")
    if succeeded and not provider_reference:
        raise invalid("reference_required", "Enter the provider's refund reference.")
    refund.status = "succeeded" if succeeded else "failed"
    refund.provider_reference, refund.note = provider_reference, note
    refund.completed_by, refund.completed_at = access.membership, timezone.now()
    refund.save()
    record(access, f"payment_refund.{refund.status}", refund, {"reference": provider_reference})
    return refund


# ---------------------------------------------------------------- reconciliation


def reconcile(access, start, end):
    """Re-check a period with the provider and list every difference that needs a person."""
    intents = PaymentIntent.objects.filter(
        access.shop_filter("shop"), business=access.business, created_at__gte=start, created_at__lt=end
    ).select_related("account", "business")
    issues, unreachable = [], 0

    def issue(intent, code, text):
        issues.append(
            {"intent": str(intent.pk), "reference": intent.reference, "amount": str(intent.amount),
             "status": intent.status, "issue": code, "detail": text}
        )  # fmt: skip

    for intent in intents:
        if intent.status != "refunded" and get_provider(intent.account).can_look_up(intent):
            try:
                intent = refresh(intent)
            except ProviderUnavailable:
                unreachable += 1
        used = hasattr(intent, "tender")
        if intent.status == "succeeded" and not used:
            issue(intent, "paid_without_sale", "The customer paid but no sale uses this payment.")
        elif intent.status in ("refunded", "failed", "cancelled") and used and not intent.refunds.exists():
            issue(intent, "sale_without_payment", "A sale relies on money the provider no longer reports.")
        elif intent.status == "review":
            issue(intent, "needs_review", intent.failure or "The provider's answer was unexpected.")
        elif intent.status in OPEN:
            issue(intent, "still_open", "The provider has not given a final answer.")
    pending = PaymentRefund.objects.filter(business=access.business, status__in=["queued", "pending", "action_required"]).filter(
        Q(created_at__gte=start, created_at__lt=end)
    )
    for r in pending.select_related("intent"):
        issue(r.intent, "refund_outstanding", f"A refund of {r.amount} still has to be made.")
    paid = [i for i in intents.all() if i.status == "succeeded"]
    result = {
        "checked": len(intents),
        "unreachable": unreachable,
        "confirmed_count": len(paid),
        "confirmed_total": str(sum((i.amount for i in paid), ZERO)),
        "issues": issues,
    }
    record(access, "payments.reconciled", None, {k: v for k, v in result.items() if k != "issues"} | {"issues": len(issues)})
    return result
