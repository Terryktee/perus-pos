from datetime import timedelta

from django.conf import settings
from django.core.mail import send_mail
from django.db import transaction
from django.utils import timezone

from perus.accounts.models import Membership

from .models import Announcement, Notification, Preference, QueuedEmail

MAX_ATTEMPTS = 6


def queue_email(to, subject, body):
    if to:
        QueuedEmail.objects.create(to=to, subject=subject[:200], body=body, next_attempt_at=timezone.now())


def notify(membership, kind, title, body="", link=""):
    return Notification.objects.create(
        business_id=membership.business_id, membership=membership, kind=kind, title=title[:160], body=body, link=link
    )


def notify_owners(business, kind, title, body="", link="", *, email=True):
    for m in Membership.objects.filter(business=business, role="owner", status="active").select_related("user"):
        notify(m, kind, title, body, link)
        if email and m.user:
            queue_email(m.user.email, f"{business.name}: {title}", body)


@transaction.atomic
def publish(announcement):
    """Give every owner and manager a notice, once. Respects preferences except for essential news."""
    a = Announcement.objects.select_for_update().get(pk=announcement.pk)
    if a.published_at:
        return a
    people = Membership.objects.filter(
        status="active", role__in=["owner", "manager"], business__is_active=True, user__isnull=False
    ).select_related("user")
    if a.industries:
        people = people.filter(business__industry__in=a.industries)
    prefs = {p.user_id: p for p in Preference.objects.all()}
    essential, emailed, count = a.category in Announcement.MANDATORY, set(), 0
    for m in people.iterator():
        pref = prefs.get(m.user_id) or Preference()
        if not essential and not pref.product_announcements:
            continue
        Notification.objects.get_or_create(
            membership=m, announcement=a,
            defaults={"business_id": m.business_id, "kind": "announcement", "title": a.title, "body": a.body, "link": a.link},
        )  # fmt: skip
        count += 1
        if a.by_email and (essential or pref.announcement_email) and m.user_id not in emailed:
            emailed.add(m.user_id)
            queue_email(m.user.email, a.title, f"{a.body}\n\nChange what you receive: {settings.FRONTEND_URL}/cloud/settings")
    a.published_at, a.recipients = timezone.now(), count
    a.save()
    return a


def publish_due():
    due = Announcement.objects.filter(published_at=None, publish_at__lte=timezone.now())
    return len([publish(a) for a in due])


def send_emails(limit=50):
    now, done = timezone.now(), 0
    for e in QueuedEmail.objects.filter(next_attempt_at__lte=now).order_by("next_attempt_at")[:limit]:
        if not QueuedEmail.objects.filter(pk=e.pk, next_attempt_at=e.next_attempt_at).update(
            next_attempt_at=now + timedelta(minutes=5), attempts=e.attempts + 1
        ):
            continue
        e.attempts += 1
        try:
            send_mail(e.subject, e.body, settings.DEFAULT_FROM_EMAIL, [e.to])
            e.sent_at, e.next_attempt_at, e.error = timezone.now(), None, ""
        except OSError as exc:  # includes every SMTP error
            e.error = str(exc)[:240]
            wait = timedelta(seconds=60 * 3 ** (e.attempts - 1))
            e.next_attempt_at = None if e.attempts >= MAX_ATTEMPTS else timezone.now() + wait
        e.save()
        done += 1
    return done
