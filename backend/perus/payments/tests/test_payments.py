import uuid
from datetime import timedelta
from decimal import Decimal as D
from unittest.mock import patch
from urllib.parse import parse_qsl, urlencode

import requests
import responses
from django.test import SimpleTestCase, TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from perus.core.testing import World
from perus.payments import services
from perus.payments.models import PaymentIntent, PaymentRefund, ProviderAccount
from perus.payments.providers import InvalidCallback, PaynowProvider
from perus.sales.models import Transaction

KEY = "3e9fed89-60e1-4ce5-ab6e-6b1eb2d4f977"
CREDENTIALS = {"integration_id": "1201", "integration_key": KEY, "auth_email": "merchant@example.test"}
POLL = "https://www.paynow.co.zw/Interface/CheckPayment/?guid=abc"


class PaynowSignatureTests(SimpleTestCase):
    """The worked examples printed in Paynow's own developer documentation."""

    provider = PaynowProvider(CREDENTIALS)

    def test_outbound_vector(self):
        pairs = [
            ("id", "1201"), ("reference", "TEST REF"), ("amount", "99.99"),
            ("additionalinfo", "A test ticket transaction"),
            ("returnurl", "http://www.google.com/search?q=returnurl"),
            ("resulturl", "http://www.google.com/search?q=resulturl"), ("status", "Message"),
        ]  # fmt: skip
        self.assertEqual(
            self.provider.sign(pairs),
            "2A033FC38798D913D42ECB786B9B19645ADEDBDE788862032F1BD82CF3B92DEF"
            "84F316385D5B40DBB35F1A4FD7D5BFE73835174136463CDD48C9366B0749C689",
        )

    INBOUND = (
        "status=Ok&browserurl=https%3a%2f%2fstaging.paynow.co.zw%2fPayment%2fConfirmPayment%2f9510"
        "&pollurl=https%3a%2f%2fstaging.paynow.co.zw%2fInterface%2fCheckPayment%2f%3fguid%3dc7ed41da-0159-46da-b428-69549f770413"
        "&paynowreference=9510&hash=750DD0B0DF374678707BB5AF915AF81C228B9058AD57BB7120569EC68BBB9C2E"
        "FC1B26C6375D2BC562AC909B3CD6B2AF1D42E1A5E479FFAC8F4FB3FDCE71DF4D"
    )

    def test_inbound_vector(self):
        self.assertEqual(self.provider.parse_callback(self.INBOUND.encode(), {}).provider_reference, "9510")

    def test_tampering_is_detected(self):
        for body in (self.INBOUND.replace("9510", "9511"), "status=Paid&amount=10.00", "status=Error&error=x", ""):
            with self.assertRaises(InvalidCallback):
                self.provider.parse_callback(body.encode(), {})


def signed(**data):
    pairs = [(k, str(v)) for k, v in data.items()]
    return urlencode([*pairs, ("hash", PaynowProvider(CREDENTIALS).sign(pairs))])


