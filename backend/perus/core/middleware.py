import logging
import re
import uuid

from django.http import JsonResponse


class AddRequestId(logging.Filter):
    """Puts the number a person sees next to an error into the log line about it."""

    def filter(self, record):
        record.request_id = getattr(getattr(record, "request", None), "request_id", "-")
        return True


def server_error(request):
    """What a crash looks like from outside. Django has already logged the cause."""
    return JsonResponse(
        {"error": {"code": "server_error", "message": "Something went wrong at Perus. Please try again.",
                   "details": {}, "request_id": getattr(request, "request_id", None)}},
        status=500,
    )  # fmt: skip


class RequestIdMiddleware:
    """Attach a request id to every response so errors can be traced in support."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        supplied = request.headers.get("X-Request-ID", "")
        request.request_id = supplied if re.fullmatch(r"[\w\-]{8,64}", supplied) else uuid.uuid4().hex
        response = self.get_response(request)
        response["X-Request-ID"] = request.request_id
        return response
