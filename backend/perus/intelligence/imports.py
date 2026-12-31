"""Bringing in outside data: upload -> preview -> apply, with everything traceable and reversible."""

import hashlib
import json
from datetime import timedelta
from decimal import Decimal

import requests
from django.core.files.base import ContentFile
from django.db import transaction
from django.utils import timezone

from perus.audit.services import record
from perus.core.access import system_access
from perus.core.errors import DomainError, invalid
from perus.core.money import money
from perus.subscriptions.services import require_feature

from . import readers
from .models import FACTS, DataSource, ImportRun, RawRow

MAX_FILE = 15 * 1024 * 1024
BATCH = 1000
CENT = Decimal("0.01")


def check_mapping(dataset, mapping, columns):
    fields = readers.FIELDS[dataset]
    unknown = set(mapping) - set(fields)
    if unknown:
        raise invalid("unknown_field", f"There is no field called {', '.join(sorted(unknown))}.")
    absent = {c for c in mapping.values() if c not in columns}
    if absent:
        raise invalid("unknown_column", f"The file has no column {', '.join(sorted(absent))}.", {"columns": columns})
    missing = [label for f, (label, required, *_) in fields.items() if required and f not in mapping]
    if missing:
        raise invalid("mapping_incomplete", f"Choose a column for: {', '.join(missing)}.", {"missing": missing})


@transaction.atomic
def receive(access, source, *, filename="", content=b"", rows=None):
    """Store what arrived, unchanged, and suggest a mapping. Figures are not touched."""
    access.require("cloud.manage_intelligence")
    require_feature(access.business, "intelligence")
    if rows is None:
        if len(content) > MAX_FILE:
            raise invalid("file_too_large", "Files can be up to 15 MB.")
        columns, rows = readers.read(filename, content)
    else:
        content = json.dumps(rows, sort_keys=True).encode()
        rows = [{str(k): "" if v is None else str(v) for k, v in r.items()} for r in rows]
        columns = list(dict.fromkeys(k for r in rows for k in r))
    known = {f: c for f, c in source.mapping.items() if c in columns}
    run = ImportRun(
        business=access.business, source=source, filename=filename[:200], sha256=hashlib.sha256(content).hexdigest(),
        columns=columns, mapping={**readers.suggest_mapping(source.dataset, columns), **known}, options=source.options,
        total_rows=len(rows), created_by=access.membership,
    )  # fmt: skip
    if ImportRun.objects.filter(source=source, sha256=run.sha256, status="applied").exists():
        run.warnings = [{"code": "same_file", "message": "This exact file was imported before. Its rows will be skipped as duplicates."}]
    if filename:
        run.file.save(f"{run.pk}.bin", ContentFile(content), save=False)
    run.save()
    RawRow.objects.bulk_create(
        [RawRow(business=access.business, run=run, number=i, data=r) for i, r in enumerate(rows, 2)], BATCH
    )
    return run


def _clean(source, run, mapping, options):
    """Yield (raw row, values or None, problems). Pure: reads raw rows, writes nothing."""
    fields = readers.FIELDS[source.dataset]
    raws = list(run.rows.all())
    order = options.get("date_order")
    if not order and "date" in mapping:
        try:
            order = readers.detect_date_order(r.data.get(mapping["date"], "") for r in raws)
        except ValueError as exc:
            raise invalid("mixed_dates", "Some dates are day/month and others month/day. Fix the file first.") from exc
        if order is None:
            order = "dmy"
    seen = {}
    for raw in raws:
        values, problems = {}, []
        for field, (label, required, kind, _) in fields.items():
            text = raw.data.get(mapping.get(field), "") if field in mapping else ""
            if not text:
                if required:
                    problems.append(f"{label} is missing")
                values[field] = None if kind != "text" else ""
                continue
            try:
                if kind == "date":
                    values[field] = readers.parse_date(text, order)
                    if values[field] > timezone.now().date() + timedelta(days=1):
                        problems.append(f"{label} is in the future: {text}")
                elif kind == "number":
                    values[field] = readers.parse_number(text, options.get("decimal", "."))
                else:
                    values[field] = " ".join(text.split())
            except ValueError:
                problems.append(f"{label} is not a {kind}: {text[:40]}")
        currency = (values.get("currency") or options.get("currency") or "USD").upper()
        values["currency"] = {"US$": "USD", "ZWL": "ZWL", "ZIG": "ZWG"}.get(currency, currency)
        if len(values["currency"]) != 3:
            problems.append(f"Currency is not a 3-letter code: {currency[:20]}")
        if problems:
            yield raw, None, problems
            continue
        # Two identical lines on one receipt are both real; the same line in two files is one record.
        base = json.dumps([str(values.get(f)) for f in fields])
        seen[base] = seen.get(base, 0) + 1
        values["key"] = hashlib.sha256(f"{base}#{seen[base]}".encode()).hexdigest()
        yield raw, values, []


