'use client'

import { useState } from 'react'
import { ArrowDownLeft, ArrowUpRight, CheckCircle2, Lock, Wallet } from 'lucide-react'
import { attempt, pos as till_, useBiz, useCashier, useCan, usePos, useTill } from '@/lib/store'
import { getDeviceContext } from '@/lib/hierarchy'
import { dateTime, money, zig } from '@/lib/format'
import type { Cash } from '@/lib/types'
import { cn, round2 } from '@/lib/utils'
import { Card, CardHeader, StatCard } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Field, Input, Select, Textarea } from '@/components/ui/input'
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
/** Both currencies of a drawer, leaving out ZiG when there is none */
const both = (c?: Cash) => (!c ? '—' : c.ZiG ? `${money(c.USD)} · ${zig(c.ZiG)}` : money(c.USD))

export function CashManagementView() {
  const biz = useBiz()
  const pos = usePos()
  const cashier = useCashier()
  const till = useTill()
  const mayOpenDrawer = useCan('pos.open_till')

  const ctx = getDeviceContext(biz, pos.deviceId)
  const device = ctx.device
  const shop = ctx.shop

  const [openFloat, setOpenFloat] = useState('')
  const [openZig, setOpenZig] = useState('')
  const [busy, setBusy] = useState(false)
  const [moveModal, setMoveModal] = useState<'pay_in' | 'pay_out' | null>(null)
  const [moveAmount, setMoveAmount] = useState('')
  const [moveCurrency, setMoveCurrency] = useState<'USD' | 'ZiG'>('USD')
  const [moveReason, setMoveReason] = useState('')

  // End-of-shift cash-up state
  const [closeModal, setCloseModal] = useState(false)
  const [counts, setCounts] = useState<Record<string, string>>({})
  const [countedZig, setCountedZig] = useState('')
  const [closingNote, setClosingNote] = useState('')
  const work = async (job: () => Promise<unknown>, title: string) => {
    setBusy(true)
    const ok = await attempt(job, title)
    setBusy(false)
    return ok
  }

  const countedTotal = round2(
    DENOMS.reduce((s, d) => {
      const n = Math.max(0, Number(counts[d.key]) || 0)
      return s + n * d.value
    }, 0),
  )

  const expected = till?.expected ?? { USD: 0, ZiG: 0 }
  const sum = (types: string[]): Cash => {
    const of = (currency: 'USD' | 'ZiG') =>
      Math.abs(round2((till?.movements ?? []).filter((m) => types.includes(m.type) && m.currency === currency).reduce((s, m) => s + m.amount, 0)))
    return { USD: of('USD'), ZiG: of('ZiG') }
  }
  const variance = round2(countedTotal - expected.USD)
  const zigVariance = round2((Number(countedZig) || 0) - expected.ZiG)
  const closedSessions = biz.tillSessions.filter((t) => t.status === 'closed')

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
              {mayOpenDrawer && (
                <Button size="sm" variant="outline" onClick={() => void attempt(() => till_.openDrawer(), 'The drawer did not open')}>
                  <Wallet className="h-3.5 w-3.5" aria-hidden="true" />
                  Open drawer
                </Button>
              )}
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
                  setCountedZig('')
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
              <Field label="Opening float (ZiG)" htmlFor="cm-float-zig">
                <Input id="cm-float-zig" type="number" step="0.01" min="0" placeholder="0.00" value={openZig} onChange={(e) => setOpenZig(e.target.value)} className="tabular" />
              </Field>
              <Button
                variant="primary"
                size="lg"
                className="w-full"
                disabled={busy || !mayOpenDrawer}
                onClick={() => void work(() => till_.openTill({ USD: Number(openFloat) || 0, ZiG: Number(openZig) || 0 }), 'Till not opened')}
              >
                <Wallet className="h-4 w-4" aria-hidden="true" />
                Open till session
              </Button>
            </div>
          </Card>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <StatCard label="Opening float" value={both(sum(['float']))} sublabel={`Opened ${dateTime(till.openedAt)}`} />
              <StatCard label="Cash received" value={both(sum(['cash_sale', 'pay_in']))} sublabel="Sales + pay-ins" />
              <StatCard label="Cash paid out" value={both(sum(['pay_out']))} sublabel="Petty cash / drops" />
              <StatCard label="Cash refunds" value={both(sum(['cash_refund']))} sublabel="Returned to customers" />
              <StatCard label="Expected in drawer" value={both(expected)} sublabel="What the count should show" className="border-brand-500/40 bg-brand-50/40" />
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
                      const out = m.amount < 0
                      return <span className={cn('font-semibold tabular', out ? 'text-danger-600' : 'text-success-700')}>{m.amount < 0 ? '-' : '+'}{m.currency === 'ZiG' ? zig(Math.abs(m.amount)) : money(Math.abs(m.amount))}</span>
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
              { key: 'float', header: 'Opening', align: 'right', render: (t) => <span className="tabular">{both({ USD: round2(t.movements.filter((m) => m.type === 'float' && m.currency === 'USD').reduce((s, m) => s + m.amount, 0)), ZiG: round2(t.movements.filter((m) => m.type === 'float' && m.currency === 'ZiG').reduce((s, m) => s + m.amount, 0)) })}</span> },
              { key: 'exp', header: 'Expected', align: 'right', render: (t) => <span className="tabular">{both(t.expected)}</span> },
              { key: 'act', header: 'Actual counted', align: 'right', render: (t) => <span className="font-medium tabular">{both(t.counted)}</span> },
              {
                key: 'var',
                header: 'Variance',
                align: 'right',
                render: (t) => {
                  const v = t.variance ?? { USD: 0, ZiG: 0 }
                  return (
                    <Badge tone={!v.USD && !v.ZiG ? 'success' : v.USD < 0 || v.ZiG < 0 ? 'danger' : 'warning'}>{!v.USD && !v.ZiG ? 'Balanced' : both(v)}</Badge>
                  )
                },
              },
              { key: 'sync', header: 'Sync', render: (t) => <Badge tone={t.sync === 'synced' ? 'success' : 'warning'}>{t.sync === 'synced' ? 'In the cloud' : 'On this till'}</Badge> },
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
              disabled={busy || !Number(moveAmount) || !moveReason.trim()}
              onClick={() => {
                if (!moveModal) return
                void work(async () => {
                  await till_.moveCash(moveModal, moveCurrency, Number(moveAmount), moveReason)
                  toast(moveModal === 'pay_in' ? 'Cash put in' : 'Cash taken out')
                  setMoveAmount('')
                  setMoveReason('')
                  setMoveModal(null)
                }, 'Not recorded')
              }}
            >
              Save movement
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label="Currency" htmlFor="mv-cur">
            <Select id="mv-cur" value={moveCurrency} onChange={(e) => setMoveCurrency(e.target.value as 'USD' | 'ZiG')}>
              <option value="USD">USD</option>
              <option value="ZiG">ZiG</option>
            </Select>
          </Field>
          <Field label="Amount" htmlFor="mv-amt" required>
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
              disabled={busy || (expected.ZiG > 0 && countedZig === '')}
              onClick={() => {
                const denomNum: Record<string, number> = {}
                for (const d of DENOMS) denomNum[d.key] = Number(counts[d.key]) || 0
                const { coins: _, ...notes } = denomNum
                void work(async () => {
                  await till_.closeTill({ USD: countedTotal, ...((expected.ZiG || countedZig) && { ZiG: Number(countedZig) || 0 }) }, notes, closingNote.trim() || undefined)
                  setCloseModal(false)
                  toast('Till closed', variance || zigVariance ? 'The difference is recorded for the manager.' : 'The count matches.')
                }, 'Till not closed')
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
              <p className="text-lg font-bold tabular">{both(expected)}</p>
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

          {(expected.ZiG !== 0 || countedZig !== '') && (
            <Field label="ZiG counted" htmlFor="count-zig" hint={countedZig === '' ? undefined : zigVariance ? `Difference: ${zig(zigVariance)}` : 'Matches'} required>
              <Input id="count-zig" type="number" min="0" step="0.01" value={countedZig} onChange={(e) => setCountedZig(e.target.value)} className="tabular" />
            </Field>
          )}

          <Field label="Closing note / variance explanation (optional)" htmlFor="close-note">
            <Textarea id="close-note" rows={2} value={closingNote} onChange={(e) => setClosingNote(e.target.value)} placeholder="Notes for shop manager…" />
          </Field>
        </div>
      </Modal>
    </div>
  )
}
