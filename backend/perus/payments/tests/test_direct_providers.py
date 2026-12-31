"""EcoCash and ZimSwitch adapters against answers shaped like their documentation. Nothing leaves this machine."""

import json
import uuid
from datetime import timedelta
from urllib.parse import parse_qs

import requests
import responses
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from perus.core.testing import World
from perus.payments import services
from perus.payments.models import PaymentEvent, PaymentIntent, PaymentRefund, ProviderAccount
from perus.payments.providers import EcoCashProvider, ZimswitchProvider

ECOCASH = {
    "username": "u", "password": "p", "merchant_code": "42467", "merchant_pin": "7391", "merchant_number": "771999999",
    "merchant_name": "Kopje",
}  # fmt: skip
CARD = {"entity_id": "8ac7a4c9", "access_token": "tok-SECRET"}
CHECKOUT = "ABC.uat01-vm-tx01"


class Base(TestCase):
    provider, method, credentials = "", "", {}

    @classmethod
    def setUpTestData(cls):
        cls.w = World()
        cls.v = cls.w.product(price="4.50", on_hand=100)

    def setUp(self):
        self.account = self.connect(self.provider, self.credentials)
        self.http = responses.RequestsMock(assert_all_requests_are_fired=False)
        self.http.start()
        self.addCleanup(self.http.stop)
        self.w.open_shift()

    def connect(self, provider, credentials, status=201, **kw):
        body = {"provider": provider, "name": provider, "currency": "USD", "credentials": credentials, **kw}
        r = self.w.owner_api.post("/api/v1/provider-accounts", body)
        self.assertEqual(r.status_code, status, r.content)
        return r.json()

    def start(self, status=201, **kw):
        body = {"client_id": str(uuid.uuid4()), "shop": str(self.w.shop.pk), "method": self.method, "amount": "4.50", **({"phone": "0773047653"} if self.method == "ecocash" else {}), **kw}
        r = self.w.till_api.post("/api/v1/payment-intents", body)
        self.assertEqual(r.status_code, status, r.content)
        return r.json()

    def refresh(self, i):
        return self.w.till_api.post(f"/api/v1/payment-intents/{i['id']}/refresh")

    def sell(self, i):
        return self.w.sale([(self.v, 1)], [{"method": self.method, "amount": "4.50", "intent": i["id"]}])

    def give_back(self, i, sale):
        back = {"method": self.method, "amount": "-4.50", "intent": i["id"]}
        boss = self.w.pos(self.w.supervisor, "2222")
        r = self.w.sale([], [back], boss, returns=[{"line": sale["lines"][0]["id"], "qty": "1"}], reason="Faulty")
        self.assertEqual(r.status_code, 201, r.content)
        return PaymentRefund.objects.get()


