"""Reading files and turning their text into dates and numbers. No database access here."""

import csv
import io
import re
import zipfile
from datetime import date, datetime
from decimal import Decimal, InvalidOperation

from openpyxl import load_workbook

from perus.core.errors import invalid

MAX_ROWS, MAX_COLUMNS = 50_000, 100
MAX_UNPACKED = 150 * 1024 * 1024

# field: (label, required, kind, names other systems use for it)
FIELDS = {
    "sales": {
        "date": ("Date", True, "date", "date saledate transactiondate invoicedate soldon day datetime"),
        "product": ("Product", True, "text", "product productname item itemdescription itemname description article"),
        "quantity": ("Quantity", True, "number", "quantity qty qtysold quantitysold units unitssold"),
        "net_sales": ("Sales amount", True, "number", "netsales netamount amount total sales salesamount linetotal revenue totalprice"),
        "cost": ("Cost of goods", False, "number", "cost totalcost costofsales cogs costprice linecost"),
        "document": ("Receipt or invoice no.", False, "text", "invoice invoiceno receipt receiptno document documentno transactionid saleid ref reference orderno"),
        "sku": ("SKU or code", False, "text", "sku code itemcode productcode barcode stockcode plu"),
        "category": ("Category", False, "text", "category department group productgroup itemgroup"),
        "branch": ("Branch", False, "text", "branch store shop location outlet site"),
        "employee": ("Employee", False, "text", "employee cashier salesperson user staff soldby"),
        "customer": ("Customer", False, "text", "customer customername client account"),
        "currency": ("Currency", False, "text", "currency curr ccy"),
    },
    "expenses": {
        "date": ("Date", True, "date", "date expensedate postingdate"),
        "category": ("Category", True, "text", "category account expensetype type"),
        "amount": ("Amount", True, "number", "amount total value debit"),
        "supplier": ("Supplier", False, "text", "supplier vendor payee"),
        "description": ("Description", False, "text", "description memo narration details note"),
        "document": ("Document no.", False, "text", "invoice invoiceno document reference ref"),
        "branch": ("Branch", False, "text", "branch store shop location"),
        "currency": ("Currency", False, "text", "currency"),
    },
    "stock": {
        "product": ("Product", True, "text", "product productname item itemdescription description"),
        "quantity": ("Quantity on hand", True, "number", "quantity qty onhand qtyonhand stock balance soh"),
        "date": ("Counted on", False, "date", "date asat countdate"),
        "sku": ("SKU or code", False, "text", "sku code itemcode barcode stockcode"),
        "category": ("Category", False, "text", "category department group"),
        "unit_cost": ("Unit cost", False, "number", "unitcost cost costprice averagecost"),
        "reorder_level": ("Reorder level", False, "number", "reorderlevel minimum minstock reorderpoint"),
        "branch": ("Branch", False, "text", "branch store shop location warehouse"),
        "currency": ("Currency", False, "text", "currency"),
    },
}


def read(name, content):
    """-> (columns, rows). A row is {column: text}. Nothing is interpreted yet."""
    if name.lower().endswith(".xlsx") or content[:4] == b"PK\x03\x04":
        table = _xlsx(content)
    elif name.lower().endswith((".xls", ".xlsb")):
        raise invalid("file_type", "Save the workbook as .xlsx or .csv first.")
    else:
        table = _csv(content)
    table = iter(table)
    heading = next((r for r in table if sum(1 for c in r if c) >= 2), None)
    if not heading:
        raise invalid("no_heading", "The first row with data must hold the column names.")
    while not heading[-1]:
        heading.pop()
    if len(heading) > MAX_COLUMNS:
        raise invalid("too_many_columns", f"Files can have up to {MAX_COLUMNS} columns.")
    columns, seen = [], {}
    for i, h in enumerate(heading):
        label = h or f"Column {i + 1}"
        seen[label] = seen.get(label, 0) + 1
        columns.append(label if seen[label] == 1 else f"{label} ({seen[label]})")
    rows = []
    for cells in table:
        row = {c: (cells[i] if i < len(cells) else "") for i, c in enumerate(columns)}
        if any(row.values()):
            rows.append(row)
        if len(rows) > MAX_ROWS:
            raise invalid("too_many_rows", f"Files can have up to {MAX_ROWS:,} rows. Split the file by period.")
    if not rows:
        raise invalid("no_rows", "There are no rows under the headings.")
    return columns, rows


