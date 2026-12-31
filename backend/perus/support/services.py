from django.db import transaction
from django.utils import timezone

from perus.core.errors import DomainError, invalid
from perus.core.models import Sequence
from perus.notifications.services import notify, queue_email

from .models import Attachment, Ticket, TicketEvent, TicketMessage

MAX_FILES, MAX_SIZE = 5, 5 * 1024 * 1024
# Type is decided by content, not by the name the browser sent.
SIGNATURES = {
    ".png": [b"\x89PNG\r\n\x1a\n"], ".jpg": [b"\xff\xd8\xff"], ".jpeg": [b"\xff\xd8\xff"], ".pdf": [b"%PDF-"],
    ".xlsx": [b"PK\x03\x04"], ".txt": None, ".log": None, ".csv": None,
}  # fmt: skip


def check_file(f):
    suffix = "." + f.name.rsplit(".", 1)[-1].lower() if "." in f.name else ""
    if suffix not in SIGNATURES:
        raise invalid("file_type", f"Attach {', '.join(sorted(SIGNATURES))} files only.")
    if f.size > MAX_SIZE:
        raise invalid("file_too_large", "Each file can be up to 5 MB.")
    head = f.read(1024)
    f.seek(0)
    wanted = SIGNATURES[suffix]
    if (wanted and not any(head.startswith(s) for s in wanted)) or (wanted is None and b"\x00" in head):
        raise invalid("file_type", f"{f.name} is not a real {suffix} file.")


def _event(ticket, actor, by_staff, **change):
    TicketEvent.objects.create(
        business_id=ticket.business_id, ticket=ticket, actor=actor[:160], by_staff=by_staff, change=change
    )


def _message(ticket, body, files, **who):
    if len(files) > MAX_FILES:
        raise invalid("too_many_files", f"Attach up to {MAX_FILES} files.")
    for f in files:
        check_file(f)
    message = TicketMessage.objects.create(business_id=ticket.business_id, ticket=ticket, body=body, **who)
    for f in files:
        Attachment.objects.create(
            business_id=ticket.business_id, message=message, file=f, name=f.name[-160:], size=f.size
        )
    return message


@transaction.atomic
def open_ticket(access, *, subject, body, category="other", priority="normal", files=()):
    ticket = Ticket.objects.create(
        business=access.business, number=Sequence.next(access.business, "ticket"), subject=subject, category=category,
        priority=priority, opened_by=access.membership,
    )  # fmt: skip
    _message(ticket, body, files, membership=access.membership)
    return ticket


@transaction.atomic
def customer_reply(access, ticket, body, files=()):
    ticket = Ticket.objects.select_for_update().get(pk=ticket.pk)
    if ticket.status == "closed":
        raise DomainError("ticket_closed", "This ticket is closed. Open a new one and mention its number.")
    message = _message(ticket, body, files, membership=access.membership)
    if ticket.status in ("waiting", "resolved"):
        _event(ticket, access.actor_label, False, status=[ticket.status, "open"])
        ticket.status, ticket.resolved_at = "open", None
    ticket.save()
    return message


@transaction.atomic
def customer_close(access, ticket):
    if ticket.status != "closed":
        _event(ticket, access.actor_label, False, status=[ticket.status, "closed"])
        ticket.status, ticket.resolved_at = "closed", ticket.resolved_at or timezone.now()
        ticket.save()
    return ticket


@transaction.atomic
def staff_reply(staff, ticket, body, *, internal=False, files=()):
    ticket = Ticket.objects.select_for_update(of=("self",)).select_related("opened_by__user").get(pk=ticket.pk)
    message = _message(ticket, body, files, staff=staff, is_internal=internal)
    if not internal:
        ticket.first_response_at = ticket.first_response_at or timezone.now()
        if ticket.status in ("open", "in_progress"):
            _event(ticket, staff.name, True, status=[ticket.status, "waiting"])
            ticket.status = "waiting"
        _tell_customer(ticket, "Support replied", body)
    ticket.save()
    return message


@transaction.atomic
def staff_update(staff, ticket, **data):
    ticket = Ticket.objects.select_for_update(of=("self",)).select_related("opened_by__user").get(pk=ticket.pk)
    if data.get("assignee") and not data["assignee"].is_platform_staff:
        raise invalid("not_staff", "Tickets can only be assigned to Perus staff.")
    if data.get("status") == "resolved" and not (data.get("resolution") or ticket.resolution):
        raise invalid("resolution_required", "Say how it was resolved.")
    change = {}
    for key, value in data.items():
        old = getattr(ticket, key)
        if old != value:
            change[key] = [str(old) if old else None, str(value) if value else None]
            setattr(ticket, key, value)
    if "status" in change:
        ticket.resolved_at = timezone.now() if ticket.status in ("resolved", "closed") else None
        if ticket.status == "resolved":
            _tell_customer(ticket, "Your ticket was resolved", ticket.resolution)
    ticket.save()
    if change:
        _event(ticket, staff.name, True, **change)
    return ticket


def _tell_customer(ticket, title, body):
    m = ticket.opened_by
    notify(m, "support", f"{title}: {ticket.subject}", body[:500], f"/cloud/support?ticket={ticket.pk}")
    pref = getattr(m.user, "notification_preference", None) if m.user else None
    if m.user and (pref is None or pref.support_email):
        queue_email(m.user.email, f"[Perus #{ticket.number}] {ticket.subject}", body)
