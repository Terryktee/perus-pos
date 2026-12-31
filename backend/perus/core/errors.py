from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError
from django.db.models import ProtectedError
from rest_framework import exceptions, status
from rest_framework.views import exception_handler as drf_handler
from rest_framework.views import set_rollback


class DomainError(exceptions.APIException):
    """A business rule was broken. `code` is stable and safe for clients to branch on."""

    status_code = status.HTTP_409_CONFLICT
    default_code = "conflict"

    def __init__(self, code, message, details=None, status_code=None):
        super().__init__(message, code)
        self.code = code
        self.message = message
        self.details = details or {}
        if status_code:
            self.status_code = status_code


class TenantMismatch(Exception):
    """Programming error: an attempt to link rows belonging to different businesses."""


def invalid(code, message, details=None):
    return DomainError(code, message, details, status.HTTP_422_UNPROCESSABLE_ENTITY)


def exception_handler(exc, context):
    if isinstance(exc, DjangoValidationError):
        detail = exc.message_dict if hasattr(exc, "error_dict") else {"non_field_errors": exc.messages}
        exc = exceptions.ValidationError(detail)
    elif isinstance(exc, ProtectedError):
        exc = DomainError("in_use", "This record is referenced by other records and cannot be deleted.")
    elif isinstance(exc, IntegrityError):
        exc = DomainError("integrity_conflict", "The change conflicts with an existing record.")
    response = drf_handler(exc, context)
    if response is None:
        return None
    set_rollback()
    if isinstance(exc, exceptions.AuthenticationFailed):
        response.status_code = 401  # DRF answers 403 on views without authenticators, such as login
        response["WWW-Authenticate"] = "Bearer"
    if isinstance(exc, DomainError):
        code, message, details = exc.code, exc.message, exc.details
    elif isinstance(exc, exceptions.ValidationError):
        code, message, details = "validation_error", "The request is not valid.", response.data
    else:
        detail = getattr(exc, "detail", "")
        code = getattr(detail, "code", None) or {404: "not_found", 403: "permission_denied"}.get(
            response.status_code, "error"
        )
        message, details = str(detail) or str(exc), {}
    request = context.get("request")
    response.data = {
        "error": {
            "code": code,
            "message": message,
            "details": details,
            "request_id": getattr(getattr(request, "_request", request), "request_id", None),
        }
    }
    return response
