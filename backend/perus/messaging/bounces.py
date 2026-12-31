"""Mail that came back. Mail servers report it as a delivery status notification (RFC 3464) to the sender's mailbox.

The report is matched to the message by the Message-ID that Perus gave it. An address that does not exist is
remembered, so nothing more is sent to it: mail providers stop trusting senders who keep trying.
"""

import imaplib
import logging
import re
from email import message_from_bytes, policy
from urllib.parse import unquote, urlsplit

from django.conf import settings
from django.db import transaction

from perus.integrations.events import public_address

from .models import BouncedAddress, ChannelAccount, Message, MessageEvent

log = logging.getLogger("perus.messaging")
OURS = re.compile(rb"<([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})@perus>", re.I)
# RFC 3463: 5.1.x is a bad address, 5.2.1 a closed mailbox. A full mailbox or a refused text may pass.
GONE = re.compile(r"5\.(1\.\d+|2\.1)$")


def read_report(raw):
    """{id, status, reason} of a final failure, or None for anything else."""
    report = message_from_bytes(raw, policy=policy.default)
    found = OURS.search(raw)
    for part in report.walk():
        if found and part.get_content_type() == "message/delivery-status":
            for block in part.get_payload():
                if str(block.get("Action", "")).strip().lower() == "failed":
                    status = str(block.get("Status", "")).split()[0:1]
                    reason = str(block.get("Diagnostic-Code", "")).split(";", 1)[-1]
                    return {"id": found[1].decode().lower(), "status": "".join(status), "reason": " ".join(reason.split())[:200]}
    return None


@transaction.atomic
def apply_report(report, business=None):
    messages = Message.objects.select_for_update().filter(pk=report["id"], channel="email")
    message = (messages.filter(business=business) if business else messages).first()
    if not message or message.status == "failed":
        return False
    message.status, message.next_attempt_at = "failed", None
    message.error = f"Came back ({report['status'] or 'no code'}): {report['reason'] or 'no reason given'}"[:300]
    message.save()
    MessageEvent.objects.create(business_id=message.business_id, message=message, status="bounced", payload=report)
    if GONE.match(report["status"]):
        remember(message, report["reason"] or report["status"])
    return True


def remember(message, reason):
    BouncedAddress.objects.get_or_create(
        business_id=message.business_id, channel=message.channel, address=message.recipient.lower(),
        defaults={"reason": reason[:240], "customer": message.customer},
    )  # fmt: skip


def read_mailbox(host, port, username, password, business=None):
    """Handle the reports that are new. Other mail in the box is not opened or marked as read."""
    done = 0
    box = imaplib.IMAP4_SSL(host, port, timeout=15)
    try:
        box.login(username, password)
        box.select("INBOX")
        _, [numbers] = box.search(None, '(UNSEEN HEADER "Content-Type" "delivery-status")')
        for number in numbers.split()[:200]:
            _, answer = box.fetch(number, "(BODY.PEEK[])")
            report = read_report(answer[0][1])
            if report:
                done += apply_report(report, business)
            box.store(number, "+FLAGS", "\\Seen")
    finally:
        try:
            box.logout()
        except (imaplib.IMAP4.error, OSError):
            pass
    return done


def collect():
    """Worker task: every business's own mailbox, and the one of Perus."""
    done, boxes = 0, []
    for account in ChannelAccount.objects.filter(channel="email", is_active=True).select_related("business"):
        c = account.credentials or {}
        if c.get("bounce_host"):
            boxes.append((c["bounce_host"], 993, c["username"], c["password"], account.business))
    if settings.BOUNCE_MAILBOX:
        p = urlsplit(settings.BOUNCE_MAILBOX)
        boxes.append((p.hostname, p.port or 993, unquote(p.username or ""), unquote(p.password or ""), None))
    for host, port, username, password, business in boxes:
        try:
            if business:  # its address was typed by a customer of ours
                public_address(host, port)
            done += read_mailbox(host, port, username, password, business)
        except (ValueError, OSError, imaplib.IMAP4.error) as exc:
            log.warning("The bounce mailbox of %s could not be read: %s", business or "Perus", exc)
    return done
