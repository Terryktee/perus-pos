import hashlib
import hmac
import json
from datetime import timedelta
from zoneinfo import ZoneInfo

from django.http import FileResponse, HttpResponse
from django.utils import timezone
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema, extend_schema_view
from rest_framework import serializers
from rest_framework.decorators import action
from rest_framework.exceptions import NotFound
from rest_framework.parsers import JSONParser, MultiPartParser
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from perus.core.access import system_access
from perus.core.api import TenantAPIView, TenantReadViewSet, TenantSerializer, TenantViewSet
from perus.core.crypto import new_token
from perus.core.errors import DomainError
from perus.subscriptions.services import require_feature

from . import analytics, exports, imports, schedules
from .models import DataSource, ImportRun, ReportSchedule
from .readers import FIELDS

MANAGE, VIEW = "cloud.manage_intelligence", "cloud.view_reports"


def clean(schema, request, data=None):
    s = schema(data=request.data if data is None else data)
    s.is_valid(raise_exception=True)
    return s.validated_data


# ---------------------------------------------------------------- sources


class OptionsSerializer(serializers.Serializer):
    date_order = serializers.ChoiceField(choices=["dmy", "mdy"], required=False)
    decimal = serializers.ChoiceField(choices=[".", ","], required=False)
    currency = serializers.RegexField(r"^[A-Z]{3}$", required=False)


class DataSourceSerializer(TenantSerializer):
    options = OptionsSerializer(required=False)
    mapping = serializers.DictField(child=serializers.CharField(max_length=200), required=False)
    authorization = serializers.CharField(max_length=500, write_only=True, required=False, allow_blank=True)
    webhook_url = serializers.SerializerMethodField()

    class Meta:
        model = DataSource
        fields = [
            "id", "name", "system", "kind", "dataset", "mapping", "options", "url", "authorization", "every_hours",
            "next_run_at", "last_error", "is_active", "webhook_url", "created_at",
        ]  # fmt: skip
        read_only_fields = ["next_run_at", "last_error"]

    def get_webhook_url(self, obj) -> str | None:
        from django.conf import settings

        return f"{settings.PUBLIC_API_URL}/api/v1/webhooks/data/{obj.pk}" if obj.kind == "webhook" else None

    def validate(self, data):
        old = self.instance
        kind = data.get("kind") or (old and old.kind) or "file"
        dataset = data.get("dataset") or (old and old.dataset) or "sales"
        if old and (kind != old.kind or dataset != old.dataset):
            raise serializers.ValidationError("Add a new source to change its kind or dataset.")
        unknown = set(data.get("mapping", {})) - set(FIELDS[dataset])
        if unknown:
            raise serializers.ValidationError({"mapping": f"Unknown fields: {', '.join(sorted(unknown))}."})
        if kind == "url":
            url = data.get("url", old.url if old else "")
            if not url.startswith("https://"):
                raise serializers.ValidationError({"url": "Give the https address of the file."})
            if not data.get("every_hours", old.every_hours if old else None):
                raise serializers.ValidationError({"every_hours": "How often should it be collected?"})
        return data

    def create(self, data):
        header = data.pop("authorization", "")
        if data.get("kind") == "url":
            data["next_run_at"] = timezone.now()
            data["secret"] = {"authorization": header} if header else None
        return super().create(data)

    def update(self, obj, data):
        header = data.pop("authorization", None)
        if header is not None and obj.kind == "url":
            data["secret"] = {"authorization": header} if header else None
        return super().update(obj, data)


class ImportRunSerializer(serializers.ModelSerializer):
    source_name = serializers.CharField(source="source.name", read_only=True)
    dataset = serializers.CharField(source="source.dataset", read_only=True)
    created_by_name = serializers.CharField(source="created_by.name", read_only=True, default=None)

    class Meta:
        model = ImportRun
        fields = [
            "id", "source", "source_name", "dataset", "filename", "status", "columns", "mapping", "options", "replace",
            "total_rows", "valid_rows", "duplicate_rows", "error_rows", "warnings", "created_by_name", "applied_at",
            "created_at",
        ]  # fmt: skip


