import type { CartLine, Discount, PaymentMethod, Payment } from './types'
import { round2 } from './utils'

/** Unit price including selected modifiers */
export function unitWithModifiers(l: Pick<CartLine, 'unitPrice' | 'modifiers'>) {
  return l.unitPrice + (l.modifiers ?? []).reduce((s, m) => s + m.price, 0)
}

export function applyDiscount(amount: number, d?: Discount) {
  if (!d || !d.value) return 0
  const v = d.type === 'percent' ? (amount * Math.min(d.value, 100)) / 100 : Math.min(d.value, Math.abs(amount))
  return round2(v)
}

export function lineGross(l: CartLine) {
  return round2(unitWithModifiers(l) * l.qty)
}

export function lineDiscount(l: CartLine) {
  return l.qty > 0 ? applyDiscount(lineGross(l), l.discount) : 0
}

export function lineNet(l: CartLine) {
  return round2(lineGross(l) - lineDiscount(l))
}

export interface CartTotals {
  subtotal: number
  lineDiscounts: number
  cartDiscount: number
  discountTotal: number
  total: number
  tax: number
  itemCount: number
}

/**
 * Totals for a cart. Prices are tax-inclusive by default (Zimbabwe retail practice);
 * tax is extracted from the total. Negative quantities represent returned items in exchanges.
 */
export function cartTotals(lines: CartLine[], cartDiscount: Discount | undefined, taxRate: number, pricesIncludeTax = true): CartTotals {
  const subtotal = round2(lines.reduce((s, l) => s + lineGross(l), 0))
  const lineDiscounts = round2(lines.reduce((s, l) => s + lineDiscount(l), 0))
  const afterLines = round2(subtotal - lineDiscounts)
  const cd = afterLines > 0 ? applyDiscount(afterLines, cartDiscount) : 0
  const net = round2(afterLines - cd)
  const tax = pricesIncludeTax ? round2(net - net / (1 + taxRate)) : round2(net * taxRate)
  const total = pricesIncludeTax ? net : round2(net + tax)
  return {
    subtotal,
    lineDiscounts,
    cartDiscount: cd,
    discountTotal: round2(lineDiscounts + cd),
    total,
    tax,
    itemCount: lines.reduce((s, l) => s + (l.unit === 'kg' || l.unit === 'litre' ? 1 : Math.abs(l.qty)), 0),
  }
}

export const CASH_METHODS: PaymentMethod[] = ['cash_usd', 'cash_zig']

export function isCash(m: PaymentMethod) {
  return CASH_METHODS.includes(m)
}

/** USD change due for a set of payments against a total */
export function changeDue(total: number, payments: Payment[]) {
  const paid = payments.reduce((s, p) => s + p.amount, 0)
  return round2(Math.max(0, paid - total))
}

/** Common USD note quick-tender amounts above a total */
export function quickTenders(total: number): number[] {
  const notes = [1, 2, 5, 10, 20, 50, 100]
  const out = new Set<number>([round2(total)])
  for (const n of notes) {
    const v = Math.ceil(total / n) * n
    if (v >= total) out.add(v)
  }
  return [...out].sort((a, b) => a - b).slice(0, 5)
}
