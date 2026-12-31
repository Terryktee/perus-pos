"""Background work: messages, webhooks, payment look-ups, expired reservations, low-stock notices.

Every task claims its rows first, so several workers can run side by side.
"""

import logging
import os
import signal
import time
from pathlib import Path

from django.core.management.base import BaseCommand
from django.db import close_old_connections

from perus.integrations.events import deliver_due
from perus.intelligence.imports import fetch_due
from perus.intelligence.schedules import send_due as send_reports
from perus.inventory.services import release_expired
from perus.messaging.bounces import collect as collect_bounces
from perus.messaging.services import notify_low_stock, send_due
from perus.notifications.services import publish_due, send_emails
from perus.payments.services import poll_due, refund_due
from perus.subscriptions.services import advance_due

log = logging.getLogger("perus.worker")
# task, seconds between runs
TASKS = [(send_due, 2), (deliver_due, 2), (poll_due, 5), (release_expired, 60), (notify_low_stock, 900),
         (refund_due, 5), (send_emails, 5), (publish_due, 30), (advance_due, 600), (fetch_due, 60),
         (send_reports, 60), (collect_bounces, 300)]


class Command(BaseCommand):
    help = "Run background tasks until stopped."

    def add_arguments(self, parser):
        parser.add_argument("--once", action="store_true", help="Run every task once and exit")

    def handle(self, *args, once=False, **options):
        self.running = True
        for name in ("SIGINT", "SIGTERM"):
            signal.signal(getattr(signal, name), self.stop)
        next_run = {task: 0.0 for task, _ in TASKS}
        alive = os.environ.get("WORKER_HEARTBEAT_FILE")  # for the health check of the container
        while self.running:
            if alive:
                Path(alive).touch()
            for task, every in TASKS:
                if time.monotonic() >= next_run[task] or once:
                    close_old_connections()
                    try:
                        count = task()
                        if count:
                            log.info("%s: %s", task.__name__, count)
                    except Exception:  # one broken task must not stop the others
                        log.exception("%s failed", task.__name__)
                    next_run[task] = time.monotonic() + every
            if once:
                return
            time.sleep(1)

    def stop(self, *args):
        self.running = False
