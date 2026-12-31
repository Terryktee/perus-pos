"""Excel and PDF versions of the same figures the dashboard shows."""

import io
from datetime import date, datetime
from decimal import Decimal
from xml.sax.saxutils import escape

from django.utils import timezone
from openpyxl import Workbook
from openpyxl.styles import Font
from openpyxl.utils import get_column_letter
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from . import analytics

NAVY = colors.HexColor("#14163a")


def tables(data, start, end):
    """[(title, headings, rows)] behind both formats."""
    o = analytics.overview(data, start, end)
    q = analytics.quality(data, start, end)
    unknown = "Not known: cost is missing"
    summary = [
        ("Sales", o["sales"]), ("Sales in the period before", o["previous_sales"]), ("Items sold", o["quantity"]),
        ("Receipts", o["receipts"]), ("Average receipt", o["average_receipt"] if o["average_receipt"] is not None else "Not known"),
        ("Gross profit on sales with a known cost", o["gross_profit"] if o["gross_profit"] is not None else unknown),
        ("Share of sales with a known cost", o["cost_coverage"] if o["cost_coverage"] is not None else "Not known"),
        ("Expenses", o["expenses"]), ("Net profit", o["net_profit"] if o["net_profit"] is not None else unknown),
    ]  # fmt: skip
    result = [("Summary", ["Figure", o["currency"]], [*summary, *(("Note", n) for n in q["notes"])])]
    result.append(("Daily sales", ["Date", "Sales", "Items"], [(p["date"], p["sales"], p["quantity"]) for p in o["series"]]))
    for by in ("product", "category", "branch", "employee"):
        rows = analytics.breakdown(data, start, end, by, 500)["results"]
        result.append((
            f"By {by}", [by.capitalize(), "Sales", "Items", "Gross profit", "Margin"],
            [(r["label"], r["sales"], r["quantity"], r["gross_profit"], r["margin"]) for r in rows],
        ))  # fmt: skip
    stock = analytics.stock(data)["results"]
    result.append((
        "Stock", ["Product", "On hand", "Sold per day", "Days left", "State", "Suggested order (estimate)"],
        [(r["product"], r["on_hand"], r["per_day"], r["days_of_cover"], r["state"].replace("_", " "), r["suggested_order"]) for r in stock],
    ))  # fmt: skip
    return result


def xlsx(business, data, start, end):
    book = Workbook()
    book.remove(book.active)
    for title, headings, rows in tables(data, start, end):
        sheet = book.create_sheet(title)
        sheet.append([business.name, f"{start} to {end}"])
        sheet.append([])
        sheet.append(headings)
        for row in rows:
            sheet.append([None if v is None else v if isinstance(v, (Decimal, int, date)) else _safe(str(v)) for v in row])
        for cell in sheet[3]:
            cell.font = Font(bold=True)
        sheet.freeze_panes = "A4"
        for i in range(len(headings)):
            sheet.column_dimensions[get_column_letter(i + 1)].width = 34 if i == 0 else 18
    out = io.BytesIO()
    book.save(out)
    return out.getvalue()


def _safe(text):
    """Text that starts like a formula must not become one when the file is opened."""
    return f"'{text}" if text[:1] in "=+-@\t\r" else text


def pdf(business, data, start, end):
    styles, out = getSampleStyleSheet(), io.BytesIO()
    doc = SimpleDocTemplate(out, pagesize=A4, leftMargin=16 * mm, rightMargin=16 * mm, topMargin=16 * mm, bottomMargin=16 * mm,
                            title=f"{business.name} business report")  # fmt: skip
    body = [
        Paragraph(escape(business.name), styles["Title"]),
        Paragraph(f"{start:%d %B %Y} to {end:%d %B %Y}. Made {timezone.now().astimezone(data.zone):%d %B %Y %H:%M}.", styles["Normal"]),
    ]
    for title, headings, rows in tables(data, start, end):
        if not rows:
            continue
        shown = rows[-31:] if title == "Daily sales" else rows[:25]
        body += [Spacer(1, 6 * mm), Paragraph(title, styles["Heading2"])]
        if len(shown) < len(rows):
            body.append(Paragraph(f"Showing {len(shown)} of {len(rows)} rows. The Excel file has all of them.", styles["Normal"]))
        cells = [[Paragraph(escape(_text(v)), styles["BodyText"]) if i == 0 or title == "Summary" else _text(v) for i, v in enumerate(r)] for r in shown]
        first = 60 * mm
        rest = (178 * mm - first) / (len(headings) - 1)
        table = Table([headings, *cells], colWidths=[first] + [rest] * (len(headings) - 1), repeatRows=1)
        table.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, 0), NAVY), ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
            ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"), ("FONTSIZE", (0, 0), (-1, -1), 8),
            ("ALIGN", (1, 0), (-1, -1), "RIGHT"), ("LINEBELOW", (0, 1), (-1, -1), 0.25, colors.lightgrey),
            ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ]))  # fmt: skip
        body.append(table)
    doc.build(body)
    return out.getvalue()


def _text(v):
    if v is None:
        return "-"
    if isinstance(v, (date, datetime)):
        return f"{v:%d %b %Y}"
    return f"{v:,}" if isinstance(v, (Decimal, int)) else str(v)


FORMATS = {
    "xlsx": (xlsx, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
    "pdf": (pdf, "application/pdf"),
}
