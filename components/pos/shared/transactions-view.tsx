'use client'

import { useMemo, useState } from 'react'
import { Printer, RotateCcw, Ban } from 'lucide-react'
import type { CartLine, PaymentMethod, Transaction } from '@/lib/types'
import { useApp, useBiz, usePos } from '@/lib/store'
import { getDeviceContext } from '@/lib/hierarchy'
import { getHistory } from '@/lib/mock/history'
import { dateTime, money, ORDER_TYPE_LABELS, PAYMENT_LABELS } from '@/lib/format'
import { lineNet } from '@/lib/pos'
import { round2 } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DataTable } from '@/components/ui/table'
import { Drawer, Modal, ConfirmDialog } from '@/components/ui/dialog'
import { Field, Input, SearchInput, Select } from '@/components/ui/input'
import { EmptyState, toast } from '@/components/ui/feedback'
import { ReceiptPaper } from './receipt-preview'

export function PosTransactionsView() {
  const biz = useBiz()
  const pos = usePos()
  const recordRefund = useApp((s) => s.recordRefund)
  const mutate = useApp((s) => s.mutate)
  const ctx = getDeviceContext(biz, pos.deviceId)

  const [q, setQ] = useState('')
  const [filterSync, setFilterSync] = useState<'all' | 'local' | 'synced'>('all')
  const [selected, setSelected] = useState<Transaction | null>(null)
  const [refundTx, setRefundTx] = useState<Transaction | null>(null)
  const [refundQtys, setRefundQtys] = useState<Record<string, number>>({})
  const [refundReason, setRefundReason] = useState('Customer return')
  const [refundMethod, setRefundMethod] = useState<PaymentMethod>('cash_usd')
  const [voidTarget, setVoidTarget] = useState<Transaction | null>(null)

  const allTx = useMemo(() => {
    const localShopTx = biz.transactions.filter((t) => t.shopId === pos.shopId)
    const shopHistory = getHistory(biz).filter((t) => t.shopId === pos.shopId).slice(0, 60)
    return [...localShopTx, ...shopHistory]
  }, [biz, pos.shopId])

  const filtered = useMemo(() => {
    return allTx.filter((t) => {
      if (filterSync === 'local' && t.sync === 'synced') return false
      if (filterSync === 'synced' && t.sync !== 'synced') return false
      if (!q.trim()) return true
      const s = q.toLowerCase()
      return t.number.toLowerCase().includes(s) || t.lines.some((l) => l.name.toLowerCase().includes(s))
    })
  }, [allTx, q, filterSync])

  const startRefund = (tx: Transaction) => {
    const map: Record<string, number> = {}
    for (const l of tx.lines) map[l.id] = l.qty
    setRefundQtys(map)
    setRefundReason('Customer return')
    setRefundMethod(tx.payments[0]?.method ?? 'cash_usd')
    setRefundTx(tx)
  }

  const submitRefund = () => {
    if (!refundTx) return
    const lines: CartLine[] = refundTx.lines
      .map((l) => ({ ...l, qty: refundQtys[l.id] ?? 0 }))
      .filter((l) => l.qty > 0)
    if (!lines.length) return
    const rf = recordRefund({ originalId: refundTx.id, lines, reason: refundReason, method: refundMethod })
    toast('Refund recorded', `${rf.number} · ${money(rf.total)} refunded (${PAYMENT_LABELS[refundMethod]}).`)
    setRefundTx(null)
    setSelected(rf)
  }

  const voidSale = () => {
    if (!voidTarget) return
    mutate((draft) => {
      const t = draft.transactions.find((x) => x.id === voidTarget.id)
      if (t) t.status = 'voided'
    })
    toast('Transaction voided', `${voidTarget.number} marked as voided.`, 'warning')
    setVoidTarget(null)
    setSelected(null)
  }

  return (
    <div className="h-full overflow-y-auto p-4 sm:p-6 scrollbar-thin">
      <div className="mx-auto max-w-6xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-semibold text-ink-900">Transactions, refunds &amp; reprints</h1>
            <p className="text-xs text-ink-500">
              Isolated to <strong className="text-ink-800">{ctx.location?.name ? `${ctx.location.name} › ` : ''}{ctx.shop?.name ?? 'this shop'}</strong> · Locally recorded sales appear first until synchronised.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <SearchInput value={q} onChange={setQ} placeholder="Receipt # or item…" className="w-56" />
            <Select value={filterSync} onChange={(e) => setFilterSync(e.target.value as 'all' | 'local' | 'synced')} className="w-40">
              <option value="all">All records</option>
              <option value="local">Local unsynced</option>
              <option value="synced">Synced</option>
            </Select>
          </div>
        </div>

        <DataTable
          rows={filtered}
          rowKey={(t) => t.id}
          onRowClick={setSelected}
          pageSize={14}
          empty={<EmptyState title="No matching transactions" description="Try another receipt number or clear filters." />}
          columns={[
            {
              key: 'num',
              header: 'Receipt #',
              sortBy: (t) => t.number,
              render: (t) => (
                <div>
                  <span className="font-mono text-xs font-semibold text-ink-900">{t.number}</span>
                  {t.orderType && <span className="ml-2 text-[11px] text-ink-500">{ORDER_TYPE_LABELS[t.orderType]}</span>}
                </div>
              ),
            },
            { key: 'time', header: 'Date & time', sortBy: (t) => t.createdAt, render: (t) => <span className="text-xs text-ink-600 tabular">{dateTime(t.createdAt)}</span> },
            {
              key: 'cashier',
              header: 'Cashier & terminal',
              render: (t) => (
                <div>
                  <p className="text-xs text-ink-800">{biz.employees.find((e) => e.id === t.cashierId)?.name ?? 'Staff'}</p>
                  <p className="text-[11px] text-ink-400">{biz.devices.find((d) => d.id === t.deviceId)?.name ?? t.deviceId}</p>
                </div>
              ),
            },
            { key: 'items', header: 'Items', align: 'right', render: (t) => <span className="text-xs tabular">{t.lines.length}</span> },
            {
              key: 'pay',
              header: 'Payment',
              render: (t) => <span className="text-xs text-ink-700">{t.payments.map((p) => PAYMENT_LABELS[p.method]).join(' + ')}</span>,
            },
            {
              key: 'total',
              header: 'Total',
              align: 'right',
              sortBy: (t) => t.total,
              render: (t) => (
                <span className={t.kind === 'refund' ? 'font-semibold text-danger-600 tabular' : 'font-semibold text-ink-900 tabular'}>
                  {t.kind === 'refund' ? '-' : ''}
                  {money(Math.abs(t.total))}
                </span>
              ),
            },
            {
              key: 'status',
              header: 'Status',
              render: (t) => (
                <Badge tone={t.kind === 'refund' ? 'danger' : t.status === 'voided' ? 'neutral' : t.status === 'completed' ? 'success' : 'warning'}>
                  {t.kind === 'refund' ? 'Refund' : t.status.replace('_', ' ')}
                </Badge>
              ),
            },
            {
              key: 'sync',
              header: 'Sync & LAN',
              render: (t) => (
                <div className="flex flex-col items-start gap-0.5">
                  <Badge tone={t.sync === 'synced' ? 'success' : t.sync === 'failed' ? 'danger' : 'warning'} dot>
                    {t.sync === 'synced' ? 'Synced' : t.sync === 'failed' ? 'Failed' : 'Local pending'}
                  </Badge>
                  {t.sync !== 'synced' && t.relayedAt && (
                    <span className="text-[10px] text-info-700">Relayed via LAN</span>
                  )}
                </div>
              ),
            },
          ]}
        />
      </div>

      {/* Transaction Detail & Reprint Drawer */}
      <Drawer
        open={!!selected}
        onClose={() => setSelected(null)}
        title={selected ? `Transaction ${selected.number}` : ''}
        description={selected ? dateTime(selected.createdAt) : undefined}
        footer={
          selected && (
            <div className="flex w-full flex-wrap items-center justify-between gap-2">
              <div className="flex gap-2">
                {selected.kind === 'sale' && selected.status !== 'voided' && selected.status !== 'refunded' && (
                  <Button size="sm" variant="outline" onClick={() => startRefund(selected)}>
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    Refund items
                  </Button>
                )}
                {selected.kind === 'sale' && selected.status === 'completed' && selected.sync !== 'synced' && (
                  <Button size="sm" variant="ghost" className="text-danger-600" onClick={() => setVoidTarget(selected)}>
                    <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                    Void
                  </Button>
                )}
              </div>
              <Button size="sm" variant="primary" onClick={() => window.print()}>
                <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                Reprint receipt
              </Button>
            </div>
          )
        }
      >
        {selected && <ReceiptPaper tx={selected} />}
      </Drawer>

      {/* Refund Workflow Modal */}
      <Modal
        open={!!refundTx}
        onClose={() => setRefundTx(null)}
        title={`Refund · ${refundTx?.number ?? ''}`}
        description="Select items and quantities to return to shop stock."
        size="md"
        footer={
          <>
            <Button variant="outline" onClick={() => setRefundTx(null)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={submitRefund}>
              Process refund
            </Button>
          </>
        }
      >
        {refundTx && (
          <div className="space-y-4">
            <ul className="divide-y divide-line rounded-lg border border-line">
              {refundTx.lines.map((l) => (
                <li key={l.id} className="flex items-center justify-between gap-3 px-3 py-2.5 text-xs">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-ink-900">{l.name}</p>
                    <p className="text-ink-500">
                      Sold: {l.qty} × {money(l.unitPrice)} {l.variantLabel ? `· ${l.variantLabel}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <label htmlFor={`rfq-${l.id}`} className="text-ink-500">
                      Return qty
                    </label>
                    <Input
                      id={`rfq-${l.id}`}
                      type="number"
                      min="0"
                      max={l.qty}
                      step={l.unit === 'kg' ? '0.1' : '1'}
                      value={refundQtys[l.id] ?? 0}
                      onChange={(e) => setRefundQtys((m) => ({ ...m, [l.id]: Math.min(l.qty, Math.max(0, Number(e.target.value) || 0)) }))}
                      className="h-8 w-20 text-right tabular"
                    />
                    <span className="w-16 text-right font-semibold tabular">
                      {money(round2(lineNet({ ...l, qty: refundQtys[l.id] ?? 0 })))}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Refund method" htmlFor="rf-method">
                <Select id="rf-method" value={refundMethod} onChange={(e) => setRefundMethod(e.target.value as PaymentMethod)}>
                  {biz.business.enabledPayments.map((m) => (
                    <option key={m} value={m}>
                      {PAYMENT_LABELS[m]}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Reason" htmlFor="rf-reason">
                <Input id="rf-reason" value={refundReason} onChange={(e) => setRefundReason(e.target.value)} />
              </Field>
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={!!voidTarget}
        onClose={() => setVoidTarget(null)}
        onConfirm={voidSale}
        title={`Void ${voidTarget?.number ?? ''}?`}
        message="This marks the unsynced local transaction as voided. This action is recorded in the audit log."
        confirmLabel="Void transaction"
      />
    </div>
  )
}
