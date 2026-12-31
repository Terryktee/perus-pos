"""Live tests against Paynow's test mode. They run only when you supply a test integration:

    PAYNOW_TEST_INTEGRATION_ID, PAYNOW_TEST_INTEGRATION_KEY and PAYNOW_TEST_AUTH_EMAIL
    (the e-mail you sign in to Paynow with; test mode refuses any other).

The phone numbers are the ones Paynow documents for simulating each outcome.
"""

import os
import time
import uuid
from decimal import Decimal as D
from types import SimpleNamespace
from unittest import skipUnless

from django.test import SimpleTestCase

from perus.payments.providers import PaynowProvider, ProviderError

CREDENTIALS = {
    "integration_id": os.environ.get("PAYNOW_TEST_INTEGRATION_ID", ""),
    "integration_key": os.environ.get("PAYNOW_TEST_INTEGRATION_KEY", ""),
    "auth_email": os.environ.get("PAYNOW_TEST_AUTH_EMAIL", ""),
}


@skipUnless(all(CREDENTIALS.values()), "needs PAYNOW_TEST_* credentials")
class PaynowSandboxTests(SimpleTestCase):
    def start(self, phone):
        self.intent = SimpleNamespace(
            method="ecocash", phone=phone, amount=D("1.00"), reference=f"SANDBOX-{uuid.uuid4().hex[:12]}",
            business=SimpleNamespace(name="Sandbox"),
        )  # fmt: skip
        provider = PaynowProvider(CREDENTIALS)
        result = provider.initiate(self.intent, "https://example.com/result", "https://example.com/return")
        self.intent.poll_url = result.poll_url
        self.assertEqual(result.status, "pending")
        return provider

    def final(self, provider, seconds):
        deadline = time.monotonic() + seconds
        while True:
            result = provider.lookup(self.intent)
            if result.status != "pending" or time.monotonic() > deadline:
                return result
            time.sleep(3)

    def test_success(self):
        result = self.final(self.start("0771111111"), 40)
        self.assertEqual((result.status, result.amount, result.reference), ("succeeded", D("1.00"), self.intent.reference))

    def test_customer_cancels(self):
        self.assertIn(self.final(self.start("0773333333"), 60).status, ("cancelled", "failed"))

    def test_insufficient_balance(self):
        with self.assertRaises(ProviderError):
            self.start("0774444444")
