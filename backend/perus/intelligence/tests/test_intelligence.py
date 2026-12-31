import hashlib
import hmac
import io
import json
import shutil
import tempfile
from datetime import date, timedelta
from decimal import Decimal as D
from unittest.mock import patch

from django.core import mail
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import SimpleTestCase, TestCase, override_settings
from django.utils import timezone
from openpyxl import Workbook, load_workbook
from rest_framework.test import APIClient

from perus.core.errors import DomainError
from perus.core.testing import World
from perus.intelligence import analytics, imports, readers, schedules
from perus.intelligence.models import DataSource, ImportRun, RawRow, ReportSchedule, SaleFact

CSV = """Invoice No,Date,Item Description,Qty Sold,Net Amount,Total Cost,Client,Store
A1,28/12/2026,Bread,2,"$3.00",2.00,Rudo,Mbare
A1,28/12/2026,Bread,2,"$3.00",2.00,Rudo,Mbare
A2,29/12/2026,Milk 1L,1,1.50,,Tino,Mbare
A3,not a date,Milk 1L,1,1.50,,,Mbare
A4,29/12/2026,Eggs,x,4.00,3.00,,CBD
"""


class ReaderTests(SimpleTestCase):
    def test_numbers(self):
        for text, value in {
            "$1,234.50": "1234.50", "(12.00)": "-12.00", "US$ 5": "5", "-3": "-3", "1,000": "1000", "7.5-": "-7.5", "0.1": "0.1",
        }.items():  # fmt: skip
            self.assertEqual(readers.parse_number(text), D(value), text)
        self.assertEqual(readers.parse_number("1.234,50", ","), D("1234.50"))
        for bad in ("", "x", "1,2", "NaN", "1e99", "Infinity"):
            with self.assertRaises(ValueError, msg=bad):
                readers.parse_number(bad)

    def test_dates(self):
        for text, order, value in [
            ("2026-12-01", "dmy", date(2026, 12, 1)), ("01/02/2026", "dmy", date(2026, 2, 1)), ("01/02/2026", "mdy", date(2026, 1, 2)),
            ("5 Dec 2026", "dmy", date(2026, 12, 5)), ("5.12.26", "dmy", date(2026, 12, 5)), ("2026-12-01 14:30:00", "dmy", date(2026, 12, 1)),
        ]:  # fmt: skip
            self.assertEqual(readers.parse_date(text, order), value)
        with self.assertRaises(ValueError):
            readers.parse_date("31/02/2026")
        self.assertEqual(readers.detect_date_order(["01/02/2026", "13/02/2026"]), "dmy")
        self.assertEqual(readers.detect_date_order(["01/02/2026", "02/13/2026"]), "mdy")
        self.assertIsNone(readers.detect_date_order(["01/02/2026"]))
        with self.assertRaises(ValueError):
            readers.detect_date_order(["13/02/2026", "02/13/2026"])

    def test_mapping_is_guessed_from_common_names(self):
        self.assertEqual(
            readers.suggest_mapping("sales", ["Invoice No", "Date", "Item Description", "Qty Sold", "Net Amount"]),
            {"document": "Invoice No", "date": "Date", "product": "Item Description", "quantity": "Qty Sold", "net_sales": "Net Amount"},
        )

    def test_file_formats(self):
        self.assertEqual(readers.read("a.csv", "Név;Qty\nTea;2\n".encode())[1], [{"Név": "Tea", "Qty": "2"}])
        self.assertEqual(readers.read("a.csv", b"A,A\n1,2\n")[0], ["A", "A (2)"])
        self.assertEqual(readers.read("a.csv", "Name,Qty\nCaf\xe9,2\n".encode("cp1252"))[1][0]["Name"], "Café")
        for name, content in (("a.csv", b""), ("a.csv", b"A,B\n"), ("a.xlsx", b"PK\x03\x04junk"), ("a.csv", b"\x00\x01\x02"), ("a.xls", b"\xd0\xcf")):
            with self.assertRaises(DomainError, msg=(name, content)):
                readers.read(name, content)


