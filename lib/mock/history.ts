import type { BusinessState, CartLine, Industry, OrderType, Payment, PaymentMethod, Product, Transaction } from '../types'
import { hashString, round2, seededRandom } from '../utils'

/**
 * Deterministic demonstration sales history (last 60 days) for Perus Cloud analytics.
 * Generated at runtime — not persisted — and always marked as synced.
 */

const DAYS = 60
const cache = new Map<string, Transaction[]>()

const PAYMENT_MIX: Record<Industry, [PaymentMethod, number][]> = {
  retail: [['cash_usd', 0.38], ['ecocash', 0.24], ['card', 0.16], ['cash_zig', 0.12], ['innbucks', 0.1]],
  restaurant: [['card', 0.34], ['cash_usd', 0.3], ['ecocash', 0.2], ['innbucks', 0.1], ['cash_zig', 0.06]],
  boutique: [['card', 0.42], ['ecocash', 0.25], ['cash_usd', 0.2], ['innbucks', 0.08], ['bank', 0.05]],
}

const SHOP_WEIGHT = [0.95, 0.55, 0.72, 0.65, 0.45]
const DOW_WEIGHT = [1.15, 0.82, 0.85, 0.88, 0.95, 1.3, 1.45] // Sun..Sat

function hourCurve(industry: Industry): number[] {
  // relative traffic per hour 0..23
  const c = new Array(24).fill(0)
  const set = (h: number, v: number) => (c[h] = v)
  if (industry === 'restaurant') {
    ;[[7, 0.4], [8, 0.6], [9, 0.5], [10, 0.4], [11, 0.7], [12, 1.4], [13, 1.6], [14, 0.9], [15, 0.5], [16, 0.5], [17, 0.8], [18, 1.3], [19, 1.6], [20, 1.2], [21, 0.6]].forEach(([h, v]) => set(h!, v!))
  } else if (industry === 'retail') {
    ;[[7, 0.5], [8, 0.9], [9, 1], [10, 1.05], [11, 1.1], [12, 1.3], [13, 1.25], [14, 1], [15, 1], [16, 1.2], [17, 1.5], [18, 1.35], [19, 0.7]].forEach(([h, v]) => set(h!, v!))
  } else {
    ;[[9, 0.6], [10, 0.9], [11, 1.1], [12, 1.3], [13, 1.4], [14, 1.2], [15, 1.1], [16, 1.0], [17, 0.8]].forEach(([h, v]) => set(h!, v!))
  }
  return c
}

const BASE_PER_DAY: Record<Industry, number> = { retail: 70, restaurant: 48, boutique: 9 }

function weightedPick<T>(r: () => number, items: [T, number][]): T {
  const total = items.reduce((s, [, w]) => s + w, 0)
  let x = r() * total
  for (const [v, w] of items) {
    x -= w
    if (x <= 0) return v
  }
  return items[items.length - 1]![0]
}