class UploadInput(serializers.Serializer):
    file = serializers.FileField()


class RowsInput(serializers.Serializer):
    rows = serializers.ListField(child=serializers.DictField(), min_length=1, max_length=5000)


class DataSourceViewSet(TenantViewSet):
    """Other systems and files, with their saved column mappings."""

    queryset = DataSource.objects.all()
    serializer_class = DataSourceSerializer
    search_fields = ["name", "system"]
    required_permissions = {"*": MANAGE}
    http_method_names = ["get", "post", "patch", "head", "options"]
    parser_classes = [JSONParser, MultiPartParser]
    filterset_fields = ["kind", "dataset", "is_active"]

    def _audit(self, verb, obj, changes=None):
        super()._audit(verb, obj, {"fields": sorted(changes)} if changes else None)

    @extend_schema(request=UploadInput, responses={201: ImportRunSerializer})
    @action(detail=True, methods=["post"])
    def upload(self, request, pk=None):
        """Upload a CSV or XLSX file. It is stored and read; the figures change only after `apply`."""
        f = clean(UploadInput, request)["file"]
        if f.size > imports.MAX_FILE:
            raise DomainError("file_too_large", "Files can be up to 15 MB.", status_code=413)
        run = imports.receive(self.access, self.get_object(), filename=f.name, content=f.read())
        return Response(ImportRunSerializer(run).data, status=201)

    @extend_schema(request=RowsInput, responses={201: ImportRunSerializer})
    @action(detail=True, methods=["post"])
    def rows(self, request, pk=None):
        """For other software, with an API key: send rows using your own column names."""
        run = imports.push(self.access, self.get_object(), clean(RowsInput, request)["rows"])
        return Response(ImportRunSerializer(run).data, status=201)

    @extend_schema(request=None, responses={200: dict})
    @action(detail=True, methods=["post"], url_path="webhook-secret")
    def webhook_secret(self, request, pk=None):
        """Create or replace the signing secret. It is shown once."""
        source = self.get_object()
        if source.kind != "webhook":
            raise DomainError("not_a_webhook", "This source does not receive webhooks.")
        source.secret = {"signing": new_token("whs_")}
        source.save()
        self._audit("secret_replaced", source)
        return Response({"secret": source.secret["signing"]})


class MappingInput(serializers.Serializer):
    mapping = serializers.DictField(child=serializers.CharField(max_length=200))
    options = OptionsSerializer(required=False)


class ApplyInput(MappingInput):
    replace = serializers.BooleanField(default=False)
    save_template = serializers.BooleanField(default=True)


class ImportRunViewSet(TenantReadViewSet):
    """Import history. Preview, apply and undo."""

    queryset = ImportRun.objects.select_related("source", "created_by")
    serializer_class = ImportRunSerializer
    required_permissions = {"*": MANAGE}
    filterset_fields = ["source", "status"]

    @extend_schema(request=MappingInput, responses={200: dict})
    @action(detail=True, methods=["post"])
    def preview(self, request, pk=None):
        data = clean(MappingInput, request)
        return Response(imports.preview(self.get_object(), data["mapping"], data.get("options", {})))

    @extend_schema(request=ApplyInput, responses=ImportRunSerializer)
    @action(detail=True, methods=["post"])
    def apply(self, request, pk=None):
        return Response(ImportRunSerializer(imports.apply(self.access, self.get_object(), **clean(ApplyInput, request))).data)

    @extend_schema(request=None, responses=ImportRunSerializer)
    @action(detail=True, methods=["post"])
    def revert(self, request, pk=None):
        return Response(ImportRunSerializer(imports.revert(self.access, self.get_object())).data)

    @extend_schema(responses={(200, "text/csv"): OpenApiTypes.STR})
    @action(detail=True)
    def errors(self, request, pk=None):
        """The rows that were left out, with the reason, as a CSV file to correct and upload again."""
        import csv

        run = self.get_object()
        response = HttpResponse(content_type="text/csv; charset=utf-8")
        response["Content-Disposition"] = 'attachment; filename="import-errors.csv"'
        out = csv.writer(response)
        out.writerow(["Row", "Problem", *run.columns])
        for r in run.rows.filter(status="error").iterator():
            out.writerow([r.number, "; ".join(r.problems), *(exports._safe(r.data.get(c, "")) for c in run.columns)])
        return response

    @extend_schema(responses={200: OpenApiTypes.BINARY})
    @action(detail=True)
    def original(self, request, pk=None):
        """The file exactly as it was uploaded."""
        run = self.get_object()
        if not run.file:
            raise NotFound()
        return FileResponse(run.file.open("rb"), as_attachment=True, filename=run.filename, content_type="application/octet-stream")