class Base(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.w = World()

    def setUp(self):
        folder = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, folder, ignore_errors=True)
        override = override_settings(PRIVATE_MEDIA_ROOT=folder)
        override.enable()
        self.addCleanup(override.disable)
        self.api = self.w.owner_api

    def source(self, name="Old POS", status=201, **kw):
        r = self.api.post("/api/v1/data-sources", {"name": name, **kw})
        self.assertEqual(r.status_code, status, r.content)
        return r.json()

    def upload(self, source, content=CSV, name="sales.csv", status=201):
        content = content if isinstance(content, bytes) else content.encode()
        r = self.api.post(f"/api/v1/data-sources/{source['id']}/upload", {"file": SimpleUploadedFile(name, content)}, format="multipart")
        self.assertEqual(r.status_code, status, r.content)
        return r.json()

    def act(self, run, action, status=200, **body):
        r = self.api.post(f"/api/v1/imports/{run['id']}/{action}", {"mapping": run["mapping"], **body})
        self.assertEqual(r.status_code, status, r.content)
        return r.json()

    def get(self, path, status=200, **q):
        r = self.api.get(f"/api/v1/intelligence/{path}", q)
        self.assertEqual(r.status_code, status, r.content)
        return r.json()


class ImportTests(Base):
    def test_upload_preview_apply(self):
        run = self.upload(self.source())
        self.assertEqual((run["status"], run["total_rows"]), ("preview", 5))
        p = self.act(run, "preview")
        self.assertEqual(p["counts"], {"valid": 3, "duplicate": 0, "error": 2})
        self.assertEqual([e["row"] for e in p["errors"]], [5, 6])
        self.assertEqual(p["total"], "7.50")
        self.assertFalse(SaleFact.objects.exists())
        done = self.act(run, "apply")
        self.assertEqual((done["status"], done["valid_rows"], done["error_rows"]), ("applied", 3, 2))
        self.assertEqual(SaleFact.objects.filter(product="Bread").count(), 2)  # same line twice on one receipt is real
        self.assertIsNone(SaleFact.objects.get(product="Milk 1L").cost)
        self.act(run, "apply", 409)

    def test_original_rows_are_kept_as_received(self):
        run = self.upload(self.source())
        self.act(run, "apply")
        self.assertEqual(RawRow.objects.get(number=2).data["Net Amount"], "$3.00")
        self.assertEqual(SaleFact.objects.first().raw.run_id, ImportRun.objects.get().pk)
        r = self.api.get(f"/api/v1/imports/{run['id']}/original")
        self.assertEqual(b"".join(r.streaming_content), CSV.encode())
        errors = self.api.get(f"/api/v1/imports/{run['id']}/errors").content.decode()
        self.assertIn("Date is not a date: not a date", errors)
        self.assertNotIn("Bread", errors)

    def test_importing_again_adds_only_what_is_new(self):
        s = self.source()
        self.act(self.upload(s), "apply")
        again = self.upload(s)
        self.assertEqual(again["warnings"][0]["code"], "same_file")
        self.assertEqual(self.act(again, "apply")["duplicate_rows"], 3)
        more = self.upload(s, CSV + "A5,30/12/2026,Tea,1,2.00,1.00,,CBD\n")
        self.assertEqual(self.act(more, "apply")["valid_rows"], 1)
        self.assertEqual(SaleFact.objects.count(), 4)

    def test_full_refresh_and_undo(self):
        s = self.source()
        self.act(self.upload(s), "apply")
        fresh = self.upload(s, "Date,Item,Qty,Amount\n2026-12-01,Tea,1,2.00\n")
        self.act(fresh, "apply", replace=True)
        self.assertEqual(list(SaleFact.objects.values_list("product", flat=True)), ["Tea"])
        self.api.post(f"/api/v1/imports/{fresh['id']}/revert")
        self.assertFalse(SaleFact.objects.exists())
        self.assertEqual(RawRow.objects.count(), 6)

    def test_mapping_is_checked_and_remembered(self):
        s = self.source()
        run = self.upload(s, "When,What,N,Paid\n2026-12-01,Tea,1,2.00\n")
        self.assertIn("missing", self.act(run, "preview", 422)["error"]["details"])
        run["mapping"] = {"date": "When", "product": "What", "quantity": "N", "net_sales": "Nope"}
        self.act(run, "preview", 422)
        run["mapping"]["net_sales"] = "Paid"
        self.act(run, "apply")
        self.assertEqual(self.upload(s, "When,What,N,Paid\n2026-12-02,Tea,1,2.00\n")["mapping"], run["mapping"])

    def test_excel(self):
        book, out = Workbook(), io.BytesIO()
        book.active.append(["Sales report"])
        book.active.append(["Date", "Product", "Quantity", "Total", "Cost"])
        book.active.append([date(2026, 12, 1), "Tea", 2, 4.1, 0.1 + 0.2])
        book.save(out)
        run = self.upload(self.source(), out.getvalue(), "x.xlsx")
        self.act(run, "apply")
        fact = SaleFact.objects.get()
        self.assertEqual((fact.sold_on, fact.net_sales, fact.cost), (date(2026, 12, 1), D("4.10"), D("0.30")))

    def test_api_key_push_and_signed_webhook(self):
        mapping = {"date": "d", "product": "p", "quantity": "q", "net_sales": "t"}
        rows = [{"d": "2026-12-01", "p": "Tea", "q": 1, "t": 2.5}]
        s = self.source(kind="api", mapping=mapping)
        key = self.api.post("/api/v1/api-keys", {"name": "ERP", "scopes": ["cloud.manage_intelligence"]}).json()["key"]
        machine = self.w.api(key, "Api-Key")
        url = f"/api/v1/data-sources/{s['id']}/rows"
        self.assertEqual(machine.post(url, {"rows": rows}).json()["valid_rows"], 1)
        self.assertEqual(machine.post(url, {"rows": rows}).json()["duplicate_rows"], 1)
        hook = self.source("Hook", kind="webhook", mapping=mapping)
        secret = self.api.post(f"/api/v1/data-sources/{hook['id']}/webhook-secret").json()["secret"]
        body = json.dumps({"rows": rows}).encode()
        sig = "sha256=" + hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()
        path = f"/api/v1/webhooks/data/{hook['id']}"
        self.assertEqual(APIClient().generic("POST", path, body, headers={"X-Signature": "sha256=0"}).status_code, 400)
        r = APIClient().generic("POST", path, body, headers={"X-Signature": sig})
        self.assertEqual((r.status_code, r.json()["added"]), (201, 1))

    def test_scheduled_fetch(self):
        self.source(kind="url", url="http://x.test/a.csv", every_hours=24, status=400)
        s = self.source(kind="url", url="https://x.test/a.csv", every_hours=24, authorization="Bearer zzz")
        self.assertNotIn("zzz", json.dumps(s))
        DataSource.objects.update(mapping={"date": "Date", "product": "Item", "quantity": "Qty", "net_sales": "Amount"})
        with patch("perus.integrations.events.public_get", return_value=("a.csv", b"Date,Item,Qty,Amount\n2026-12-01,Tea,1,2\n")) as get:
            self.assertEqual(imports.fetch_due(), 1)
            self.assertEqual(imports.fetch_due(), 0)
        self.assertEqual(get.call_args.args[1], {"Authorization": "Bearer zzz"})
        self.assertEqual(SaleFact.objects.count(), 1)
        DataSource.objects.update(next_run_at=timezone.now(), url="https://127.0.0.1/a.csv")
        imports.fetch_due()
        self.assertIn("not publicly reachable", DataSource.objects.get().last_error)

    def test_other_businesses_cannot_touch_it(self):
        run = self.upload(self.source())
        other = World("Beta Stores").owner_api
        self.assertEqual(other.post(f"/api/v1/imports/{run['id']}/apply", {"mapping": run["mapping"]}).status_code, 404)
        self.assertEqual(other.get(f"/api/v1/intelligence/overview?source={run['source']}").status_code, 404)


