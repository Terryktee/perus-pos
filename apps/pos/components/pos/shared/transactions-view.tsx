'use client'

import { useMemo, useState } from 'react'
import { Printer, RotateCcw, Ban } from 'lucide-react'
import type { PaymentMethod, Transaction } from '@/lib/types'
import { attempt, pos as till, useBiz, useCashier, usePos } from '@/lib/store'
import { getDeviceContext } from '@/lib/hierarchy'
import { dateTime, money, ORDER_TYPE_LABELS, PAYMENT_LABELS } from '@/lib/format'
import { isCash } from '@/lib/pos'
import { returnable, returnValue } from '@/lib/returns'
import { round2 } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DataTable } from '@/components/ui/table'
import { Drawer, Modal } from '@/components/ui/dialog'
import { Field, Input, SearchInput, Select, Switch } from '@/components/ui/input'
import { EmptyState, toast } from '@/components/ui/feedback'
import { ReceiptPaper } from '@/components/pos/shared/receipt-preview'

export function PosTransactionsView() {
  const biz = useBiz()
  const pos = usePos()
  const cashier = useCashier()
  const ctx = getDeviceContext(biz, pos.deviceId)

  const [q, setQ] = useState('')
  const [filterSync, setFilterSync] = useState<'all' | 'local' | 'synced'>('all')
  const [selected, setSelected] = useState<Transaction | null>(null)
  const [refundTx, setRefundTx] = useState<Transaction | null>(null)
  const [refundQtys, setRefundQtys] = useState<Record<string, number>>({})
  const [refundReason, setRefundReason] = useState('Customer return')
  const [refundMethod, setRefundMethod] = useState<PaymentMethod>('cash_usd')
  const [refundReference, setRefundReference] = useState('')
  const [restock, setRestock] = useState(true)
  const [busy, setBusy] = useState(false)
  const [voidReason, setVoidReason] = useState('')
  const [voidTarget, setVoidTarget] = useState<Transaction | null>(null)

  const allTx = biz.transactions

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
    for (const l of tx.lines) map[l.id] = returnable(tx, l)
    setRefundQtys(map)
    setRefundReason('Customer return')
    setRefundReference('')
    setRestock(true)
    setRefundMethod(tx.payments[0]?.method ?? 'cash_usd')
    setRefundTx(tx)
  }

  const refundTotal = refundTx ? round2(refundTx.lines.reduce((s, l) => s + returnValue(refundTx, l, refundQtys[l.id] ?? 0), 0)) : 0

  const submitRefund = async () => {
    if (!refundTx || !refundTotal) return
    const lines = refundTx.lines.map((l) => ({ lineId: l.id, qty: refundQtys[l.id] ?? 0, restock })).filter((l) => l.qty > 0)
    setBusy(true)
    await attempt(async () => {
      const rf = await till.refund(refundTx.id, lines, refundReason, refundMethod, refundReference)
      toast('Refund recorded', `${rf.number} · ${money(rf.total)} back by ${PAYMENT_LABELS[refundMethod]}.`)
      setRefundTx(null)
      setSelected(rf)
    }, 'Refund not recorded')
    setBusy(false)
  }

  const voidSale = async () => {
    if (!voidTarget) return
    setBusy(true)
    await attempt(async () => {
      const v = await till.void(voidTarget.id, voidReason)
      toast('Sale voided', `${voidTarget.number} was cancelled with ${v.number}.`, 'warning')
      setVoidTarget(null)
      setSelected(v)
    }, 'Sale not voided')
    setBusy(false)
  }

  const lookUp = () => attempt(async () => setSelected(await till.findSale(q)), 'Receipt not found')
  const today = (t: Transaction) => new Date(t.createdAt).toDateString() === new Date().toDateString()

  return (
    <div className="h-full overflow-y-auto p-4 sm:p-6 scrollbar-thin">
      <div className="mx-auto max-w-6xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-semibold text-ink-900">Transactions, refunds &amp; reprints</h1>
            <p className="text-xs text-ink-500">
              The last seven days at <strong className="text-ink-800">{ctx.shop?.name ?? 'this shop'}</strong>. Look up older receipts by their number.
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
          empty={
            <EmptyState
              title="No matching transactions"
              description="It may have been made on another till or more than a week ago."
              action={
                q.trim().length > 5 && (
                  <Button size="sm" variant="outline" onClick={lookUp}>
                    Look for “{q.trim()}” on other tills and in the cloud
                  </Button>
                )
              }
            />
          }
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
                  <p className="text-xs text-ink-800">{biz.employees.find((e) => e.id === t.cashierId)?.name ?? t.cashierName ?? 'Staff'}</p>
                  <p className="text-[11px] text-ink-400">{biz.devices.find((d) => d.id === t.deviceId)?.name ?? t.deviceName ?? 'Another till'}</p>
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
                <span className={t.kind !== 'sale' ? 'font-semibold text-danger-600 tabular' : 'font-semibold text-ink-900 tabular'}>
                  {t.kind !== 'sale' ? '-' : ''}
                  {money(Math.abs(t.total))}
                </span>
              ),
            },
            {
              key: 'status',
              header: 'Status',
              render: (t) => (
                <Badge tone={t.kind !== 'sale' ? 'danger' : t.status === 'voided' ? 'neutral' : t.status === 'completed' ? 'success' : 'warning'}>
                  {t.kind === 'refund' ? 'Refund' : t.kind === 'void' ? 'Void' : t.status.replace('_', ' ')}
                </Badge>
              ),
            },
            {
              key: 'sync',
              header: 'Sync & LAN',
              render: (t) => (
                <div className="flex flex-col items-start gap-0.5">
                  <Badge tone={t.sync === 'synced' ? 'success' : t.sync === 'failed' ? 'danger' : 'warning'} dot>
                    {t.sync === 'synced' ? 'In the cloud' : t.sync === 'failed' ? 'Refused' : 'On this till'}
                  </Badge>
                  {t.sync !== 'synced' && t.relayedAt && (
                    <span className="text-[10px] text-info-700">Shared with the branch</span>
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
                {selected.kind === 'sale' && selected.status === 'completed' && today(selected) && (
                  <Button size="sm" variant="ghost" className="text-danger-600" onClick={() => { setVoidReason(''); setVoidTarget(selected) }}>
                    <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                    Void
                  </Button>
                )}
              </div>
              <Button size="sm" variant="primary" onClick={() => void attempt(() => till.print(selected.id, true), 'Receipt not printed')}>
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
        description="Choose what the customer brings back."
        size="md"
        footer={
          <>
            <Button variant="outline" onClick={() => setRefundTx(null)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={submitRefund} disabled={busy || !refundTotal || !refundReason.trim()}>
              Refund {money(refundTotal)}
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
                      {returnable(refundTx, l)} of {l.qty} can come back · {money(l.unitPrice)} {l.variantLabel ? `· ${l.variantLabel}` : ''}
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
                      max={returnable(refundTx, l)}
                      step={l.unit === 'kg' ? '0.001' : '1'}
                      value={refundQtys[l.id] ?? 0}
                      onChange={(e) => setRefundQtys((m) => ({ ...m, [l.id]: Math.min(returnable(refundTx, l), Math.max(0, Number(e.target.value) || 0)) }))}
                      className="h-8 w-20 text-right tabular"
                    />
                    <span className="w-16 text-right font-semibold tabular">
                      {money(returnValue(refundTx, l, refundQtys[l.id] ?? 0))}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Refund method" htmlFor="rf-method">
                <Select id="rf-method" value={refundMethod} onChange={(e) => setRefundMethod(e.target.value as PaymentMethod)}>
                  {biz.business.enabledPayments.filter((m) => m !== 'loyalty' && (m !== 'account' || refundTx.customerId)).map((m) => (
                    <option key={m} value={m}>
                      {PAYMENT_LABELS[m]}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Reason" htmlFor="rf-reason">
                <Input id="rf-reason" value={refundReason} onChange={(e) => setRefundReason(e.target.value)} />
              </Field>
              {!isCash(refundMethod) && refundMethod !== 'account' && (
                <Field label="Reference of the refund" htmlFor="rf-ref" hint="Leave empty to use the reference of the original payment." className="sm:col-span-2">
                  <Input id="rf-ref" value={refundReference} onChange={(e) => setRefundReference(e.target.value)} />
                </Field>
              )}
            </div>
            <Switch checked={restock} onChange={setRestock} label="Put the goods back into stock" description="Turn off when they are damaged or cannot be sold again." />
            {!cashier?.permissions.includes('pos.refund') && <p className="text-xs text-ink-500">A supervisor will be asked to approve this.</p>}
          </div>
        )}
      </Modal>

      <Modal
        open={!!voidTarget}
        onClose={() => setVoidTarget(null)}
        title={`Void ${voidTarget?.number ?? ''}?`}
        description="The whole sale is cancelled: the goods return to stock and any cash leaves the drawer."
        size="sm"
        footer={
          <>
            <Button variant="outline" onClick={() => setVoidTarget(null)}>
              Keep the sale
            </Button>
            <Button variant="danger" onClick={voidSale} disabled={busy || !voidReason.trim()}>
              Void {money(voidTarget?.total ?? 0)}
            </Button>
          </>
        }
      >
        <Field label="Reason" htmlFor="void-reason" required>
          <Input id="void-reason" autoFocus value={voidReason} onChange={(e) => setVoidReason(e.target.value)} placeholder="e.g. Rung up twice" />
        </Field>
      </Modal>
    </div>
  )
}
