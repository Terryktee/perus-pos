"""Cloud side of fiscalisation: provisioning, storing what tills report, and checking it.

The till is the fiscal device. It creates its own key, registers with FDMS, signs each receipt and submits
it. Nothing here can issue or alter a fiscal receipt.
"""

from django.db import transaction
from django.db.models import Count, Q, Sum
from django.utils import timezone

from perus.audit.services import record
from perus.core.access import Access
from perus.core.errors import DomainError, invalid
from perus.sales.models import Transaction

from . import fdms
from .models import FiscalDay, FiscalDevice, FiscalReceipt


@transaction.atomic
def provision(access, *, device, activation_key, **data):
    access.require("cloud.manage_fiscalisation")
    access.require_shop(device.shop)
    if device.kind != "pos":
        raise invalid("not_a_till", "Only a till can host a fiscal device.")
    if FiscalDevice.objects.filter(device=device).exists():
        raise DomainError("already_fiscalised", "This till already hosts a fiscal device.")
    if FiscalDevice.objects.filter(
        environment=data.get("environment", "test"), fdms_device_id=data["fdms_device_id"]
    ).exists():
        raise DomainError("fdms_device_in_use", "This ZIMRA device ID is already assigned to a till.")
    fiscal = FiscalDevice.objects.create(
        business=access.business, device=device, activation_key=activation_key.strip().upper(), **data
    )
    record(access, "fiscal_device.provisioned", fiscal, {"fdms_device_id": fiscal.fdms_device_id})
    return fiscal


@transaction.atomic
def set_status(access, fiscal, *, suspended, reason):
    access.require("cloud.manage_fiscalisation")
    fiscal.status = "suspended" if suspended else ("registered" if fiscal.certificate else "pending")
    fiscal.save()
    record(access, f"fiscal_device.{'suspended' if suspended else 'resumed'}", fiscal, {"reason": reason})
    return fiscal


@transaction.atomic
def reset_activation(access, fiscal, activation_key):
    """ZIMRA issued a new key, for example after a failed registration or a replaced computer."""
    access.require("cloud.manage_fiscalisation")
    if fiscal.receipts.filter(status="queued").exists():
        raise DomainError("receipts_queued", "Submit the queued receipts before registering this device again.")
    fiscal.activation_key, fiscal.certificate, fiscal.status = activation_key.strip().upper(), "", "pending"
    fiscal.save()
    record(access, "fiscal_device.activation_reset", fiscal)
    return fiscal


def till_view(device):
    """What the till needs to run its fiscal device. The activation key only until it has registered."""
    fiscal = FiscalDevice.objects.filter(device=device).first()
    if not fiscal:
        return {"enabled": False}
    return {
        "enabled": fiscal.status != "suspended",
        "status": fiscal.status,
        "environment": fiscal.environment,
        "fdms_device_id": fiscal.fdms_device_id,
        "serial_no": fiscal.serial_no,
        "model_name": fiscal.model_name,
        "model_version": fiscal.model_version,
        "activation_key": fiscal.activation_key if fiscal.status == "pending" else None,
    }


@transaction.atomic
def report(device, data):
    """Store what the till says happened. Repeating a report changes nothing."""
    fiscal = FiscalDevice.objects.select_for_update().filter(device=device).first()
    if not fiscal:
        raise DomainError("not_fiscalised", "This till does not host a fiscal device.")
    access = Access(business=fiscal.business, device=device)
    if data.get("certificate") and data["certificate"] != fiscal.certificate:
        fiscal.certificate, fiscal.activation_key = data["certificate"], None
        if fiscal.status == "pending":
            fiscal.status = "registered"
        record(access, "fiscal_device.registered", fiscal)
    if data.get("config"):
        fiscal.config, fiscal.config_at = data["config"], timezone.now()
    for key in ("day_status", "queued", "last_error"):
        if key in data:
            setattr(fiscal, key, data[key])
    fiscal.last_report_at = timezone.now()
    fiscal.save()
    for day in data.get("days", []):
        _store_day(access, fiscal, day)
    return [_store_receipt(access, fiscal, r) for r in sorted(data.get("receipts", []), key=lambda r: r["global_no"])]


