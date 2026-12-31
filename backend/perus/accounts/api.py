from django.utils import timezone
from drf_spectacular.utils import extend_schema
from rest_framework import generics, serializers, status
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import AllowAny, BasePermission
from rest_framework.response import Response
from rest_framework.views import APIView

from perus.businesses.models import Location, Shop
from perus.core.api import TenantSerializer, TenantViewSet, tenant_pk
from perus.devices.models import Device

from . import services
from .models import AuthSession, Membership
from .permissions import ALL_PERMISSIONS, ROLE_PERMISSIONS


class IsUser(BasePermission):
    """A person signed in with their own account, not a till session, device or API key."""

    def has_permission(self, request, view):
        p = request.user
        return bool(p and p.is_authenticated and p.user and not p.device and not p.api_key)


class IsDevice(BasePermission):
    """The till itself, not an employee signed in on it: a cashier's session must not be able to
    replace the device's token or read its staff list."""

    def has_permission(self, request, view):
        who = request.user
        return bool(who and who.is_authenticated and who.device and not who.session)


class PublicAuthView(APIView):
    authentication_classes = []
    permission_classes = [AllowAny]
    throttle_scope = "auth"
    serializer_class = None

    def validated(self, request):
        serializer = self.serializer_class(data=request.data)
        serializer.is_valid(raise_exception=True)
        return serializer.validated_data


class UserSerializer(serializers.Serializer):
    id = serializers.UUIDField(read_only=True)
    email = serializers.EmailField(read_only=True)
    name = serializers.CharField(max_length=120)
    phone = serializers.CharField(max_length=32, allow_blank=True, required=False)
    email_verified_at = serializers.DateTimeField(read_only=True)
    is_platform_staff = serializers.BooleanField(read_only=True)
    memberships = serializers.SerializerMethodField()

    def get_memberships(self, user) -> list[dict]:
        return [
            {
                "id": m.id,
                "business_id": m.business_id,
                "business_name": m.business.name,
                "industry": m.business.industry,
                "role": m.role,
                "scope": m.scope,
                "permissions": m.permissions,
            }
            for m in user.memberships.select_related("business").filter(status="active")
        ]

    def update(self, user, data):
        for k, v in data.items():
            setattr(user, k, v)
        user.save()
        return user


class TokenSerializer(serializers.Serializer):
    access_token = serializers.CharField()
    refresh_token = serializers.CharField(allow_null=True)
    expires_at = serializers.DateTimeField()
    session_id = serializers.UUIDField()


class SignedInSerializer(serializers.Serializer):
    user = UserSerializer()
    tokens = TokenSerializer()


def signed_in(user, tokens, code=200):
    return Response(SignedInSerializer({"user": user, "tokens": tokens}).data, status=code)


class SignUpSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=120)
    email = serializers.EmailField()
    phone = serializers.CharField(max_length=32, required=False, allow_blank=True)
    password = serializers.CharField(max_length=256, trim_whitespace=False)


class SignUpView(PublicAuthView):
    serializer_class = SignUpSerializer

    @extend_schema(responses={201: SignedInSerializer})
    def post(self, request):
        return signed_in(*services.sign_up(**self.validated(request), request=request), code=201)


class LoginSerializer(serializers.Serializer):
    email = serializers.EmailField()
    password = serializers.CharField(max_length=256, trim_whitespace=False)


class LoginView(PublicAuthView):
    serializer_class = LoginSerializer

    @extend_schema(responses=SignedInSerializer)
    def post(self, request):
        return signed_in(*services.login(**self.validated(request), request=request))


class RefreshSerializer(serializers.Serializer):
    refresh_token = serializers.CharField(max_length=200)


class RefreshView(PublicAuthView):
    serializer_class = RefreshSerializer

    @extend_schema(responses=TokenSerializer)
    def post(self, request):
        return Response(TokenSerializer(services.rotate(self.validated(request)["refresh_token"])).data)


class ForgotSerializer(serializers.Serializer):
    email = serializers.EmailField()


