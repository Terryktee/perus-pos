from datetime import datetime, time, timedelta
from zoneinfo import ZoneInfo

from django.conf import settings
from django.core.mail import EmailMessage
from django.utils import timezone

from perus.core.access import Access
from perus.subscriptions.services import has_feature

from . import analytics, exports
from .models import ReportSchedule

SEND_AT = time(7)


def next_run(business, frequency, after=None):
    """07:00 local time tomorrow, next Monday, or on the first of next month."""
    zone = ZoneInfo(business.timezone)
    today = (after or timezone.now()).astimezone(zone).date()
    if frequency == "daily":
        day = today + timedelta(days=1)
    elif frequency == "weekly":
        day = today + timedelta(days=7 - today.weekday())
    else:
        day = (today.replace(day=1) + timedelta(days=32)).replace(day=1)
    return datetime.combine(day, SEND_AT, zone)


def period(schedule, today):
    end = today - timedelta(days=1)
    if schedule.frequency == "daily":
        return end, end
    if schedule.frequency == "weekly":
        return end - timedelta(days=6), end
    end = today.replace(day=1) - timedelta(days=1)
    return end.replace(day=1), end


def send_due():
    now, done = timezone.now(), 0
    due = ReportSchedule.objects.filter(is_active=True, next_run_at__lte=now).select_related("business", "created_by")
    for s in due[:10]:
        if not ReportSchedule.objects.filter(pk=s.pk, next_run_at=s.next_run_at).update(next_run_at=next_run(s.business, s.frequency)):
            continue
        try:
            send(s)
            ReportSchedule.objects.filter(pk=s.pk).update(last_sent_at=timezone.now(), last_error="")
            done += 1
        except (OSError, PermissionError) as exc:
            # Try again in an hour rather than waiting for the next period.
            ReportSchedule.objects.filter(pk=s.pk).update(last_error=str(exc)[:240], next_run_at=now + timedelta(hours=1))
    return done


def send(schedule):
    owner = schedule.created_by
    if owner.status != "active" or "cloud.view_reports" not in owner.permissions:
        raise PermissionError("The person who set this up may no longer see reports.")
    if not has_feature(schedule.business, "intelligence"):
        raise PermissionError("The current plan does not include Intelligence.")
    data = analytics.Data(Access(business=schedule.business, membership=owner, permissions=frozenset(owner.permissions), shop_ids=owner.allowed_shop_ids()))
    start, end = period(schedule, data.today)
    make, mime = exports.FORMATS[schedule.format]
    mail = EmailMessage(
        f"{schedule.business.name}: {schedule.name}",
        f"Your {schedule.frequency} report for {start:%d %B %Y} to {end:%d %B %Y} is attached.\n\n{settings.FRONTEND_URL}/cloud/intelligence",
        settings.DEFAULT_FROM_EMAIL, bcc=schedule.recipients,
    )  # fmt: skip
    mail.attach(f"report-{end}.{schedule.format}", make(schedule.business, data, start, end), mime)
    mail.send()
