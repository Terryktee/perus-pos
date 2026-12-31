"""Payment provider adapters. An adapter only talks to its provider; services decide what it means.

To add a provider: subclass PaymentProvider, register it in PROVIDERS and add it to
ProviderAccount.Provider. Nothing else should need to know about it.
"""

import hashlib
import hmac
import re
from dataclasses import dataclass, field
from decimal import Decimal, InvalidOperation
from urllib.parse import parse_qsl, urlsplit

import requests
from django.conf import settings

TIMEOUT = (5, 25)


class ProviderError(Exception):
    """The provider refused the request: it is safe to treat the attempt as failed."""


class ProviderUnavailable(Exception):
    """We do not know what happened. The attempt must stay pending until it is looked up."""


class InvalidCallback(Exception):
    """The message is not authentic."""


@dataclass
class ProviderResult:
    status: str  # pending, succeeded, failed, cancelled, refunded, review
    provider_status: str = ""
    provider_reference: str = ""
    reference: str = ""
    amount: Decimal | None = None
    poll_url: str = ""
    instructions: dict = field(default_factory=dict)
    raw: dict = field(default_factory=dict)


class PaymentProvider:
    methods: frozenset = frozenset()
    credential_fields: tuple = ()
    optional_fields: tuple = ()
    supports_refunds = False
    # False when the provider does not document how to authenticate callbacks. Such a callback is only a
    # hint to go and look the payment up.
    authenticates_callbacks = True
    min_poll_seconds = 10

    def __init__(self, credentials, is_live=False):
        self.credentials = credentials
        self.is_live = is_live

    def can_look_up(self, intent):
        return bool(intent.poll_url)

    def initiate(self, intent, callback_url, return_url) -> ProviderResult:
        raise NotImplementedError

    def lookup(self, intent) -> ProviderResult:
        raise NotImplementedError

    def parse_callback(self, body: bytes, headers) -> ProviderResult:
        raise NotImplementedError

    def refund(self, intent, amount, reference) -> ProviderResult:
        """Only called when `supports_refunds`. `reference` is unique to this refund."""
        raise NotImplementedError

    def lookup_refund(self, intent, reference) -> ProviderResult:
        raise NotImplementedError


