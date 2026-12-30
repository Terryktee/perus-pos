'use client'

import { CheckCircle2, Clock, Network, Printer } from 'lucide-react'
import type { Transaction } from '@/lib/types'
import { useBiz } from '@/lib/store'
import { getShopLocation } from '@/lib/hierarchy'
import { dateTime, money, ORDER_TYPE_LABELS, PAYMENT_LABELS, qty, zig } from '@/lib/format'
import { lineGross, lineNet } from '@/lib/pos'
import { Modal } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'

export function ReceiptPaper({ tx }: { tx: Transaction }) {
  const biz = useBiz()
  const shop = biz.shops.find((b) => b.id === tx.shopId)
  const location = getShopLocation(biz, tx.shopId)
  const cashier = biz.employees.find((e) => e.id === tx.cashierId)
  const device = biz.devices.find((d) => d.id === tx.deviceId)
  const customer = tx.customerId ? biz.customers.find((c) => c.id === tx.customerId) : undefined
  const table = tx.tableId ? biz.tables.find((t) => t.id === tx.tableId) : undefined

  return (
    <div className="printable-receipt mx-auto w-full max-w-[320px] rounded-lg border border-line bg-white p-5 font-mono text-[11px] leading-relaxed text-ink-900 shadow-xs">
      <div className="text-center">
        <p className="text-sm font-bold tracking-wide uppercase">{biz.business.name}</p>
        {location && (
          <p className="text-[10px] font-semibold text-ink-700">
            {location.name} · {shop?.name ?? ''}
          </p>
        )}
        <p className="text-[10px] text-ink-600">{shop?.address ?? location?.address ?? biz.business.address}</p>
        <p className="text-[10px] text-ink-600">
          {shop?.phone ?? biz.business.phone} · {shop?.city ?? location?.city ?? biz.business.city}
        </p>
        {biz.business.vatNumber && (
          <p className="mt-0.5 text-[10px] text-ink-500">
            VAT #{biz.business.vatNumber} · TIN {biz.business.tin}
          </p>
        )}
      </div>

      <div className="my-3 border-t border-dashed border-ink-300" />

      <div className="space-y-0.5 text-[10px]">
        <div className="flex justify-between">
          <span className="text-ink-500">{tx.kind === 'refund' ? 'REFUND #' : tx.kind === 'exchange' ? 'EXCHANGE #' : 'RECEIPT #'}</span>
          <span className="font-semibold">{tx.number}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-ink-500">DATE</span>
          <span>{dateTime(tx.createdAt)}</span>
        </div>
        {shop && (
          <div className="flex justify-between">
            <span className="text-ink-500">SHOP</span>
            <span>{shop.name}</span>
          </div>
        )}
        <div className="flex justify-between">
          <span className="text-ink-500">TERMINAL</span>
          <span>{device?.name ?? tx.deviceId}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-ink-500">CASHIER</span>
          <span>{cashier?.name ?? 'Staff'}</span>
        </div>
        {tx.orderType && (
          <div className="flex justify-between">
            <span className="text-ink-500">ORDER</span>
            <span>
              {ORDER_TYPE_LABELS[tx.orderType]}
              {table ? ` · ${table.label}` : ''}
            </span>
          </div>
        )}
        {customer && (
          <div className="flex justify-between">
            <span className="text-ink-500">CUSTOMER</span>
            <span>{customer.name}</span>
          </div>
        )}
      </div>

      <div className="my-3 border-t border-dashed border-ink-300" />

      <div className="space-y-1.5">
        {tx.lines.map((l) => (
          <div key={l.id}>
            <div className="flex justify-between gap-2">
              <span className="font-medium">
                {qty(l.qty, l.unit)} × {l.name}
              </span>
              <span className="shrink-0 tabular">{money(lineNet(l))}</span>
            </div>
            {l.variantLabel && <p className="pl-3 text-[10px] text-ink-500">{l.variantLabel}</p>}
            {l.modifiers?.map((m) => (
              <p key={m.optionId} className="pl-3 text-[10px] text-ink-500">
                + {m.name} {m.price > 0 ? `(${money(m.price)})` : ''}
              </p>
            ))}
            {l.discount && l.discount.value > 0 && (
              <p className="pl-3 text-[10px] text-ink-500">
                Disc ({l.discount.type === 'percent' ? `${l.discount.value}%` : money(l.discount.value)}): -{money(lineGross(l) - lineNet(l))}
              </p>
            )}
          </div>
        ))}
      </div>

      <div className="my-3 border-t border-dashed border-ink-300" />

      <div className="space-y-0.5">
        <div className="flex justify-between text-ink-600">
          <span>Subtotal</span>
          <span className="tabular">{money(tx.subtotal)}</span>
        </div>
        {tx.discountTotal > 0 && (
          <div className="flex justify-between text-ink-600">
            <span>Discounts</span>
            <span className="tabular">-{money(tx.discountTotal)}</span>
          </div>
        )}
        <div className="flex justify-between text-ink-600">
          <span>VAT ({Math.round(biz.business.taxRate * 100)}% {biz.business.pricesIncludeTax ? 'incl.' : ''})</span>
          <span className="tabular">{money(tx.tax)}</span>
        </div>
        <div className="flex justify-between pt-1 text-sm font-bold">
          <span>{tx.kind === 'refund' ? 'TOTAL REFUNDED' : 'TOTAL'}</span>
          <span className="tabular">{money(tx.total)}</span>
        </div>
      </div>

      <div className="my-3 border-t border-dashed border-ink-300" />

      <div className="space-y-0.5 text-[10px]">
        {tx.payments.map((p, i) => (
          <div key={i} className="flex justify-between">
            <span>
              {PAYMENT_LABELS[p.method]}
              {p.currency === 'ZiG' && p.tendered ? ` (${zig(p.tendered)})` : ''}
            </span>
            <span className="tabular">{money(p.amount)}</span>
          </div>
        ))}
        {tx.change > 0 && (
          <div className="flex justify-between font-semibold">
            <span>CHANGE</span>
            <span className="tabular">{money(tx.change)}</span>
          </div>
        )}
      </div>

      <div className="my-3 border-t border-dashed border-ink-300" />

      <p className="text-center text-[10px] text-ink-600">{biz.business.receiptFooter}</p>
      <p className="mt-2 text-center text-[9px] text-ink-400">
        {tx.sync === 'synced'
          ? 'Powered by Perus POS · Synced receipt'
          : tx.relayedAt
            ? 'Powered by Perus POS · Local receipt (Relayed via LAN · Pending cloud sync)'
            : 'Powered by Perus POS · Local offline receipt (Pending cloud sync)'}
      </p>
    </div>
  )
}

export function ReceiptDialog({
  tx,
  onClose,
}: {
  tx: Transaction | null
  onClose: () => void
}) {
  if (!tx) return null
  return (
    <Modal
      open={!!tx}
      onClose={onClose}
      title={`Receipt ${tx.number}`}
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={() => window.print()}>
            <Printer className="h-3.5 w-3.5" aria-hidden="true" />
            Print receipt
          </Button>
          <Button variant="primary" autoFocus onClick={onClose}>
            Done · New sale
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-center gap-1.5">
          {tx.sync === 'synced' ? (
            <Badge tone="success">
              <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
              Synced to Perus Cloud
            </Badge>
          ) : tx.relayedAt ? (
            <>
              <Badge tone="info">
                <Network className="h-3 w-3" aria-hidden="true" />
                Relayed via local gateway
              </Badge>
              <Badge tone="warning">
                <Clock className="h-3 w-3" aria-hidden="true" />
                Pending cloud sync
              </Badge>
            </>
          ) : (
            <Badge tone="warning">
              <Clock className="h-3 w-3" aria-hidden="true" />
              Recorded locally on this device · Pending sync
            </Badge>
          )}
        </div>
        <ReceiptPaper tx={tx} />
      </div>
    </Modal>
  )
}