class FigureTests(Base):
    def load(self, rows, name="Old POS", **kw):
        head = "Date,Product,Qty,Amount,Cost,Customer,Receipt,Currency\n"
        self.act(self.upload(self.source(name, **kw), head + "".join(",".join(map(str, r)) + "\n" for r in rows)), "apply")

    def day(self, back):
        return timezone.now().astimezone(analytics.ZoneInfo("Africa/Harare")).date() - timedelta(days=back)

    def test_perus_and_outside_sales_add_up(self):
        v = self.w.product("Tea", price="11.50", cost="4.00", on_hand=20)
        self.w.open_shift()
        self.assertEqual(self.w.sale([(v, 2)], [("cash_usd", "23.00")]).status_code, 201)
        self.load([(self.day(0), "Tea", 1, 9, 5, "", "R1", ""), (self.day(1), "Jam", 1, 6, "", "", "R2", "")])
        o = self.get("overview")
        self.assertEqual((o["sales"], o["receipts"]), ("35.00", 3))  # 23.00 less 15% tax, plus 9 and 6
        self.assertEqual((o["gross_profit"], o["cost_coverage"]), ("16.00", "0.8286"))
        self.assertIsNone(o["net_profit"])  # Jam has no cost
        self.assertIn("18% of sales have no cost", o["quality"]["notes"][0])
        self.assertEqual(self.get("overview", source="perus")["sales"], "20.00")
        rows = self.get("breakdown", by="product")["results"]
        self.assertEqual([(r["label"], r["sales"], r["gross_profit"]) for r in rows], [("Tea", "29.00", "16.00"), ("Jam", "6.00", None)])

    def test_works_without_any_perus_sales_and_keeps_currencies_apart(self):
        self.load([(self.day(1), "Tea", 1, 9, "", "", "R1", "USD"), (self.day(1), "Tea", 1, 300, "", "", "R2", "ZWG")])
        o = self.get("overview")
        self.assertEqual((o["sales"], o["gross_profit"], o["margin"]), ("9.00", None, None))
        self.assertTrue(any("ZWG" in n for n in o["quality"]["notes"]))
        self.assertEqual(self.get("overview", currency="ZWG")["sales"], "300.00")

    def test_forecast_needs_history_then_follows_the_week(self):
        self.load([(self.day(i), "Tea", 1, 10, "", "", f"R{i}", "") for i in range(1, 20)])
        f = self.get("forecast")
        self.assertFalse(f["available"])
        self.assertIn("42 days", f["reason"])
        rows = [(self.day(i), "Tea", 1, 100 if self.day(i).weekday() == 5 else 20, "", "", f"S{i}", "") for i in range(1, 90)]
        self.load(rows, "Second")
        source = str(DataSource.objects.get(name="Second").pk)
        f = self.get("forecast", source=source, horizon=7)
        self.assertEqual((f["confidence"], f["estimate"]), ("high", True))
        self.assertEqual(sorted({p["value"] for p in f["points"]}), ["100.00", "20.00"])
        saturday = next(p for p in f["points"] if date.fromisoformat(p["date"]).weekday() == 5)
        self.assertEqual(saturday["value"], "100.00")

    def test_unusual_day_is_found(self):
        self.load([(self.day(i), "Tea", 1, 500 if i == 5 else 20 + i % 3, "", "", f"S{i}", "") for i in range(1, 80)])
        found = self.get("insights")["insights"]
        self.assertTrue([i for i in found if i["kind"] == "anomaly" and "high" in i["title"]])

    def test_stock_states(self):
        self.load([(self.day(i), "Tea", 2, 4, 2, "", f"S{i}", "") for i in range(1, 80)])
        s = self.source("Count", dataset="stock")
        self.act(self.upload(s, "Product,On hand,Unit cost\nTea,4,1\nHats,9,\nOld jam,5,2\n"), "apply")
        r = {x["product"]: x for x in self.get("stock")["results"]}
        self.assertEqual((r["Tea"]["state"], r["Tea"]["days_of_cover"], r["Tea"]["suggested_order"]), ("running_out", 2, "38"))
        self.assertTrue(r["Tea"]["lead_time_assumed"])
        self.assertEqual((r["Hats"]["state"], r["Hats"]["value"]), ("dead", None))
        body = self.get("stock")
        self.assertEqual((body["valuation"], body["products_without_cost"]), ("14.00", 1))

    def test_customers(self):
        self.load([(self.day(i), "Tea", 1, 5, "", "Rudo", f"A{i}", "") for i in (1, 8, 15)] + [(self.day(2), "Tea", 1, 5, "", "", "B", "")])
        c = self.get("customers")
        self.assertEqual((c["customers"], c["repeat"], c["named_share"]), (1, 1, "0.7500"))
        self.assertEqual((c["results"][0]["visits"], c["results"][0]["segment"]), (3, "best"))

    def test_exports_and_schedules(self):
        self.load([(self.day(1), "=HYPERLINK(1)", 1, 9, 4, "", "R1", "")])
        r = self.api.get("/api/v1/intelligence/export?type=xlsx")
        book = load_workbook(io.BytesIO(r.content))
        self.assertEqual(book["By product"]["A4"].value, "'=HYPERLINK(1)")
        self.assertEqual(self.api.get("/api/v1/intelligence/export?type=pdf").content[:5], b"%PDF-")
        r = self.api.post("/api/v1/report-schedules", {"name": "Weekly", "frequency": "weekly", "recipients": ["a@b.test"], "format": "pdf"})
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(schedules.send_due(), 0)
        ReportSchedule.objects.update(next_run_at=timezone.now())
        self.assertEqual(schedules.send_due(), 1)
        self.assertEqual((mail.outbox[0].bcc, len(mail.outbox[0].attachments)), (["a@b.test"], 1))
        self.assertEqual(schedules.send_due(), 0)

    def test_shop_staff_never_see_business_wide_imports(self):
        self.load([(self.day(1), "Tea", 1, 9, "", "", "R1", "")])
        r = self.w.pos(self.w.supervisor, "2222").get("/api/v1/intelligence/overview").json()
        self.assertEqual(r["sales"], "0.00")
        self.assertEqual(self.w.till_api.get("/api/v1/intelligence/overview").status_code, 403)
