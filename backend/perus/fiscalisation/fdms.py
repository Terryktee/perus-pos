"""ZIMRA Fiscal Device Gateway rules: hashes, signatures and QR codes.

Source: ZIMRA "Fiscal Device Gateway API specification" v7.2, sections 11 and 13. Only tills sign; the
private key never leaves them. The cloud uses this module to check what a till reports.
"""

import base64
import hashlib
from datetime import datetime
from decimal import ROUND_HALF_UP, Decimal

from cryptography import x509
from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec, padding, rsa

COUNTER_TYPES = [  # in the order ZIMRA numbers them
    "SaleByTax", "SaleTaxByTax", "CreditNoteByTax", "CreditNoteTaxByTax", "DebitNoteByTax", "DebitNoteTaxByTax",
    "BalanceByMoneyType",
]  # fmt: skip
MONEY_TYPES = ["Cash", "Card", "MobileWallet", "Coupon", "Credit", "BankTransfer", "Other"]


def cents(value):
    return str(int((Decimal(str(value)) * 100).quantize(Decimal(1), ROUND_HALF_UP)))


def percent(value):
    """15 -> "15.00"; exempt (no percent) -> ""."""
    return "" if value is None else f"{Decimal(str(value)):.2f}"


def stamp(value):
    text = value.isoformat() if isinstance(value, datetime) else str(value)
    return text[:19]


def receipt_string(device_id, receipt, previous_hash=None):
    taxes = sorted(receipt["receiptTaxes"], key=lambda t: (t["taxID"], t.get("taxCode") or ""))
    lines = "".join(
        f"{t.get('taxCode') or ''}{percent(t.get('taxPercent'))}{cents(t['taxAmount'])}{cents(t['salesAmountWithTax'])}"
        for t in taxes
    )
    return (
        f"{device_id}{receipt['receiptType'].upper()}{receipt['receiptCurrency'].upper()}"
        f"{receipt['receiptGlobalNo']}{stamp(receipt['receiptDate'])}{cents(receipt['receiptTotal'])}"
        f"{lines}{previous_hash or ''}"
    )


def counter_order(c):
    kind = COUNTER_TYPES.index(c["fiscalCounterType"])
    by_money = c["fiscalCounterType"] == "BalanceByMoneyType"
    last = MONEY_TYPES.index(c["fiscalCounterMoneyType"]) if by_money else c["fiscalCounterTaxID"]
    return kind, c["fiscalCounterCurrency"], last


def day_string(device_id, day_no, day_date, counters):
    parts = []
    for c in sorted(counters, key=counter_order):
        if Decimal(str(c["fiscalCounterValue"])) == 0:
            continue
        by_money = c["fiscalCounterType"] == "BalanceByMoneyType"
        middle = c["fiscalCounterMoneyType"] if by_money else percent(c.get("fiscalCounterTaxPercent"))
        parts.append(
            f"{c['fiscalCounterType']}{c['fiscalCounterCurrency']}{middle}".upper() + cents(c["fiscalCounterValue"])
        )
    return f"{device_id}{day_no}{str(day_date)[:10]}{''.join(parts)}"


def digest(text):
    return base64.b64encode(hashlib.sha256(text.encode()).digest()).decode()


def signature_valid(certificate_pem, text, signature_b64):
    """True when `signature_b64` over `text` was made with the key in the till's FDMS certificate."""
    try:
        key = x509.load_pem_x509_certificate(certificate_pem.encode()).public_key()
        signature = base64.b64decode(signature_b64, validate=True)
        if isinstance(key, ec.EllipticCurvePublicKey):
            key.verify(signature, text.encode(), ec.ECDSA(hashes.SHA256()))
        elif isinstance(key, rsa.RSAPublicKey):
            key.verify(signature, text.encode(), padding.PKCS1v15(), hashes.SHA256())
        else:
            return False
    except (InvalidSignature, ValueError):
        return False
    return True


def qr_data(signature_b64):
    """First 16 characters of the MD5 of the signature bytes, the code printed under the QR."""
    return hashlib.md5(base64.b64decode(signature_b64), usedforsecurity=False).hexdigest()[:16].upper()


def qr_url(base, device_id, receipt_date, global_no, signature_b64):
    day = datetime.fromisoformat(stamp(receipt_date)).strftime("%d%m%Y")
    return f"{base.rstrip('/')}/{int(device_id):010d}{day}{int(global_no):010d}{qr_data(signature_b64)}"