def _csv(content):
    if b"\x00" in content[:4096] and content[:2] not in (b"\xff\xfe", b"\xfe\xff"):
        raise invalid("file_type", "This is not a CSV or Excel file.")
    text = None
    for encoding in ("utf-16",) if content[:2] in (b"\xff\xfe", b"\xfe\xff") else ("utf-8-sig", "cp1252"):
        try:
            text = content.decode(encoding)
            break
        except UnicodeDecodeError:
            continue
    if text is None:
        raise invalid("encoding", "The text encoding is not recognised. Save the file as CSV UTF-8.")
    try:
        dialect = csv.Sniffer().sniff(text[:8192], delimiters=",;\t|")
    except csv.Error:
        dialect = csv.excel
    try:
        for row in csv.reader(io.StringIO(text), dialect):
            yield [c.strip() for c in row]
    except csv.Error as exc:
        raise invalid("bad_csv", f"The file cannot be read: {exc}.") from exc


def _xlsx(content):
    try:
        with zipfile.ZipFile(io.BytesIO(content)) as z:
            if sum(i.file_size for i in z.infolist()) > MAX_UNPACKED:
                raise invalid("file_too_large", "The workbook is too large.")
        book = load_workbook(io.BytesIO(content), read_only=True, data_only=True)
    except (zipfile.BadZipFile, KeyError, ValueError, OSError) as exc:
        raise invalid("bad_xlsx", "The workbook cannot be opened.") from exc
    sheet = next((s for s in book.worksheets if s.sheet_state == "visible"), book.worksheets[0])
    for row in sheet.iter_rows(values_only=True, max_col=MAX_COLUMNS + 1):
        yield [_cell(c) for c in row]


def _cell(value):
    if value is None:
        return ""
    if isinstance(value, datetime):
        return value.isoformat(sep=" ") if value.time().replace(microsecond=0) != datetime.min.time() else value.date().isoformat()
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, float):  # shortest text that means the same number, without exponent
        return format(Decimal(repr(value)), "f")
    return str(value).strip()


def plain(text):
    return re.sub(r"[^a-z0-9]", "", text.lower())


def suggest_mapping(dataset, columns):
    mapping, used = {}, set()
    for exact in (True, False):
        for field, (_, _, _, names) in FIELDS[dataset].items():
            if field in mapping:
                continue
            for name in names.split():
                hit = next(
                    (c for c in columns if c not in used and (plain(c) == name if exact else len(name) > 3 and name in plain(c))), None
                )
                if hit:
                    mapping[field] = hit
                    used.add(hit)
                    break
    return mapping


# ---------------------------------------------------------------- values

ISO = re.compile(r"^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$")
SPLIT = re.compile(r"^(\d{1,4})[/.\- ](\d{1,2})[/.\- ](\d{2,4})(?:[T ,].*)?$")
NAMED = ("%d %b %Y", "%d %B %Y", "%b %d %Y", "%B %d %Y", "%d-%b-%Y", "%d-%b-%y", "%d %b %y")


def detect_date_order(values):
    """'dmy' or 'mdy' when the data proves it, None when every date could be read both ways."""
    day_first = month_first = False
    for v in values:
        m = SPLIT.match(v)
        if m and len(m[1]) <= 2:
            day_first |= int(m[1]) > 12
            month_first |= int(m[2]) > 12
    if day_first and month_first:
        raise ValueError("mixed")
    return "dmy" if day_first else "mdy" if month_first else None


def parse_date(text, order="dmy"):
    m = ISO.match(text)
    if m:
        return date(int(m[1]), int(m[2]), int(m[3]))
    m = SPLIT.match(text)
    if m:
        a, b, c = int(m[1]), int(m[2]), int(m[3])
        if len(m[1]) == 4:
            return date(a, b, c)
        c += 2000 if c < 100 else 0
        return date(c, b, a) if order == "dmy" else date(c, a, b)
    cleaned = " ".join(text.replace(",", " ").split())
    for pattern in NAMED:
        try:
            return datetime.strptime(cleaned, pattern).date()
        except ValueError:
            continue
    raise ValueError("not a date")


def parse_number(text, decimal="."):
    """'$1,234.50', '(12.00)', '1 234,50' (decimal=',') -> Decimal"""
    t = text.strip()
    negative = t.startswith("(") and t.endswith(")") or t.endswith("-")
    t = re.sub(r"(?i)usd|zwg|zwl|zig|zar|us\$|[$R\u20ac\u00a3()\s\u00a0]", "", t).rstrip("-")
    if decimal == ",":
        t = t.replace(".", "").replace(",", ".")
    elif re.fullmatch(r"-?\d{1,3}(,\d{3})+(\.\d+)?", t):
        t = t.replace(",", "")
    try:
        value = Decimal(t)
    except InvalidOperation as exc:
        raise ValueError("not a number") from exc
    if not value.is_finite() or abs(value) >= Decimal(10) ** 12:
        raise ValueError("not a usable number")
    return -abs(value) if negative else value
