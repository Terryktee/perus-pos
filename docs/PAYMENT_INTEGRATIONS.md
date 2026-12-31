# Payments

Checkout knows a payment method, not a provider. A provider is one class in
[providers.py](../backend/perus/payments/providers.py) with `initiate`, `lookup`, `parse_callback`, `refund` and
`lookup_refund`. Merchants enter their own credentials in Perus Cloud under *Integrations*. These are encrypted and never shown
again.

## Which provider

All sources were read on 2026-12-30.

| | Paynow | EcoCash direct | ZimSwitch Online | Card machine beside the till |
|---|---|---|---|---|
| Documentation | [Public](https://developers.paynow.co.zw/docs/) | [Public](https://developers.ecocash.co.zw/docs/online-payments) | [Public](https://www.zimswitchonline.co.zw/resources/integrations/copy-n-pay) | None found for connecting a till |
| Who to sign up with | Paynow | EcoCash, as a merchant | ZimSwitch and the acquiring bank | The bank |
| Pays with | EcoCash and InnBucks on the phone | EcoCash | ZimSwitch, Visa and Mastercard, on the gateway's own form | Cards, tap to pay |
| Test access | Yes, a new integration starts in test mode | Yes, with test PINs | Yes, with test keys from ZimSwitch | – |
| Look-up by the merchant | Yes | Yes | Yes | – |
| Notifications | Signed with a hash | Yes, but how to verify one is not documented | Need the bank to switch them on | – |
| Refund by program | **No** | Yes | Needs the bank to switch it on | – |
| Merchant QR | Not documented | Not documented | No | – |
| Fees | A commission on each transaction, no fee to join ([Paynow](https://www.paynow.co.zw/Home/MerchantTutorial)); the rate is on its *Fees* page, which we could not read | No current merchant rate found; [0.3% was reported in 2021](https://www.techzim.co.zw/2021/02/ecocash-now-charging-merchants-per-transaction-with-no-warning/?amp=1) | None published | From the bank |
| Effort to add | Done | Done | Done, for online orders | Cannot start without the bank's interface |

**Recommendation.** Start with **Paynow**: one agreement covers two wallets and its test mode needs no approval. Add **EcoCash
direct** where refunds matter, since it can make them. Use **ZimSwitch Online** for customers who pay from their own phone or
computer. For cards at the counter, use the bank's machine and type its reference.

**Cards at the counter.** ZimSwitch says its own API is open to
[member banks only](https://zimswitch.co.zw/faqs). Banks hand out card machines that accept ZimSwitch, Visa and Mastercard,
including tap to pay, for example [ZB](https://www.zb.co.zw/holding/media/insights/zb-bank-pos-machines-faster-safer-payments) and
[CBZ](https://www.techzim.co.zw/2021/01/cbz-bank-launches-contactless-payment-solution-with-a-twist/?amp=1). ZB advertises
connecting them to tills, but no bank we looked at publishes how. Ask the acquiring bank for its *ECR* or *till integration*
documents. The adapter for one implements the same class as the others; the paths it must handle (approved, declined, cancelled,
lost answer, wrong amount, refund) are already tested with a simulator that exists only in the tests.

## What a payment's status means

| Status asked for | In Perus |
|---|---|
| Pending | Payment `created` or `pending` |
| Unverified | Tender `unverified`: a typed reference nobody has checked |
| Verified | Tender `confirmed` by the provider, or `unverified` with a reconciliation that matched. The two are kept apart on purpose |
| Failed | Payment `failed` or `cancelled`; for a typed reference, a reconciliation that did not match |
| Reversed | The sale is voided by a transaction of its own |
| Refunded | A refund transaction; `refunded` if the provider reports it |
| Needs a person | Payment `review`: the provider said something unexpected, for example another amount |

- Only an authenticated answer of the provider makes a payment succeed. A message that cannot be authenticated only causes a look-up.
- A repeated notification changes nothing: each payment is locked while it changes, and pays for one sale at most.
- *Payments → Check with the provider* compares a period with the provider and lists every difference.
- Every step is stored in `PaymentEvent`, which cannot be edited.

## Refunds

| Provider | What happens |
|---|---|
| EcoCash | The worker asks EcoCash and waits for its answer |
| Paynow, ZimSwitch | The refund stays *action required*. Someone with permission makes it in the provider's portal, then records its reference and outcome. Perus never claims to have made it |

## Going live

**Paynow.** Create an *Integration* at paynow.co.zw and enter its id, key and e-mail. In test mode the e-mail must be the one used
to sign in to Paynow. `PUBLIC_API_URL` must be reachable from the internet; without it the worker still asks for the outcome. Make a
test payment, then press *Request to be Set Live* in Paynow. To run the tests against Paynow itself, set `PAYNOW_TEST_INTEGRATION_ID`,
`PAYNOW_TEST_INTEGRATION_KEY` and `PAYNOW_TEST_AUTH_EMAIL`, then:
`python manage.py test perus.payments.tests.test_paynow_sandbox`.

**EcoCash.** Register an app at developers.ecocash.co.zw and obtain a merchant code, number and PIN. Test PINs: 0000 pays, 1111 has
too little money, 2222 is wrong, 9999 is over the limit. The live address is not published; EcoCash gives it on approval. Put it in
`ECOCASH_LIVE_URL`.

**ZimSwitch Online.** Obtain an entity id and access token, test first. The live address comes from ZimSwitch or the bank and goes in
`ZIMSWITCH_LIVE_URL`. Result codes were checked against the platform behind it:
[1](https://wordpresshyperpay.docs.oppwa.com/node/111), [2](https://developer.peachpayments.com/docs/dashboard-response-codes).

Until those two addresses are set, Perus refuses to treat such an account as live.

## State

No adapter has been run against a provider yet, not even in test mode, because that needs a merchant's own keys. They are tested
against imitations built from the documents above.
