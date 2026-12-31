from decimal import ROUND_HALF_UP, Decimal

CENT = Decimal("0.01")
MILLI = Decimal("0.001")
COST = Decimal("0.0001")
ZERO = Decimal("0")


def money(value):
    return Decimal(value).quantize(CENT, rounding=ROUND_HALF_UP)


def qty(value):
    return Decimal(value).quantize(MILLI, rounding=ROUND_HALF_UP)


def unit_cost(value):
    return Decimal(value).quantize(COST, rounding=ROUND_HALF_UP)


def allocate(total, weights):
    """Split `total` across `weights` in whole cents; the parts always sum exactly to `total`."""
    total = money(total)
    weight_sum = sum(weights, ZERO)
    if not weights:
        return []
    if not weight_sum:
        return [total] + [ZERO] * (len(weights) - 1)
    parts, used, seen = [], ZERO, ZERO
    for w in weights:
        seen += w
        cumulative = money(total * seen / weight_sum)
        parts.append(cumulative - used)
        used = cumulative
    return parts
