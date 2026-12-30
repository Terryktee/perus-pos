import type { BusinessState, DateRange, PaymentMethod, Transaction } from './types'
import { getHistory } from './mock/history'
import { dateShort, inRange, ORDER_TYPE_LABELS, PAYMENT_LABELS, ymd } from './format'
import { round2 } from './utils'

/* ------------------------------------------------------------------ */
/* Analytics helpers for Perus Cloud.                                   */
/* Cloud only "knows" about transactions that have synced. Locally       */
/* recorded (pending) POS transactions are reported separately.          */
/* ------------------------------------------------------------------ */

export interface CloudDataset {
  /** All synced transactions (history + synced local) */
  synced: Transaction[]
  /** Local POS transactions not yet received by Cloud */
  pending: Transaction[]
}

export function cloudDataset(state: BusinessState): CloudDataset {
  const local = state.transactions
  return {
    synced: [...local.filter((t) => t.sync === 'synced'), ...getHistory(state)],
    pending: local.filter((t) => t.sync !== 'synced'),
  }
}

export function filterTx(
  txs: Transaction[],
  range: DateRange,
  shopScope: string | 'all' | Set<string> = 'all',
) {
  return txs.filter((t) => {
    const shopOk =
      shopScope === 'all'
        ? true
        : typeof shopScope === 'string'
          ? t.shopId === shopScope
          : shopScope.has(t.shopId)
    return shopOk && inRange(t.createdAt, range)
  })
}

export interface Summary {
  grossSales: number
  refunds: number
  netSales: number
  transactions: number
  refundCount: number
  averageValue: number
  discounts: number
  tax: number
  itemsSold: number
  grossProfit: number
}

export function summarize(txs: Transaction[], state?: BusinessState): Summary {
  const costs = new Map(state?.products.map((p) => [p.id, p.cost]) ?? [])
  let gross = 0
  let refunds = 0
  let count = 0
  let refundCount = 0
  let discounts = 0
  let tax = 0
  let items = 0
  let cost = 0
  for (const t of txs) {
    if (t.status === 'voided') continue
    if (t.kind === 'refund') {
      refunds += t.total
      refundCount++
      tax -= t.tax
      continue
    }
    gross += t.total
    count++
    discounts += t.discountTotal
    tax += t.tax
    for (const l of t.lines) {
      items += l.unit === 'kg' ? 1 : l.qty
      cost += (costs.get(l.productId) ?? l.unitPrice * 0.6) * l.qty
    }
  }
  const net = gross - refunds
  return {
    grossSales: round2(gross),
    refunds: round2(refunds),
    netSales: round2(net),
    transactions: count,
    refundCount,
    averageValue: count ? round2(gross / count) : 0,
    discounts: round2(discounts),
    tax: round2(tax),
    itemsSold: Math.round(items),
    grossProfit: round2(net - cost),
  }
}

export interface SeriesPoint {
  key: string
  label: string
  value: number
  count: number
}

/** Hourly series for single-day ranges, daily otherwise */
export function salesSeries(txs: Transaction[], range: DateRange): SeriesPoint[] {
  const sales = txs.filter((t) => t.kind === 'sale' && t.status !== 'voided')
  if (range.from === range.to) {
    const pts: SeriesPoint[] = Array.from({ length: 24 }, (_, h) => ({ key: String(h), label: `${String(h).padStart(2, '0')}:00`, value: 0, count: 0 }))
    for (const t of sales) {
      const h = new Date(t.createdAt).getHours()
      pts[h]!.value += t.total
      pts[h]!.count++
    }
    const first = pts.findIndex((p) => p.count > 0)
    const last = 23 - [...pts].reverse().findIndex((p) => p.count > 0)
    const lo = Math.min(first < 0 ? 7 : first, 7)
    const hi = Math.max(last < 0 ? 19 : last, 19)
    return pts.slice(lo, hi + 1).map((p) => ({ ...p, value: round2(p.value) }))
  }
  const map = new Map<string, SeriesPoint>()
  const start = new Date(range.from + 'T00:00:00')
  const end = new Date(range.to + 'T00:00:00')
  for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
    const k = ymd(d)
    map.set(k, { key: k, label: dateShort(d), value: 0, count: 0 })
  }
  for (const t of sales) {
    const p = map.get(ymd(new Date(t.createdAt)))
    if (p) {
      p.value += t.total
      p.count++
    }
  }
  return [...map.values()].map((p) => ({ ...p, value: round2(p.value) }))
}

