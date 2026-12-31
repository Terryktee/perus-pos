import secrets
from datetime import timedelta

from django.conf import settings
from django.contrib.auth.hashers import check_password, make_password
from django.contrib.auth.password_validation import validate_password
from django.core.mail import send_mail
from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework.exceptions import AuthenticationFailed, PermissionDenied

from perus.audit.services import record
from perus.core.access import Access
from perus.core.crypto import hash_token, new_token
from perus.core.errors import DomainError, invalid
from perus.subscriptions.services import require_room

from .models import AuthSession, Membership, OneTimeToken, RetiredRefreshToken, User
from .permissions import ALL_PERMISSIONS, ROLE_PERMISSIONS

PIN_ATTEMPTS = 5
PIN_LOCK = timedelta(minutes=15)
CODE_ATTEMPTS = 5


def _mail(to, subject, body):
    transaction.on_commit(lambda: send_mail(subject, body, settings.DEFAULT_FROM_EMAIL, [to]))


# ---------------------------------------------------------------- sessions


def open_session(*, user=None, membership=None, device=None, request=None):
    now = timezone.now()
    access = new_token("pa")
    refresh = None if device else new_token("pr")
    session = AuthSession.objects.create(
        user=user,
        membership=membership,
        device=device,
        access_hash=hash_token(access),
        access_expires_at=now + (settings.POS_SESSION_TTL if device else settings.ACCESS_TOKEN_TTL),
        refresh_hash=hash_token(refresh) if refresh else None,
        refresh_expires_at=now + settings.REFRESH_TOKEN_TTL if refresh else None,
        user_agent=request.headers.get("User-Agent", "")[:200] if request else "",
        ip_address=request.META.get("REMOTE_ADDR") or None if request else None,
        last_used_at=now,
    )
    return session, {
        "access_token": access,
        "refresh_token": refresh,
        "expires_at": session.access_expires_at,
        "session_id": session.id,
    }


def revoke_sessions(sessions, reason):
    return sessions.filter(revoked_at=None).update(revoked_at=timezone.now(), revoked_reason=reason)


def login(email, password, request=None):
    user = User.objects.filter(email=email.strip().lower()).first()
    if user is None:
        make_password(password)  # equalise timing so unknown emails cannot be told apart
    if user is None or not user.check_password(password) or not user.is_active:
        raise AuthenticationFailed("Incorrect email or password.", "invalid_credentials")
    return user, open_session(user=user, request=request)[1]


def rotate(refresh_token):
    """Exchange a refresh token for a new pair. Replaying an old token kills the session."""
    digest, now = hash_token(refresh_token), timezone.now()
    with transaction.atomic():
        session = (
            AuthSession.objects.select_for_update().filter(refresh_hash=digest, revoked_at=None).first()
        )
        if session and session.refresh_expires_at > now and session.user.is_active:
            access, refresh = new_token("pa"), new_token("pr")
            RetiredRefreshToken.objects.create(session=session, token_hash=digest)
            session.access_hash = hash_token(access)
            session.refresh_hash = hash_token(refresh)
            session.access_expires_at = now + settings.ACCESS_TOKEN_TTL
            session.refresh_expires_at = now + settings.REFRESH_TOKEN_TTL
            session.save()
            return {
                "access_token": access,
                "refresh_token": refresh,
                "expires_at": session.access_expires_at,
                "session_id": session.id,
            }
        retired = RetiredRefreshToken.objects.filter(token_hash=digest).first()
        if retired:
            revoke_sessions(AuthSession.objects.filter(pk=retired.session_id), "refresh_reuse")
    # Raised outside the block so that the revocation above is committed.
    raise AuthenticationFailed("The session has expired or was revoked.", "session_expired")


# ---------------------------------------------------------------- one-time tokens


def _issue(purpose, ttl, *, user=None, membership=None, code=False):
    OneTimeToken.objects.filter(purpose=purpose, user=user, membership=membership, used_at=None).update(
        used_at=timezone.now()
    )
    raw = f"{secrets.randbelow(10**6):06d}" if code else new_token("pt")
    OneTimeToken.objects.create(
        purpose=purpose,
        user=user,
        membership=membership,
        token_hash=hash_token(raw),
        expires_at=timezone.now() + ttl,
    )
    return raw


def _consume(purpose, raw):
    token = (
        OneTimeToken.objects.select_for_update()
        .filter(purpose=purpose, token_hash=hash_token(raw), used_at=None, expires_at__gt=timezone.now())
        .first()
    )
    if not token:
        raise invalid("invalid_token", "This link is not valid or has expired.")
    token.used_at = timezone.now()
    token.save(update_fields=["used_at", "updated_at"])
    return token


def _check_new_password(password, user):
    validate_password(password, user)


