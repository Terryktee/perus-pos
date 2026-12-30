'use client'

import { useEffect, useState } from 'react'
import { Banknote, Building, Check, CreditCard, Plus, Smartphone, Trash2, WifiOff } from 'lucide-react'
import type { Payment, PaymentMethod } from '@/lib/types'
import { useBiz, useConnectivity } from '@/lib/store'
import { money, PAYMENT_LABELS, zig } from '@/lib/format'
import { changeDue, isCash, quickTenders } from '@/lib/pos'
import { cn, round2 } from '@/lib/utils'
import { Modal } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input, Field } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'

const METHOD_ICON: Record<PaymentMethod, typeof Banknote> = {
  cash_usd: Banknote,
  cash_zig: Banknote,
  ecocash: Smartphone,
  innbucks: Smartphone,
  card: CreditCard,
  bank: Building,
}

export function PaymentDialog({
  open,
  onClose,
  total,
  title = 'Complete payment',
  confirmLabel,
  onComplete,
}: {
  open: boolean
  onClose: () => void
  /** Total due in USD. Negative values indicate a net refund/credit owed to customer (e.g. boutique exchange). */
  total: number
  title?: string
  confirmLabel?: string
  onComplete: (payments: Payment[]) => void
}) {
  const biz = useBiz()
  const conn = useConnectivity()
  const methods = biz.business.enabledPayments
  const zigRate = biz.business.zigRate
  const isRefundCredit = total < 0
  const absTotal = round2(Math.abs(total))

  const [selected, setSelected] = useState<PaymentMethod>(methods[0] ?? 'cash_usd')
  const [splitLegs, setSplitLegs] = useState<Payment[]>([])
  const [inputAmount, setInputAmount] = useState('')
  const [reference, setReference] = useState('')

  const paidSoFar = round2(splitLegs.reduce((s, p) => s + p.amount, 0))
  const remaining = round2(Math.max(0, absTotal - paidSoFar))

  useEffect(() => {
    if (open) {
      const m = methods[0] ?? 'cash_usd'
      setSelected(m)
      setSplitLegs([])
      setReference('')
      setInputAmount(m === 'cash_zig' ? String(round2(Math.abs(total) * zigRate)) : String(round2(Math.abs(total))))
    }
  }, [open, total, methods, zigRate])

  const selectMethod = (m: PaymentMethod) => {
    setSelected(m)
    setReference('')
    setInputAmount(m === 'cash_zig' ? String(round2(remaining * zigRate)) : String(remaining))
  }

  const parsedInput = Math.max(0, Number(inputAmount) || 0)
  const usdEquivalent = selected === 'cash_zig' ? round2(parsedInput / zigRate) : round2(parsedInput)

  const addSplitPayment = () => {
    if (usdEquivalent <= 0) return
    const applied = isCash(selected) ? usdEquivalent : Math.min(usdEquivalent, remaining)
    const leg: Payment = {
      method: selected,
      amount: round2(applied),
      tendered: isCash(selected) ? round2(parsedInput) : undefined,
      currency: selected === 'cash_zig' ? 'ZiG' : 'USD',
      reference: reference.trim() || undefined,
    }
    const nextLegs = [...splitLegs, leg]
    setSplitLegs(nextLegs)
    const nextRem = round2(Math.max(0, absTotal - nextLegs.reduce((s, p) => s + p.amount, 0)))
    setReference('')
    setInputAmount(selected === 'cash_zig' ? String(round2(nextRem * zigRate)) : String(nextRem))
  }

  // Final payments list if user clicks Complete directly without clicking "Add split"
  const finalPayments = (): Payment[] => {
    if (remaining <= 0.005) return splitLegs
    if (usdEquivalent <= 0) return splitLegs
    return [
      ...splitLegs,
      {
        method: selected,
        amount: round2(usdEquivalent),
        tendered: isCash(selected) ? round2(parsedInput) : undefined,
        currency: selected === 'cash_zig' ? 'ZiG' : 'USD',
        reference: reference.trim() || undefined,
      },
    ]
  }

  const previewPayments = finalPayments()
  const previewPaid = round2(previewPayments.reduce((s, p) => s + p.amount, 0))
  const canComplete = absTotal === 0 || previewPaid + 0.005 >= absTotal
  const change = isRefundCredit ? 0 : changeDue(absTotal, previewPayments)

  const tenders = quickTenders(remaining)

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={isRefundCredit ? 'Issue exchange credit / refund' : title}
      description={
        isRefundCredit
          ? `Return balance owed to customer: ${money(absTotal)}`
          : `1 USD = ${zig(zigRate)} · Supports single or split payments`
      }
      size="lg"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="lg"
            disabled={!canComplete}
            onClick={() => {
              onComplete(previewPayments)
              onClose()
            }}
          >
            <Check className="h-4 w-4" aria-hidden="true" />
            {confirmLabel ??
              (isRefundCredit
                ? `Refund ${money(absTotal)}`
                : conn.online
                  ? `Complete sale · ${money(absTotal)}`
                  : `Save locally · ${money(absTotal)}`)}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {!conn.online && (
          <div className="flex items-center gap-2 rounded-md border border-warning-500/30 bg-warning-50 px-3 py-2 text-xs text-warning-700">
            <WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Offline — this transaction will be stored on this device and synced when reconnected.</span>
          </div>
        )}

        {/* Totals bar */}
        <div className="grid grid-cols-3 gap-3 rounded-lg border border-line bg-ink-900 p-4 text-white">
          <div>
            <p className="text-[11px] uppercase tracking-wider text-ink-300">{isRefundCredit ? 'Refund due' : 'Amount due'}</p>
            <p className="mt-0.5 text-xl font-bold tabular">{money(absTotal)}</p>
            <p className="text-[11px] text-ink-400 tabular">{zig(absTotal * zigRate)}</p>
          </div>
          <div>
            <p className="text-[11px] uppercase tracking-wider text-ink-300">Remaining</p>
            <p className={cn('mt-0.5 text-xl font-bold tabular', remaining > 0 ? 'text-warning-500' : 'text-brand-400')}>
              {money(remaining)}
            </p>
          </div>
          <div>
            <p className="text-[11px] uppercase tracking-wider text-ink-300">Change due</p>
            <p className="mt-0.5 text-xl font-bold text-brand-400 tabular">{money(change)}</p>
            {change > 0 && <p className="text-[11px] text-ink-400 tabular">{zig(change * zigRate)}</p>}
          </div>
        </div>

        {/* Method selector */}
        <div>
          <p className="mb-2 text-xs font-medium text-ink-700">Payment method</p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {methods.map((m) => {
              const Icon = METHOD_ICON[m]
              const active = selected === m
              return (
                <button
                  key={m}
                  type="button"
                  onClick={() => selectMethod(m)}
                  className={cn(
                    'flex items-center gap-2 rounded-lg border px-3 py-2.5 text-left text-xs font-medium transition-colors',
                    active
                      ? 'border-brand-500 bg-brand-50 text-brand-800 ring-1 ring-brand-500'
                      : 'border-line bg-surface text-ink-700 hover:bg-ink-50',
                  )}
                >
                  <Icon className={cn('h-4 w-4 shrink-0', active ? 'text-brand-600' : 'text-ink-400')} aria-hidden="true" />
                  <span>{PAYMENT_LABELS[m]}</span>
                </button>
              )
            })}
          </div>
        </div>

        {/* Amount & quick tender */}
        {remaining > 0 && (
          <div className="rounded-lg border border-line bg-ink-50/50 p-3.5 space-y-3">
            <div className="grid gap-3 sm:grid-cols-12">
              <Field
                label={selected === 'cash_zig' ? 'Amount received (ZiG)' : isCash(selected) ? 'Cash received (USD)' : 'Amount (USD)'}
                htmlFor="pay-amount"
                className="sm:col-span-6"
                hint={selected === 'cash_zig' ? `Equals ${money(usdEquivalent)} at ${zigRate} ZiG/USD` : undefined}
              >
                <Input
                  id="pay-amount"
                  type="number"
                  step="0.01"
                  min="0"
                  autoFocus
                  value={inputAmount}
                  onChange={(e) => setInputAmount(e.target.value)}
                  className="h-10 text-base font-semibold tabular"
                />
              </Field>

              {!isCash(selected) ? (
                <Field label="Reference / last 4 digits (optional)" htmlFor="pay-ref" className="sm:col-span-6">
                  <Input
                    id="pay-ref"
                    placeholder={selected === 'ecocash' ? 'e.g. MP261224.0912' : 'Approval / ref #'}
                    value={reference}
                    onChange={(e) => setReference(e.target.value)}
                    className="h-10"
                  />
                </Field>
              ) : (
                <div className="flex flex-col justify-end sm:col-span-6">
                  <p className="mb-1 text-xs font-medium text-ink-600">Quick tender ({selected === 'cash_zig' ? 'ZiG' : 'USD'})</p>
                  <div className="flex flex-wrap gap-1.5">
                    {tenders.map((amt) => (
                      <Button
                        key={amt}
                        size="sm"
                        variant="outline"
                        onClick={() => setInputAmount(selected === 'cash_zig' ? String(round2(amt * zigRate)) : String(amt))}
                        className="tabular"
                      >
                        {selected === 'cash_zig' ? `${round2(amt * zigRate)}` : money(amt)}
                      </Button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {!isRefundCredit && (
              <div className="flex items-center justify-between pt-1">
                <span className="text-xs text-ink-500">Splitting payment across multiple methods?</span>
                <Button size="xs" variant="secondary" disabled={usdEquivalent <= 0} onClick={addSplitPayment}>
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  Add split payment
                </Button>
              </div>
            )}
          </div>
        )}

        {/* Added split payments */}
        {splitLegs.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-ink-700">Split payments added</p>
            <ul className="divide-y divide-line rounded-lg border border-line">
              {splitLegs.map((leg, i) => (
                <li key={i} className="flex items-center justify-between px-3 py-2 text-xs">
                  <div className="flex items-center gap-2">
                    <Badge tone="brand">{PAYMENT_LABELS[leg.method]}</Badge>
                    {leg.reference && <span className="font-mono text-ink-500">{leg.reference}</span>}
                    {leg.currency === 'ZiG' && leg.tendered && <span className="text-ink-500 tabular">({zig(leg.tendered)})</span>}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-ink-900 tabular">{money(leg.amount)}</span>
                    <button
                      type="button"
                      aria-label="Remove payment leg"
                      onClick={() => setSplitLegs((cur) => cur.filter((_, idx) => idx !== i))}
                      className="rounded p-1 text-ink-400 hover:bg-danger-50 hover:text-danger-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Modal>
  )
}
