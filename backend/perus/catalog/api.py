from django.db.models import Q
from drf_spectacular.utils import OpenApiParameter, extend_schema
from rest_framework import permissions, serializers, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import NotFound
from rest_framework.parsers import MultiPartParser
from rest_framework.response import Response

from perus.audit.services import record
from perus.core.api import TenantAPIView, TenantSerializer, TenantViewSet, tenant_pk
from perus.core.errors import DomainError
from perus.purchasing.models import Supplier

from . import services
from .models import (
    Brand,
    Category,
    Component,
    GlobalProduct,
    GlobalVariant,
    ModifierGroup,
    ModifierOption,
    PriceList,
    PriceRule,
    Product,
    ProductVariant,
    Promotion,
    TaxClass,
)

CATALOGUE = {"list": None, "retrieve": None, "*": "cloud.manage_products"}
MAX_IMAGE_BYTES = 5 * 1024 * 1024


# ---------------------------------------------------------------- shared catalogue


class GlobalVariantSerializer(serializers.ModelSerializer):
    class Meta:
        model = GlobalVariant
        fields = ["id", "size", "color", "barcode"]


class GlobalProductSerializer(serializers.ModelSerializer):
    variants = GlobalVariantSerializer(many=True, allow_empty=False)

    class Meta:
        model = GlobalProduct
        fields = [
            "id", "name", "brand", "category", "description", "image_url", "unit", "manufacturer_reference",
            "attributes", "is_active", "variants",
        ]  # fmt: skip

    def create(self, data):
        variants = data.pop("variants")
        product = GlobalProduct.objects.create(**data)
        GlobalVariant.objects.bulk_create(GlobalVariant(product=product, **v) for v in variants)
        return product

    def update(self, instance, data):
        data.pop("variants", None)  # variants may already be adopted; they are managed separately
        return super().update(instance, data)


class GlobalCataloguePermission(permissions.BasePermission):
    def has_permission(self, request, view):
        p = request.user
        if not p or not p.is_authenticated:
            return False
        if request.method in permissions.SAFE_METHODS:
            return True
        return bool(p.user and p.user.is_platform_staff and not p.device)


class GlobalProductViewSet(viewsets.ModelViewSet):
    """The reusable Perus catalogue: readable by every business, edited by Perus staff."""

    queryset = GlobalProduct.objects.prefetch_related("variants")
    serializer_class = GlobalProductSerializer
    permission_classes = [GlobalCataloguePermission]
    http_method_names = ["get", "post", "patch", "head", "options"]
    filterset_fields = ["brand", "category", "is_active"]
    search_fields = ["name", "brand", "variants__barcode"]


# ---------------------------------------------------------------- business catalogue


class CategorySerializer(TenantSerializer):
    class Meta:
        model = Category
        fields = ["id", "name", "color", "parent", "sort_order"]

    def validate_parent(self, parent):
        node = parent
        while node is not None and self.instance is not None:
            if node.pk == self.instance.pk:
                raise serializers.ValidationError("A category cannot be its own ancestor.")
            node = node.parent
        return parent


class CategoryViewSet(TenantViewSet):
    queryset = Category.objects.all()
    serializer_class = CategorySerializer
    required_permissions = CATALOGUE
    search_fields = ["name"]


class BrandSerializer(TenantSerializer):
    class Meta:
        model = Brand
        fields = ["id", "name"]


class BrandViewSet(TenantViewSet):
    queryset = Brand.objects.all()
    serializer_class = BrandSerializer
    required_permissions = CATALOGUE
    search_fields = ["name"]


class TaxClassSerializer(TenantSerializer):
    class Meta:
        model = TaxClass
        fields = ["id", "name", "kind", "rate"]

    def validate(self, data):
        kind = data.get("kind", getattr(self.instance, "kind", "standard"))
        rate = data.get("rate", getattr(self.instance, "rate", 0))
        if kind != "standard" and rate:
            raise serializers.ValidationError({"rate": "Zero-rated and exempt classes must have a rate of 0."})
        return data


