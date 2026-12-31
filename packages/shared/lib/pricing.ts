/**
 * Sale arithmetic in whole cents. The same rules as the server's `perus/sales/calculator.py`, held to it by
 * `packages/shared/fixtures/pricing-vectors.json`. Used by the till's agent and by the screens, so what the
 * cashier sees, what the customer pays and what the server records are one figure.
 *
 * Units: money in cents, quantities in thousandths, tax rates and percentages in hundredths of a percent.
 */

export type DiscountSpec = { type: 'percent' | 'amount'; value: number | string } | null | undefined

export interface PriceLine {
  /** thousandths */
  qty: number
  /** cents, modifiers included */
  unit: number
  /** 1500 = 15% */
  rate: number
  discount?: DiscountSpec
  /** cents */
  promotion?: number
}

export interface PricedLine extends PriceLine {
  gross: number
  lineDiscount: number
  cartDiscount: number
  net: number
  tax: number
  total: number
}

export interface PricedCart {
  lines: PricedLine[]
  subtotal: number
  discount: number
  manualDiscount: number
  tax: number
  total: number
}

/** Exact fraction a/b as an integer, halves rounded away from zero like Python's ROUND_HALF_UP. */
export function divide(a: bigint, b: bigint): number {
  const negative = a < 0n !== b < 0n
  const x = a < 0n ? -a : a
  const y = b < 0n ? -b : b
  const q = (2n * x + y) / (2n * y)
  return Number(negative ? -q : q)
}

const big = (n: number) => BigInt(Math.round(n))

/** Decimal text or number to an integer with `places` decimals. '4.5', 2 -> 450 */
export function scaled(value: string | number | null | undefined, places: number): number {
  if (value === null || value === undefined || value === '') return 0
  const text = typeof value === 'number' ? plain(value) : value.trim()
  const m = /^(-?)(\d*)(?:\.(\d*))?$/.exec(text)
  if (!m || (!m[2] && !m[3])) throw new Error(`Not a number: ${text}`)
  const digits = (m[3] ?? '').padEnd(places + 1, '0')
  const whole = BigInt((m[2] || '0') + digits.slice(0, places)) + (digits[places]! >= '5' ? 1n : 0n)
  return Number(m[1] ? -whole : whole)
}

function plain(n: number): string {
  if (!Number.isFinite(n)) throw new Error('Not a number')
  const text = String(n)
  return text.includes('e') ? n.toFixed(10) : text
}

export const cents = (v: string | number | null | undefined) => scaled(v, 2)
export const milli = (v: string | number | null | undefined) => scaled(v, 3)
/** '0.1500' -> 1500 */
export const rateOf = (v: string | number | null | undefined) => scaled(v, 4)

export function text(value: number, places = 2): string {
  const s = String(Math.abs(value)).padStart(places + 1, '0')
  const out = places ? `${s.slice(0, -places)}.${s.slice(-places)}` : s
  return value < 0 ? `-${out}` : out
}

export const moneyText = (c: number) => text(c, 2)
export const qtyText = (m: number) => text(m, 3)

export function multiply(unitCents: number, qtyMilli: number): number {
  return divide(big(unitCents) * big(qtyMilli), 1000n)
}

export function discountAmount(base: number, d: DiscountSpec): number {
  if (!d || base <= 0) return 0
  const value = cents(d.value)
  if (value <= 0) return 0
  if (d.type === 'percent') return divide(big(base) * big(Math.min(value, 10000)), 10000n)
  return Math.min(value, base)
}

/** Split `total` over `weights` in whole cents. The parts always add up. */
export function allocate(total: number, weights: number[]): number[] {
  const whole = weights.reduce((a, b) => a + big(b), 0n)
  if (!weights.length) return []
  if (whole === 0n) return weights.map((_, i) => (i ? 0 : total))
  let seen = 0n
  let used = 0
  return weights.map((w) => {
    seen += big(w)
    const upTo = divide(big(total) * seen, whole)
    const part = upTo - used
    used = upTo
    return part
  })
}