@transaction.atomic
def sign_up(*, name, email, password, phone="", request=None):
    email = email.strip().lower()
    if User.objects.filter(email=email).exists():
        raise DomainError("email_taken", "An account with this email already exists.")
    _check_new_password(password, User(email=email, name=name))
    user = User.objects.create_user(email, password, name=name, phone=phone)
    send_verification(user)
    return user, open_session(user=user, request=request)[1]


def send_verification(user):
    code = _issue(OneTimeToken.Purpose.VERIFY_EMAIL, timedelta(minutes=30), user=user, code=True)
    _mail(user.email, "Your Perus verification code", f"Your code is {code}. It expires in 30 minutes.")


def verify_email(user, code):
    """Six-digit codes are guessable, so each is tied to one account and a few attempts."""
    with transaction.atomic():
        token = (
            OneTimeToken.objects.select_for_update()
            .filter(
                purpose=OneTimeToken.Purpose.VERIFY_EMAIL,
                user=user,
                used_at=None,
                expires_at__gt=timezone.now(),
                attempts__lt=CODE_ATTEMPTS,
            )
            .first()
        )
        if token:
            token.attempts += 1
            matched = secrets.compare_digest(token.token_hash, hash_token(code))
            if matched:
                token.used_at = user.email_verified_at = timezone.now()
                user.save(update_fields=["email_verified_at", "updated_at"])
            token.save()
            if matched:
                return user
    raise invalid("invalid_code", "The code is not correct or has expired.")


@transaction.atomic
def request_password_reset(email):
    user = User.objects.filter(email=email.strip().lower(), is_active=True).first()
    if user:  # callers always see the same answer
        raw = _issue(OneTimeToken.Purpose.RESET_PASSWORD, timedelta(hours=1), user=user)
        _mail(
            user.email,
            "Reset your Perus password",
            f"Reset your password within one hour:\n{settings.FRONTEND_URL}/forgot-password?token={raw}\n\n"
            "If you did not ask for this, ignore this email.",
        )


@transaction.atomic
def reset_password(raw, password):
    user = _consume(OneTimeToken.Purpose.RESET_PASSWORD, raw).user
    _check_new_password(password, user)
    user.set_password(password)
    user.save()
    revoke_sessions(user.sessions.all(), "password_reset")
    return user


@transaction.atomic
def change_password(user, current, password, keep_session):
    if not user.check_password(current):
        raise invalid("incorrect_password", "The current password is not correct.")
    _check_new_password(password, user)
    user.set_password(password)
    user.save()
    revoke_sessions(user.sessions.exclude(pk=keep_session.pk), "password_changed")


# ---------------------------------------------------------------- employees


def _check_grant(access: Access, *, role, permissions, target=None):
    """Nobody may hand out authority they do not have, or edit someone who outranks them."""
    unknown = set(permissions) - set(ALL_PERMISSIONS)
    if unknown:
        raise invalid("unknown_permission", "Unknown permission.", {"permissions": sorted(unknown)})
    acting_owner = access.membership and access.membership.role == Membership.Role.OWNER
    if acting_owner:
        return
    if role == Membership.Role.OWNER or (target and target.role == Membership.Role.OWNER):
        raise PermissionDenied("Only an owner can manage owners.")
    beyond = set(permissions) - access.permissions
    if target:
        beyond |= set(target.permissions) - access.permissions
    if beyond:
        raise PermissionDenied(f"You cannot manage permissions you do not hold: {', '.join(sorted(beyond))}.")


def _check_scope(access, scope, locations, shops, devices):
    if access.shop_ids is None:
        return
    from perus.businesses.models import Shop

    if scope == Membership.Scope.BUSINESS:
        raise PermissionDenied("You cannot grant business-wide access.")
    shop_ids = {s.pk for s in shops} | {d.shop_id for d in devices}
    shop_ids |= set(Shop.objects.filter(location__in=locations).values_list("pk", flat=True))
    if shop_ids - access.shop_ids:
        raise PermissionDenied("You cannot grant access to shops outside your own scope.")


def _owners_remaining(membership):
    return (
        Membership.objects.select_for_update()
        .filter(business=membership.business, role="owner", status="active")
        .exclude(pk=membership.pk)
        .exists()
    )


def visible_employees(access):
    qs = Membership.objects.filter(business=access.business)
    if access.shop_ids is None:
        return qs
    return qs.exclude(scope="business").filter(
        Q(scope="shop", shops__in=access.shop_ids)
        | Q(scope="device", devices__shop__in=access.shop_ids)
        | Q(scope="location", locations__shops__in=access.shop_ids)
    ).distinct()


