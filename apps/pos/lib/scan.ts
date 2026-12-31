import { equivalents, scaleLabel } from '@/lib/barcode'
import type { Product, ProductVariant } from '@/lib/types'

export const SCAN_HELP = 'Check that the product is active in Perus Cloud and that this till has synchronised.'

/** What the common counter scales print unless told otherwise */
const PREFIXES = { weight: ['21', '27', '28', '29'], price: ['22', '23', '24', '25', '26'] }

export interface Hit {
  product: Product
  variant?: ProductVariant
  /** From a label printed by a counter scale */
  kg?: number
}

/** The product a scanned or typed code stands for */
export function findByCode(products: Product[], raw: string): Hit | undefined {
  const codes = new Set(equivalents(raw.trim()).map((c) => c.toLowerCase()))
  const same = (code?: string) => !!code && codes.has(code.toLowerCase())
  for (const product of products) {
    const variant = product.variants?.find((v) => same(v.barcode) || same(v.sku))
    if (variant) return { product, variant }
    if (same(product.barcode) || same(product.sku)) return { product }
  }
  // Only once no product has the whole number: a business may use these prefixes for its own codes.
  const label = scaleLabel(raw.trim(), PREFIXES)
  if (!label) return undefined
  const item = Number(label.item)
  const product = products.find((p) => p.soldByWeight && /^\d{1,5}$/.test(p.sku) && Number(p.sku) === item)
  if (!product || (label.cents !== undefined && !product.price)) return undefined
  const kg = label.grams !== undefined ? label.grams / 1000 : Math.round((label.cents! / 100 / product.price) * 1000) / 1000
  return kg > 0 ? { product, kg } : undefined
}