export function calculate(input: PriceLine[], cart: DiscountSpec, inclusive: boolean): PricedCart {
  const lines: PricedLine[] = input.map((l) => {
    const gross = multiply(l.unit, l.qty)
    const promotion = l.promotion ?? 0
    const lineDiscount = discountAmount(gross - promotion, l.discount)
    return { ...l, promotion, gross, lineDiscount, cartDiscount: 0, net: gross - promotion - lineDiscount, tax: 0, total: 0 }
  })
  const add = (f: (l: PricedLine) => number, of = lines) => of.reduce((a, l) => a + f(l), 0)
  const shares = allocate(discountAmount(add((l) => l.net), cart), lines.map((l) => l.net))
  lines.forEach((l, i) => {
    l.cartDiscount = shares[i]!
    l.net -= shares[i]!
  })
  for (const rate of new Set(lines.map((l) => l.rate))) {
    const group = lines.filter((l) => l.rate === rate)
    const base = add((l) => l.net, group)
    const tax = divide(big(base) * big(rate), inclusive ? 10000n + big(rate) : 10000n)
    const parts = allocate(tax, group.map((l) => l.net))
    group.forEach((l, i) => {
      l.tax = parts[i]!
      l.total = inclusive ? l.net : l.net + parts[i]!
    })
  }
  const manualDiscount = add((l) => l.lineDiscount + l.cartDiscount)
  return {
    lines,
    subtotal: add((l) => l.gross),
    discount: manualDiscount + add((l) => l.promotion ?? 0),
    manualDiscount,
    tax: add((l) => l.tax),
    total: add((l) => l.total),
  }
}

/** The part of `value` for `taking` units after `already` of `whole`. Successive parts add up exactly. */
export function portion(value: number, already: number, taking: number, whole: number): number {
  const at = (n: number) => divide(big(value) * big(n), big(whole))
  return at(already + taking) - at(already)
}

/* ---------------- Price rules and promotions ---------------- */

export interface PriceRule {
  id: string
  variant: string
  price_list: string | null
  shop: string | null
  min_qty: string
  price: string
  starts_at: string | null
  ends_at: string | null
  created_at?: string
}

export interface PromotionRule {
  id: string
  name: string
  kind: 'percent' | 'amount' | 'buy_x_get_y'
  value: string
  buy_qty: number
  get_qty: number
  products: string[]
  categories: string[]
  shops: string[]
  starts_at: string
  ends_at: string | null
  is_active: boolean
}

const running = (r: { starts_at: string | null; ends_at: string | null }, now: number) =>
  (!r.starts_at || Date.parse(r.starts_at) <= now) && (!r.ends_at || Date.parse(r.ends_at) > now)

/** Unit price in cents: customer price list first, then shop, then the largest quantity break reached. */
export function unitPrice(
  standard: number, variant: string, qty: number, rules: PriceRule[], shop: string, priceList: string | null, now = Date.now(),
): number {
  let best: PriceRule | undefined
  const rank = (r: PriceRule) => [r.price_list ? 1 : 0, r.shop ? 1 : 0, milli(r.min_qty), Date.parse(r.created_at ?? '') || 0]
  for (const r of rules) {
    if (r.variant !== variant || (r.shop && r.shop !== shop) || (r.price_list && r.price_list !== priceList)) continue
    if (!running(r, now) || Math.abs(qty) < milli(r.min_qty)) continue
    if (!best) best = r
    else {
      const [a, b] = [rank(r), rank(best)]
      const i = a.findIndex((v, k) => v !== b[k])
      if (i >= 0 && a[i]! > b[i]!) best = r
    }
  }
  return best ? cents(best.price) : standard
}

/** The one promotion worth most on this line. */
export function bestPromotion(
  promotions: PromotionRule[], product: string, category: string | null, shop: string, unit: number, qty: number, now = Date.now(),
): { id: string; name: string; amount: number } | null {
  let best: { id: string; name: string; amount: number } | null = null
  const gross = multiply(unit, qty)
  if (qty <= 0) return null
  for (const p of promotions) {
    if (!p.is_active || !running(p, now) || (p.shops.length && !p.shops.includes(shop))) continue
    const targeted = p.products.length || p.categories.length
    if (targeted && !p.products.includes(product) && !(category && p.categories.includes(category))) continue
    let amount = 0
    if (p.kind === 'percent') amount = divide(big(gross) * big(Math.min(cents(p.value), 10000)), 10000n)
    else if (p.kind === 'amount') amount = Math.min(multiply(cents(p.value), qty), gross)
    else if (p.buy_qty && p.get_qty) amount = unit * Math.floor(qty / 1000 / (p.buy_qty + p.get_qty)) * p.get_qty
    if (amount > (best?.amount ?? 0)) best = { id: p.id, name: p.name, amount }
  }
  return best
}
