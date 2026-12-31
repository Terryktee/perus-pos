"""Building blocks for Perus's own staff. These views see every tenant, so they are kept apart."""

from rest_framework import permissions, viewsets


class IsPlatformStaff(permissions.BasePermission):
    """A signed-in Perus staff account. Never a till, a tenant role or an API key."""

    def has_permission(self, request, view):
        who = request.user
        return bool(
            who and who.is_authenticated and who.user and not who.device and not who.api_key
            and who.user.is_platform_staff
        )  # fmt: skip


class PlatformViewSet(viewsets.ModelViewSet):
    permission_classes = [IsPlatformStaff]
    http_method_names = ["get", "post", "patch", "head", "options"]


class PlatformReadViewSet(viewsets.ReadOnlyModelViewSet):
    permission_classes = [IsPlatformStaff]
