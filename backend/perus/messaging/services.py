import re
from datetime import timedelta

from django.conf import settings
from django.core import signing
from django.core.mail import send_mail
from django.db import transaction
from django.db.models import Count
from django.utils import timezone

from perus.audit.services import record
from perus.core.access import system_access
from perus.core.errors import invalid
from perus.customers.services import has_consent, set_consent

from .bounces import remember
from .channels import CHANNELS, PermanentFailure, TemporaryFailure
from .models import BouncedAddress, ChannelAccount, Message, MessageEvent

PLACEHOLDER = re.compile(r"{{\s*(\w+)\s*}}")
MAX_ATTEMPTS = 5
LEASE = timedelta(minutes=5)
OPT_OUT_WORDS = {"stop", "unsubscribe", "cancel", "opt out", "optout"}


def render(text, variables):
    missing = {n for n in PLACEHOLDER.findall(text) if n not in variables}
    if missing:
        raise invalid("missing_variables", "The template needs more values.", {"missing": sorted(missing)})
    return PLACEHOLDER.sub(lambda m: str(variables[m.group(1)]), text)


def enqueue(access, *, template, customer, variables=None, dedupe_key=None):
    """Queue a templated message, unless the customer has not agreed to receive it."""
    if dedupe_key:
        existing = Message.objects.filter(business=access.business, dedupe_key=dedupe_key).first()
        if existing:
            return existing
    variables = {"customer_name": customer.name, "business_name": access.business.name, **(variables or {})}
    recipient = customer.email if template.channel == "email" else customer.phone
    message = Message(
        business=access.business, channel=template.channel, template=template, customer=customer,
        purpose=template.purpose, recipient=recipient, variables=variables, dedupe_key=dedupe_key,
        subject=render(template.subject, variables), body=render(template.body, variables),
        created_by=access.membership, next_attempt_at=timezone.now(),
        account=ChannelAccount.objects.filter(
            business=access.business, channel=template.channel, is_active=True
        ).first(),
    )  # fmt: skip
    problem = None
    if not template.is_active:
        raise invalid("template_inactive", "This template is not active.")
    if not recipient:
        problem = "The customer has no address for this channel."
    elif BouncedAddress.objects.filter(
        business=access.business, channel=template.channel, address=recipient.lower()
    ).exists():
        problem = "Earlier mail came back: this address does not exist."
    elif not has_consent(customer, template.channel, template.purpose):
        problem = "The customer has not agreed to these messages."
    elif template.channel != "email" and not message.account:
        raise invalid("channel_not_configured", f"Connect {template.get_channel_display()} first.")
    if problem:
        message.status, message.error, message.next_attempt_at = "suppressed", problem, None
    message.save()
    return message


UNSUBSCRIBE = signing.Signer(salt="perus.unsubscribe")


def unsubscribe_url(message):
    return f"{settings.PUBLIC_API_URL}/unsubscribe/{UNSUBSCRIBE.sign(str(message.customer_id))}"


def unsubscribe(token):
    """Withdraw consent to marketing email. Returns the customer, or None for a forged link."""
    from perus.customers.models import Customer

    try:
        customer = Customer.objects.select_related("business").get(pk=UNSUBSCRIBE.unsign(token))
    except (signing.BadSignature, Customer.DoesNotExist):
        return None
    if has_consent(customer, "email", "marketing"):
        access = system_access(customer.business)
        set_consent(access, customer, channel="email", purpose="marketing", granted=False, source="unsubscribe link")
    return customer


def stats(business, start, end):
    """Counts per channel and outcome, with the commonest reasons for failure."""
    rows = Message.objects.filter(business=business, created_at__gte=start, created_at__lt=end).order_by()
    channels = {}
    for r in rows.values("channel", "status").annotate(n=Count("pk")):
        channels.setdefault(r["channel"], {})[r["status"]] = r["n"]
    errors = rows.filter(status__in=["failed", "suppressed"]).values("channel", "error").annotate(n=Count("pk"))
    return {"channels": channels, "problems": list(errors.order_by("-n")[:10])}


def send_receipt(access, txn, template, customer=None):
    from perus.sales.services import receipt_text

    customer = customer or txn.customer
    if not customer:
        raise invalid("customer_required", "Choose who should get the receipt.")
    return enqueue(
        access, template=template, customer=customer, dedupe_key=f"receipt:{txn.pk}:{template.channel}:{customer.pk}",
        variables={"receipt_number": txn.number, "total": str(txn.total), "receipt": receipt_text(txn)},
    )  # fmt: skip


def broadcast(access, template, customers, variables=None):
    result = {"queued": 0, "suppressed": 0}
    for customer in customers:
        message = enqueue(access, template=template, customer=customer, variables=variables)
        result["suppressed" if message.status == "suppressed" else "queued"] += 1
    record(access, "messages.broadcast", template, result)
    return result