class FieldsView(TenantAPIView):
    required_permissions = {"get": MANAGE}

    @extend_schema(responses={200: dict})
    def get(self, request):
        """The fields columns can be mapped to, per dataset."""
        return Response({
            name: [{"field": f, "label": label, "required": req, "kind": kind} for f, (label, req, kind, _) in fields.items()]
            for name, fields in FIELDS.items()
        })  # fmt: skip


class DataWebhookView(APIView):
    """Rows pushed by another system: `{"rows": [...]}` signed with `X-Signature: sha256=<hmac of the body>`."""

    authentication_classes = []
    permission_classes = [AllowAny]
    parser_classes = []
    throttle_scope = "webhook"

    @extend_schema(request=RowsInput, responses={201: dict})
    def post(self, request, pk):
        source = DataSource.objects.select_related("business").filter(pk=pk, kind="webhook", is_active=True).first()
        if not source or not source.secret:
            raise NotFound()
        body = request._request.body
        expected = "sha256=" + hmac.new(source.secret["signing"].encode(), body, hashlib.sha256).hexdigest()
        if not hmac.compare_digest(expected, request.headers.get("X-Signature", "")):
            raise DomainError("invalid_signature", "The signature does not match.", status_code=400)
        try:
            data = json.loads(body)
        except ValueError as exc:
            raise DomainError("invalid_body", "Expected JSON.", status_code=400) from exc
        run = imports.push(system_access(source.business), source, clean(RowsInput, request, data)["rows"])
        return Response({"import": run.pk, "added": run.valid_rows, "duplicates": run.duplicate_rows, "errors": run.error_rows}, status=201)


# ---------------------------------------------------------------- figures


class DataPeriodQuery(serializers.Serializer):
    start = serializers.DateField(source="first", required=False)
    end = serializers.DateField(source="last", required=False)
    currency = serializers.RegexField(r"^[A-Z]{3}$", default="USD")
    source = serializers.CharField(max_length=36, required=False, help_text="'perus' or the id of a data source")

    def validate(self, data):
        today = timezone.now().astimezone(self.context["zone"]).date()
        data["last"] = data.get("last", today)
        data["first"] = data.get("first", data["last"] - timedelta(days=29))
        if not timedelta(0) <= data["last"] - data["first"] <= timedelta(days=731):
            raise serializers.ValidationError("Choose a period of up to two years.")
        return data


class DataForecastQuery(DataPeriodQuery):
    horizon = serializers.IntegerField(min_value=1, max_value=60, default=14)
    product = serializers.CharField(max_length=200, required=False)
    measure = serializers.ChoiceField(choices=["sales", "quantity"], default="sales")


class DataBreakdownQuery(DataPeriodQuery):
    by = serializers.ChoiceField(choices=["product", "category", "branch", "employee", "customer", "week", "month"])
    limit = serializers.IntegerField(min_value=1, max_value=1000, default=50)


class DataExportQuery(DataPeriodQuery):
    type = serializers.ChoiceField(choices=list(exports.FORMATS))