def _fact(source, raw, v):
    base = {"business_id": source.business_id, "source": source, "raw": raw, "key": v["key"], "currency": v["currency"], "branch": v["branch"][:120]}
    if source.dataset == "sales":
        return FACTS["sales"](
            **base, sold_on=v["date"], document=v["document"][:80], product=v["product"][:200], sku=v["sku"][:80],
            category=v["category"][:120], employee=v["employee"][:120], customer=v["customer"][:160],
            quantity=v["quantity"].quantize(Decimal("0.001")), net_sales=money(v["net_sales"]),
            cost=None if v["cost"] is None else money(v["cost"]),
        )  # fmt: skip
    if source.dataset == "expenses":
        return FACTS["expenses"](
            **base, spent_on=v["date"], category=v["category"][:120], supplier=v["supplier"][:160],
            description=v["description"][:240], amount=money(v["amount"]),
        )  # fmt: skip
    return FACTS["stock"](
        **base, counted_on=v["date"] or timezone.now().date(), product=v["product"][:200], sku=v["sku"][:80],
        category=v["category"][:120], quantity=v["quantity"], unit_cost=v["unit_cost"], reorder_level=v["reorder_level"],
    )  # fmt: skip


def preview(run, mapping, options, sample=20):
    """What applying this mapping would do, without doing it."""
    source = run.source
    check_mapping(source.dataset, mapping, run.columns)
    held = set(FACTS[source.dataset].objects.filter(source=source).values_list("key", flat=True))
    counts, rows, errors, empty, dates = {"valid": 0, "duplicate": 0, "error": 0}, [], [], {}, []
    total = Decimal(0)
    amount = {"sales": "net_sales", "expenses": "amount", "stock": "quantity"}[source.dataset]
    for raw, values, problems in _clean(source, run, mapping, options):
        state = "error" if problems else "duplicate" if values["key"] in held else "valid"
        counts[state] += 1
        if problems:
            if len(errors) < 200:
                errors.append({"row": raw.number, "problems": problems})
            continue
        for f, v in values.items():
            if f in mapping and v in ("", None):
                empty[f] = empty.get(f, 0) + 1
        total += values[amount]
        if values.get("date"):
            dates.append(values["date"])
        if len(rows) < sample:
            rows.append({"row": raw.number, "state": state, **{k: str(v) if v is not None else None for k, v in values.items() if k != "key"}})
    warnings = [{"code": "missing_values", "message": f"{readers.FIELDS[source.dataset][f][0]} is empty in {n} rows."} for f, n in empty.items()]
    if source.dataset == "sales" and "cost" not in mapping:
        warnings.append({"code": "no_cost", "message": "There is no cost column, so profit cannot be worked out for these sales."})
    return {
        "counts": counts, "sample": rows, "errors": errors, "warnings": [*run.warnings, *warnings], "total": str(money(total)),
        "from": min(dates) if dates else None, "to": max(dates) if dates else None,
    }  # fmt: skip