class ForgotPasswordView(PublicAuthView):
    serializer_class = ForgotSerializer

    @extend_schema(responses={202: None})
    def post(self, request):
        services.request_password_reset(self.validated(request)["email"])
        return Response(status=status.HTTP_202_ACCEPTED)


class ResetSerializer(serializers.Serializer):
    token = serializers.CharField(max_length=200)
    password = serializers.CharField(max_length=256, trim_whitespace=False)


class ResetPasswordView(PublicAuthView):
    serializer_class = ResetSerializer

    @extend_schema(responses={204: None})
    def post(self, request):
        data = self.validated(request)
        services.reset_password(data["token"], data["password"])
        return Response(status=status.HTTP_204_NO_CONTENT)


class AcceptInvitationSerializer(ResetSerializer):
    name = serializers.CharField(max_length=120, required=False)


class AcceptInvitationView(PublicAuthView):
    serializer_class = AcceptInvitationSerializer

    @extend_schema(responses=SignedInSerializer)
    def post(self, request):
        data = self.validated(request)
        return signed_in(
            *services.accept_invitation(data["token"], data["password"], data.get("name", ""), request)
        )


class CodeSerializer(serializers.Serializer):
    code = serializers.RegexField(r"^\d{6}$")


class VerifyEmailView(APIView):
    permission_classes = [IsUser]
    throttle_scope = "auth"

    @extend_schema(request=CodeSerializer, responses=UserSerializer)
    def post(self, request):
        s = CodeSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        return Response(UserSerializer(services.verify_email(request.user.user, s.validated_data["code"])).data)


class ResendVerificationView(APIView):
    permission_classes = [IsUser]
    throttle_scope = "auth"

    @extend_schema(request=None, responses={202: None})
    def post(self, request):
        if not request.user.user.email_verified_at:
            services.send_verification(request.user.user)
        return Response(status=202)


class LogoutView(APIView):
    @extend_schema(request=None, responses={204: None})
    def post(self, request):
        if request.user.session:
            services.revoke_sessions(AuthSession.objects.filter(pk=request.user.session.pk), "logout")
        return Response(status=204)


class MeView(generics.RetrieveUpdateAPIView):
    permission_classes = [IsUser]
    serializer_class = UserSerializer
    http_method_names = ["get", "patch"]

    def get_object(self):
        return self.request.user.user


class ChangePasswordSerializer(serializers.Serializer):
    current_password = serializers.CharField(max_length=256, trim_whitespace=False)
    new_password = serializers.CharField(max_length=256, trim_whitespace=False)


class ChangePasswordView(APIView):
    permission_classes = [IsUser]
    throttle_scope = "auth"

    @extend_schema(request=ChangePasswordSerializer, responses={204: None})
    def post(self, request):
        s = ChangePasswordSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        d = s.validated_data
        services.change_password(
            request.user.user, d["current_password"], d["new_password"], request.user.session
        )
        return Response(status=204)


class SessionSerializer(serializers.ModelSerializer):
    current = serializers.SerializerMethodField()

    class Meta:
        model = AuthSession
        fields = ["id", "created_at", "last_used_at", "user_agent", "ip_address", "device", "current"]

    def get_current(self, obj) -> bool:
        session = self.context["request"].user.session
        return bool(session and session.pk == obj.pk)


class SessionListView(generics.ListAPIView):
    permission_classes = [IsUser]
    serializer_class = SessionSerializer
    queryset = AuthSession.objects.none()
    filter_backends = []

    def get_queryset(self):
        if getattr(self, "swagger_fake_view", False):
            return self.queryset
        return self.request.user.user.sessions.filter(revoked_at=None).exclude(
            refresh_expires_at__lt=timezone.now()
        )


class SessionRevokeView(APIView):
    permission_classes = [IsUser]

    @extend_schema(request=None, responses={204: None})
    def delete(self, request, pk):
        services.revoke_sessions(request.user.user.sessions.filter(pk=pk), "user_revoked")
        return Response(status=204)