class PaynowProvider(PaymentProvider):
    """Paynow Zimbabwe express checkout. https://developers.paynow.co.zw/docs/

    Paynow has no refund API: refunds are made by the merchant in the Paynow portal.
    """

    URL = "https://www.paynow.co.zw/interface/remotetransaction"
    HOSTS = frozenset({"www.paynow.co.zw", "paynow.co.zw"})
    methods = frozenset({"ecocash", "innbucks"})
    credential_fields = ("integration_id", "integration_key", "auth_email")
    STATUSES = {
        "created": "pending",
        "sent": "pending",
        "ok": "pending",
        "paid": "succeeded",
        "awaiting delivery": "succeeded",
        "delivered": "succeeded",
        "cancelled": "cancelled",
        "failed": "failed",
        "refunded": "refunded",
        "disputed": "review",
    }

    def sign(self, pairs):
        joined = "".join(v for k, v in pairs if k.lower() != "hash")
        text = joined + self.credentials["integration_key"]
        return hashlib.sha512(text.encode("utf-8")).hexdigest().upper()

    def _verified(self, body, *, allow_unsigned_error=False):
        """Decode a Paynow message and check its hash. Order matters, so keep the pairs."""
        pairs = parse_qsl(body, keep_blank_values=True)
        data = {k.lower(): v for k, v in pairs}
        if allow_unsigned_error and data.get("status", "").lower() == "error":
            raise ProviderError(data.get("error") or "Paynow refused the payment.")
        if not hmac.compare_digest(self.sign(pairs), data.get("hash", "").upper()):
            raise InvalidCallback("The Paynow hash does not match.")
        return data

    def _post(self, url, data=None):
        try:
            # A redirect could carry signed data elsewhere, and Paynow never needs one.
            response = requests.post(url, data=data, timeout=TIMEOUT, allow_redirects=False)
        except requests.RequestException as exc:
            raise ProviderUnavailable("Paynow could not be reached.") from exc
        if response.status_code != 200:
            raise ProviderUnavailable(f"Paynow answered with HTTP {response.status_code}.")
        return response.text

    def _poll_url(self, url):
        parts = urlsplit(url)
        if parts.scheme != "https" or parts.hostname not in self.HOSTS:
            raise ProviderUnavailable("Paynow returned an unexpected poll address.")
        return url

    def _result(self, data):
        try:
            amount = Decimal(data["amount"]) if data.get("amount") else None
        except InvalidOperation:
            amount = None
        status = data.get("status", "")
        return ProviderResult(
            status=self.STATUSES.get(status.lower(), "review"),
            provider_status=status,
            provider_reference=data.get("paynowreference", ""),
            reference=data.get("reference", ""),
            amount=amount,
            raw={k: v for k, v in data.items() if k not in {"hash", "token", "tokenexpiry"}},
        )

    def initiate(self, intent, callback_url, return_url):
        if intent.method == "ecocash" and not intent.phone:
            raise ProviderError("EcoCash needs the customer's phone number.")
        pairs = [
            ("id", str(self.credentials["integration_id"])),
            ("reference", intent.reference),
            ("amount", f"{intent.amount:.2f}"),
            ("additionalinfo", f"{intent.business.name} {intent.reference}"),
            ("returnurl", return_url),
            ("resulturl", callback_url),
            ("authemail", self.credentials["auth_email"]),
            ("phone", intent.phone),
            ("method", intent.method),
            ("status", "Message"),
        ]
        body = self._post(self.URL, [*pairs, ("hash", self.sign(pairs))])
        try:
            data = self._verified(body, allow_unsigned_error=True)
        except InvalidCallback as exc:
            raise ProviderUnavailable("Paynow's answer could not be authenticated.") from exc
        result = self._result(data)
        result.poll_url = self._poll_url(data.get("pollurl", ""))
        if data.get("authorizationcode"):
            code = data["authorizationcode"]
            result.instructions = {
                "authorization_code": code,
                "expires": data.get("authorizationexpires", ""),
                "deep_link": f"com.innbucks.customer://purchase?paymentToken={code}",
            }
        elif data.get("instructions"):
            result.instructions = {"text": data["instructions"]}
        # Whatever an initiation says, only a lookup or callback may confirm the money.
        if result.status == "succeeded":
            result.status = "pending"
        return result

    def lookup(self, intent):
        if not intent.poll_url:
            raise ProviderUnavailable("There is no poll address for this payment.")
        try:
            return self._result(self._verified(self._post(self._poll_url(intent.poll_url))))
        except InvalidCallback as exc:
            raise ProviderUnavailable("Paynow's answer could not be authenticated.") from exc

    def parse_callback(self, body, headers):
        try:
            return self._result(self._verified(body.decode("utf-8")))
        except UnicodeDecodeError as exc:
            raise InvalidCallback("The message is not valid text.") from exc


def _call(method, url, name, **kw):
    """HTTP call whose outcome is either an answer or 'we do not know'."""
    try:
        response = requests.request(method, url, timeout=TIMEOUT, allow_redirects=False, **kw)
        data = response.json()
    except (requests.RequestException, ValueError) as exc:
        raise ProviderUnavailable(f"{name} could not be reached.") from exc
    if not isinstance(data, dict):
        raise ProviderUnavailable(f"{name} gave an unexpected answer.")
    if response.status_code >= 500 or response.status_code == 429:
        raise ProviderUnavailable(f"{name} answered with HTTP {response.status_code}.")
    return response.status_code, data


