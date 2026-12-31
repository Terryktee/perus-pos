from decimal import Decimal as D

from django.test import SimpleTestCase

from perus.core.money import allocate, money
from perus.sales.calculator import PricedLine, calculate, portion


def line(q, price, rate="0.15", discount=None, promo="0"):
    d = {"type": discount[0], "value": D(discount[1])} if discount else None
    return PricedLine(D(q), D(price), D(rate), d, D(promo))


class CalculatorTests(SimpleTestCase):
    def assert_consistent(self, lines, t):
        self.assertEqual(sum(ln.total for ln in lines), t.total)
        self.assertEqual(sum(ln.tax for ln in lines), t.tax_total)

    def test_rounding_is_half_up(self):
        self.assertEqual([money(D(x)) for x in ("0.005", "2.675", "-0.005")], [D("0.01"), D("2.68"), D("-0.01")])

    def test_tax_inclusive(self):
        lines = [line(2, "4.50"), line("1.235", "1.60")]
        t = calculate(lines)
        self.assertEqual((t.subtotal, t.total, t.tax_total), (D("10.98"), D("10.98"), D("1.43")))
        self.assert_consistent(lines, t)

    def test_tax_exclusive(self):
        lines = [line(3, "9.99")]
        t = calculate(lines, prices_include_tax=False)
        self.assertEqual((t.tax_total, t.total), (D("4.50"), D("34.47")))

    def test_line_then_cart_discount(self):
        lines = [line(1, "100", discount=("percent", "10")), line(1, "50")]
        t = calculate(lines, {"type": "percent", "value": D(10)})
        self.assertEqual((t.discount_total, t.total), (D("24.00"), D("126.00")))
        self.assertEqual([ln.cart_discount for ln in lines], [D("9.00"), D("5.00")])

    def test_discount_never_exceeds_the_price(self):
        t = calculate([line(1, "5", discount=("amount", "9"))], {"type": "amount", "value": D(9)})
        self.assertEqual((t.total, t.tax_total), (0, 0))

    def test_many_small_lines_do_not_drift(self):
        """Seven items at 0.33: per-line rounding would put the tax out by three cents."""
        lines = [line(1, "0.33") for _ in range(7)]
        t = calculate(lines)
        self.assertEqual(t.tax_total, money(D("2.31") - D("2.31") / D("1.15")))
        self.assert_consistent(lines, t)

    def test_mixed_rates(self):
        lines = [line(1, "11.50"), line(1, "10", rate="0")]
        t = calculate(lines, {"type": "amount", "value": D("2.15")})
        self.assert_consistent(lines, t)
        self.assertEqual((lines[1].tax, t.total), (0, D("19.35")))

    def test_allocation_is_exact(self):
        for total, weights in (("10.00", [1, 1, 1]), ("0.01", [5, 5]), ("7.77", [0, 3, 0, 9])):
            parts = allocate(D(total), [D(w) for w in weights])
            self.assertEqual(sum(parts), D(total))
        self.assertEqual(allocate(D("1"), [D(0), D(0)]), [D("1"), D(0)])

    def test_successive_portions_sum_to_the_whole(self):
        parts = [portion(D("10.00"), D(i), D(1), D(3)) for i in range(3)]
        self.assertEqual((sum(parts), parts), (D("10.00"), [D("3.33"), D("3.34"), D("3.33")]))