class PosLoginSerializer(serializers.Serializer):
    employee_id = serializers.UUIDField()
    pin = serializers.RegexField(r"^\d{4,8}$")


class PosEmployeeSerializer(serializers.ModelSerializer):
    class Meta:
        model = Membership
        fields = ["id", "name", "role", "permissions"]


class PosSignedInSerializer(serializers.Serializer):
    employee = PosEmployeeSerializer()
    tokens = TokenSerializer()


class PosLoginView(APIView):
    """PIN sign-in on an authorised till. Send `Authorization: Device <token>`."""

    permission_classes = [IsDevice]
    throttle_scope = "auth"

    @extend_schema(request=PosLoginSerializer, responses=PosSignedInSerializer)
    def post(self, request):
        s = PosLoginSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        employee, tokens = services.pos_login(
            request.user.device, s.validated_data["employee_id"], s.validated_data["pin"], request
        )
        return Response(PosSignedInSerializer({"employee": employee, "tokens": tokens}).data)


class PosEmployeesView(generics.ListAPIView):
    """Employees who may sign in on this till."""

    permission_classes = [IsDevice]
    serializer_class = PosEmployeeSerializer
    queryset = Membership.objects.none()
    pagination_class = None
    filter_backends = []

    def get_queryset(self):
        if getattr(self, "swagger_fake_view", False):
            return self.queryset
        device = self.request.user.device
        members = Membership.objects.filter(business=device.business, status="active").exclude(pin_hash="")
        return [m for m in members if m.can_use_device(device)]


class EmployeeSerializer(TenantSerializer):
    pin = serializers.RegexField(r"^\d{4,8}$", write_only=True, required=False)
    permissions = serializers.ListField(
        child=serializers.ChoiceField(choices=ALL_PERMISSIONS), required=False
    )
    locations = tenant_pk(Location, many=True, required=False)
    shops = tenant_pk(Shop, many=True, required=False)
    devices = tenant_pk(Device, many=True, required=False, shop_path="shop")
    has_pin = serializers.SerializerMethodField()

    class Meta:
        model = Membership
        fields = [
            "id", "name", "email", "phone", "role", "permissions", "scope", "locations", "shops", "devices",
            "pin", "has_pin", "status", "user", "credentials_updated_at", "last_active_at", "created_at",
        ]  # fmt: skip
        read_only_fields = ["user", "credentials_updated_at", "last_active_at"]

    def get_has_pin(self, obj) -> bool:
        return bool(obj.pin_hash)

    def create(self, data):
        return services.save_employee(self.context["request"].access, **data)

    def update(self, instance, data):
        return services.save_employee(self.context["request"].access, instance, **data)


class EmployeeViewSet(TenantViewSet):
    queryset = Membership.objects.prefetch_related("locations", "shops", "devices")
    serializer_class = EmployeeSerializer
    required_permissions = {"*": "cloud.manage_employees"}
    http_method_names = ["get", "post", "patch", "head", "options"]
    filterset_fields = ["role", "status", "scope"]
    search_fields = ["name", "email", "phone"]

    def get_queryset(self):
        qs = super().get_queryset()
        if getattr(self, "swagger_fake_view", False):
            return qs
        return qs.filter(pk__in=services.visible_employees(self.access).values("pk"))

    def perform_create(self, serializer):
        serializer.save()  # audited by the service

    def perform_update(self, serializer):
        if self.access.membership and serializer.instance.pk == self.access.membership.pk:
            if {"role", "permissions", "scope", "status", "shops", "locations", "devices"} & set(
                serializer.validated_data
            ):
                raise PermissionDenied("You cannot change your own access.")
        serializer.save()

    @extend_schema(request=None, responses={202: None})
    @action(detail=True, methods=["post"])
    def invite(self, request, pk=None):
        services.invite(self.access, self.get_object())
        return Response(status=202)

    @extend_schema(responses={200: dict})
    @action(detail=False)
    def roles(self, request):
        """Default permissions per role."""
        return Response(ROLE_PERMISSIONS)