@transaction.atomic
def save_employee(access, membership=None, *, pin=None, locations=None, shops=None, devices=None, **data):
    access.require("cloud.manage_employees")
    creating = membership is None
    role = data.get("role") or membership.role
    if "permissions" not in data and (creating or role != membership.role):
        data["permissions"] = list(ROLE_PERMISSIONS[role])
    permissions = data.get("permissions", None if creating else membership.permissions)
    _check_grant(access, role=role, permissions=permissions, target=membership)
    scope = data.get("scope") or (Membership.Scope.SHOP if creating else membership.scope)
    current = (
        ([], [], [])
        if creating
        else (membership.locations.all(), membership.shops.all(), membership.devices.all())
    )
    links = [list(c if given is None else given) for given, c in zip((locations, shops, devices), current, strict=True)]
    _check_scope(access, scope, *links)
    if not creating and membership.role == "owner" and membership.status == "active":
        losing = role != "owner" or data.get("status", "active") != "active"
        if losing and not _owners_remaining(membership):
            raise DomainError("last_owner", "A business must keep at least one active owner.")
    if creating:
        require_room(access.business, "users")
        membership = Membership(business=access.business)
    for key, value in data.items():
        setattr(membership, key, value)
    if pin:
        membership.pin_hash = make_password(pin)
        membership.pin_failures, membership.pin_locked_until = 0, None
    membership.credentials_updated_at = timezone.now()
    membership.save()
    membership.locations.set(links[0])
    membership.shops.set(links[1])
    membership.devices.set(links[2])
    if membership.status == Membership.Status.SUSPENDED:
        revoke_sessions(membership.sessions.all(), "suspended")
    record(
        access,
        "employee.created" if creating else "employee.updated",
        membership,
        {"role": role, "scope": scope, "permissions": membership.permissions, "status": membership.status},
    )
    return membership


@transaction.atomic
def invite(access, membership):
    access.require("cloud.manage_employees")
    if membership.user_id:
        raise DomainError("already_joined", "This employee already has an account.")
    if not membership.email:
        raise invalid("email_required", "Add an email address before inviting this employee.")
    raw = _issue(OneTimeToken.Purpose.INVITATION, timedelta(days=7), membership=membership)
    _mail(
        membership.email,
        f"Join {access.business.name} on Perus",
        f"{access.actor_label} invited you to join {access.business.name}.\n"
        f"{settings.FRONTEND_URL}/signup?invitation={raw}\n\nThe link expires in 7 days.",
    )
    record(access, "employee.invited", membership)


@transaction.atomic
def accept_invitation(raw, password, name="", request=None):
    membership = _consume(OneTimeToken.Purpose.INVITATION, raw).membership
    if membership.user_id or membership.status == Membership.Status.SUSPENDED:
        raise invalid("invalid_token", "This link is not valid or has expired.")
    email = membership.email.strip().lower()
    user = User.objects.filter(email=email).first()
    if user:
        # Holding the link proves the mailbox, but joining an existing account needs its password.
        if not user.check_password(password) or not user.is_active:
            raise AuthenticationFailed("Sign in with your existing password to accept.", "invalid_credentials")
        if user.memberships.filter(business=membership.business).exists():
            raise DomainError("already_joined", "This account already belongs to the business.")
    else:
        name = name or membership.name
        _check_new_password(password, User(email=email, name=name))
        user = User.objects.create_user(email, password, name=name)
    user.email_verified_at = user.email_verified_at or timezone.now()
    user.save()
    membership.user = user
    membership.status = Membership.Status.ACTIVE
    membership.save()
    record(Access(business=membership.business, membership=membership), "employee.joined", membership)
    return user, open_session(user=user, request=request)[1]


def check_pin(device, membership_id, pin):
    """Verify an employee PIN on a device, with lockout. The failure is committed before raising."""
    error = AuthenticationFailed("Incorrect employee or PIN.", "invalid_credentials")
    now = timezone.now()
    with transaction.atomic():
        m = (
            Membership.objects.select_for_update()
            .filter(business=device.business, pk=membership_id, status="active")
            .first()
        )
        if m is None or not m.pin_hash or not m.can_use_device(device):
            raise error
        if m.pin_locked_until and m.pin_locked_until > now:
            raise AuthenticationFailed("Too many attempts. Try again later.", "pin_locked")
        if check_password(pin, m.pin_hash):
            m.pin_failures, m.pin_locked_until, m.last_active_at = 0, None, now
            m.save()
            return m
        m.pin_failures += 1
        if m.pin_failures >= PIN_ATTEMPTS:
            m.pin_failures, m.pin_locked_until = 0, now + PIN_LOCK
        m.save()
    raise error


def pos_login(device, membership_id, pin, request=None):
    membership = check_pin(device, membership_id, pin)
    tokens = open_session(user=membership.user, membership=membership, device=device, request=request)[1]
    record(Access(business=device.business, membership=membership, device=device), "pos.login", membership)
    return membership, tokens
