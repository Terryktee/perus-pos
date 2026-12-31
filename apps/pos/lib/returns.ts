import { milli, portion } from '@/lib/pricing'
import type { CartLine, Transaction } from '@/lib/types'

/** How many of a line can still be given back */
export const returnable = (tx: Transaction, l: CartLine) => Math.max(0, Math.round((l.qty - (tx.returned?.[l.id] ?? 0)) * 1000) / 1000)

/** What giving back `qty` of a line is worth. The till's agent works it out the same way. */
export function returnValue(tx: Transaction, l: CartLine, qty: number): number {
  if (!l.c || qty <= 0) return 0
  const part = (v: number) => portion(v, milli(tx.returned?.[l.id] ?? 0), milli(qty), l.c!.qty)
  return (part(l.c.net) + (tx.inclusive ? 0 : part(l.c.tax))) / 100
}
