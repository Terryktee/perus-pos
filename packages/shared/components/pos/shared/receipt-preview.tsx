'use client'

import { CheckCircle2, Clock, Network, Printer } from 'lucide-react'
import type { Transaction } from '@/lib/types'
import { useBiz } from '@/lib/store'
import { getShopLocation } from '@/lib/hierarchy'
import { dateTime, money, ORDER_TYPE_LABELS, PAYMENT_LABELS, qty, zig } from '@/lib/format'
import { QrCode } from '@/components/ui/qr'
import { Modal } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'

export function ReceiptPaper({ tx }: { tx: Transaction }) {
  const biz = useBiz()
  const shop = biz.shops.find((b) => b.id === tx.shopId)
  const location = getShopLocation(biz, tx.shopId)
  const cashier = biz.employees.find((e) => e.id === tx.cashierId)
  const device = biz.devices.find((d) => d.id === tx.deviceId)
  const f = tx.fiscal
  const sign = tx.kind === 'refund' || tx.kind === 'void' ? -1 : 1
  const customer = tx.customerId ? biz.customers.find((c) => c.id === tx.customerId) : undefined
  const table = tx.tableId ? biz.tables.find((t) => t.id === tx.tableId) : undefined

  return (
    <div className="printable-receipt mx-auto w-full max-w-[320px] rounded-lg border border-line bg-white p-5 font-mono text-[11px] leading-relaxed text-ink-900 shadow-xs">
      <div className="text-center">
        <p className="text-sm font-bold tracking-wide uppercase">{f?.taxpayer.name ?? biz.business.name}</p>
        {location && (
          <p className="text-[10px] font-semibold text-ink-700">
            {location.name} · {shop?.name ?? ''}
          </p>
        )}
        <p className="text-[10px] text-ink-600">{shop?.address ?? location?.address ?? biz.business.address}</p>
        <p className="text-[10px] text-ink-600">
          {shop?.phone ?? biz.business.phone} · {shop?.city ?? location?.city ?? biz.business.city}
        </p>
        {(f || biz.business.tin || biz.business.vatNumber) && (
          <p className="mt-0.5 text-[10px] text-ink-500">
            {[(f?.taxpayer.vat ?? biz.business.vatNumber) && `VAT ${f?.taxpayer.vat ?? biz.business.vatNumber}`, (f?.taxpayer.tin ?? biz.business.tin) && `TIN ${f?.taxpayer.tin ?? biz.business.tin}`].filter(Boolean).join(' · ')}
          </p>
        )}
        {f && <p className="mt-1.5 text-[11px] font-bold">{f.label}</p>}
        {f?.environment === 'test' && <p className="text-[10px] font-bold">ZIMRA TEST SYSTEM — NOT A FISCAL RECEIPT</p>}
      </div>

      <div className="my-3 border-t border-dashed border-ink-300" />

      <div className="space-y-0.5 text-[10px]">
        <div className="flex justify-between">
          <span className="text-ink-500">{tx.kind === 'refund' ? 'REFUND #' : tx.kind === 'void' ? 'VOID #' : 'RECEIPT #'}</span>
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
          <span>{device?.name ?? tx.deviceName ?? '—'}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-ink-500">CASHIER</span>
          <span>{cashier?.name ?? tx.cashierName ?? 'Staff'}</span>
        </div>
        {tx.refNumber && (
          <div className="flex justify-between">
            <span className="text-ink-500">FOR RECEIPT</span>
            <span>{tx.refNumber}</span>
          </div>
        )}
        {tx.reason && (
          <div className="flex justify-between gap-3">
            <span className="text-ink-500">REASON</span>
            <span className="text-right">{tx.reason}</span>
          </div>
        )}
        {f && (
          <div className="flex justify-between">
            <span className="text-ink-500">FISCAL</span>
            <span>
              {f.counter}/{f.globalNo} · day {f.dayNo} · device {f.deviceId}
            </span>
          </div>
        )}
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
              <span className="shrink-0 tabular">{money((sign * (l.c?.gross ?? 0)) / 100)}</span>
            </div>
            {l.variantLabel && <p className="pl-3 text-[10px] text-ink-500">{l.variantLabel}</p>}
            {l.modifiers?.map((m) => (
              <p key={m.optionId} className="pl-3 text-[10px] text-ink-500">
                + {m.name} {m.price > 0 ? `(${money(m.price)})` : ''}
              </p>
            ))}
            {l.c && l.c.gross !== l.c.net && (
              <p className="flex justify-between pl-3 text-[10px] text-ink-500">
                <span>{l.promotion ?? 'Discount'}</span>
                <span className="tabular">{money((-sign * (l.c.gross - l.c.net)) / 100)}</span>
              </p>
            )}
          </div>
        ))}
      </div>

      <div className="my-3 border-t border-dashed border-ink-300" />

      <div className="space-y-0.5">
        <div className="flex justify-between text-ink-600">
          <span>Subtotal</span>
          <span className="tabular">{money(sign * tx.subtotal)}</span>
        </div>
        {tx.discountTotal > 0 && (
          <div className="flex justify-between text-ink-600">
            <span>Discounts</span>
            <span className="tabular">{money(-sign * tx.discountTotal)}</span>
          </div>
        )}
        {f ? (
          f.taxes.map((t) => (
            <div key={t.taxID} className="flex justify-between text-ink-600">
              <span>
                {t.taxPercent === undefined ? 'Exempt' : `VAT ${t.taxPercent}%`} on {money(t.salesAmountWithTax)}
              </span>
              <span className="tabular">{money(t.taxAmount)}</span>
            </div>
          ))
        ) : (
          <div className="flex justify-between text-ink-600">
            <span>{(tx.inclusive ?? biz.business.pricesIncludeTax) ? 'Tax included' : 'Tax'}</span>
            <span className="tabular">{money(sign * tx.tax)}</span>
          </div>
        )}
        <div className="flex justify-between pt-1 text-sm font-bold">
          <span>{tx.kind === 'refund' ? 'TOTAL REFUNDED' : tx.kind === 'void' ? 'TOTAL VOIDED' : 'TOTAL'}</span>
          <span className="tabular">{money(sign * tx.total)}</span>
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
            <span className="tabular">{money(sign * p.amount)}</span>
          </div>
        ))}
        {tx.change > 0 && tx.kind === 'sale' && (
          <div className="flex justify-between font-semibold">
            <span>CHANGE</span>
            <span className="tabular">{tx.changeCurrency === 'ZiG' ? zig(tx.changeValue ?? 0) : money(tx.change)}</span>
          </div>
        )}
      </div>

      <div className="my-3 border-t border-dashed border-ink-300" />

      {f && (
        <div className="mb-3 text-center text-[10px]">
          <QrCode text={f.url} className="mx-auto h-28 w-28" />
          <p className="mt-1 text-ink-500">Verification code</p>
          <p className="font-bold">{f.code}</p>
          <p className="break-all text-ink-500">You can verify this receipt at {f.verifyAt}</p>
        </div>
      )}
      <p className="text-center text-[10px] text-ink-600">{biz.business.receiptFooter}</p>
      <p className="mt-2 text-center text-[9px] text-ink-400">
        {tx.sync === 'synced'
          ? 'Perus POS'
          : 'Perus POS · Kept on this till until it reaches the cloud'}
      </p>
    </div>
  )
}

export function ReceiptDialog({
  tx,
  onClose,
  onPrint,
}: {
  tx: Transaction | null
  onClose: () => void
  onPrint: () => void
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
          <Button variant="outline" onClick={onPrint}>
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
                Shared with this branch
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
