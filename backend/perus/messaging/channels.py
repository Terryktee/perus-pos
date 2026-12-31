"""Channel adapters. To add a channel: subclass Channel and register it in CHANNELS."""

import hashlib
import hmac
import os
import re
import smtplib

import requests
from django.conf import settings
from django.core.mail import EmailMessage, get_connection

from perus.integrations.events import public_address

GRAPH_URL = "https://graph.facebook.com"


class PermanentFailure(Exception):
    """Retrying cannot help: a bad number, a rejected template, refused credentials."""

    def __init__(self, text, address_gone=False):
        super().__init__(text)
        self.address_gone = address_gone


class TemporaryFailure(Exception):
    """Worth retrying: a timeout, a rate limit, a server error."""


class Channel:
    credential_fields: tuple = ()
    optional_fields: tuple = ()

    def __init__(self, account):
        self.account = account
        self.credentials = (account.credentials if account else None) or {}

    def send(self, message) -> str:
        """Hand the message over and return the provider's message id."""
        raise NotImplementedError


class WhatsAppChannel(Channel):
    """WhatsApp Business Platform (Meta Cloud API), using approved templates."""

    credential_fields = ("phone_number_id", "access_token", "app_secret", "verify_token")
    RETRYABLE_CODES = {4, 80007, 130429, 131000, 131016, 131048, 131056, 133004}

    def send(self, message):
        template = message.template
        if not template or not template.provider_name:
            raise PermanentFailure("WhatsApp needs a template that Meta has approved.")
        names = list(dict.fromkeys(re.findall(r"{{\s*(\w+)\s*}}", template.body)))
        components = []
        if names:
            parameters = [{"type": "text", "text": str(message.variables[n])} for n in names]
            components = [{"type": "body", "parameters": parameters}]
        version = os.environ.get("WHATSAPP_GRAPH_VERSION", "v23.0")
        try:
            response = requests.post(
                f"{GRAPH_URL}/{version}/{self.credentials['phone_number_id']}/messages",
                headers={"Authorization": f"Bearer {self.credentials['access_token']}"},
                json={
                    "messaging_product": "whatsapp",
                    "to": re.sub(r"\D", "", message.recipient),
                    "type": "template",
                    "template": {
                        "name": template.provider_name,
                        "language": {"code": template.language},
                        "components": components,
                    },
                },
                timeout=(5, 20),
                allow_redirects=False,
            )
            data = response.json()
        except (requests.RequestException, ValueError) as exc:
            raise TemporaryFailure("WhatsApp could not be reached.") from exc
        if response.status_code == 200 and data.get("messages"):
            return data["messages"][0]["id"]
        error = data.get("error", {})
        text = f"{error.get('code', response.status_code)}: {error.get('message', 'WhatsApp refused the message')}"
        if response.status_code == 429 or response.status_code >= 500 or error.get("code") in self.RETRYABLE_CODES:
            raise TemporaryFailure(text)
        raise PermanentFailure(text)

    def valid_signature(self, body, header):
        expected = hmac.new(self.credentials["app_secret"].encode(), body, hashlib.sha256).hexdigest()
        return hmac.compare_digest(f"sha256={expected}", header or "")


class EmailChannel(Channel):
    """The business's own SMTP server, or the Perus mail server when none is configured."""

    credential_fields = ("host", "port", "username", "password", "from_email")
    # The IMAP server of the same mailbox, to notice mail that came back. See bounces.py.
    optional_fields = ("bounce_host",)

    def send(self, message):
        c, connection, sender = self.credentials, None, settings.DEFAULT_FROM_EMAIL
        try:
            if c:
                port = int(c["port"])
                try:
                    public_address(c["host"], port)
                except ValueError as exc:
                    raise PermanentFailure(str(exc)) from exc
                connection = get_connection(
                    "django.core.mail.backends.smtp.EmailBackend", host=c["host"], port=port, username=c["username"],
                    password=c["password"], use_ssl=port == 465, use_tls=port != 465, timeout=15,
                )  # fmt: skip
                sender = c["from_email"]
            mail = EmailMessage(message.subject, message.body, sender, [message.recipient], connection=connection)
            if message.purpose == "marketing" and message.customer_id:
                from .services import unsubscribe_url

                link = unsubscribe_url(message)
                mail.body += f"\n\nTo stop these emails: {link}"
                mail.extra_headers["List-Unsubscribe"] = f"<{link}>"
                mail.extra_headers["List-Unsubscribe-Post"] = "List-Unsubscribe=One-Click"
            mail.extra_headers["Message-ID"] = f"<{message.pk}@perus>"
            mail.send()
        except smtplib.SMTPRecipientsRefused as exc:
            code, text = next(iter(exc.recipients.values()), (0, b""))
            text = text.decode(errors="replace") if isinstance(text, bytes) else str(text)
            if 400 <= code < 500:  # "try again later", for example greylisting
                raise TemporaryFailure(f"{code} {text}"[:300]) from exc
            raise PermanentFailure(f"{code} {text}"[:240], address_gone=bool(re.match(r"5\.1\.\d|5\.2\.1", text))) from exc
        except smtplib.SMTPAuthenticationError as exc:
            raise PermanentFailure(type(exc).__name__) from exc
        except (smtplib.SMTPException, OSError) as exc:
            raise TemporaryFailure(type(exc).__name__) from exc
        return str(message.pk)


class SmsChannel(Channel):
    """SMS through Twilio's Messages API. https://www.twilio.com/docs/messaging/api/message-resource"""

    credential_fields = ("account_sid", "auth_token", "sender")

    def send(self, message):
        c = self.credentials
        digits = re.sub(r"\D", "", message.recipient)
        to = "+" + (f"263{digits[1:]}" if digits.startswith("0") else digits)
        sender = "MessagingServiceSid" if c["sender"].startswith("MG") else "From"
        try:
            response = requests.post(
                f"https://api.twilio.com/2010-04-01/Accounts/{c['account_sid']}/Messages.json",
                auth=(c["account_sid"], c["auth_token"]),
                data={"To": to, sender: c["sender"], "Body": message.body}, timeout=(5, 20), allow_redirects=False,
            )  # fmt: skip
            data = response.json()
        except (requests.RequestException, ValueError) as exc:
            raise TemporaryFailure("The SMS provider could not be reached.") from exc
        if response.status_code == 201 and data.get("sid"):
            return data["sid"]
        text = f"{data.get('code', response.status_code)}: {data.get('message', 'The SMS was refused')}"
        if response.status_code == 429 or response.status_code >= 500:
            raise TemporaryFailure(text)
        raise PermanentFailure(text)


CHANNELS = {"whatsapp": WhatsAppChannel, "email": EmailChannel, "sms": SmsChannel}