class IntelligenceView(TenantAPIView):
    required_permissions = {"get": VIEW}
    query_class = DataPeriodQuery

    def load(self, request):
        require_feature(self.business, "intelligence")
        s = self.query_class(data=request.query_params, context={"zone": ZoneInfo(self.business.timezone)})
        s.is_valid(raise_exception=True)
        q, source = s.validated_data, s.validated_data.get("source")
        if source and source != "perus":
            pk = serializers.UUIDField().run_validation(source)
            if not DataSource.objects.filter(business=self.business, pk=pk).exists():
                raise NotFound("Data source not found.")
        return q, analytics.Data(self.access, currency=q["currency"], source=source)

    def figures(self, data, q):
        raise NotImplementedError

    @extend_schema(responses={200: dict})
    def get(self, request):
        q, data = self.load(request)
        return Response(self.figures(data, q))


def asks(query):
    """Puts the questions of a view in the published API."""
    return extend_schema_view(get=extend_schema(parameters=[query]))


@asks(DataPeriodQuery)
class OverviewView(IntelligenceView):
    def figures(self, data, q):
        period = (q["first"], q["last"])
        return {**analytics.overview(data, *period), "quality": analytics.quality(data, *period)}


@asks(DataBreakdownQuery)
class BreakdownView(IntelligenceView):
    query_class = DataBreakdownQuery

    def figures(self, data, q):
        return analytics.breakdown(data, q["first"], q["last"], q["by"], q["limit"])


@asks(DataForecastQuery)
class ForecastView(IntelligenceView):
    query_class = DataForecastQuery

    def figures(self, data, q):
        return analytics.forecast(data, horizon=q["horizon"], product=q.get("product"), measure=q["measure"])


@asks(DataPeriodQuery)
class StockView(IntelligenceView):
    def figures(self, data, q):
        return analytics.stock(data)


@asks(DataPeriodQuery)
class CustomersView(IntelligenceView):
    def figures(self, data, q):
        return analytics.customers(data, q["first"], q["last"])


@asks(DataPeriodQuery)
class SuppliersView(IntelligenceView):
    def figures(self, data, q):
        return analytics.suppliers(data, q["first"], q["last"])


@asks(DataPeriodQuery)
class InsightsView(IntelligenceView):
    def figures(self, data, q):
        period = (q["first"], q["last"])
        return {"insights": analytics.insights(data, *period), "quality": analytics.quality(data, *period)}


@asks(DataExportQuery)
class ExportView(IntelligenceView):
    query_class = DataExportQuery

    @extend_schema(responses={200: OpenApiTypes.BINARY})
    def get(self, request):
        q, data = self.load(request)
        make, mime = exports.FORMATS[q["type"]]
        response = HttpResponse(make(self.business, data, q["first"], q["last"]), content_type=mime)
        response["Content-Disposition"] = f'attachment; filename="report-{q["last"]}.{q["type"]}"'
        return response


class ReportScheduleSerializer(TenantSerializer):
    recipients = serializers.ListField(child=serializers.EmailField(), min_length=1, max_length=10)

    class Meta:
        model = ReportSchedule
        fields = ["id", "name", "frequency", "format", "recipients", "next_run_at", "last_sent_at", "last_error", "is_active", "created_at"]
        read_only_fields = ["next_run_at", "last_sent_at", "last_error"]

    def save(self, **kw):
        access = self.context["request"].access
        frequency = self.validated_data.get("frequency") or self.instance.frequency
        if not self.instance:
            kw["created_by"] = access.membership
        if not self.instance or frequency != self.instance.frequency:
            kw["next_run_at"] = schedules.next_run(access.business, frequency)
        return super().save(**kw)


class ReportScheduleViewSet(TenantViewSet):
    queryset = ReportSchedule.objects.all()
    serializer_class = ReportScheduleSerializer
    required_permissions = {"*": MANAGE}
