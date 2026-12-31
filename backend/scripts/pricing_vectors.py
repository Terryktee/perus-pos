"""Write random carts priced by the server's calculator, so the till's TypeScript copy can be held to them.

Run from backend/:  .venv/Scripts/python.exe -m scripts.pricing_vectors
"""

import json
import random
from decimal import Decimal as D
from pathlib import Path

from perus.sales.calculator import PricedLine, calculate, portion


def main():
    rnd, cases = random.Random(20261230), []
    for _ in range(400):
        inclusive = rnd.random() < 0.7
        rows = []
        for _ in range(rnd.randint(1, 6)):
            discount = None
            if rnd.random() < 0.4:
                kind = rnd.choice(["percent", "amount"])
                discount = {"type": kind, "value": str(D(rnd.randint(0, 10000 if kind == "percent" else 900)) / 100)}
            price = rnd.randint(1, 200000)
            quantity = rnd.choice([1000, 2000, 3000, rnd.randint(1, 9999)])
            gross = price * quantity // 1000
            rows.append({
                "qty": str(D(quantity) / 1000), "price": str(D(price) / 100), "rate": rnd.choice(["0", "0.15", "0.155", "0.05"]),
                "discount": discount, "promotion": str(D(rnd.randint(0, gross // 4)) / 100 if rnd.random() < 0.2 else D(0)),
            })  # fmt: skip
        cart = rnd.choice([None, None, {"type": "percent", "value": "7.5"}, {"type": "amount", "value": "3.33"}])
        lines = [PricedLine(D(r["qty"]), D(r["price"]), D(r["rate"]), r["discount"], D(r["promotion"])) for r in rows]
        totals = calculate(lines, cart, inclusive)
        cases.append({
            "inclusive": inclusive, "cart": cart, "lines": rows,
            "expected": {
                "subtotal": f"{totals.subtotal:.2f}", "discount": f"{totals.discount_total:.2f}", "tax": f"{totals.tax_total:.2f}",
                "total": f"{totals.total:.2f}",
                "lines": [{"gross": f"{x.gross:.2f}", "net": f"{x.net:.2f}", "tax": f"{x.tax:.2f}", "total": f"{x.total:.2f}"} for x in lines],
            },
        })  # fmt: skip
    parts = []
    for _ in range(100):
        whole = rnd.randint(1, 9)
        already = rnd.randint(0, whole - 1)
        taking = rnd.randint(1, whole - already)
        value = D(rnd.randint(1, 99999)) / 100
        parts.append({"value": str(value), "already": already, "taking": taking, "whole": whole, "expected": f"{portion(value, D(already), D(taking), D(whole)):.2f}"})
    target = Path(__file__).resolve().parents[2] / "packages/shared/fixtures/pricing-vectors.json"
    target.write_text(json.dumps({"carts": cases, "portions": parts}, separators=(",", ":")), encoding="utf-8")
    print(f"{len(cases)} carts, {len(parts)} portions -> {target}")


if __name__ == "__main__":
    main()