export interface Breakdown {
  key: string
  label: string
  value: number
  count: number
  qty?: number
  share: number
}

function finish(map: Map<string, Omit<Breakdown, 'share'>>): Breakdown[] {
  const rows = [...map.values()]
  const total = rows.reduce((s, r) => s + r.value, 0) || 1
  return rows.map((r) => ({ ...r, value: round2(r.value), share: r.value / total })).sort((a, b) => b.value - a.value)
}

function salesOnly(txs: Transaction[]) {
  return txs.filter((t) => t.kind === 'sale' && t.status !== 'voided')
}

export function byPayment(txs: Transaction[]): Breakdown[] {
  const m = new Map<string, Omit<Breakdown, 'share'>>()
  for (const t of salesOnly(txs))
    for (const p of t.payments) {
      const r = m.get(p.method) ?? { key: p.method, label: PAYMENT_LABELS[p.method as PaymentMethod], value: 0, count: 0 }
      r.value += p.amount
      r.count++
      m.set(p.method, r)
    }
  return finish(m)
}

export function byShop(txs: Transaction[], state: BusinessState): Breakdown[] {
  const m = new Map<string, Omit<Breakdown, 'share'>>()
  for (const b of state.shops) m.set(b.id, { key: b.id, label: b.name, value: 0, count: 0 })
  for (const t of salesOnly(txs)) {
    const r = m.get(t.shopId)
    if (r) {
      r.value += t.total
      r.count++
    }
  }
  return finish(m)
}

export function byLocation(txs: Transaction[], state: BusinessState): Breakdown[] {
  const shopToLoc = new Map(state.shops.map((s) => [s.id, s.locationId]))
  const m = new Map<string, Omit<Breakdown, 'share'>>()
  for (const loc of state.locations) m.set(loc.id, { key: loc.id, label: loc.name, value: 0, count: 0 })
  for (const t of salesOnly(txs)) {
    const locId = shopToLoc.get(t.shopId)
    if (!locId) continue
    const r = m.get(locId)
    if (r) {
      r.value += t.total
      r.count++
    }
  }
  return finish(m)
}

export function byEmployee(txs: Transaction[], state: BusinessState): Breakdown[] {
  const names = new Map(state.employees.map((e) => [e.id, e.name]))
  const m = new Map<string, Omit<Breakdown, 'share'>>()
  for (const t of salesOnly(txs)) {
    const r = m.get(t.cashierId) ?? { key: t.cashierId, label: names.get(t.cashierId) ?? 'Unknown', value: 0, count: 0 }
    r.value += t.total
    r.count++
    m.set(t.cashierId, r)
  }
  return finish(m)
}

type LineKey = (l: Transaction['lines'][number], t: Transaction) => { key: string; label: string } | null

function byLine(txs: Transaction[], fn: LineKey): Breakdown[] {
  const m = new Map<string, Omit<Breakdown, 'share'>>()
  for (const t of salesOnly(txs)) {
    const ratio = t.subtotal ? t.total / t.subtotal : 1
    for (const l of t.lines) {
      const k = fn(l, t)
      if (!k) continue
      const r = m.get(k.key) ?? { key: k.key, label: k.label, value: 0, count: 0, qty: 0 }
      const modTotal = (l.modifiers ?? []).reduce((s, x) => s + x.price, 0)
      r.value += (l.unitPrice + modTotal) * l.qty * ratio
      r.count++
      r.qty = (r.qty ?? 0) + l.qty
      m.set(k.key, r)
    }
  }
  return finish(m)
}

export function byProduct(txs: Transaction[]) {
  return byLine(txs, (l) => ({ key: l.productId, label: l.name }))
}

export function byCategory(txs: Transaction[], state: BusinessState) {
  const cat = new Map(state.products.map((p) => [p.id, p.categoryId]))
  const names = new Map(state.categories.map((c) => [c.id, c.name]))
  return byLine(txs, (l) => {
    const c = cat.get(l.productId) ?? 'other'
    return { key: c, label: names.get(c) ?? 'Other' }
  })
}

