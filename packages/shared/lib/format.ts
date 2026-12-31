import type { DateRange, ISODate, OrderType, PaymentMethod, Unit } from './types'

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 })
const usdCompact = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  notation: 'compact',
  maximumFractionDigits: 1,
})
const num = new Intl.NumberFormat('en-US')

export function money(n: number) {
  return usd.format(n)
}
export function moneyCompact(n: number) {
  return Math.abs(n) < 10_000 ? usd.format(n) : usdCompact.format(n)
}
export function zig(n: number) {
  return `ZiG ${new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n)}`
}
export function number(n: number) {
  return num.format(n)
}
export function percent(n: number, digits = 1) {
  return `${(n * 100).toFixed(digits)}%`
}
export function qty(n: number, unit: Unit) {
  const v = Number.isInteger(n) ? n.toString() : n.toFixed(unit === 'kg' || unit === 'litre' ? 3 : 2)
  return unit === 'each' ? v : `${v} ${unitLabel(unit, true)}`
}

export function unitLabel(u: Unit, short = false) {
  const map: Record<Unit, [string, string]> = {
    each: ['Each', 'ea'],
    kg: ['Kilogram', 'kg'],
    g: ['Gram', 'g'],
    litre: ['Litre', 'L'],
    ml: ['Millilitre', 'ml'],
    pack: ['Pack', 'pk'],
    dozen: ['Dozen', 'dz'],
    portion: ['Portion', 'ptn'],
    bottle: ['Bottle', 'btl'],
  }
  return map[u][short ? 1 : 0]
}

export const PAYMENT_LABELS: Record<PaymentMethod, string> = {
  cash_usd: 'Cash (USD)',
  cash_zig: 'Cash (ZiG)',
  ecocash: 'EcoCash',
  innbucks: 'InnBucks',
  card: 'Card (Swipe)',
  bank: 'Bank transfer',
  account: 'Customer account',
  loyalty: 'Loyalty points',
}

export const ORDER_TYPE_LABELS: Record<OrderType, string> = {
  dine_in: 'Dine-in',
  takeaway: 'Takeaway',
  collection: 'Collection',
  delivery: 'Delivery',
}

const dtf = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
const dtfShort = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short' })
const tf = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' })

export function date(d: ISODate | Date) {
  return dtf.format(new Date(d))
}
export function dateShort(d: ISODate | Date) {
  return dtfShort.format(new Date(d))
}
export function time(d: ISODate | Date) {
  return tf.format(new Date(d))
}
export function dateTime(d: ISODate | Date) {
  return `${date(d)}, ${time(d)}`
}

/** "just now", "4 min ago", "3 h ago", "2 days ago" */
export function relative(d: ISODate | Date | undefined, now = Date.now()) {
  if (!d) return 'Never'
  const diff = Math.round((now - new Date(d).getTime()) / 1000)
  if (diff < 30) return 'just now'
  if (diff < 60) return `${diff}s ago`
  const m = Math.round(diff / 60)
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 24) return `${h} h ago`
  const days = Math.round(h / 24)
  return days === 1 ? 'yesterday' : `${days} days ago`
}

export function minutesSince(d: ISODate, now = Date.now()) {
  return Math.max(0, Math.floor((now - new Date(d).getTime()) / 60000))
}

/* ---------------- Date ranges ---------------- */

export function ymd(d: Date) {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function rangeFromPreset(preset: Exclude<DateRange['preset'], 'custom'>, now = new Date()): DateRange {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const back = (n: number) => new Date(today.getTime() - n * 86400000)
  switch (preset) {
    case 'today':
      return { preset, from: ymd(today), to: ymd(today) }
    case 'yesterday':
      return { preset, from: ymd(back(1)), to: ymd(back(1)) }
    case '7d':
      return { preset, from: ymd(back(6)), to: ymd(today) }
    case '30d':
      return { preset, from: ymd(back(29)), to: ymd(today) }
  }
}

export function rangeLabel(r: DateRange) {
  switch (r.preset) {
    case 'today':
      return 'Today'
    case 'yesterday':
      return 'Yesterday'
    case '7d':
      return 'Last 7 days'
    case '30d':
      return 'Last 30 days'
    default:
      return r.from === r.to ? date(r.from) : `${dateShort(r.from)} – ${date(r.to)}`
  }
}

/** Previous period of equal length, for comparisons */
export function previousRange(r: DateRange): DateRange {
  const from = new Date(r.from + 'T00:00:00')
  const to = new Date(r.to + 'T00:00:00')
  const days = Math.round((to.getTime() - from.getTime()) / 86400000) + 1
  return {
    preset: 'custom',
    from: ymd(new Date(from.getTime() - days * 86400000)),
    to: ymd(new Date(from.getTime() - 86400000)),
  }
}

export function inRange(d: ISODate, r: DateRange) {
  const k = ymd(new Date(d))
  return k >= r.from && k <= r.to
}