class EcoCashTests(Base):
    provider, method, credentials = "ecocash", "ecocash", ECOCASH
    CHARGE = f"{EcoCashProvider.SANDBOX}/transactions/amount/"
    REFUND = f"{EcoCashProvider.SANDBOX}/transactions/refund/"

    def answer(self, verb, url, reference, status="Charged", **kw):
        body = {"clientCorrelator": reference, "ecocashReference": "MP1", "transactionOperationStatus": status, "responseCode": "00", "merchantPin": "7391", **kw}
        self.http.upsert(verb, url, json=body)

    def start(self, **kw):
        def reply(request):
            sent = json.loads(request.body)
            return 200, {}, json.dumps({"clientCorrelator": sent["clientCorrelator"], "transactionOperationStatus": "Charged"})

        self.http.add_callback("POST", self.CHARGE, reply)
        return super().start(**kw)

    def says(self, i, status="Charged", **kw):
        self.answer("GET", f"{EcoCashProvider.SANDBOX}/773047653/transactions/amount/{i['reference']}", i["reference"], status, **kw)

    def test_request_shape_and_first_answer_is_not_trusted(self):
        i = self.start()
        sent = json.loads(self.http.calls[0].request.body)
        self.assertEqual((sent["endUserId"], sent["tranType"], sent["clientCorrelator"]), ("773047653", "MER", i["reference"]))
        self.assertEqual(sent["paymentAmount"]["charginginformation"]["amount"], 4.5)
        self.assertTrue(self.http.calls[0].request.headers["Authorization"].startswith("Basic "))
        self.assertEqual(i["status"], "pending")

    def test_paid_after_lookup_and_no_pin_is_kept(self):
        i = self.start()
        self.assertEqual(self.sell(i).json()["error"]["code"], "payment_not_confirmed")
        self.says(i)
        self.assertEqual(self.refresh(i).json()["status"], "succeeded")
        self.assertEqual(self.sell(i).status_code, 201)
        self.assertNotIn("7391", str([e.payload for e in PaymentEvent.objects.all()]))

    def test_lost_answer_is_looked_up_instead_of_charged_again(self):
        self.http.add("POST", self.CHARGE, body=requests.ReadTimeout())
        i = super().start()
        self.assertEqual(i["status"], "pending")
        self.says(i)
        PaymentIntent.objects.update(next_check_at=timezone.now())
        services.poll_due()
        self.assertEqual(PaymentIntent.objects.get().status, "succeeded")
        self.assertEqual(len([c for c in self.http.calls if c.request.method == "POST"]), 1)

    def test_unknown_status_and_not_found_stay_open(self):
        i = self.start()
        self.says(i, "SomethingNew")
        self.assertEqual(self.refresh(i).json()["status"], "pending")
        self.http.upsert("GET", f"{EcoCashProvider.SANDBOX}/773047653/transactions/amount/{i['reference']}", status=404, json={"message": "888803"})
        self.refresh(i)
        self.assertEqual(PaymentIntent.objects.get().status, "pending")

    def test_answer_about_another_payment_goes_to_review(self):
        i = self.start()
        self.says(i, clientCorrelator="OTHER")
        self.assertEqual(self.refresh(i).json()["status"], "review")

    def test_forged_callback_changes_nothing(self):
        i = self.start()
        r = APIClient().post(f"/api/v1/webhooks/payments/{i['id']}", {"transactionOperationStatus": "Charged"})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(PaymentIntent.objects.get().status, "pending")

    def test_refund_is_requested_once_then_looked_up(self):
        i = self.start()
        self.says(i)
        self.refresh(i)
        refund = self.give_back(i, self.sell(i).json())
        self.assertEqual(refund.status, "queued")
        self.http.add("POST", self.REFUND, body=requests.ReadTimeout())
        self.assertEqual(services.refund_due(), 1)
        self.assertEqual(services.refund_due(), 0)
        self.answer("GET", f"{EcoCashProvider.SANDBOX}/773047653/transactions/amount/{refund.reference}", refund.reference, "Refunded", ecocashReference="RF9")
        PaymentRefund.objects.update(next_attempt_at=timezone.now())
        services.refund_due()
        refund.refresh_from_db()
        self.assertEqual((refund.status, refund.provider_reference), ("succeeded", "RF9"))
        sent = [c for c in self.http.calls if c.request.url == self.REFUND]
        self.assertEqual(len(sent), 1)
        self.assertEqual(json.loads(sent[0].request.body)["originalEcocashReference"], "MP1")

    def test_refused_refund_needs_a_person(self):
        i = self.start()
        self.says(i)
        self.refresh(i)
        refund = self.give_back(i, self.sell(i).json())
        self.http.add("POST", self.REFUND, status=422, json={"message": "Not allowed"})
        services.refund_due()
        refund.refresh_from_db()
        self.assertEqual(refund.status, "action_required")
        self.assertIn("Not allowed", refund.note)

    def test_unconfirmed_refund_ends_with_a_person(self):
        i = self.start()
        self.says(i)
        self.refresh(i)
        refund = self.give_back(i, self.sell(i).json())
        PaymentRefund._base_manager.update(status="pending", created_at=timezone.now() - timedelta(days=9))
        services.refund_due()
        refund.refresh_from_db()
        self.assertEqual(refund.status, "action_required")

    def test_live_needs_the_operator_to_set_the_address(self):
        ProviderAccount.objects.update(is_live=True)
        r = Base.start(self)
        self.assertEqual(r["status"], "failed")
        self.assertEqual(len(self.http.calls), 0)
        with override_settings(ECOCASH_LIVE_URL="https://live.example"):
            self.http.add("POST", "https://live.example/transactions/amount/", json={"transactionOperationStatus": "Pending"})
            self.assertEqual(Base.start(self)["status"], "pending")

    def test_method_decides_the_account(self):
        self.connect("zimswitch", CARD)
        self.start()
        self.assertEqual(PaymentIntent.objects.get().account.provider, "ecocash")


