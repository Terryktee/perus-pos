"""The way of a card payment through Perus, with the simulated terminal. Proves nothing about any real terminal."""

import uuid
from unittest.mock import patch

from django.test import TestCase, override_settings
from django.utils import timezone

from perus.core.testing import World
from perus.payments import services
from perus.payments.models import PaymentIntent, PaymentRefund, ProviderAccount
from perus.payments.providers import PROVIDERS

from .terminal_simulator import SimulatedTerminal


class TerminalTests(TestCase):
    def setUp(self):
        SimulatedTerminal.script, SimulatedTerminal.book = [], {}
        p = patch.dict(PROVIDERS, {"simulator": SimulatedTerminal})
        p.start()
        self.addCleanup(p.stop)
        self.w = World()
        self.w.business.enabled_payments = [*self.w.business.enabled_payments, "card"]
        self.w.business.save()
        ProviderAccount.objects.create(business=self.w.business, provider="simulator", name="SIMULATOR", currency="USD", credentials={})
        self.v = self.w.product(price="4.50", on_hand=20)
        self.w.open_shift()

    def pay(self, step):
        SimulatedTerminal.script = [step]
        body = {"client_id": str(uuid.uuid4()), "shop": str(self.w.shop.pk), "method": "card", "amount": "4.50"}
        r = self.w.till_api.post("/api/v1/payment-intents", body)
        self.assertEqual(r.status_code, 201, r.content)
        return r.json()

    def sell(self, intent):
        return self.w.sale([(self.v, 1)], [{"method": "card", "amount": "4.50", "intent": intent["id"]}])

    def test_only_an_approved_card_pays_for_goods(self):
        self.assertEqual(self.sell(self.pay("approve")).status_code, 201)
        for step, status in (("decline", "failed"), ("cancel", "cancelled"), ("offline", "failed"), ("wrong", "review")):
            i = self.pay(step)
            self.assertEqual(i["status"], status, step)
            self.assertEqual(self.sell(i).json()["error"]["code"], "payment_not_confirmed", step)

    def test_a_lost_answer_is_looked_up_and_never_charged_again(self):
        i = self.pay("lost")
        self.assertEqual(i["status"], "pending")
        PaymentIntent.objects.update(next_check_at=timezone.now())
        services.poll_due()
        self.assertEqual(self.sell(i).status_code, 201)
        self.assertEqual(len(SimulatedTerminal.book), 1)

    def test_a_refund_whose_answer_is_lost_is_made_once(self):
        i = self.pay("approve")
        sale = self.sell(i).json()
        boss = self.w.pos(self.w.supervisor, "2222")
        r = self.w.sale([], [{"method": "card", "amount": "-4.50", "intent": i["id"]}], boss, returns=[{"line": sale["lines"][0]["id"], "qty": "1"}], reason="Torn")
        self.assertEqual(r.status_code, 201, r.content)
        SimulatedTerminal.script = ["lost"]
        services.refund_due()
        refund = PaymentRefund.objects.get()
        self.assertEqual(refund.status, "pending")
        PaymentRefund.objects.update(next_attempt_at=timezone.now())
        services.refund_due()
        refund.refresh_from_db()
        self.assertEqual(refund.status, "succeeded")
        self.assertEqual(len(SimulatedTerminal.book), 2)


class SimulatorIsNotAProductTests(TestCase):
    def test_it_cannot_be_chosen_or_run(self):
        self.assertNotIn("simulator", PROVIDERS)
        self.assertNotIn("simulator", ProviderAccount.Provider.values)
        w = World()
        r = w.owner_api.post("/api/v1/provider-accounts", {"provider": "simulator", "name": "x", "currency": "USD", "credentials": {}})
        self.assertEqual(r.status_code, 400)
        with override_settings(TESTING=False), self.assertRaises(RuntimeError):
            SimulatedTerminal({})
        with self.assertRaises(RuntimeError):
            SimulatedTerminal({}, is_live=True)
