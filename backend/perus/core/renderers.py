from decimal import Decimal

from rest_framework.renderers import JSONRenderer
from rest_framework.utils.encoders import JSONEncoder


class DecimalStringEncoder(JSONEncoder):
    """Money leaves as a string everywhere: JavaScript would turn a number into a binary float."""

    def default(self, obj):
        return str(obj) if isinstance(obj, Decimal) else super().default(obj)


class ApiRenderer(JSONRenderer):
    encoder_class = DecimalStringEncoder