class EcoCashProvider(PaymentProvider):
    """EcoCash Online Payments, directly. https://developers.ecocash.co.zw/docs/online-payments

    EcoCash asks the customer for their PIN on their phone. Its documentation does not say how to
    authenticate a notification, so notifications only trigger a look-up. The production address is given
    to merchants on approval and is set by the operator in ECOCASH_LIVE_URL.
    """

    SANDBOX = "https://developers.ecocash.co.zw/sandbox/payment/v1"
    methods = frozenset({"ecocash"})
    credential_fields = ("username", "password", "merchant_code", "merchant_pin", "merchant_number", "merchant_name")
    optional_fields = ("terminal_id", "location", "super_merchant_name")
    supports_refunds = True
    authenticates_callbacks = False
    STATUSES = {"charged": "succeeded", "refunded": "refunded"}
    SECRET = {"merchantPin", "merchantCode", "merchantNumber"}

    @property
    def base(self):
        if not self.is_live:
            return self.SANDBOX
        if not settings.ECOCASH_LIVE_URL:
            raise ProviderError("EcoCash production access has not been set up on this server.")
        return settings.ECOCASH_LIVE_URL

    def can_look_up(self, intent):
        return True  # by phone number and our own reference, even if the first answer was lost

    def _request(self, method, path, **kw):
        auth = (self.credentials["username"], self.credentials["password"])
        return _call(method, f"{self.base}{path}", "EcoCash", auth=auth, **kw)

    @staticmethod
    def _msisdn(phone):
        digits = re.sub(r"\D", "", phone)
        return digits[-9:]

    def _body(self, intent, amount, reference, tran_type, description):
        c = self.credentials
        return {
            "clientCorrelator": reference,
            "referenceCode": intent.reference,
            "tranType": tran_type,
            "endUserId": self._msisdn(intent.phone),
            "paymentAmount": {
                "charginginformation": {
                    "amount": float(amount), "currency": intent.currency, "description": description,
                },
                "chargeMetaData": {"channel": "WEB", "purchaseCategoryCode": "Online Payment", "onBeHalfOf": c["merchant_name"]},
            },
            "merchantCode": c["merchant_code"],
            "merchantPin": c["merchant_pin"],
            "merchantNumber": c["merchant_number"],
            "merchantName": c["merchant_name"],
            "countryCode": "ZW",
            "terminalID": c.get("terminal_id") or "PERUS",
            "location": c.get("location") or intent.business.city or "Zimbabwe",
            "superMerchantName": c.get("super_merchant_name") or c["merchant_name"],
        }  # fmt: skip

    def _result(self, intent, data, reference):
        status = str(data.get("transactionOperationStatus", ""))
        # The list of statuses is not published, so anything unknown is still open, never paid.
        mapped = self.STATUSES.get(status.lower(), "pending")
        if mapped != "pending" and str(data.get("responseCode", "00")) != "00":
            mapped = "review"
        if data.get("clientCorrelator") != reference:
            mapped = "review" if mapped != "pending" else mapped
        # The answer carries no amount: it is about the one charge we made with this correlator.
        amount = (data.get("paymentAmount") or {}).get("charginginformation", {}).get("amount")
        return ProviderResult(
            status=mapped, provider_status=status, provider_reference=str(data.get("ecocashReference", "")),
            amount=intent.amount if amount is None else Decimal(str(amount)),
            raw={k: v for k, v in data.items() if k not in self.SECRET},
        )  # fmt: skip

    def _refused(self, code, data):
        return ProviderError(str(data.get("message") or data.get("responseMessage") or f"EcoCash refused it ({code})."))

    def initiate(self, intent, callback_url, return_url):
        if not intent.phone:
            raise ProviderError("EcoCash needs the customer's phone number.")
        body = self._body(intent, intent.amount, intent.reference, "MER", f"{intent.business.name} {intent.reference}")
        code, data = self._request("POST", "/transactions/amount/", json={**body, "notifyUrl": callback_url})
        if code >= 400:
            raise self._refused(code, data)
        result = self._result(intent, data, intent.reference)
        if result.status == "succeeded":
            result.status = "pending"  # confirmed by a look-up, never by the first answer
        result.instructions = {"text": "The customer must enter their EcoCash PIN on their phone."}
        return result

    def lookup(self, intent):
        return self._find(intent, intent.reference)

    def _find(self, intent, reference):
        code, data = self._request("GET", f"/{self._msisdn(intent.phone)}/transactions/amount/{reference}")
        if code >= 400:
            # EcoCash keeps no record of failed payments, so "not found" does not prove a failure.
            raise ProviderUnavailable(str(self._refused(code, data)))
        return self._result(intent, data, reference)

    def parse_callback(self, body, headers):
        raise InvalidCallback("EcoCash notifications cannot be authenticated.")

    def refund(self, intent, amount, reference):
        if not intent.provider_reference:
            raise ProviderError("There is no EcoCash reference to refund.")
        body = self._body(intent, amount, reference, "REF", f"Refund {intent.reference}")
        body["originalEcocashReference"] = intent.provider_reference
        code, data = self._request("POST", "/transactions/refund/", json=body)
        if code >= 400:
            raise self._refused(code, data)
        return self._result(intent, data, reference)

    def lookup_refund(self, intent, reference):
        return self._find(intent, reference)