export function getHistory(state: BusinessState): Transaction[] {
  const now = new Date()
  const key = `${state.business.id}:${now.toDateString()}:${now.getHours()}`
  const hit = cache.get(key)
  if (hit) return hit

  const industry = state.business.industry
  const sellable = state.products.filter((p) => !p.isIngredient && p.active)
  // popularity weights (stable per product)
  const pop: [Product, number][] = sellable.map((p) => {
    const h = hashString(p.id) % 100
    return [p, h < 15 ? 6 : h < 45 ? 2.5 : h < 80 ? 1 : 0.35]
  })
  const cashiers = state.employees.filter((e) => ['cashier', 'supervisor', 'manager', 'waiter'].includes(e.role))
  const curve = hourCurve(industry)
  const curveTotal = curve.reduce((a, b) => a + b, 0)
  const hours: [number, number][] = curve.map((v, h) => [h, v] as [number, number]).filter(([, v]) => v > 0)
  const out: Transaction[] = []
  let receipt = 1

  for (let d = DAYS - 1; d >= 0; d--) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - d)
    state.shops.forEach((shop, bi) => {
      const r = seededRandom(hashString(`${state.business.id}|${shop.id}|${day.toDateString()}`))
      const trend = 1 + (DAYS - d) * 0.004 // gentle growth
      const dayCount = Math.round(BASE_PER_DAY[industry] * (SHOP_WEIGHT[bi] ?? 0.5) * DOW_WEIGHT[day.getDay()]! * trend * (0.85 + r() * 0.3))
      const shopStaff = cashiers.filter((c) => c.shopIds.includes(shop.id))
      const staff = shopStaff.length ? shopStaff : cashiers
      const shopDevices = state.devices.filter((dv) => dv.shopId === shop.id && dv.status === 'active' && dv.kind === 'pos')
      for (let i = 0; i < dayCount; i++) {
        const hour = weightedPick(r, hours)
        const createdAt = new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, Math.floor(r() * 60), Math.floor(r() * 60))
        if (createdAt > now) continue
        void curveTotal
        const nLines = industry === 'boutique' ? (r() < 0.65 ? 1 : r() < 0.85 ? 2 : 3) : industry === 'restaurant' ? 1 + Math.floor(r() * 4) : 1 + Math.floor(r() * 7)
        const lines: CartLine[] = []
        for (let l = 0; l < nLines; l++) {
          const p = weightedPick(r, pop)
          let variantId: string | undefined
          let variantLabel: string | undefined
          let sku = p.sku
          if (p.variants?.length) {
            const v = p.variants[Math.floor(r() * p.variants.length)]!
            variantId = v.id
            variantLabel = `${v.size} · ${v.color}`
            sku = v.sku
          }
          const q = p.unit === 'kg' ? round2(0.3 + r() * 2.2) : industry === 'retail' && r() < 0.25 ? 2 + Math.floor(r() * 3) : r() < 0.15 ? 2 : 1
          const existing = lines.find((x) => x.productId === p.id && x.variantId === variantId)
          if (existing) {
            existing.qty += q
            continue
          }
          lines.push({ id: `hl${l}`, productId: p.id, variantId, variantLabel, name: p.name, sku, unit: p.unit, unitPrice: p.price, qty: q })
        }
        const subtotal = round2(lines.reduce((s, x) => s + x.unitPrice * x.qty, 0))
        const discountTotal = r() < 0.06 ? round2(subtotal * 0.1) : 0
        const total = round2(subtotal - discountTotal)
        const tax = round2(total - total / (1 + state.business.taxRate))
        const method = weightedPick(r, PAYMENT_MIX[industry].filter(([m]) => state.business.enabledPayments.includes(m)))
        const payments: Payment[] = [{ method, amount: total, currency: method === 'cash_zig' ? 'ZiG' : 'USD' }]
        let orderType: OrderType | undefined
        let tableId: string | undefined
        if (industry === 'restaurant') {
          orderType = weightedPick<OrderType>(r, [['dine_in', 0.55], ['takeaway', 0.28], ['collection', 0.1], ['delivery', 0.07]])
          if (orderType === 'dine_in' && state.tables.length) tableId = state.tables[Math.floor(r() * state.tables.length)]!.id
        }
        const pickedDevice = shopDevices.length ? shopDevices[Math.floor(r() * shopDevices.length)] : undefined
        const tx: Transaction = {
          id: `h_${state.business.code}_${shop.code}_${d}_${i}`,
          number: `${state.business.code}-${shop.code}-${String(receipt++).padStart(6, '0')}`,
          kind: 'sale',
          shopId: shop.id,
          deviceId: pickedDevice?.id ?? 'unknown',
          cashierId: staff[Math.floor(r() * staff.length)]!.id,
          createdAt: createdAt.toISOString(),
          lines,
          subtotal,
          discountTotal,
          tax,
          total,
          payments,
          change: 0,
          customerId: r() < 0.22 && state.customers.length ? state.customers[Math.floor(r() * state.customers.length)]!.id : undefined,
          status: 'completed',
          orderType,
          tableId,
          sync: 'synced',
          syncedAt: new Date(createdAt.getTime() + 90_000).toISOString(),
        }
        out.push(tx)
        // ~1.5% refunded later
        if (r() < 0.015 && d > 0) {
          const line = lines[0]!
          const amt = round2(line.unitPrice * line.qty)
          tx.status = lines.length > 1 ? 'partially_refunded' : 'refunded'
          out.push({
            ...tx,
            id: tx.id + '_rf',
            number: tx.number + '-R',
            kind: 'refund',
            refOf: tx.id,
            createdAt: new Date(createdAt.getTime() + 3600_000 * 2).toISOString(),
            lines: [{ ...line }],
            subtotal: amt,
            discountTotal: 0,
            total: amt,
            tax: round2(amt - amt / (1 + state.business.taxRate)),
            payments: [{ method: tx.payments[0]!.method, amount: amt, currency: tx.payments[0]!.currency }],
            reason: ['Damaged item', 'Wrong size', 'Customer changed mind', 'Overcharged'][Math.floor(r() * 4)],
            status: 'completed',
          })
        }
      }
    })
  }
  out.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  for (const k of cache.keys()) if (k.startsWith(state.business.id + ':')) cache.delete(k)
  cache.set(key, out)
  return out
}