@transaction.atomic
def apply(access, run, *, mapping, options=None, replace=False, save_template=True):
    """Add the valid rows to the figures. Invalid rows stay in the error report; duplicates are skipped."""
    access.require("cloud.manage_intelligence")
    source = DataSource.objects.select_for_update().get(pk=run.source_id)
    run = ImportRun.objects.select_for_update().get(pk=run.pk)
    if run.status != "preview":
        raise DomainError("already_applied", "This import was already applied.")
    options = {**source.options, **(options or {})}
    check_mapping(source.dataset, mapping, run.columns)
    model = FACTS[source.dataset]
    if replace:
        model.objects.filter(source=source).delete()
        ImportRun.objects.filter(source=source, status="applied").update(status="reverted")
    held = set(model.objects.filter(source=source).values_list("key", flat=True))
    facts, raws = [], []
    counts = {"valid": 0, "duplicate": 0, "error": 0}
    for raw, values, problems in _clean(source, run, mapping, options):
        raw.problems = problems
        raw.status = "error" if problems else "duplicate" if values["key"] in held else "valid"
        counts[raw.status] += 1
        raws.append(raw)
        if raw.status == "valid":
            facts.append(_fact(source, raw, values))
    model.objects.bulk_create(facts, BATCH)
    RawRow.objects.bulk_update(raws, ["status", "problems"], BATCH)
    run.mapping, run.options, run.replace, run.applied_at = mapping, options, replace, timezone.now()
    run.status = "applied" if counts["valid"] or counts["duplicate"] else "failed"
    run.valid_rows, run.duplicate_rows, run.error_rows = counts["valid"], counts["duplicate"], counts["error"]
    run.save()
    if save_template:
        source.mapping, source.options = mapping, options
        source.save()
    record(access, "import.applied", run, {"source": source.name, **counts})
    return run


@transaction.atomic
def revert(access, run):
    """Take an import back out of the figures. The original rows are kept."""
    access.require("cloud.manage_intelligence")
    run = ImportRun.objects.select_for_update().get(pk=run.pk)
    if run.status != "applied":
        raise DomainError("not_applied", "Only an applied import can be undone.")
    FACTS[run.source.dataset].objects.filter(raw__run=run).delete()
    run.status = "reverted"
    run.save()
    record(access, "import.reverted", run)
    return run


def push(access, source, rows):
    """Rows sent by another system. They use the saved mapping and are applied at once."""
    if not source.mapping:
        raise DomainError("no_mapping", "Map the columns of this source in Perus Cloud first.")
    run = receive(access, source, rows=rows)
    missing = {f: c for f, c in source.mapping.items() if c not in run.columns}
    mapping = {f: c for f, c in source.mapping.items() if f not in missing}
    return apply(access, run, mapping=mapping, save_template=False)


def fetch_due():
    """Worker task: collect files that are published at a URL."""
    from perus.integrations.events import public_get

    now, done = timezone.now(), 0
    for s in DataSource.objects.filter(kind="url", is_active=True, next_run_at__lte=now).select_related("business")[:5]:
        if not DataSource.objects.filter(pk=s.pk, next_run_at=s.next_run_at).update(
            next_run_at=now + timedelta(hours=s.every_hours or 24)
        ):
            continue
        access = system_access(s.business)
        try:
            headers = {"Authorization": s.secret["authorization"]} if s.secret and s.secret.get("authorization") else {}
            name, content = public_get(s.url, headers, MAX_FILE)
            run = receive(access, s, filename=name, content=content)
            if s.mapping:
                apply(access, run, mapping={f: c for f, c in s.mapping.items() if c in run.columns}, save_template=False)
            s.last_error = ""
        except (requests.RequestException, ValueError, DomainError) as exc:
            s.last_error = str(exc)[:240]
        DataSource.objects.filter(pk=s.pk).update(last_error=s.last_error)
        done += 1
    return done
