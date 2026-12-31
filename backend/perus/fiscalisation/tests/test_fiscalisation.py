"""Hash and QR rules against ZIMRA's published examples, and what the cloud does with a till's reports."""

import base64
import hashlib
import uuid
from datetime import UTC, datetime, timedelta

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import NameOID
from django.test import SimpleTestCase, TestCase

from perus.core.testing import World
from perus.fiscalisation import fdms
from perus.fiscalisation.models import FiscalDevice, FiscalReceipt


class PublishedExamples(SimpleTestCase):
    def test_credit_note_2(self):
        receipt = {
            "receiptType": "CreditNote", "receiptCurrency": "USD", "receiptGlobalNo": 85, "receiptDate": "2020-09-19T09:23:07",
            "receiptTotal": -40.35,
            "receiptTaxes": [
                {"taxID": 3, "taxPercent": 14.5, "taxAmount": -3, "salesAmountWithTax": -23},
                {"taxID": 1, "taxAmount": 0, "salesAmountWithTax": -7},
                {"taxID": 2, "taxPercent": 0, "taxAmount": 0, "salesAmountWithTax": -10},
            ],
        }  # fmt: skip
        text = fdms.receipt_string(322, receipt, "hNVJXP/ACOiE8McD3pKsDlqBXpuaUqQOfPnMyfZWI9k=")
        self.assertEqual(fdms.digest(text), "F9/QB0vhxQlEF2nk+oebwP8V+qBcNlOFvoTeE/1QxPc=")

    def test_qr(self):
        signature = b"x"
        code = hashlib.md5(signature).hexdigest()[:16].upper()
        url = fdms.qr_url("https://invoice.zimra.co.zw", 322, "2023-04-04T10:00:00", 1332, base64.b64encode(signature).decode())
        self.assertEqual(url, "https://invoice.zimra.co.zw/0000000322040420230000001332" + code)

    def test_day_string(self):
        rows = [
            {"fiscalCounterType": "BalanceByMoneyType", "fiscalCounterCurrency": "USD", "fiscalCounterMoneyType": "Cash", "fiscalCounterValue": 37},
            {"fiscalCounterType": "SaleTaxByTax", "fiscalCounterCurrency": "USD", "fiscalCounterTaxID": 3, "fiscalCounterTaxPercent": 15, "fiscalCounterValue": 2.5},
            {"fiscalCounterType": "SaleByTax", "fiscalCounterCurrency": "USD", "fiscalCounterTaxID": 1, "fiscalCounterValue": 0},
            {"fiscalCounterType": "SaleByTax", "fiscalCounterCurrency": "USD", "fiscalCounterTaxID": 3, "fiscalCounterTaxPercent": 14.5, "fiscalCounterValue": 25},
        ]
        self.assertEqual(fdms.day_string(321, 84, "2019-09-23", rows), "321842019-09-23SALEBYTAXUSD14.502500SALETAXBYTAXUSD15.00250BALANCEBYMONEYTYPEUSDCASH3700")


class TillReportTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.w = World()
        cls.v = cls.w.product(price="11.50", on_hand=100)
        cls.key = ec.generate_private_key(ec.SECP256R1())
        name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "ZIMRA-SN1-0000000321")])
        now = datetime.now(UTC)
        cert = x509.CertificateBuilder().subject_name(name).issuer_name(name).public_key(cls.key.public_key()).serial_number(1).not_valid_before(now).not_valid_after(now + timedelta(days=9)).sign(cls.key, hashes.SHA256())
        cls.pem = cert.public_bytes(serialization.Encoding.PEM).decode()

    def setUp(self):
        self.till = self.w.api(self.w.device_token, "Device")
        self.w.open_shift()

    def provision(self, status=201, **kw):
        body = {"device": str(self.w.device.pk), "fdms_device_id": 321, "serial_no": "SN1", "model_name": "Perus", "model_version": "1", "activation_key": "ABCD1234", **kw}
        r = self.w.owner_api.post("/api/v1/fiscal-devices", body)
        self.assertEqual(r.status_code, status, r.content)
        return r.json()

    def sign(self, text):
        return base64.b64encode(self.key.sign(text.encode(), ec.ECDSA(hashes.SHA256()))).decode()

    def receipt(self, client_id, number=1, total=11.5, **kw):
        payload = {
            "receiptType": "FiscalInvoice", "receiptCurrency": "USD", "receiptCounter": number, "receiptGlobalNo": number,
            "invoiceNo": f"INV{number}", "receiptDate": "2026-12-30T10:00:00", "receiptTotal": total,
            "receiptTaxes": [{"taxID": 3, "taxPercent": 15, "taxAmount": 1.5, "salesAmountWithTax": total}],
        }  # fmt: skip
        text = fdms.receipt_string(321, payload)
        signature = self.sign(text)
        return {
            "client_id": client_id, "day_number": 1, "global_no": number, "issued_at": datetime.now(UTC).isoformat(), "payload": payload,
            "hash": fdms.digest(text), "signature": signature, "status": "queued",
            "qr_url": fdms.qr_url("https://fdmstest.zimra.co.zw", 321, payload["receiptDate"], number, signature), **kw,
        }  # fmt: skip

    def report(self, *receipts, status=200, **kw):
        day = {"number": 1, "opened_at": "2026-12-30T06:00:00Z", "local_date": "2026-12-30", "status": "FiscalDayOpened"}
        r = self.till.post("/api/v1/device/fiscal", {"certificate": self.pem, "days": [day], "receipts": list(receipts), **kw})
        self.assertEqual(r.status_code, status, r.content)
        return r.json()

    def sell(self):
        r = self.w.sale([(self.v, 1)], [("cash_usd", "11.50")])
        self.assertEqual(r.status_code, 201, r.content)
        return r.json()

    def test_activation_key_reaches_only_the_till_and_only_once(self):
        self.assertFalse(self.till.get("/api/v1/device/fiscal").json()["enabled"])
        self.assertNotIn("activation_key", self.provision())
        self.assertEqual(self.till.get("/api/v1/device/fiscal").json()["activation_key"], "ABCD1234")
        self.assertIn(self.w.till_api.get("/api/v1/device/fiscal").status_code, (401, 403))
        self.report()
        self.assertIsNone(self.till.get("/api/v1/device/fiscal").json()["activation_key"])
        self.assertIsNone(FiscalDevice.objects.get().activation_key)
        self.provision(400)

    def test_receipt_is_verified_linked_and_final_once_accepted(self):
        self.provision()
        sale = self.sell()
        r = self.receipt(sale["client_id"])
        self.report(r)
        row = FiscalReceipt.objects.get()
        self.assertEqual((row.signature_valid, str(row.transaction_id), row.status), (True, sale["id"], "queued"))
        self.report({**r, "status": "submitted", "fdms_receipt_id": 99})
        self.report(r)  # a late repeat
        row = FiscalReceipt.objects.get()
        self.assertEqual((row.status, row.fdms_receipt_id), ("submitted", 99))
        self.assertEqual(self.reconcile()["issues"], [])

    def test_a_sale_cannot_be_signed_twice(self):
        self.provision()
        sale = self.sell()
        self.report(self.receipt(sale["client_id"]))
        self.report(self.receipt(sale["client_id"], 2), status=409)

    def test_tampered_receipt_is_kept_but_flagged(self):
        self.provision()
        r = self.receipt(self.sell()["client_id"])
        r["payload"]["receiptTotal"] = 1.5
        self.report(r)
        self.assertFalse(FiscalReceipt.objects.get().signature_valid)
        self.assertIn("signature_invalid", self.kinds())

    def reconcile(self):
        now = datetime.now(UTC)
        r = self.w.owner_api.post("/api/v1/fiscal/reconcile", {"start": (now - timedelta(days=2)).isoformat(), "end": (now + timedelta(days=2)).isoformat()})
        self.assertEqual(r.status_code, 200, r.content)
        return r.json()

    def kinds(self):
        return {i["kind"] for i in self.reconcile()["issues"]}

    def test_reconciliation_finds_gaps(self):
        self.provision()
        self.sell()
        self.report(self.receipt(str(uuid.uuid4())))
        self.assertEqual(self.kinds(), {"sale_without_fiscal_receipt", "fiscal_receipt_without_sale"})

    def test_cashier_may_not_manage(self):
        self.assertEqual(self.w.till_api.get("/api/v1/fiscal-devices").status_code, 403)