class TaxClassViewSet(TenantViewSet):
    queryset = TaxClass.objects.all()
    serializer_class = TaxClassSerializer
    required_permissions = {"list": None, "retrieve": None, "*": "cloud.manage_settings"}


class ModifierOptionSerializer(TenantSerializer):
    id = serializers.UUIDField(required=False)

    class Meta:
        model = ModifierOption
        fields = ["id", "name", "price", "variant", "variant_qty"]


class ModifierGroupSerializer(TenantSerializer):
    options = ModifierOptionSerializer(many=True, allow_empty=False)

    class Meta:
        model = ModifierGroup
        fields = ["id", "name", "multiple", "required", "options"]

    def create(self, data):
        options = data.pop("options")
        group = super().create(data)
        self._options(group, options)
        return group

    def update(self, group, data):
        options = data.pop("options", None)
        group = super().update(group, data)
        if options is not None:
            self._options(group, options)
        return group

    def _options(self, group, options):
        current = {o.pk: o for o in group.options.all()}
        keep = set()
        for row in options:
            option = current.get(row.pop("id", None)) or ModifierOption(business=group.business, group=group)
            for k, v in row.items():
                setattr(option, k, v)
            option.save()
            keep.add(option.pk)
        group.options.exclude(pk__in=keep).delete()


class ModifierGroupViewSet(TenantViewSet):
    queryset = ModifierGroup.objects.prefetch_related("options")
    serializer_class = ModifierGroupSerializer
    search_fields = ["name", "options__name"]
    required_permissions = CATALOGUE


class VariantSerializer(TenantSerializer):
    sku = serializers.CharField(max_length=64, required=False)
    label = serializers.CharField(read_only=True)
    name = serializers.CharField(source="full_name", read_only=True)

    class Meta:
        model = ProductVariant
        fields = [
            "id", "product", "name", "size", "color", "label", "sku", "barcode", "price", "cost", "reorder_level",
            "reorder_qty", "is_active",
        ]  # fmt: skip
        validators = []  # uniqueness is reported by the service with stable error codes


class NestedVariantSerializer(VariantSerializer):
    class Meta(VariantSerializer.Meta):
        read_only_fields = ["product"]


class ProductSerializer(TenantSerializer):
    variants = NestedVariantSerializer(many=True)
    modifier_groups = tenant_pk(ModifierGroup, many=True, required=False)
    origin = serializers.SerializerMethodField()

    class Meta:
        model = Product
        fields = [
            "id", "catalogue_product", "origin", "name", "description", "kind", "category", "brand",
            "tax_class", "supplier", "hs_code", "unit", "image", "track_stock", "track_batches", "track_serials",
            "sellable", "sold_by_weight", "prep_station", "modifier_groups", "is_active", "variants",
            "created_at", "updated_at",
        ]  # fmt: skip
        read_only_fields = ["catalogue_product", "image"]

    def get_origin(self, obj) -> str:
        return "catalogue" if obj.catalogue_product_id else "custom"

    def create(self, data):
        return services.create_product(self.context["request"].access, **data)

    def update(self, product, data):
        data.pop("variants", None)  # edited through /variants
        from perus.inventory.models import StockMovement

        locked = {"kind", "track_stock", "track_batches", "track_serials", "unit"}
        changed = [f for f in locked & set(data) if data[f] != getattr(product, f)]
        if changed and StockMovement.objects.filter(variant__product=product).exists():
            raise DomainError(
                "stock_history_exists", "Stock tracking and unit cannot change once stock has moved."
            )
        return super().update(product, data)


class AdoptVariantSerializer(TenantSerializer):
    global_variant = serializers.UUIDField()
    sku = serializers.CharField(max_length=64, required=False)

    class Meta:
        model = ProductVariant
        fields = ["global_variant", "sku", "price", "cost", "reorder_level", "reorder_qty"]


class AdoptSerializer(serializers.Serializer):
    catalogue_product = serializers.PrimaryKeyRelatedField(queryset=GlobalProduct.objects.all())
    category = tenant_pk(Category, required=False)
    supplier = tenant_pk(Supplier, required=False)
    tax_class = tenant_pk(TaxClass, required=False)
    variants = AdoptVariantSerializer(many=True, allow_empty=False)