def _store_day(access, fiscal, data):
    day = FiscalDay.objects.filter(fiscal_device=fiscal, number=data["number"]).first() or FiscalDay(
        business=fiscal.business, fiscal_device=fiscal, number=data["number"]
    )
    if day.status == "FiscalDayClosed":
        return day
    before = day.status
    for key, value in data.items():
        setattr(day, key, value)
    if day.signature:
        text = fdms.day_string(fiscal.fdms_device_id, day.number, data["local_date"], day.counters)
        day.signature_valid = fdms.digest(text) == day.hash and fdms.signature_valid(
            fiscal.certificate, text, day.signature
        )
    day.save()
    if day.status != before:
        record(access, f"fiscal_day.{day.status}", day, {"number": day.number, "error": day.error})
    return day


def _store_receipt(access, fiscal, data):
    payload = data["payload"]
    row = FiscalReceipt.objects.filter(fiscal_device=fiscal, client_id=data["client_id"]).first()
    if row and (row.hash, row.global_no) != (data["hash"], data["global_no"]):
        raise DomainError("fiscal_receipt_changed", "A fiscal receipt cannot be signed twice.", {
            "client_id": str(data["client_id"]), "global_no": row.global_no,
        })  # fmt: skip
    if not row:
        day = FiscalDay.objects.filter(fiscal_device=fiscal, number=data["day_number"]).first()
        if not day:
            raise invalid("unknown_fiscal_day", "Report the fiscal day before its receipts.")
        text = fdms.receipt_string(fiscal.fdms_device_id, payload, data.get("previous_hash"))
        valid = fdms.digest(text) == data["hash"] and fdms.signature_valid(
            fiscal.certificate, text, data["signature"]
        )
        original = None
        if data.get("original_client_id"):
            original = FiscalReceipt.objects.filter(
                business=fiscal.business, client_id=data["original_client_id"]
            ).first()
        row = FiscalReceipt(
            business=fiscal.business, fiscal_device=fiscal, day=day, client_id=data["client_id"], original=original,
            type=payload["receiptType"], currency=payload["receiptCurrency"], counter=payload["receiptCounter"],
            global_no=data["global_no"], invoice_no=payload["invoiceNo"], issued_at=data["issued_at"],
            total=payload["receiptTotal"], payload=payload, previous_hash=data.get("previous_hash") or "",
            hash=data["hash"], signature=data["signature"], signature_valid=valid, qr_url=data["qr_url"],
        )  # fmt: skip
        if not valid:
            record(access, "fiscal_receipt.signature_invalid", None, {"global_no": data["global_no"]})
    if row.transaction_id is None:
        row.transaction = Transaction.objects.filter(business=fiscal.business, client_id=row.client_id).first()
    if row.status in ("queued", "rejected"):  # an FDMS acceptance is final
        row.status = data["status"]
        for key in ("fdms_receipt_id", "fdms_response", "submitted_at", "error"):
            if key in data:
                setattr(row, key, data[key])
    row.save()
    return row


def reconcile(access, start, end):
    """Compare sales with fiscal receipts for the tills that should be issuing them."""
    fiscal = FiscalDevice.objects.filter(access.shop_filter("device__shop"), business=access.business)
    tills = fiscal.exclude(status="pending").values("device")
    sales = Transaction.objects.filter(device__in=tills, occurred_at__gte=start, occurred_at__lt=end)
    receipts = FiscalReceipt.objects.filter(
        fiscal_device__in=fiscal, issued_at__gte=start, issued_at__lt=end
    ).select_related("transaction")
    issues = [
        {"kind": "sale_without_fiscal_receipt", "number": t.number, "transaction": str(t.pk), "total": str(t.total)}
        for t in sales.filter(fiscal_receipt=None).exclude(total=0)[:200]
    ]
    for r in receipts.filter(
        ~Q(status="submitted") | Q(signature_valid=False) | Q(transaction=None)
    )[:200]:
        kind = (
            "signature_invalid" if not r.signature_valid
            else "fiscal_receipt_without_sale" if r.transaction_id is None
            else f"not_accepted_{r.status}"
        )  # fmt: skip
        issues.append({"kind": kind, "number": r.invoice_no, "global_no": r.global_no, "total": str(r.total)})
    for r in receipts.exclude(transaction=None):
        if r.currency == "USD" and r.total != r.transaction.total:
            issues.append({
                "kind": "total_differs", "number": r.invoice_no, "total": str(r.total), "sale": str(r.transaction.total),
            })  # fmt: skip
    totals = receipts.values("type", "currency").annotate(count=Count("id"), total=Sum("total")).order_by("type")
    return {
        "sales": sales.exclude(total=0).count(), "receipts": receipts.count(),
        "by_type": [{**t, "total": str(t["total"])} for t in totals], "issues": issues,
    }  # fmt: skip