class PaymentTests(TestCase):
    """The real adapter against simulated HTTP answers. No test here reaches Paynow."""

    @classmethod
    def setUpTestData(cls):
        cls.w = World()
        cls.v = cls.w.product(price="4.50", on_hand=100)

    def setUp(self):
        body = {"provider": "paynow", "name": "Main", "currency": "USD", "credentials": CREDENTIALS}
        r = self.w.owner_api.post("/api/v1/provider-accounts", body)
        self.assertEqual(r.status_code, 201, r.content)
        self.assertNotIn("credentials", r.json())
        self.http = responses.RequestsMock(assert_all_requests_are_fired=False)
        self.http.start()
        self.addCleanup(self.http.stop)
        self.w.open_shift()

    def start(self, answer=None, status=201, **kw):
        if answer is None:
            answer = signed(status="Ok", paynowreference="77", pollurl=POLL, instructions="Dial *151#")
        self.http.upsert("POST", PaynowProvider.URL, **({"body": answer} if isinstance(answer, str) else answer))
        body = {"client_id": str(uuid.uuid4()), "shop": str(self.w.shop.pk), "method": "ecocash", "amount": "4.50", "phone": "+263771111111", **kw}
        r = self.w.till_api.post("/api/v1/payment-intents", body)
        self.assertEqual(r.status_code, status, r.content)
        return r.json()

    def provider_says(self, status, intent, **kw):
        data = {"reference": intent["reference"], "paynowreference": "77", "amount": "4.50", "status": status, "pollurl": POLL, **kw}
        self.http.upsert("POST", POLL, body=signed(**data))
        return signed(**data)

    def refresh(self, intent):
        return self.w.till_api.post(f"/api/v1/payment-intents/{intent['id']}/refresh").json()["status"]

    def callback(self, intent, body, status=200):
        r = APIClient().post(f"/api/v1/webhooks/payments/{intent['id']}", body, content_type="application/x-www-form-urlencoded")
        self.assertEqual(r.status_code, status, r.content)

    def status(self, intent):
        return PaymentIntent.objects.get(pk=intent["id"]).status

    def sell(self, intent, method="ecocash"):
        return self.w.sale([(self.v, 1)], [{"method": method, "amount": "4.50", "intent": intent["id"]}])

    def test_request_is_correctly_signed(self):
        i = self.start()
        pairs = parse_qsl(self.http.calls[0].request.body, keep_blank_values=True)
        sent = dict(pairs)
        self.assertEqual(sent["hash"], PaynowProvider(CREDENTIALS).sign(pairs))
        self.assertEqual((sent["method"], sent["phone"], sent["amount"], sent["reference"]), ("ecocash", "0771111111", "4.50", i["reference"]))
        self.assertIn(i["id"], sent["resulturl"])
        self.assertEqual((i["status"], i["instructions"]), ("pending", {"text": "Dial *151#"}))

    def test_sale_only_after_the_provider_confirms(self):
        i = self.start()
        self.assertEqual(self.sell(i).json()["error"]["code"], "payment_not_confirmed")
        self.provider_says("Sent", i)
        self.assertEqual(self.refresh(i), "pending")
        self.provider_says("Paid", i)
        self.assertEqual(self.refresh(i), "succeeded")
        r = self.sell(i)
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(r.json()["tenders"][0]["verification"], "confirmed")
        self.assertEqual(self.sell(i).json()["error"]["code"], "payment_already_used")

    def test_clients_cannot_set_the_status(self):
        i = self.start()
        self.assertEqual(self.w.owner_api.patch(f"/api/v1/payment-intents/{i['id']}", {"status": "succeeded"}).status_code, 405)
        self.assertEqual(self.status(i), "pending")

    def test_callback_is_checked_against_our_own_lookup(self):
        i = self.start()
        forged = urlencode({"reference": i["reference"], "amount": "4.50", "status": "Paid", "hash": "0" * 128})
        self.callback(i, forged, 400)
        paid = self.provider_says("Paid", i)
        self.provider_says("Sent", i)  # a genuine-looking message, but Paynow itself says otherwise
        self.callback(i, paid)
        self.assertEqual(self.status(i), "pending")
        self.provider_says("Paid", i)
        self.callback(i, paid)
        self.callback(i, paid)
        self.assertEqual(self.status(i), "succeeded")
        self.callback(i, self.provider_says("Cancelled", i))  # late and out of order
        self.assertEqual(self.status(i), "succeeded")

    def test_wrong_amount_or_reference_goes_to_review(self):
        i = self.start()
        self.provider_says("Paid", i, amount="0.45")
        self.assertEqual(self.refresh(i), "review")
        i = self.start()
        self.provider_says("Paid", i, reference="SOMEONE-ELSE")
        self.assertEqual(self.refresh(i), "review")

    def test_refused_versus_unknown(self):
        self.assertEqual(self.start("status=Error&error=Insufficient+balance")["status"], "failed")
        self.assertEqual(self.start({"body": requests.ConnectTimeout()})["status"], "review")
        self.assertEqual(self.start({"status": 500})["status"], "review")
        self.assertEqual(self.start("status=Ok&pollurl=x&hash=bad")["status"], "review")
        evil = signed(status="Ok", pollurl="https://evil.example/poll")
        self.assertEqual(self.start(evil)["status"], "review")

    def test_innbucks_returns_a_code(self):
        answer = signed(status="Ok", paynowreference="77", pollurl=POLL, authorizationcode="123456", authorizationexpires="31-Dec-2026 10:00")
        i = self.start(answer, method="innbucks")
        self.assertEqual(i["instructions"]["authorization_code"], "123456")
        self.assertIn("paymentToken=123456", i["instructions"]["deep_link"])

    def test_retry_does_not_charge_twice(self):
        cid = str(uuid.uuid4())
        self.assertEqual(self.start(client_id=cid)["id"], self.start(client_id=cid)["id"])
        self.assertEqual(len(self.http.calls), 1)
        self.start(client_id=cid, amount="9.00", status=409)

    def test_worker_chases_missing_callbacks(self):
        i = self.start()
        self.assertEqual(services.poll_due(), 0)
        PaymentIntent.objects.update(next_check_at=timezone.now())
        self.http.upsert("POST", POLL, body=requests.ConnectionError())
        self.assertEqual(services.poll_due(), 1)
        self.assertEqual(self.status(i), "pending")
        self.provider_says("Paid", i)
        PaymentIntent.objects.update(next_check_at=timezone.now())
        services.poll_due()
        self.assertEqual(self.status(i), "succeeded")
        self.assertIsNone(PaymentIntent.objects.get().next_check_at)

    def test_worker_gives_up_into_review_not_failure(self):
        i = self.start()
        self.provider_says("Sent", i)
        PaymentIntent._base_manager.update(next_check_at=timezone.now(), created_at=timezone.now() - timedelta(days=2))
        services.poll_due()
        self.assertEqual(self.status(i), "review")

    def test_refund_waits_for_a_person_and_never_exceeds_the_payment(self):
        i = self.start()
        self.provider_says("Paid", i)
        self.refresh(i)
        t = self.sell(i).json()
        boss = self.w.pos(self.w.supervisor, "2222")
        back = {"method": "ecocash", "amount": "-4.50", "intent": i["id"]}
        r = self.w.sale([], [back], boss, returns=[{"line": t["lines"][0]["id"], "qty": "1"}], reason="Faulty")
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(r.json()["tenders"][0]["verification"], "unverified")
        refund = PaymentRefund.objects.get()
        self.assertEqual((refund.status, refund.amount), ("action_required", D("4.50")))
        with self.assertRaisesMessage(Exception, "more than was paid"):
            services.request_refund(self.w.access, PaymentIntent.objects.get(), D("0.01"), Transaction.objects.first())
        url = f"/api/v1/payment-refunds/{refund.pk}/complete"
        self.assertEqual(self.w.owner_api.post(url, {"succeeded": True}).status_code, 422)
        self.assertEqual(self.w.owner_api.post(url, {"succeeded": True, "provider_reference": "R1"}).status_code, 200)
        self.assertEqual(self.w.owner_api.post(url, {"succeeded": False}).status_code, 409)

    def reconcile(self):
        now = timezone.now()
        period = {"start": (now - timedelta(days=1)).isoformat(), "end": (now + timedelta(days=1)).isoformat()}
        r = self.w.owner_api.post("/api/v1/payments/reconcile", period)
        self.assertEqual(r.status_code, 200, r.content)
        return r.json(), [x["issue"] for x in r.json()["issues"]]

    def test_reconciliation(self):
        i = self.start()
        self.provider_says("Paid", i)
        result, issues = self.reconcile()  # found by the reconciliation itself
        self.assertEqual((issues, result["confirmed_total"]), (["paid_without_sale"], "4.50"))
        self.sell(i)
        self.assertEqual(self.reconcile()[1], [])
        self.provider_says("Refunded", i)
        self.assertEqual(self.reconcile()[1], ["sale_without_payment"])

    def test_credentials_are_encrypted_and_never_logged(self):
        from django.db import connection

        from perus.audit.models import AuditEvent

        with connection.cursor() as c:
            c.execute("SELECT credentials FROM payments_provideraccount")
            self.assertNotIn(KEY, c.fetchone()[0])
        self.assertEqual(ProviderAccount.objects.get().credentials["integration_key"], KEY)
        self.assertFalse([e for e in AuditEvent.objects.all() if KEY in str(e.__dict__)])

    def test_payments_need_a_configured_provider(self):
        ProviderAccount.objects.update(is_active=False)
        self.start(status=409)

    def test_no_lock_is_held_while_calling_the_provider(self):
        from django.db import transaction

        depth = len(transaction.get_connection().savepoint_ids)

        def check(*a, **k):
            self.assertEqual(len(transaction.get_connection().savepoint_ids), depth)
            raise requests.ConnectTimeout()

        with patch("perus.payments.providers.requests.post", side_effect=check) as post:
            self.start()
        post.assert_called_once()