class MatrixSerializer(serializers.Serializer):
    sizes = serializers.ListField(child=serializers.CharField(max_length=40), max_length=40, required=False)
    colors = serializers.ListField(child=serializers.CharField(max_length=40), max_length=40, required=False)
    price = serializers.DecimalField(14, 2, min_value=0)
    cost = serializers.DecimalField(14, 4, min_value=0, required=False)
    reorder_level = serializers.DecimalField(14, 3, min_value=0, required=False)


class ImageUploadSerializer(serializers.Serializer):
    image = serializers.ImageField()

    def validate_image(self, image):
        if image.size > MAX_IMAGE_BYTES:
            raise serializers.ValidationError("Images may be at most 5 MB.")
        if image.image.format not in {"JPEG", "PNG", "WEBP"}:
            raise serializers.ValidationError("Use a JPEG, PNG or WebP image.")
        # Name the file after its real content, never the client-supplied extension.
        image.name = f"image.{image.image.format.lower()}"
        return image


class ProductViewSet(TenantViewSet):
    queryset = Product.objects.prefetch_related("variants", "modifier_groups")
    serializer_class = ProductSerializer
    required_permissions = CATALOGUE
    http_method_names = ["get", "post", "patch", "head", "options"]  # archive with is_active
    filterset_fields = ["category", "brand", "supplier", "kind", "is_active", "sellable", "track_stock"]
    search_fields = ["name", "variants__sku", "variants__barcode", "brand__name"]
    ordering_fields = ["name", "created_at", "updated_at"]

    def perform_create(self, serializer):
        serializer.save()  # audited by the service

    @extend_schema(request=AdoptSerializer, responses={201: ProductSerializer})
    @action(detail=False, methods=["post"])
    def adopt(self, request):
        """Add a shared-catalogue product to this business with its own prices."""
        s = AdoptSerializer(data=request.data, context=self.get_serializer_context())
        s.is_valid(raise_exception=True)
        data = dict(s.validated_data)
        product = services.adopt(self.access, data.pop("catalogue_product"), **data)
        return Response(self.get_serializer(product).data, status=201)

    @extend_schema(request=MatrixSerializer, responses={201: VariantSerializer(many=True)})
    @action(detail=True, methods=["post"])
    def matrix(self, request, pk=None):
        """Generate the missing size × colour variants."""
        s = MatrixSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        d = s.validated_data
        created = services.generate_matrix(
            self.access, self.get_object(), **{"sizes": [], "colors": [], **d}
        )
        return Response(VariantSerializer(created, many=True, context=self.get_serializer_context()).data, 201)

    @extend_schema(request={"multipart/form-data": ImageUploadSerializer}, responses=ProductSerializer)
    @action(detail=True, methods=["post"], parser_classes=[MultiPartParser])
    def image(self, request, pk=None):
        product = self.get_object()
        s = ImageUploadSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        product.image = s.validated_data["image"]
        product.save()
        record(self.access, "product.image_updated", product)
        return Response(self.get_serializer(product).data)


class ComponentSerializer(TenantSerializer):
    component_name = serializers.CharField(source="component.full_name", read_only=True)

    class Meta:
        model = Component
        fields = ["component", "component_name", "qty"]


