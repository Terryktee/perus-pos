import hashlib
import hmac
import json
from datetime import timedelta
from unittest.mock import patch

from django.test import TestCase
from django.utils import timezone

from perus.core.testing import World
from perus.integrations import events
from perus.integrations.models import ApiKey, WebhookDelivery, WebhookEndpoint


class ApiKeyTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.w = World()

    def key(self, status=201, api=None, **kw):
        body = {"name": "Accounting", "scopes": ["cloud.view_reports"], **kw}
        r = (api or self.w.owner_api).post("/api/v1/api-keys", body)
        self.assertEqual(r.status_code, status, r.content)
        return r.json()

    def test_key_is_limited_to_its_scopes(self):
        k = self.key()
        api = self.w.api(k["key"], "Api-Key")
        self.assertEqual(api.get("/api/v1/reports/summary").status_code, 200)
        self.assertEqual(api.get("/api/v1/employees").status_code, 403)
        self.assertNotIn("key", self.w.owner_api.get(f"/api/v1/api-keys/{k['id']}").json())
        self.assertFalse(ApiKey.objects.filter(key_hash=k["key"]).exists())

    def test_revoked_and_expired(self):
        k = self.key()
        api = self.w.api(k["key"], "Api-Key")
        ApiKey.objects.update(expires_at=timezone.now())
        self.assertEqual(api.get("/api/v1/reports/summary").status_code, 401)
        ApiKey.objects.update(expires_at=None)
        self.assertEqual(api.get("/api/v1/reports/summary").status_code, 200)
        self.assertEqual(self.w.owner_api.delete(f"/api/v1/api-keys/{k['id']}").status_code, 204)
        self.assertEqual(api.get("/api/v1/reports/summary").status_code, 401)

    def test_key_limited_to_a_shop(self):
        k = self.key(scopes=["cloud.manage_inventory"], shop=str(self.w.shop.pk))
        self.w.receive(self.w.product(), 5, location=self.w.annex_floor)
        r = self.w.api(k["key"], "Api-Key").get("/api/v1/stock-levels").json()
        self.assertEqual(r["count"], 0)

    def test_cannot_grant_more_than_you_hold(self):
        self.key(400, scopes=["everything"])


class WebhookTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.w = World()

    def endpoint(self, status=201, **kw):
        body = {"url": "https://hooks.example.com/perus?x=1", "events": ["transaction.*"], **kw}
        r = self.w.owner_api.post("/api/v1/webhook-endpoints", body)
        self.assertEqual(r.status_code, status, r.content)
        return r.json()

    def sell(self):
        self.w.open_shift()
        return self.w.sale([(self.w.product(on_hand=5), 1)], [("cash_usd", "4.50")]).json()

    def deliver(self, **mock):
        WebhookDelivery.objects.filter(status="queued").update(next_attempt_at=timezone.now())
        with patch("perus.integrations.events._post", **mock) as post:
            events.deliver_due()
        return post

    def test_signed_delivery_of_a_sale(self):
        e = self.endpoint()
        sale = self.sell()
        url, body, headers = self.deliver(return_value=204).call_args.args
        stamp, mac = (x.split("=")[1] for x in headers["X-Perus-Signature"].split(","))
        expected = hmac.new(e["secret"].encode(), f"{stamp}.".encode() + body, hashlib.sha256).hexdigest()
        self.assertEqual((url, mac), (e["url"], expected))
        data = json.loads(body)
        self.assertEqual((data["event"], data["data"]["id"]), ("transaction.sale", sale["id"]))
        self.assertEqual(WebhookDelivery.objects.get().status, "delivered")

    def test_nothing_is_queued_for_a_sale_that_failed(self):
        self.endpoint()
        self.w.open_shift()
        self.w.sale([(self.w.product(on_hand=1), 5)], [("cash_usd", "22.50")])
        self.assertEqual(WebhookDelivery.objects.count(), 0)

    def test_retry_backoff_then_failure_and_manual_retry(self):
        self.endpoint()
        self.sell()
        self.deliver(side_effect=OSError("refused"))
        d = WebhookDelivery.objects.get()
        self.assertEqual((d.status, d.attempts, d.error), ("queued", 1, "refused"))
        self.assertGreater(d.next_attempt_at, timezone.now() + timedelta(seconds=20))
        for _ in range(7):
            self.deliver(return_value=500)
        d.refresh_from_db()
        self.assertEqual((d.status, d.attempts, d.response_status), ("failed", 8, 500))
        self.w.owner_api.post(f"/api/v1/webhook-deliveries/{d.pk}/retry")
        self.deliver(return_value=200)
        d.refresh_from_db()
        self.assertEqual(d.status, "delivered")

    def test_endpoint_is_disabled_after_many_failures(self):
        self.endpoint()
        self.sell()
        WebhookEndpoint.objects.update(consecutive_failures=events.DISABLE_AFTER - 1)
        self.deliver(return_value=500)
        self.assertFalse(WebhookEndpoint.objects.get().is_active)

    def test_validation(self):
        self.endpoint(400, url="http://hooks.example.com")
        self.endpoint(400, url="https://user:pw@example.com")
        self.endpoint(400, events=["nonsense"])

    def test_private_addresses_are_never_contacted(self):
        hosts = ("127.0.0.1", "10.0.0.5", "169.254.169.254", "192.168.1.1", "::1", "::ffff:127.0.0.1", "100.64.0.1", "0.0.0.0")
        for host in hosts:
            answer = [(0, 0, 0, "", (host, 443))]
            with self.subTest(host), patch("socket.getaddrinfo", return_value=answer), self.assertRaises(ValueError):
                events._post("https://innocent.example", b"", {})
        mixed = [(0, 0, 0, "", ("93.184.216.34", 443)), (0, 0, 0, "", ("10.0.0.1", 443))]
        with patch("socket.getaddrinfo", return_value=mixed), self.assertRaises(ValueError):
            events.public_address("innocent.example", 443)
        with self.assertRaises(ValueError):
            events._post("http://example.com", b"", {})
