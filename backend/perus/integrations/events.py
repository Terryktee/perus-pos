"""Outgoing events. `emit` writes to an outbox in the caller's transaction, so an event exists only
if the change behind it was committed. The worker delivers them."""

import hashlib
import hmac
import ipaddress
import json
import socket
from datetime import timedelta
from urllib.parse import urlsplit

import certifi
import urllib3
from django.utils import timezone

EVENTS = [
    "transaction.sale",
    "transaction.refund",
    "transaction.exchange",
    "transaction.void",
    "payment.succeeded",
    "payment.failed",
    "payment.cancelled",
    "payment.review",
    "payment.refunded",
    "shift.closed",
    "kitchen.ticket_created",
    "kitchen.ticket_updated",
    "order.delivery_updated",
]
MAX_ATTEMPTS = 8
DISABLE_AFTER = 50


def subscribed(patterns, event):
    return any(p == event or (p.endswith(".*") and event.startswith(p[:-1])) for p in patterns)


def emit(business, event, data):
    from .models import WebhookDelivery, WebhookEndpoint

    now = timezone.now()
    for endpoint in WebhookEndpoint.objects.filter(business=business, is_active=True):
        if subscribed(endpoint.events, event):
            WebhookDelivery.objects.create(
                business=business, endpoint=endpoint, event=event, next_attempt_at=now,
                payload={"event": event, "business": str(business.pk), "occurred_at": now.isoformat(), "data": data},
            )  # fmt: skip


def public_address(host, port):
    """Resolve a tenant-supplied host, refusing anything inside our own network."""
    try:
        found = {info[4][0] for info in socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)}
    except (socket.gaierror, UnicodeError) as exc:
        raise ValueError("The host name could not be resolved.") from exc
    if not found or not all(ipaddress.ip_address(a).is_global for a in found):
        raise ValueError("The address is not publicly reachable.")
    return sorted(found)[0]


def sign(secret, timestamp, body):
    return hmac.new(secret.encode(), f"{timestamp}.".encode() + body, hashlib.sha256).hexdigest()


def _post(url, body, headers):
    parts = urlsplit(url)
    if parts.scheme != "https":
        raise ValueError("Webhooks need an https address.")
    port = parts.port or 443
    # Connect to the address we checked, so DNS cannot change its answer in between.
    pool = urllib3.HTTPSConnectionPool(
        public_address(parts.hostname, port), port, server_hostname=parts.hostname,
        assert_hostname=parts.hostname, ca_certs=certifi.where(), cert_reqs="CERT_REQUIRED",
        timeout=urllib3.Timeout(connect=5, read=10), retries=False,
    )  # fmt: skip
    with pool:
        path = (parts.path or "/") + (f"?{parts.query}" if parts.query else "")
        response = pool.urlopen(
            "POST", path, body=body, headers={"Host": parts.netloc, **headers}, redirect=False,
            preload_content=False,
        )  # fmt: skip
        status = response.status
        response.close()
        return status


def deliver_due(limit=100):
    from .models import WebhookDelivery, WebhookEndpoint

    now, done = timezone.now(), 0
    due = WebhookDelivery.objects.filter(status="queued", next_attempt_at__lte=now, endpoint__is_active=True)
    for d in due.select_related("endpoint").order_by("next_attempt_at")[:limit]:
        # Claim it, so that a second worker skips it and a crash only delays it.
        claimed = WebhookDelivery.objects.filter(
            pk=d.pk, status="queued", next_attempt_at=d.next_attempt_at
        ).update(next_attempt_at=now + timedelta(minutes=5), attempts=d.attempts + 1)
        if not claimed:
            continue
        d.attempts += 1
        body = json.dumps({"id": str(d.pk), **d.payload}, separators=(",", ":")).encode()
        stamp = int(timezone.now().timestamp())
        signature = sign(d.endpoint.secret, stamp, body)
        headers = {
            "Content-Type": "application/json",
            "User-Agent": "Perus-Webhooks/1",
            "X-Perus-Event": d.event,
            "X-Perus-Delivery": str(d.pk),
            "X-Perus-Signature": f"t={stamp},v1={signature}",
        }
        try:
            d.response_status, d.error = _post(d.endpoint.url, body, headers), ""
        except (ValueError, OSError, urllib3.exceptions.HTTPError) as exc:
            d.response_status, d.error = None, str(exc)[:240]
        endpoint = WebhookEndpoint.objects.get(pk=d.endpoint_id)
        if d.response_status and 200 <= d.response_status < 300:
            d.status, d.delivered_at, d.next_attempt_at = "delivered", timezone.now(), None
            endpoint.consecutive_failures = 0
        else:
            endpoint.consecutive_failures += 1
            if d.attempts >= MAX_ATTEMPTS:
                d.status, d.next_attempt_at = "failed", None
            else:
                d.next_attempt_at = timezone.now() + timedelta(seconds=30 * 4 ** (d.attempts - 1))
            if endpoint.consecutive_failures >= DISABLE_AFTER:
                endpoint.is_active, endpoint.disabled_reason = False, "Too many failed deliveries in a row"
        d.save()
        endpoint.save()
        done += 1
    return done


def public_get(url, headers, limit):
    """Fetch a tenant-supplied https address with the same protection as webhooks. -> (file name, content)"""
    parts = urlsplit(url)
    if parts.scheme != "https":
        raise ValueError("The address must start with https.")
    port = parts.port or 443
    pool = urllib3.HTTPSConnectionPool(
        public_address(parts.hostname, port), port, server_hostname=parts.hostname,
        assert_hostname=parts.hostname, ca_certs=certifi.where(), cert_reqs="CERT_REQUIRED",
        timeout=urllib3.Timeout(connect=5, read=30), retries=False,
    )  # fmt: skip
    with pool:
        path = (parts.path or "/") + (f"?{parts.query}" if parts.query else "")
        try:
            response = pool.urlopen("GET", path, headers={"Host": parts.netloc, **headers}, redirect=False, preload_content=False)
            content = response.read(limit + 1)
        except urllib3.exceptions.HTTPError as exc:
            raise ValueError("The address could not be reached.") from exc
        response.close()
    if response.status != 200:
        raise ValueError(f"The address answered with HTTP {response.status}.")
    if len(content) > limit:
        raise ValueError("The file is too large.")
    return parts.path.rsplit("/", 1)[-1] or "download.csv", content
