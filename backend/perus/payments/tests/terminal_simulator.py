"""SIMULATOR. Not a card terminal, not a bank, and not a payment method anyone can switch on.

It stands in for a card machine beside the till, so the paths a real one would take can be tested: approved,
declined, cancelled, an answer lost on the way, a wrong amount, a refund. It lives with the tests, is absent from
PROVIDERS, and refuses to run outside a test run.

The bank or processor of a real terminal hands out its interface with a contract; none was published where we
looked (docs/PAYMENT_INTEGRATIONS.md). An adapter for one implements the same class.
"""

from django.conf import settings

from perus.payments.providers import PaymentProvider, ProviderError, ProviderResult, ProviderUnavailable


class SimulatedTerminal(PaymentProvider):
    methods = frozenset({"card"})
    supports_refunds = True
    min_poll_seconds = 2
    # What the customer and the machine will do next, set by the test
    script: list = []
    book: dict = {}

    def __init__(self, credentials, is_live=False):
        if not settings.TESTING or is_live:
            raise RuntimeError("The card terminal simulator only works in tests.")
        super().__init__(credentials, is_live)

    def can_look_up(self, intent):
        return True

    def _answer(self, reference, status, amount):
        return ProviderResult(
            status=status, provider_status=f"SIMULATED {status}", provider_reference=f"SIM-{reference[-6:]}",
            reference=reference, amount=amount, raw={"simulator": True},
        )  # fmt: skip

    def initiate(self, intent, callback_url, return_url):
        step = self.script.pop(0)
        if step == "offline":
            raise ProviderError("The terminal is not connected.")
        outcome = {"approve": "succeeded", "lost": "succeeded", "decline": "failed", "cancel": "cancelled", "wrong": "succeeded"}[step]
        self.book[intent.reference] = self._answer(intent.reference, outcome, intent.amount + (1 if step == "wrong" else 0))
        if step == "lost":
            raise ProviderUnavailable("The terminal did not answer.")
        return self.book[intent.reference]

    def lookup(self, intent):
        # Nothing known means the card was never presented.
        return self.book.get(intent.reference) or self._answer(intent.reference, "cancelled", None)

    def refund(self, intent, amount, reference):
        self.book[reference] = self._answer(reference, "refunded", amount)
        if self.script and self.script.pop(0) == "lost":
            raise ProviderUnavailable("The terminal did not answer.")
        return self.book[reference]

    def lookup_refund(self, intent, reference):
        return self.book[reference]
