import { priceCart } from './cart'
import type { PricingContext } from './cart'
import type { CartLine, Discount, PaymentMethod } from './types'
import { round2 } from './utils'

export interface LineTotals {
  /** Price of one, without modifiers, after quantity breaks and price lists */
  unit: number
  gross: number
  discount: number
  net: number
  promotion?: string
}

export interface CartTotals {
  subtotal: number
  lineDiscounts: number
  cartDiscount: number
  discountTotal: number
  total: number
  tax: number
  itemCount: number
  line: (id: string) => LineTotals
}

const NOTHING: LineTotals = { unit: 0, gross: 0, discount: 0, net: 0 }

/** What the screens show for a cart. The till's agent prices it with the same function. */
export function totalsOf(ctx: PricingContext, lines: CartLine[], cartDiscount?: Discount, priceList?: string | null): CartTotals {
  const p = priceCart(ctx, lines, cartDiscount ?? null, priceList ?? null)
  const byId = new Map<string, LineTotals>()
  let lineDiscounts = 0
  let cart = 0
  p.lines.forEach((l, i) => {
    const off = (l.promotion ?? 0) + l.lineDiscount
    lineDiscounts += off
    cart += l.cartDiscount
    byId.set(lines[i]!.id, { unit: l.base / 100, gross: l.gross / 100, discount: off / 100, net: (l.gross - off) / 100, promotion: l.promo?.name })
  })
  return {
    subtotal: p.subtotal / 100,
    lineDiscounts: lineDiscounts / 100,
    cartDiscount: cart / 100,
    discountTotal: p.discount / 100,
    total: p.total / 100,
    tax: p.tax / 100,
    itemCount: lines.reduce((s, l) => s + (l.unit === 'kg' || l.unit === 'litre' ? 1 : Math.abs(l.qty)), 0),
    line: (id) => byId.get(id) ?? NOTHING,
  }
}

const CASH_METHODS: PaymentMethod[] = ['cash_usd', 'cash_zig']

export function isCash(m: PaymentMethod) {
  return CASH_METHODS.includes(m)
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
