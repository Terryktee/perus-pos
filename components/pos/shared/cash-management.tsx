'use client'

import { useState } from 'react'
import { ArrowDownLeft, ArrowUpRight, Calculator, CheckCircle2, Lock, Wallet } from 'lucide-react'
import { expectedCash, useApp, useBiz, useCashier, usePos, useTill } from '@/lib/store'
import { getDeviceContext } from '@/lib/hierarchy'
import { dateTime, money } from '@/lib/format'
import { cn, round2 } from '@/lib/utils'
import { Card, CardHeader, StatCard } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Field, Input, Textarea } from '@/components/ui/input'
import { Modal } from '@/components/ui/dialog'
import { DataTable } from '@/components/ui/table'
import { EmptyState, toast } from '@/components/ui/feedback'

const DENOMS = [
  { key: '100', label: '$100 notes', value: 100 },
  { key: '50', label: '$50 notes', value: 50 },
  { key: '20', label: '$20 notes', value: 20 },
  { key: '10', label: '$10 notes', value: 10 },
  { key: '5', label: '$5 notes', value: 5 },
  { key: '2', label: '$2 notes', value: 2 },
  { key: '1', label: '$1 notes', value: 1 },
  { key: 'coins', label: 'Coins (USD value)', value: 1 },
]

export function CashManagementView() {
  const biz = useBiz()
  const pos = usePos()
  const cashier = useCashier()
  const till = useTill()
  const openTill = useApp((s) => s.openTill)
  const addCashMovement = useApp((s) => s.addCashMovement)
  const closeTill = useApp((s) => s.closeTill)

  const ctx = getDeviceContext(biz, pos.deviceId)
  const device = ctx.device
  const shop = ctx.shop

  const [openFloat, setOpenFloat] = useState('50')
  const [moveModal, setMoveModal] = useState<'pay_in' | 'pay_out' | null>(null)
  const [moveAmount, setMoveAmount] = useState('')
  const [moveReason, setMoveReason] = useState('')

  // End-of-shift cash-up state
  const [closeModal, setCloseModal] = useState(false)
  const [counts, setCounts] = useState<Record<string, string>>({})
  const [closingNote, setClosingNote] = useState('')

  const countedTotal = round2(
    DENOMS.reduce((s, d) => {
      const n = Math.max(0, Number(counts[d.key]) || 0)
      return s + n * d.value
    }, 0),
  )

  const expected = till ? expectedCash(till) : 0
  const cashReceived = till ? round2(till.movements.filter((m) => m.type === 'cash_sale' || m.type === 'pay_in').reduce((s, m) => s + m.amount, 0)) : 0
  const cashPaidOut = till ? round2(till.movements.filter((m) => m.type === 'pay_out').reduce((s, m) => s + m.amount, 0)) : 0
  const cashRefunds = till ? round2(till.movements.filter((m) => m.type === 'cash_refund').reduce((s, m) => s + m.amount, 0)) : 0
  const variance = round2(countedTotal - expected)

  const closedSessions = biz.tillSessions.filter((t) => t.status === 'closed' && t.shopId === pos.shopId)

  return (
    <div className="h-full overflow-y-auto p-4 sm:p-6 scrollbar-thin">
      <div className="mx-auto max-w-6xl space-y-5">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-semibold text-ink-900">Cash management &amp; till shift</h1>
            <p className="text-xs text-ink-500">
              Cashier: <strong className="text-ink-800">{cashier?.name}</strong> · Terminal:{' '}
              <strong className="text-ink-800">{device?.name ?? pos.deviceId}</strong> ·{' '}
              {ctx.location?.name ? `${ctx.location.name} › ` : ''}
              {shop?.name ?? 'Shop'}
            </p>
          </div>
          {till ? (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => setMoveModal('pay_in')}>
                <ArrowDownLeft className="h-3.5 w-3.5 text-brand-600" aria-hidden="true" />
                Cash pay-in
              </Button>
              <Button size="sm" variant="outline" onClick={() => setMoveModal('pay_out')}>
                <ArrowUpRight className="h-3.5 w-3.5 text-danger-600" aria-hidden="true" />
                Cash pay-out
              </Button>
              <Button
                size="sm"
                variant="dark"
                onClick={() => {
                  setCounts({})
                  setClosingNote('')
                  setCloseModal(true)
                }}
              >
                <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                End-of-shift cash-up
              </Button>
            </div>
          ) : null}
        </div>

        {/* Active Till Session OR Open Till prompt */}
        {!till ? (
          <Card className="mx-auto max-w-lg">
            <CardHeader title="No open till session" description="Enter the opening cash float counted in the drawer to begin tracking cash movements." />
            <div className="space-y-4">
              <Field label="Opening float (USD)" htmlFor="cm-float">
                <Input id="cm-float" type="number" step="0.01" min="0" value={openFloat} onChange={(e) => setOpenFloat(e.target.value)} className="text-base font-semibold tabular" />
              </Field>
              <div className="flex flex-wrap gap-1.5">
                {[0, 20, 50, 100, 200].map((v) => (
                  <Button key={v} size="xs" variant="secondary" onClick={() => setOpenFloat(String(v))}>
                    {money(v)}
                  </Button>
                ))}
              </div>
              <Button
                variant="primary"
                size="lg"
                className="w-full"
                onClick={() => {
                  const v = Math.max(0, Number(openFloat) || 0)
                  openTill(v, device?.name ?? 'Main Till')
                  toast('Till opened', `Opening balance ${money(v)} recorded for ${cashier?.name}.`)
                }}
              >
                <Wallet className="h-4 w-4" aria-hidden="true" />
                Open till session
              </Button>
            </div>
          </Card>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <StatCard label="Opening float" value={money(till.openingFloat)} sublabel={`Opened ${dateTime(till.openedAt)}`} />
              <StatCard label="Cash received" value={money(cashReceived)} sublabel="Sales + pay-ins" />
              <StatCard label="Cash paid out" value={money(cashPaidOut)} sublabel="Petty cash / drops" />
              <StatCard label="Cash refunds" value={money(cashRefunds)} sublabel="Returned to customers" />
              <StatCard label="Expected in drawer" value={money(expected)} sublabel="Live calculated balance" className="border-brand-500/40 bg-brand-50/40" />
            </div>

            <Card padded={false}>
              <div className="flex items-center justify-between border-b border-line px-4 py-3">
                <div>
                  <h2 className="text-sm font-semibold text-ink-900">Current shift cash movements</h2>
                  <p className="text-xs text-ink-500">{till.movements.length} recorded events</p>
                </div>
                <Badge tone="success" dot>
                  Session open
                </Badge>
              </div>
              <DataTable
                rows={[...till.movements].reverse()}
                rowKey={(m) => m.id}
                pageSize={8}
                compact
                columns={[
                  { key: 'time', header: 'Time', render: (m) => <span className="text-xs text-ink-600 tabular">{dateTime(m.createdAt)}</span> },
                  {
                    key: 'type',
                    header: 'Type',
                    render: (m) => {
                      const tone = m.type === 'pay_out' || m.type === 'cash_refund' ? 'danger' : m.type === 'float' ? 'neutral' : 'success'
                      return <Badge tone={tone}>{m.type.replace('_', ' ')}</Badge>
                    },
                  },
                  { key: 'reason', header: 'Reason / Reference', render: (m) => <span className="text-ink-900">{m.reason}</span> },
                  {
                    key: 'amount',
                    header: 'Amount',
                    align: 'right',
                    render: (m) => {
                      const out = m.type === 'pay_out' || m.type === 'cash_refund'
                      return <span className={cn('font-semibold tabular', out ? 'text-danger-600' : 'text-success-700')}>{out ? '-' : '+'}{money(m.amount)}</span>
                    },
                  },
                ]}
              />
            </Card>
          </>
        )}

        {/* Historical cash-up sessions */}
        <Card padded={false}>
          <div className="border-b border-line px-4 py-3">
            <h2 className="text-sm font-semibold text-ink-900">Recent cash-up history</h2>
            <p className="text-xs text-ink-500">Closed till sessions and cash variance log</p>
          </div>
          <DataTable
            rows={closedSessions}
            rowKey={(t) => t.id}
            pageSize={8}
            empty={<EmptyState title="No closed sessions yet" />}
            columns={[
              { key: 'till', header: 'Till & Cashier', render: (t) => (<div><p className="font-medium text-ink-900">{t.tillName}</p><p className="text-xs text-ink-500">{biz.employees.find((e) => e.id === t.cashierId)?.name ?? 'Staff'}</p></div>) },
              { key: 'closed', header: 'Closed', render: (t) => <span className="text-xs text-ink-600 tabular">{t.closedAt ? dateTime(t.closedAt) : '—'}</span> },
              { key: 'float', header: 'Opening', align: 'right', render: (t) => <span className="tabular">{money(t.openingFloat)}</span> },
              { key: 'exp', header: 'Expected', align: 'right', render: (t) => <span className="tabular">{money(expectedCash(t))}</span> },
              { key: 'act', header: 'Actual counted', align: 'right', render: (t) => <span className="font-medium tabular">{money(t.countedCash ?? 0)}</span> },
              {
                key: 'var',
                header: 'Variance',
                align: 'right',
                render: (t) => {
                  const v = round2((t.countedCash ?? 0) - expectedCash(t))
                  return (
                    <Badge tone={Math.abs(v) < 0.01 ? 'success' : v < 0 ? 'danger' : 'warning'}>
                      {v === 0 ? 'Balanced' : `${v > 0 ? '+' : ''}${money(v)}`}
                    </Badge>
                  )
                },
              },
              { key: 'sync', header: 'Sync', render: (t) => <Badge tone={t.sync === 'synced' ? 'success' : 'warning'}>{t.sync}</Badge> },
            ]}
          />
        </Card>
      </div>

      {/* Pay-in / Pay-out Modal */}
      <Modal
        open={!!moveModal}
        onClose={() => setMoveModal(null)}
        title={moveModal === 'pay_in' ? 'Record cash pay-in' : 'Record cash pay-out'}
        description={moveModal === 'pay_in' ? 'Add extra change or float into the till drawer.' : 'Record petty cash paid out (e.g. supplier COD, safe drop).'}
        size="sm"
        footer={
          <>
            <Button variant="outline" onClick={() => setMoveModal(null)}>
              Cancel
            </Button>
            <Button
              variant={moveModal === 'pay_out' ? 'danger' : 'primary'}
              disabled={!Number(moveAmount) || !moveReason.trim()}
              onClick={() => {
                if (!moveModal) return
                addCashMovement(moveModal, Number(moveAmount), moveReason.trim())
                toast(moveModal === 'pay_in' ? 'Cash pay-in recorded' : 'Cash pay-out recorded', `${money(Number(moveAmount))} · ${moveReason}`)
                setMoveAmount('')
                setMoveReason('')
                setMoveModal(null)
              }}
            >
              Save movement
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label="Amount (USD)" htmlFor="mv-amt" required>
            <Input id="mv-amt" type="number" step="0.01" min="0.01" autoFocus value={moveAmount} onChange={(e) => setMoveAmount(e.target.value)} />
          </Field>
          <Field label="Reason" htmlFor="mv-reason" required>
            <Input
              id="mv-reason"
              placeholder={moveModal === 'pay_in' ? 'e.g. Added $1 change notes from safe' : 'e.g. Lobels bread COD delivery'}
              value={moveReason}
              onChange={(e) => setMoveReason(e.target.value)}
            />
          </Field>
        </div>
      </Modal>

      {/* End-of-shift Cash-up Modal */}
      <Modal
        open={closeModal}
        onClose={() => setCloseModal(false)}
        title="End-of-shift cash-up"
        description={`Count the cash in ${device?.name ?? 'the drawer'} by denomination.`}
        size="lg"
        footer={
          <>
            <Button variant="outline" onClick={() => setCloseModal(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                const denomNum: Record<string, number> = {}
                for (const d of DENOMS) denomNum[d.key] = Number(counts[d.key]) || 0
                closeTill(countedTotal, denomNum, closingNote.trim() || undefined)
                setCloseModal(false)
                toast('Till closed & cash-up saved', `Counted ${money(countedTotal)} (Variance: ${variance >= 0 ? '+' : ''}${money(variance)})`)
              }}
            >
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              Close till session
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-3 gap-3 rounded-lg bg-ink-900 p-4 text-white">
            <div>
              <p className="text-[11px] text-ink-300">Expected balance</p>
              <p className="text-lg font-bold tabular">{money(expected)}</p>
            </div>
            <div>
              <p className="text-[11px] text-ink-300">Actual counted</p>
              <p className="text-lg font-bold text-brand-400 tabular">{money(countedTotal)}</p>
            </div>
            <div>
              <p className="text-[11px] text-ink-300">Cash variance</p>
              <p className={cn('text-lg font-bold tabular', Math.abs(variance) < 0.01 ? 'text-brand-400' : variance < 0 ? 'text-danger-500' : 'text-warning-500')}>
                {variance >= 0 ? '+' : ''}
                {money(variance)}
              </p>
            </div>
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2">
            {DENOMS.map((d) => {
              const n = Math.max(0, Number(counts[d.key]) || 0)
              return (
                <div key={d.key} className="flex items-center justify-between gap-2 rounded-md border border-line px-3 py-2">
                  <label htmlFor={`den-${d.key}`} className="text-xs font-medium text-ink-700">
                    {d.label}
                  </label>
                  <div className="flex items-center gap-2">
                    <Input
                      id={`den-${d.key}`}
                      type="number"
                      min="0"
                      step={d.key === 'coins' ? '0.05' : '1'}
                      placeholder="0"
                      value={counts[d.key] ?? ''}
                      onChange={(e) => setCounts((c) => ({ ...c, [d.key]: e.target.value }))}
                      className="h-8 w-20 text-right tabular"
                    />
                    <span className="w-16 text-right text-xs font-semibold text-ink-900 tabular">{money(n * d.value)}</span>
                  </div>
                </div>
              )
            })}
          </div>

          <div className="flex items-center justify-between text-xs text-ink-500">
            <span className="inline-flex items-center gap-1">
              <Calculator className="h-3.5 w-3.5" aria-hidden="true" />
              Shortcut for demo:
            </span>
            <Button
              size="xs"
              variant="secondary"
              onClick={() => {
                // Pre-fill exact expected cash in $10/$1/coins
                const tens = Math.floor(expected / 10)
                const rem = round2(expected - tens * 10)
                const ones = Math.floor(rem)
                const coins = round2(rem - ones)
                setCounts({ '10': String(tens), '1': String(ones), coins: String(coins) })
              }}
            >
              Match expected ({money(expected)})
            </Button>
          </div>

          <Field label="Closing note / variance explanation (optional)" htmlFor="close-note">
            <Textarea id="close-note" rows={2} value={closingNote} onChange={(e) => setClosingNote(e.target.value)} placeholder="Notes for shop manager…" />
          </Field>
        </div>
      </Modal>
    </div>
  )
}
