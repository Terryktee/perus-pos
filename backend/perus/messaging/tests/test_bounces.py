"""Bounce reports in the form of RFC 3464, read from a mailbox that stands in for a real IMAP server."""

import imaplib
import smtplib
from unittest.mock import patch

from django.test import TestCase, override_settings

from perus.core.testing import World
from perus.customers.models import Customer
from perus.messaging.bounces import collect, read_report
from perus.messaging.models import BouncedAddress, Message, Template
from perus.messaging.services import send_due

REPORT = """\
From: MAILER-DAEMON@mx.example.test
To: shop@example.test
Subject: Undelivered Mail Returned to Sender
MIME-Version: 1.0
Content-Type: multipart/report; report-type=delivery-status; boundary="B"

--B
Content-Type: text/plain

I am sorry to have to inform you.

--B
Content-Type: message/delivery-status

Reporting-MTA: dns; mx.example.test
Arrival-Date: Wed, 30 Dec 2026 10:00:00 +0200

Final-Recipient: rfc822; rudo@example.test
Action: {action}
Status: {status}
Diagnostic-Code: smtp; 550 {status} <rudo@example.test>: Recipient address
 rejected: User unknown

--B
Content-Type: text/rfc822-headers

Message-ID: <{id}@perus>
Subject: Your receipt

--B--
"""


class Box:
    """Enough of an IMAP server for `read_mailbox`"""

    mails, seen, logins = [], set(), []
    error = imaplib.IMAP4.error

    def __init__(self, host, port, timeout):
        self.host = host

    def login(self, *who):
        self.logins.append((self.host, *who))

    def select(self, name):
        return "OK", [b"1"]

    def search(self, charset, query):
        assert "UNSEEN" in query
        return "OK", [b" ".join(str(i).encode() for i in range(len(self.mails)) if i not in self.seen)]

    def fetch(self, number, what):
        assert "PEEK" in what
        return "OK", [(b"1 (BODY[] {1}", self.mails[int(number)].replace("\n", "\r\n").encode()), b")"]

    def store(self, number, *flags):
        self.seen.add(int(number))

    def logout(self):
        pass


@override_settings(BOUNCE_MAILBOX="imaps://mail%40perus.test:pa%3Ass@imap.perus.test")
class BounceTests(TestCase):
    def setUp(self):
        self.w = World()
        self.c = Customer.objects.create(business=self.w.business, name="Rudo", email="Rudo@example.test")
        self.t = Template.objects.create(business=self.w.business, name="R", channel="email", purpose="transactional", subject="S", body="B")
        Box.mails, Box.seen, Box.logins = [], set(), []
        p = patch("perus.messaging.bounces.imaplib.IMAP4_SSL", Box)
        p.start()
        self.addCleanup(p.stop)

    def sent(self):
        r = self.w.owner_api.post("/api/v1/messages", {"template": str(self.t.pk), "customer": str(self.c.pk)})
        self.assertEqual(r.status_code, 201, r.content)
        send_due()
        return Message.objects.get(pk=r.json()["id"])

    def test_an_address_that_does_not_exist_gets_no_more_mail(self):
        m = self.sent()
        self.assertEqual(m.status, "sent")
        Box.mails = [REPORT.format(id=m.pk, action="failed", status="5.1.1")]
        self.assertEqual((collect(), collect()), (1, 0))
        self.assertEqual(Box.logins[0], ("imap.perus.test", "mail@perus.test", "pa:ss"))
        m.refresh_from_db()
        self.assertEqual(m.status, "failed")
        self.assertIn("User unknown", m.error)
        self.assertEqual(self.sent().status, "suppressed")
        found = self.w.owner_api.get("/api/v1/bounced-addresses").json()["results"]
        self.assertEqual(found[0]["address"], "rudo@example.test")
        self.assertEqual(self.w.till_api.get("/api/v1/bounced-addresses").status_code, 403)
        self.assertEqual(self.w.owner_api.delete(f"/api/v1/bounced-addresses/{found[0]['id']}").status_code, 204)
        self.assertEqual(self.sent().status, "sent")

    def test_a_full_mailbox_fails_the_message_but_not_the_address(self):
        Box.mails = [REPORT.format(id=self.sent().pk, action="failed", status="5.2.2")]
        self.assertEqual(collect(), 1)
        self.assertFalse(BouncedAddress.objects.exists())

    def test_delays_and_other_mail_change_nothing(self):
        m = self.sent()
        Box.mails = [REPORT.format(id=m.pk, action="delayed", status="4.4.1"), f"Subject: Hello\n\nAbout <{m.pk}@perus>"]
        self.assertEqual(collect(), 0)
        self.assertIsNone(read_report(b"\xff\x00 not mail"))
        m.refresh_from_db()
        self.assertEqual(m.status, "sent")

    def test_a_business_cannot_report_on_the_mail_of_another(self):
        m, other = self.sent(), World("Other")
        account = {"host": "smtp.other.test", "port": "587", "username": "u", "password": "p", "from_email": "o@other.test", "bounce_host": "imap.other.test"}
        r = other.owner_api.post("/api/v1/channel-accounts", {"channel": "email", "name": "Mail", "credentials": account})
        self.assertEqual(r.status_code, 201, r.content)
        Box.mails = [REPORT.format(id=m.pk, action="failed", status="5.1.1")]
        with override_settings(BOUNCE_MAILBOX=""), patch("perus.messaging.bounces.public_address"):
            self.assertEqual(collect(), 0)
        m.refresh_from_db()
        self.assertEqual(m.status, "sent")

    def test_a_refusal_while_sending_is_remembered_too(self):
        gone = smtplib.SMTPRecipientsRefused({"rudo@example.test": (550, b"5.1.1 No such user")})
        busy = smtplib.SMTPRecipientsRefused({"rudo@example.test": (451, b"4.7.1 Greylisted")})
        for error, status in ((busy, "queued"), (gone, "failed")):
            with patch("perus.messaging.channels.EmailMessage.send", side_effect=error):
                self.assertEqual(self.sent().status, status)
        self.assertEqual(BouncedAddress.objects.count(), 1)

    def test_an_unreachable_mailbox_does_not_stop_the_worker(self):
        with patch.object(Box, "login", side_effect=OSError("down")), self.assertLogs("perus.messaging", "WARNING"):
            self.assertEqual(collect(), 0)
