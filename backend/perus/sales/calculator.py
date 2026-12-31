"""Pure sale arithmetic. Mirrors `cartTotals` in the frontend's lib/pos.ts, to the cent."""

from collections import defaultdict
from dataclasses import dataclass
from decimal import Decimal

from perus.core.money import ZERO, allocate, money


@dataclass
class PricedLine:
    qty: Decimal
    unit_price: Decimal
    tax_rate: Decimal
    discount: dict | None = None  # {"type": "percent" | "amount", "value": Decimal}
    promotion_discount: Decimal = ZERO
    # Results
    gross: Decimal = ZERO
    line_discount: Decimal = ZERO
    cart_discount: Decimal = ZERO
    net: Decimal = ZERO
    tax: Decimal = ZERO
    total: Decimal = ZERO


@dataclass
class Totals:
    subtotal: Decimal
    discount_total: Decimal
    manual_discount: Decimal
    tax_total: Decimal
    total: Decimal


def discount_amount(base, discount):
    if not discount or not discount["value"] or base <= 0:
        return ZERO
    value = Decimal(discount["value"])
    if discount["type"] == "percent":
        return money(base * min(value, Decimal(100)) / 100)
    return money(min(value, base))


def calculate(lines, cart_discount=None, prices_include_tax=True):
    """Fill in each line's results and return the totals.

    Tax is worked out once per tax rate on the discounted sum, then shared over the lines, so
    neither rounding nor the number of lines changes the tax due.
    """
    for ln in lines:
        ln.gross = money(ln.unit_price * ln.qty)
        ln.line_discount = discount_amount(ln.gross - ln.promotion_discount, ln.discount)
        ln.net = ln.gross - ln.promotion_discount - ln.line_discount
    off_cart = discount_amount(sum((ln.net for ln in lines), ZERO), cart_discount)
    for ln, share in zip(lines, allocate(off_cart, [ln.net for ln in lines]), strict=True):
        ln.cart_discount = share
        ln.net -= share
    groups = defaultdict(list)
    for ln in lines:
        groups[ln.tax_rate].append(ln)
    for rate, group in groups.items():
        base = sum((ln.net for ln in group), ZERO)
        tax = money(base - base / (1 + rate)) if prices_include_tax else money(base * rate)
        for ln, share in zip(group, allocate(tax, [ln.net for ln in group]), strict=True):
            ln.tax = share
            ln.total = ln.net if prices_include_tax else ln.net + share
    manual = sum((ln.line_discount + ln.cart_discount for ln in lines), ZERO)
    return Totals(
        subtotal=sum((ln.gross for ln in lines), ZERO),
        discount_total=manual + sum((ln.promotion_discount for ln in lines), ZERO),
        manual_discount=manual,
        tax_total=sum((ln.tax for ln in lines), ZERO),
        total=sum((ln.total for ln in lines), ZERO),
    )


def portion(value, already, taking, whole):
    """The part of `value` for `taking` units after `already`. Successive parts sum exactly."""
    return money(value * (already + taking) / whole) - money(value * already / whole)