class VariantViewSet(TenantViewSet):
    queryset = ProductVariant.objects.select_related("product")
    serializer_class = VariantSerializer
    required_permissions = CATALOGUE
    http_method_names = ["get", "post", "put", "patch", "head", "options"]
    filterset_fields = ["product", "size", "color", "is_active", "barcode", "sku"]
    search_fields = ["sku", "barcode", "product__name"]

    def update(self, request, *args, **kwargs):
        if not kwargs.get("partial"):
            self.http_method_not_allowed(request)
        return super().update(request, *args, **kwargs)

    def perform_create(self, serializer):
        data = dict(serializer.validated_data)
        serializer.instance = services.save_variant(data.pop("product"), data)
        self._audit("created", serializer.instance)

    def perform_update(self, serializer):
        obj = serializer.instance
        data = {k: v for k, v in serializer.validated_data.items() if k != "product"}
        changes = {k: [str(getattr(obj, k)), str(v)] for k, v in data.items() if getattr(obj, k) != v}
        services.save_variant(obj.product, data, obj)
        self._audit("updated", obj, changes)

    @extend_schema(request=ComponentSerializer(many=True), responses=ComponentSerializer(many=True))
    @action(detail=True, methods=["get", "put"], pagination_class=None, filterset_fields=[])
    def components(self, request, pk=None):
        """The bill of materials of a bundle, combo or recipe. PUT replaces it."""
        variant = self.get_object()
        if request.method == "PUT":
            s = ComponentSerializer(data=request.data, many=True, context=self.get_serializer_context())
            s.is_valid(raise_exception=True)
            services.set_components(self.access, variant, s.validated_data)
        rows = variant.components.select_related("component__product")
        return Response(ComponentSerializer(rows, many=True).data)


class LookupResultSerializer(serializers.Serializer):
    variant = VariantSerializer()
    product = ProductSerializer()


class LookupView(TenantAPIView):
    """Till lookup by exact barcode or SKU."""

    required_permissions = {"get": ("pos.sell", "cloud.manage_products", "cloud.manage_inventory")}

    @extend_schema(parameters=[OpenApiParameter("code", str, required=True)], responses=LookupResultSerializer)
    def get(self, request):
        code = request.query_params.get("code", "").strip()
        variant = (
            ProductVariant.objects.select_related("product")
            .filter(Q(barcode=code) | Q(sku=code), business=self.business, is_active=True, product__is_active=True)
            .first()
            if code
            else None
        )
        if variant is None:
            raise NotFound("No product has this code.")
        context = {"request": request}
        return Response(
            {
                "variant": VariantSerializer(variant, context=context).data,
                "product": ProductSerializer(variant.product, context=context).data,
            }
        )


class PriceListSerializer(TenantSerializer):
    class Meta:
        model = PriceList
        fields = ["id", "name"]


class PriceListViewSet(TenantViewSet):
    queryset = PriceList.objects.all()
    serializer_class = PriceListSerializer
    required_permissions = CATALOGUE


class PriceRuleSerializer(TenantSerializer):
    variant_name = serializers.CharField(source="variant.full_name", read_only=True)

    class Meta:
        model = PriceRule
        fields = ["id", "variant", "variant_name", "price_list", "shop", "min_qty", "price", "starts_at", "ends_at"]


class PriceRuleViewSet(TenantViewSet):
    queryset = PriceRule.objects.select_related("variant__product").order_by("variant", "min_qty")
    serializer_class = PriceRuleSerializer
    search_fields = ["variant__sku", "variant__barcode", "variant__product__name"]
    required_permissions = CATALOGUE
    filterset_fields = ["variant", "price_list", "shop"]


class PromotionSerializer(TenantSerializer):
    class Meta:
        model = Promotion
        fields = [
            "id", "name", "kind", "value", "buy_qty", "get_qty", "products", "categories", "shops",
            "starts_at", "ends_at", "is_active",
        ]  # fmt: skip

    def validate(self, data):
        get = lambda f: data.get(f, getattr(self.instance, f, None))  # noqa: E731
        if get("kind") == "buy_x_get_y":
            if not get("buy_qty") or not get("get_qty"):
                raise serializers.ValidationError("buy_qty and get_qty are required for this kind.")
        elif not get("value"):
            raise serializers.ValidationError({"value": "Enter a value above zero."})
        if get("kind") == "percent" and get("value") > 100:
            raise serializers.ValidationError({"value": "A percentage cannot exceed 100."})
        return data


class PromotionViewSet(TenantViewSet):
    queryset = Promotion.objects.prefetch_related("products", "categories", "shops")
    serializer_class = PromotionSerializer
    search_fields = ["name"]
    required_permissions = CATALOGUE
    filterset_fields = ["is_active", "kind"]