def send_due(limit=100):
    now, done = timezone.now(), 0
    due = Message.objects.filter(status__in=["queued", "sending"], next_attempt_at__lte=now)
    for m in due.select_related("account", "template", "customer").order_by("next_attempt_at")[:limit]:
        # Claim it under a lease: another worker skips it, and a crash only delays it.
        if not Message.objects.filter(pk=m.pk, next_attempt_at=m.next_attempt_at, status=m.status).update(
            status="sending", attempts=m.attempts + 1, next_attempt_at=now + LEASE
        ):
            continue
        m.attempts += 1
        if m.customer and not has_consent(m.customer, m.channel, m.purpose):
            m.status, m.error, m.next_attempt_at = "suppressed", "Consent was withdrawn before sending.", None
            m.save()
            continue
        try:
            m.provider_message_id = CHANNELS[m.channel](m.account).send(m)
            m.status, m.sent_at, m.next_attempt_at, m.error = "sent", timezone.now(), None, ""
        except TemporaryFailure as exc:
            m.error = str(exc)[:300]
            if m.attempts >= MAX_ATTEMPTS:
                m.status, m.next_attempt_at = "failed", None
            else:
                m.status = "queued"
                m.next_attempt_at = timezone.now() + timedelta(seconds=30 * 4 ** (m.attempts - 1))
        except PermanentFailure as exc:
            if exc.address_gone:
                remember(m, str(exc))
            m.status, m.next_attempt_at, m.error = "failed", None, str(exc)[:300]
        m.save()
        MessageEvent.objects.create(business_id=m.business_id, message=m, status=m.status, payload={"error": m.error})
        done += 1
    return done


# ---------------------------------------------------------------- WhatsApp callbacks

RANK = {"queued": 0, "sending": 0, "sent": 1, "delivered": 2, "read": 3}


@transaction.atomic
def handle_whatsapp(account, payload):
    """Delivery receipts and opt-outs. Meta repeats and reorders these, so only move forwards."""
    for entry in payload.get("entry", []):
        for change in entry.get("changes", []):
            value = change.get("value", {})
            if str(value.get("metadata", {}).get("phone_number_id")) != str(account.credentials["phone_number_id"]):
                continue
            for status in value.get("statuses", []):
                _delivery_status(account, status)
            for incoming in value.get("messages", []):
                _incoming(account, incoming)


def _delivery_status(account, data):
    message = (
        Message.objects.select_for_update().filter(account=account, provider_message_id=data.get("id") or "-").first()
    )
    if not message or message.events.filter(status=data["status"]).exclude(payload__error="").exists():
        return
    new = data["status"]
    MessageEvent.objects.create(business_id=message.business_id, message=message, status=new[:20], payload=data)
    if new == "failed" and RANK.get(message.status, 9) < RANK["delivered"]:
        error = (data.get("errors") or [{}])[0]
        message.status, message.error = "failed", f"{error.get('code', '')}: {error.get('title', '')}"[:300]
    elif new in RANK and RANK[new] > RANK.get(message.status, 9):
        message.status = new
    message.save()


def _incoming(account, data):
    text = data.get("text", {}).get("body", "").strip().lower().rstrip(".!")
    digits = re.sub(r"\D", "", data.get("from", ""))
    if text not in OPT_OUT_WORDS or len(digits) < 9:
        return
    from perus.customers.models import Customer

    access = system_access(account.business)
    for customer in Customer.objects.filter(business=account.business).exclude(phone=""):
        if re.sub(r"\D", "", customer.phone)[-9:] == digits[-9:]:
            set_consent(
                access, customer, channel="whatsapp", purpose="marketing", granted=False, source="WhatsApp reply"
            )


# ---------------------------------------------------------------- staff notices


def notify_low_stock():
    """Email each business one summary of new low-stock alerts, to its owners and stock managers."""
    from perus.accounts.models import Membership
    from perus.businesses.models import Business
    from perus.inventory.models import StockAlert

    sent = 0
    fresh = StockAlert.objects.filter(resolved_at=None, notified_at=None)
    for business in Business.objects.filter(
        pk__in=fresh.values("business"), low_stock_email_alerts=True, is_active=True
    ):
        alerts = list(
            fresh.filter(business=business).select_related("variant__product", "stock_location").order_by("kind")
        )
        people = [
            m.email
            for m in Membership.objects.filter(business=business, status="active", scope="business").exclude(email="")
            if "cloud.manage_inventory" in m.permissions
        ]
        if people:
            lines = [
                f"- {a.variant.product.name} {a.variant.label} ({a.variant.sku}) at {a.stock_location.name}: "
                f"{'OUT OF STOCK' if a.kind == 'out' else f'{a.on_hand.normalize():f} left'}, "
                f"reorder at {a.threshold.normalize():f}"
                for a in alerts
            ]
            send_mail(
                f"{business.name}: {len(alerts)} products need restocking",
                "These products reached their reorder level:\n\n" + "\n".join(lines),
                settings.DEFAULT_FROM_EMAIL,
                people,
            )
            sent += 1
        StockAlert.objects.filter(pk__in=[a.pk for a in alerts]).update(notified_at=timezone.now())
    return sent
