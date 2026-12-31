"""Shared API building blocks. Every tenant endpoint goes through TenantAPIMixin."""

from rest_framework import mixins, permissions, serializers, viewsets
from rest_framework.views import APIView

from perus.audit.services import record

from .models import TenantModel


class TenantPermission(permissions.BasePermission):
    """Resolves the tenant, then checks the permission declared for this action.

    `required_permissions` maps an action (or lower-case HTTP method) to a permission, a tuple of
    alternatives, or None for "any member". Undeclared actions are denied, so a new endpoint is
    closed until someone decides who may call it.
    """

    def has_permission(self, request, view):
        if not request.user or not request.user.is_authenticated:
            return False
        access = request.user.resolve_access(request)
        request.access = access
        key = getattr(view, "action", None) or request.method.lower()
        table = view.required_permissions
        if request.method == "OPTIONS":
            return True
        if key not in table and "*" not in table:
            self.message = "This action is not available."
            return False
        needed = table.get(key, table.get("*"))
        if needed is None:
            if access.api_key:
                self.message = "API keys need an explicit scope for this action."
                return False
            return True
        needed = (needed,) if isinstance(needed, str) else needed
        self.message = f"This action requires one of: {', '.join(needed)}."
        return any(access.has(p) for p in needed)


class TenantAPIMixin:
    permission_classes = [TenantPermission]
    required_permissions = {}
    shop_path = None  # ORM path to the shop, for shop-level scoping
    throttle_scope = None  # declared here so that @action can override it

    @property
    def access(self):
        return self.request.access

    @property
    def business(self):
        return self.request.access.business

    def get_queryset(self):
        qs = super().get_queryset()
        if getattr(self, "swagger_fake_view", False):
            return qs.none()
        qs = qs.filter(business=self.business)
        if self.shop_path:
            qs = qs.filter(self.access.shop_filter(self.shop_path))
        return qs


class TenantAPIView(TenantAPIMixin, APIView):
    pass


class TenantPKField(serializers.PrimaryKeyRelatedField):
    """Only resolves ids inside the caller's business (and shop scope), so foreign ids look missing."""

    def __init__(self, *args, shop_path=None, **kwargs):
        self.shop_path = shop_path
        super().__init__(*args, **kwargs)

    def get_queryset(self):
        qs = super().get_queryset()
        request = self.context.get("request")
        access = getattr(request, "access", None)
        if access is None:
            return qs.none()
        qs = qs.filter(business=access.business)
        return qs.filter(access.shop_filter(self.shop_path)) if self.shop_path else qs


def tenant_pk(model, shop_path=None, **kwargs):
    """Input field for a tenant-owned foreign key."""
    if model._meta.label == "businesses.Shop":
        shop_path = "pk"
    return TenantPKField(queryset=model._base_manager.all(), shop_path=shop_path, **kwargs)


class TenantSerializer(serializers.ModelSerializer):
    """ModelSerializer whose foreign keys are all confined to the caller's business."""

    serializer_related_field = TenantPKField

    def build_relational_field(self, field_name, relation_info):
        cls, kwargs = super().build_relational_field(field_name, relation_info)
        if not kwargs.get("read_only") and issubclass(relation_info.related_model, TenantModel):
            if relation_info.related_model._meta.label == "businesses.Shop":
                kwargs["shop_path"] = "pk"
        elif issubclass(cls, TenantPKField):
            cls = serializers.PrimaryKeyRelatedField
        return cls, kwargs

    def create(self, validated_data):
        return super().create({**validated_data, "business": self.context["request"].access.business})


class TenantViewSet(TenantAPIMixin, viewsets.ModelViewSet):
    """CRUD with audit records. Override perform_* when a service owns the behaviour."""

    http_method_names = ["get", "post", "patch", "delete", "head", "options"]
    audit_name = None
    plan_feature = None  # a subscription feature needed to add rows; existing rows stay usable

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        if self.plan_feature and self.action == "create":
            from perus.subscriptions.services import require_feature

            require_feature(self.business, self.plan_feature)

    def _audit(self, verb, obj, changes=None):
        name = self.audit_name or obj._meta.model_name
        record(self.access, f"{name}.{verb}", obj, changes)

    def perform_create(self, serializer):
        self._audit("created", serializer.save())

    def perform_update(self, serializer):
        fields = [f for f in serializer.validated_data if hasattr(serializer.instance, f)]
        before = {f: str(getattr(serializer.instance, f)) for f in fields}
        obj = serializer.save()
        changes = {
            f: [before[f], str(getattr(obj, f))] for f in fields if before[f] != str(getattr(obj, f))
        }
        self._audit("updated", obj, changes)

    def perform_destroy(self, instance):
        self._audit("deleted", instance)
        instance.delete()


class TenantReadViewSet(TenantAPIMixin, mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet):
    pass