class ZimswitchTests(Base):
    provider, method, credentials = "zimswitch", "card", CARD
    STATUS = f"{ZimswitchProvider.TEST}/v1/checkouts/{CHECKOUT}/payment"

    def start(self, code="000.200.100", **kw):
        self.http.upsert("POST", f"{ZimswitchProvider.TEST}/v1/checkouts", json={"result": {"code": code, "description": "x"}, "id": CHECKOUT})
        return super().start(**kw)

    def says(self, i, code, **kw):
        body = {"id": "8ac9", "result": {"code": code}, "amount": "4.50", "currency": "USD", "merchantTransactionId": i["reference"], **kw}
        self.http.upsert("GET", self.STATUS, json=body)
        return self.refresh(i).json()["status"]

    def test_checkout_request_and_pay_page(self):
        i = self.start()
        sent = {k: v[0] for k, v in parse_qs(self.http.calls[0].request.body).items()}
        self.assertEqual(sent, {"entityId": "8ac7a4c9", "amount": "4.50", "currency": "USD", "paymentType": "DB", "merchantTransactionId": i["reference"], "testMode": "EXTERNAL"})
        page = APIClient().get(f"/pay/{i['id']}")
        self.assertContains(page, f"paymentWidgets.js?checkoutId={CHECKOUT}")
        self.assertContains(page, "TEST MODE")
        self.assertNotContains(page, "tok-SECRET")
        self.assertIn(ZimswitchProvider.TEST, page["Content-Security-Policy"])
        self.assertEqual(APIClient().get(f"/pay/{uuid.uuid4()}").status_code, 404)

    def test_result_codes(self):
        for code, status in {
            "000.100.110": "succeeded", "000.000.000": "succeeded", "000.200.000": "pending", "800.400.500": "pending",
            "000.400.100": "review", "800.100.153": "failed", "200.300.404": "cancelled",
        }.items():  # fmt: skip
            with self.subTest(code):
                self.assertEqual(self.says(self.start(), code), status)

    def test_wrong_amount_currency_or_reference_is_reviewed(self):
        for kw in ({"amount": "0.45"}, {"currency": "ZWG"}, {"merchantTransactionId": "X"}):
            self.assertEqual(self.says(self.start(), "000.100.110", **kw), "review", kw)

    def test_card_sale_and_manual_refund(self):
        i = self.start()
        self.says(i, "000.100.110")
        sale = self.sell(i)
        self.assertEqual(sale.json()["tenders"][0]["verification"], "confirmed")
        self.assertEqual(self.give_back(i, sale.json()).status, "action_required")

    def test_refused_checkout(self):
        self.assertEqual(self.start("200.300.404")["status"], "failed")

    def test_provider_catalogue_and_credential_check(self):
        rows = {p["provider"]: p for p in self.w.owner_api.get("/api/v1/payments/providers").json()["providers"]}
        self.assertEqual({k: v["refunds"] for k, v in rows.items()}, {"paynow": "manual", "ecocash": "api", "zimswitch": "manual"})
        self.connect("zimswitch", {"entity_id": "x"}, 400, name="b")
        self.connect("zimswitch", {**CARD, "extra": "x"}, 400, name="c")