class ZimswitchProvider(PaymentProvider):
    """ZimSwitch Online hosted card checkout (COPYandPAY).

    https://www.zimswitchonline.co.zw/resources/integrations/copy-n-pay
    The customer types their card on the gateway's own form, so no card data reaches Perus. The live address
    is confirmed by ZimSwitch or the acquiring bank and set in ZIMSWITCH_LIVE_URL. Refunds and webhooks need
    separate enablement by the bank and are not used.
    """

    TEST = "https://eu-test.oppwa.com"
    methods = frozenset({"card"})
    credential_fields = ("entity_id", "access_token")
    optional_fields = ("brands",)
    authenticates_callbacks = False
    min_poll_seconds = 30  # the gateway allows two look-ups a minute per checkout
    BRANDS = "VISA MASTER PRIVATE_LABEL"
    # Result code groups of the Open Payment Platform behind ZimSwitch Online.
    PAID = re.compile(r"^(000\.000\.|000\.100\.1|000\.[36]|000\.400\.1[12]0)")
    REVIEW = re.compile(r"^(000\.400\.0[^3]|000\.400\.100)")
    OPEN = re.compile(r"^(000\.200|800\.400\.5|100\.400\.500)")
    EXPIRED = re.compile(r"^200\.300\.404")

    @property
    def base(self):
        if not self.is_live:
            return self.TEST
        if not settings.ZIMSWITCH_LIVE_URL:
            raise ProviderError("ZimSwitch production access has not been set up on this server.")
        return settings.ZIMSWITCH_LIVE_URL

    def _request(self, method, path, **kw):
        headers = {"Authorization": f"Bearer {self.credentials['access_token']}"}
        return _call(method, f"{self.base}{path}", "ZimSwitch", headers=headers, **kw)

    def initiate(self, intent, callback_url, return_url):
        form = {
            "entityId": self.credentials["entity_id"],
            "amount": f"{intent.amount:.2f}",
            "currency": intent.currency,
            "paymentType": "DB",
            "merchantTransactionId": intent.reference,
        }
        if not self.is_live:
            form["testMode"] = "EXTERNAL"
        code, data = self._request("POST", "/v1/checkouts", data=form)
        result = data.get("result", {})
        if code >= 400 or not self.OPEN.match(result.get("code", "")) or not data.get("id"):
            raise ProviderError(result.get("description") or f"ZimSwitch refused the checkout ({code}).")
        checkout = data["id"]
        return ProviderResult(
            status="pending", provider_status=result["code"],
            poll_url=f"{self.base}/v1/checkouts/{checkout}/payment",
            instructions={
                "checkout_id": checkout,
                "script": f"{self.base}/v1/paymentWidgets.js?checkoutId={checkout}",
                "brands": self.credentials.get("brands") or self.BRANDS,
                "pay_url": f"{settings.PUBLIC_API_URL}/pay/{intent.pk}",
            },
            raw={"id": checkout, "result": result},
        )  # fmt: skip

    def lookup(self, intent):
        path = intent.poll_url.removeprefix(self.base)
        if path == intent.poll_url:
            raise ProviderUnavailable("This checkout belongs to another ZimSwitch environment.")
        code, data = self._request("GET", path, params={"entityId": self.credentials["entity_id"]})
        result = data.get("result", {}).get("code", "")
        if code == 401 or code == 403:
            raise ProviderUnavailable("ZimSwitch refused the credentials.")
        if self.PAID.match(result):
            status = "succeeded"
        elif self.REVIEW.match(result):
            status = "review"
        elif self.OPEN.match(result) or not result:
            status = "pending"
        elif self.EXPIRED.match(result):
            status = "cancelled"  # nobody paid before the session ended
        else:
            status = "failed"
        if status == "succeeded" and data.get("currency") != intent.currency:
            status = "review"
        amount = data.get("amount")
        return ProviderResult(
            status=status, provider_status=result, provider_reference=str(data.get("id", "")),
            reference=str(data.get("merchantTransactionId", "")),
            amount=Decimal(str(amount)) if amount is not None else None,
            raw={
                k: data[k]
                for k in ("id", "result", "amount", "currency", "paymentBrand", "merchantTransactionId", "timestamp")
                if k in data
            },
        )  # fmt: skip

    def parse_callback(self, body, headers):
        raise InvalidCallback("ZimSwitch notifications are not enabled.")


PROVIDERS = {"paynow": PaynowProvider, "ecocash": EcoCashProvider, "zimswitch": ZimswitchProvider}


def get_provider(account) -> PaymentProvider:
    return PROVIDERS[account.provider](account.credentials, account.is_live)