export function byVariant(txs: Transaction[]) {
  return byLine(txs, (l) => (l.variantId ? { key: l.variantId, label: `${l.name} — ${l.variantLabel}` } : null))
}

export function bySize(txs: Transaction[]) {
  return byLine(txs, (l) => {
    const s = l.variantLabel?.split(' · ')[0]
    return s ? { key: s, label: s } : null
  })
}

export function byColor(txs: Transaction[]) {
  return byLine(txs, (l) => {
    const c = l.variantLabel?.split(' · ')[1]
    return c ? { key: c, label: c } : null
  })
}

export function byOrderType(txs: Transaction[]): Breakdown[] {
  const m = new Map<string, Omit<Breakdown, 'share'>>()
  for (const t of salesOnly(txs)) {
    if (!t.orderType) continue
    const r = m.get(t.orderType) ?? { key: t.orderType, label: ORDER_TYPE_LABELS[t.orderType], value: 0, count: 0 }
    r.value += t.total
    r.count++
    m.set(t.orderType, r)
  }
  return finish(m)
}

export function byTable(txs: Transaction[], state: BusinessState): Breakdown[] {
  const labels = new Map(state.tables.map((t) => [t.id, `${t.label} · ${t.area}`]))
  const m = new Map<string, Omit<Breakdown, 'share'>>()
  for (const t of salesOnly(txs)) {
    if (!t.tableId) continue
    const r = m.get(t.tableId) ?? { key: t.tableId, label: labels.get(t.tableId) ?? t.tableId, value: 0, count: 0 }
    r.value += t.total
    r.count++
    m.set(t.tableId, r)
  }
  return finish(m)
}

export function refundsOf(txs: Transaction[]) {
  return txs.filter((t) => t.kind === 'refund')
}

/** Percentage change, null when no baseline */
export function delta(current: number, previous: number): number | null {
  if (!previous) return null
  return (current - previous) / previous
}

/* ---------------- Inventory ---------------- */

export type ShopScope = string | 'all' | Set<string>

function sumStockRecord(rec: Record<string, number>, scope: ShopScope): number {
  if (scope === 'all') return Object.values(rec).reduce((a, b) => a + b, 0)
  if (typeof scope === 'string') return rec[scope] ?? 0
  let total = 0
  for (const id of scope) total += rec[id] ?? 0
  return total
}

export function stockOf(p: BusinessState['products'][number], scope: ShopScope): number {
  if (p.variants?.length) {
    return round2(p.variants.reduce((s, v) => s + sumStockRecord(v.stock, scope), 0))
  }
  return round2(sumStockRecord(p.stock, scope))
}

export type StockLevel = 'ok' | 'low' | 'out' | 'untracked'

export function stockLevel(p: BusinessState['products'][number], scope: ShopScope, shopCount = 1): StockLevel {
  if (!p.trackStock) return 'untracked'
  const q = stockOf(p, scope)
  if (q <= 0) return 'out'
  const threshold = p.variants?.length ? p.reorderLevel * p.variants.length * 0.6 : p.reorderLevel
  const mult = scope === 'all' ? shopCount : typeof scope === 'string' ? 1 : Math.max(1, scope.size)
  return q <= threshold * mult ? 'low' : 'ok'
}

export function lowStockItems(state: BusinessState, scope: ShopScope) {
  return state.products
    .filter((p) => p.trackStock && p.active)
    .map((p) => ({ product: p, qty: stockOf(p, scope), level: stockLevel(p, scope, state.shops.length) }))
    .filter((x) => x.level === 'low' || x.level === 'out')
    .sort((a, b) => a.qty - b.qty)
}

export function inventoryValue(state: BusinessState, scope: ShopScope) {
  let cost = 0
  let retail = 0
  for (const p of state.products) {
    if (!p.trackStock) continue
    const q = Math.max(0, stockOf(p, scope))
    cost += q * p.cost
    retail += q * p.price
  }
  return { cost: round2(cost), retail: round2(retail) }
}
