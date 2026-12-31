/** Prices a cart from the till's catalogue. One function for the screens and the agent, so their totals agree. */
import { bestPromotion, calculate, cents, milli, unitPrice } from './pricing.ts'
import type { DiscountSpec, PricedCart, PricedLine, PriceRule, PromotionRule } from './pricing.ts'

export interface SellableVariant {
  product: string
  category: string | null
  /** cents */
  price: number
  /** 1500 = 15% */
  rate: number
}

export interface PricingContext {
  shop: string
  inclusive: boolean
  rules: PriceRule[]
  promotions: PromotionRule[]
  variants: Record<string, SellableVariant>
  /** The variant of products that have only one */
  single: Record<string, string>
}

export interface DraftLine {
  productId: string
  variantId?: string
  qty: number
  unitPrice: number
  /** Keep `unitPrice`: the price was fixed earlier, such as when a guest ordered */
  locked?: boolean
  discount?: DiscountSpec
  modifiers?: { price: number }[]
}

export type PricedDraft = PricedLine & { variant: string; base: number; extras: number; promo: { id: string; name: string } | null }

export function priceCart(
  ctx: PricingContext, draft: DraftLine[], cartDiscount: DiscountSpec, priceList: string | null = null, now = Date.now(),
): Omit<PricedCart, 'lines'> & { lines: PricedDraft[] } {
  const variantOf = (l: DraftLine) => l.variantId ?? ctx.single[l.productId] ?? ''
  // Quantity breaks count everything of one variant in the cart, as the server does.
  const count: Record<string, number> = {}
  for (const l of draft) count[variantOf(l)] = (count[variantOf(l)] ?? 0) + Math.abs(milli(l.qty))
  const meta = draft.map((l) => {
    const variant = variantOf(l)
    const known = ctx.variants[variant]
    const qty = milli(l.qty)
    const extras = (l.modifiers ?? []).reduce((s, m) => s + cents(m.price), 0)
    const base = l.locked || !known ? cents(l.unitPrice) : unitPrice(known.price, variant, count[variant]!, ctx.rules, ctx.shop, priceList, now)
    const promo = known ? bestPromotion(ctx.promotions, known.product, known.category, ctx.shop, base + extras, qty, now) : null
    return { variant, base, extras, promo, qty, rate: known?.rate ?? 0 }
  })
  const priced = calculate(
    meta.map((m, i) => ({ qty: m.qty, unit: m.base + m.extras, rate: m.rate, discount: draft[i]!.discount, promotion: m.promo?.amount })),
    cartDiscount, ctx.inclusive,
  )
  return {
    ...priced,
    lines: priced.lines.map((l, i) => {
      const { variant, base, extras, promo } = meta[i]!
      return { ...l, variant, base, extras, promo: promo && { id: promo.id, name: promo.name } }
    }),
  }
}
