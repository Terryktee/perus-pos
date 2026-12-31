from django.contrib.auth.models import AbstractBaseUser, BaseUserManager
from django.db import models
from django.db.models import Q

from perus.core.models import BaseModel, TenantModel


class UserManager(BaseUserManager):
    def create_user(self, email, password=None, **extra):
        user = self.model(email=email.strip().lower(), **extra)
        user.set_password(password)
        user.save(using=self._db)
        return user


class User(BaseModel, AbstractBaseUser):
    """A person who can sign in. What they may do lives on Membership, per business."""

    email = models.EmailField(unique=True)
    name = models.CharField(max_length=120)
    phone = models.CharField(max_length=32, blank=True)
    email_verified_at = models.DateTimeField(null=True, blank=True)
    is_active = models.BooleanField(default=True)
    is_platform_staff = models.BooleanField(default=False)  # curates the global catalogue

    objects = UserManager()
    USERNAME_FIELD = "email"
    REQUIRED_FIELDS = ["name"]


class Membership(TenantModel):
    """An employee of one business. Till-only staff may have a PIN and no user account."""

    class Role(models.TextChoices):
        OWNER = "owner"
        MANAGER = "manager"
        SUPERVISOR = "supervisor"
        CASHIER = "cashier"
        WAITER = "waiter"
        KITCHEN = "kitchen"
        STOCK_CLERK = "stock_clerk"

    class Scope(models.TextChoices):
        BUSINESS = "business"
        LOCATION = "location"
        SHOP = "shop"
        DEVICE = "device"

    class Status(models.TextChoices):
        ACTIVE = "active"
        INVITED = "invited"
        SUSPENDED = "suspended"

    user = models.ForeignKey(
        User, null=True, blank=True, on_delete=models.PROTECT, related_name="memberships"
    )
    name = models.CharField(max_length=120)
    email = models.EmailField(blank=True)
    phone = models.CharField(max_length=32, blank=True)
    role = models.CharField(max_length=20, choices=Role.choices)
    permissions = models.JSONField(default=list)
    scope = models.CharField(max_length=10, choices=Scope.choices, default=Scope.SHOP)
    locations = models.ManyToManyField("businesses.Location", blank=True, related_name="+")
    shops = models.ManyToManyField("businesses.Shop", blank=True, related_name="+")
    devices = models.ManyToManyField("devices.Device", blank=True, related_name="+")
    pin_hash = models.CharField(max_length=128, blank=True)
    pin_failures = models.PositiveSmallIntegerField(default=0)
    pin_locked_until = models.DateTimeField(null=True, blank=True)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.ACTIVE)
    credentials_updated_at = models.DateTimeField(auto_now_add=True)
    last_active_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["name"]
        constraints = [
            models.UniqueConstraint(
                fields=["business", "user"], condition=Q(user__isnull=False), name="uniq_member_user"
            )
        ]

    def allowed_shop_ids(self):
        """None means the whole business."""
        from perus.businesses.models import Shop

        if self.scope == self.Scope.BUSINESS:
            return None
        shops = Shop.objects.filter(business_id=self.business_id)
        if self.scope == self.Scope.LOCATION:
            shops = shops.filter(location__in=self.locations.all())
        elif self.scope == self.Scope.DEVICE:
            shops = shops.filter(devices__in=self.devices.all())
        else:
            shops = shops.filter(pk__in=self.shops.values("pk"))
        return frozenset(shops.values_list("pk", flat=True))

    def can_use_device(self, device):
        if device.business_id != self.business_id or self.status != self.Status.ACTIVE:
            return False
        if self.scope == self.Scope.DEVICE:
            return self.devices.filter(pk=device.pk).exists()
        allowed = self.allowed_shop_ids()
        return allowed is None or device.shop_id in allowed


class AuthSession(BaseModel):
    """A signed-in browser or till. Only token hashes are stored, so revocation is immediate."""

    user = models.ForeignKey(User, null=True, on_delete=models.CASCADE, related_name="sessions")
    # Set for POS sessions, which are pinned to one employee and one device.
    membership = models.ForeignKey(Membership, null=True, on_delete=models.CASCADE, related_name="sessions")
    device = models.ForeignKey(
        "devices.Device", null=True, on_delete=models.CASCADE, related_name="sessions"
    )
    access_hash = models.CharField(max_length=64, unique=True)
    access_expires_at = models.DateTimeField()
    refresh_hash = models.CharField(max_length=64, unique=True, null=True)
    refresh_expires_at = models.DateTimeField(null=True)
    user_agent = models.CharField(max_length=200, blank=True)
    ip_address = models.GenericIPAddressField(null=True, blank=True)
    last_used_at = models.DateTimeField(null=True)
    revoked_at = models.DateTimeField(null=True)
    revoked_reason = models.CharField(max_length=40, blank=True)

    class Meta:
        ordering = ["-created_at"]


class RetiredRefreshToken(models.Model):
    """Rotated refresh tokens. Seeing one again means it leaked, so its session is revoked."""

    session = models.ForeignKey(AuthSession, on_delete=models.CASCADE, related_name="retired_tokens")
    token_hash = models.CharField(max_length=64, unique=True)
    retired_at = models.DateTimeField(auto_now_add=True)


class OneTimeToken(BaseModel):
    class Purpose(models.TextChoices):
        VERIFY_EMAIL = "verify_email"
        RESET_PASSWORD = "reset_password"
        INVITATION = "invitation"

    purpose = models.CharField(max_length=20, choices=Purpose.choices)
    user = models.ForeignKey(User, null=True, on_delete=models.CASCADE, related_name="+")
    membership = models.ForeignKey(Membership, null=True, on_delete=models.CASCADE, related_name="+")
    token_hash = models.CharField(max_length=64, db_index=True)
    attempts = models.PositiveSmallIntegerField(default=0)
    expires_at = models.DateTimeField()
    used_at = models.DateTimeField(null=True)
