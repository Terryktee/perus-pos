'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Clock, PauseCircle, Play, ShoppingCart, Trash2, User } from 'lucide-react'
import type { HeldSale } from '@/lib/types'
import { useApp, useBiz } from '@/lib/store'
import { dateTime, money, qty as fmtQty, relative, zig } from '@/lib/format'
import { cartTotals, lineNet } from '@/lib/pos'
import { round2 } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { ConfirmDialog } from '@/components/ui/dialog'
import { EmptyState, toast } from '@/components/ui/feedback'

export default function PosHeldSalesPage() {
  const router = useRouter()
  const biz = useBiz()
  const removeHeld = useApp((s) => s.removeHeld)
  const [discardTarget, setDiscardTarget] = useState<HeldSale | null>(null)

  return (
    <div className="h-full overflow-y-auto p-4 sm:p-6 scrollbar-thin">
      <div className="mx-auto max-w-6xl space-y-5">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-lg font-semibold text-ink-900">Held sales</h1>
              <Badge tone={biz.heldSales.length > 0 ? 'brand' : 'neutral'} className="tabular">
                {biz.heldSales.length}
              </Badge>
            </div>
            <p className="text-xs text-ink-500">
              Parked carts waiting to be resumed at checkout. Resuming loads all items, discounts, and attached customers.
            </p>
          </div>

          <Button size="sm" variant="outline" onClick={() => router.push('/pos/sale')}>
            <ShoppingCart className="h-3.5 w-3.5" aria-hidden="true" />
            Back to checkout
          </Button>
        </div>

        {/* Held sales list or empty state */}
        {biz.heldSales.length === 0 ? (
          <Card>
            <EmptyState
              icon={<PauseCircle className="h-5 w-5" />}
              title="No held sales"
              description="Press Hold (F8) on an active checkout cart to park a customer's basket while serving someone else."
              action={
                <Button variant="primary" size="sm" onClick={() => router.push('/pos/sale')}>
                  <ShoppingCart className="h-3.5 w-3.5" aria-hidden="true" />
                  Go to checkout
                </Button>
              }
            />
          </Card>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {biz.heldSales.map((held) => {
              const cashier = biz.employees.find((e) => e.id === held.cashierId)
              const customer = held.customerId ? biz.customers.find((c) => c.id === held.customerId) : undefined
              const totals = cartTotals(
                held.lines,
                held.cartDiscount,
                biz.business.taxRate,
                biz.business.pricesIncludeTax,
              )

              return (
                <Card key={held.id} padded={false} className="flex flex-col overflow-hidden">
                  {/* Card Header */}
                  <div className="border-b border-line px-4 py-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h2 className="truncate text-sm font-semibold text-ink-900">{held.label}</h2>
                        <p className="mt-0.5 flex items-center gap-1.5 text-[11px] text-ink-500">
                          <Clock className="h-3 w-3 shrink-0 text-ink-400" aria-hidden="true" />
                          <span>
                            {relative(held.createdAt)} · {dateTime(held.createdAt)}
                          </span>
                        </p>
                      </div>
                      <Badge tone="brand" className="shrink-0 tabular">
                        {totals.itemCount} {totals.itemCount === 1 ? 'item' : 'items'}
                      </Badge>
                    </div>

                    <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-ink-600">
                      <span>Cashier: {cashier?.name ?? 'Staff'}</span>
                      {customer && (
                        <Badge tone="neutral">
                          <User className="h-3 w-3" aria-hidden="true" />
                          {customer.name}
                        </Badge>
                      )}
                    </div>
                  </div>

                  {/* Item List */}
                  <ul className="max-h-48 flex-1 divide-y divide-line overflow-y-auto px-4 py-1 scrollbar-thin">
                    {held.lines.map((l) => (
                      <li key={l.id} className="flex items-start justify-between gap-2 py-2 text-xs">
                        <div className="min-w-0">
                          <p className="truncate font-medium text-ink-800">
                            {fmtQty(l.qty, l.unit)} × {l.name}
                          </p>
                          {l.variantLabel && <p className="text-[11px] text-ink-500">{l.variantLabel}</p>}
                        </div>
                        <span className="shrink-0 font-medium text-ink-900 tabular">{money(lineNet(l))}</span>
                      </li>
                    ))}
                  </ul>

                  {/* Card Footer */}
                  <div className="space-y-3 border-t border-line bg-ink-50/40 px-4 py-3">
                    <div className="flex items-baseline justify-between">
                      <div>
                        <span className="text-xs font-medium text-ink-600">Total</span>
                        {totals.discountTotal > 0 && (
                          <p className="text-[11px] text-brand-700 tabular">Includes -{money(totals.discountTotal)} disc</p>
                        )}
                      </div>
                      <div className="text-right">
                        <p className="text-base font-bold text-ink-900 tabular">{money(totals.total)}</p>
                        <p className="text-[11px] text-ink-500 tabular">
                          {zig(round2(totals.total * biz.business.zigRate))}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <Button
                        variant="primary"
                        size="sm"
                        className="flex-1"
                        onClick={() => router.push(`/pos/sale?resume=${encodeURIComponent(held.id)}`)}
                      >
                        <Play className="h-3.5 w-3.5" aria-hidden="true" />
                        Resume sale
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        className="text-danger-600 hover:border-danger-200 hover:bg-danger-50"
                        onClick={() => setDiscardTarget(held)}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Discard
                      </Button>
                    </div>
                  </div>
                </Card>
              )
            })}
          </div>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(discardTarget)}
        onClose={() => setDiscardTarget(null)}
        onConfirm={() => {
          if (!discardTarget) return
          removeHeld(discardTarget.id)
          toast('Held sale discarded', `${discardTarget.label} has been removed.`, 'info')
        }}
        title={`Discard “${discardTarget?.label ?? ''}”?`}
        message="This held cart will be permanently removed and cannot be resumed."
        confirmLabel="Discard sale"
      />
    </div>
  )
}
