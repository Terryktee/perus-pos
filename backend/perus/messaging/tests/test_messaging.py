import hashlib
import hmac
import json
import smtplib
from datetime import timedelta
from unittest.mock import patch

import requests
import responses
from django.core import mail
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from perus.core.testing import World
from perus.customers.models import Customer
from perus.customers.services import has_consent, set_consent
from perus.messaging.models import ChannelAccount, Message, Template
from perus.messaging.services import send_due

CREDENTIALS = {"phone_number_id": "555", "access_token": "EAAB-token", "app_secret": "s3cret", "verify_token": "vt"}
SEND_URL = "https://graph.facebook.com/v23.0/555/messages"


class MessagingTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.w = World()
        cls.c = Customer.objects.create(business=cls.w.business, name="Rudo", phone="+263 77 123 4567", email="rudo@example.test")

    def setUp(self):
        r = self.w.owner_api.post("/api/v1/channel-accounts", {"channel": "whatsapp", "name": "Main", "credentials": CREDENTIALS})
        self.assertEqual(r.status_code, 201, r.content)
        self.assertNotIn("credentials", r.json())
        self.account = ChannelAccount.objects.get()
        self.http = responses.RequestsMock(assert_all_requests_are_fired=False)
        self.http.start()
        self.addCleanup(self.http.stop)

    def template(self, channel="whatsapp", purpose="marketing", body="Hi {{customer_name}}, {{offer}}", **kw):
        kw = {"provider_name": "promo_v1", "subject": "News", **kw}
        return Template.objects.create(business=self.w.business, name=f"{channel}-{purpose}", channel=channel, purpose=purpose, body=body, **kw)

    def opt_in(self, purpose="marketing", granted=True):
        set_consent(self.w.access, self.c, channel="whatsapp", purpose=purpose, granted=granted, source="till")

    def send(self, template, status=201, **kw):
        body = {"template": str(template.pk), "customer": str(self.c.pk), "variables": {"offer": "20% off"}, **kw}
        r = self.w.owner_api.post("/api/v1/messages", body)
        self.assertEqual(r.status_code, status, r.content)
        return r.json()

    def due(self):
        Message.objects.filter(next_attempt_at__isnull=False).update(next_attempt_at=timezone.now())
        send_due()
        return Message.objects.latest("created_at")

    def webhook(self, value, secret="s3cret", status=200):
        value = {"metadata": {"phone_number_id": "555"}, **value}
        body = json.dumps({"entry": [{"changes": [{"value": value}]}]}).encode()
        signature = "sha256=" + hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()
        r = APIClient().post(f"/api/v1/webhooks/whatsapp/{self.account.pk}", body, content_type="application/json", headers={"X-Hub-Signature-256": signature})
        self.assertEqual(r.status_code, status, r.content)

    def sent(self):
        self.opt_in()
        self.http.upsert("POST", SEND_URL, json={"messages": [{"id": "wamid.1"}]})
        self.send(self.template())
        return self.due()

    def test_marketing_needs_an_explicit_opt_in(self):
        t = self.template()
        self.assertEqual(self.send(t)["status"], "suppressed")
        self.opt_in("transactional")
        self.assertEqual(self.send(t)["status"], "suppressed")
        self.opt_in()
        self.assertEqual(self.send(t)["status"], "queued")
        self.opt_in(granted=False)  # changes their mind while it waits
        self.assertEqual(self.due().status, "suppressed")
        self.assertEqual(len(self.http.calls), 0)

    def test_whatsapp_request(self):
        m = self.sent()
        self.assertEqual((m.status, m.provider_message_id, m.body), ("sent", "wamid.1", "Hi Rudo, 20% off"))
        request = self.http.calls[0].request
        body = json.loads(request.body)
        self.assertEqual(request.headers["Authorization"], "Bearer EAAB-token")
        self.assertEqual((body["to"], body["template"]["name"]), ("263771234567", "promo_v1"))
        self.assertEqual([p["text"] for p in body["template"]["components"][0]["parameters"]], ["Rudo", "20% off"])

    def test_retries_then_gives_up_but_not_on_permanent_errors(self):
        self.opt_in()
        self.http.upsert("POST", SEND_URL, body=requests.ConnectTimeout())
        self.send(self.template())
        first = self.due()
        self.assertEqual((first.status, first.attempts), ("queued", 1))
        self.assertGreater(first.next_attempt_at, timezone.now() + timedelta(seconds=20))
        for _ in range(4):
            last = self.due()
        self.assertEqual((last.status, last.attempts), ("failed", 5))
        self.http.upsert("POST", SEND_URL, status=400, json={"error": {"code": 132001, "message": "Template does not exist"}})
        self.send(Template.objects.get())
        m = self.due()
        self.assertEqual((m.status, m.attempts), ("failed", 1))
        self.assertIn("132001", m.error)

    def test_delivery_receipts_only_move_forwards(self):
        m = self.sent()
        for status, expected in (("read", "read"), ("delivered", "read"), ("sent", "read"), ("read", "read")):
            self.webhook({"statuses": [{"id": "wamid.1", "status": status}]})
            m.refresh_from_db()
            self.assertEqual(m.status, expected)
        self.webhook({"statuses": [{"id": "wamid.1", "status": "failed"}]}, secret="wrong", status=400)

    def test_failed_receipt(self):
        m = self.sent()
        self.webhook({"statuses": [{"id": "wamid.1", "status": "failed", "errors": [{"code": 131026, "title": "Undeliverable"}]}]})
        m.refresh_from_db()
        self.assertEqual((m.status, m.error), ("failed", "131026: Undeliverable"))

    def test_stop_reply_opts_out(self):
        self.opt_in()
        self.webhook({"messages": [{"from": "263771234567", "text": {"body": "STOP"}}]})
        self.assertFalse(has_consent(self.c, "whatsapp", "marketing"))

    def test_subscription_handshake(self):
        url = f"/api/v1/webhooks/whatsapp/{self.account.pk}?hub.mode=subscribe&hub.challenge=42&hub.verify_token="
        self.assertEqual(APIClient().get(url + "vt").content, b"42")
        self.assertEqual(APIClient().get(url + "no").status_code, 403)

    def test_email_receipt_is_sent_once(self):
        v = self.w.product(on_hand=5)
        self.w.open_shift()
        sale = self.w.sale([(v, 1)], [("cash_usd", "4.50")], customer=str(self.c.pk)).json()
        t = self.template("email", "transactional", "{{receipt}}", subject="Receipt {{receipt_number}}")
        body = {"transaction": sale["id"], "template": str(t.pk)}
        ids = {self.w.till_api.post("/api/v1/messages/receipt", body).json()["id"] for _ in range(2)}
        self.assertEqual(len(ids), 1)
        self.assertEqual(self.due().status, "sent")
        self.assertEqual((len(mail.outbox), mail.outbox[0].to), (1, ["rudo@example.test"]))
        self.assertIn(sale["number"], mail.outbox[0].subject)

    def test_email_failures(self):
        t = self.template("email", "transactional", "x")
        for error, status in ((smtplib.SMTPServerDisconnected(), "queued"), (smtplib.SMTPRecipientsRefused({}), "failed")):
            self.send(t)
            with patch("perus.messaging.channels.EmailMessage.send", side_effect=error):
                self.assertEqual(self.due().status, status)

    def test_tenant_mail_server_cannot_reach_our_network(self):
        creds = {"host": "127.0.0.1", "port": "25", "username": "u", "password": "p", "from_email": "a@b.test"}
        self.w.owner_api.post("/api/v1/channel-accounts", {"channel": "email", "name": "Mine", "credentials": creds})
        self.send(self.template("email", "transactional", "x"))
        m = self.due()
        self.assertEqual((m.status, m.error), ("failed", "The address is not publicly reachable."))

    def test_broadcast_counts(self):
        other = Customer.objects.create(business=self.w.business, name="No consent", phone="0772")
        self.opt_in()
        body = {"template": str(self.template(body="Hi").pk), "customers": [str(self.c.pk), str(other.pk)]}
        r = self.w.owner_api.post("/api/v1/messages/broadcast", body)
        self.assertEqual(r.json(), {"queued": 1, "suppressed": 1})

    def test_missing_variables(self):
        self.opt_in()
        self.assertEqual(self.send(self.template(), 422, variables={})["error"]["details"], {"missing": ["offer"]})
