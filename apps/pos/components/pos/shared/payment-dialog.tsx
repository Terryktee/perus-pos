'use client'

import { useEffect, useRef, useState } from 'react'
import { Banknote, Building, Check, CreditCard, Loader2, Plus, Smartphone, Star, Trash2, UserRound, WifiOff } from 'lucide-react'
import type { Payment, PaymentMethod } from '@/lib/types'
import { attempt, pos as till, useApp, useBiz, useConnectivity } from '@/lib/store'
import type { PaymentIntent } from '@/lib/store'
import { money, PAYMENT_LABELS, zig } from '@/lib/format'
import { isCash, quickTenders } from '@/lib/pos'
import { cn, round2 } from '@/lib/utils'
import { Modal } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input, Field } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { QrCode } from '@/components/ui/qr'

const ICON: Record<PaymentMethod, typeof Banknote> = {
  cash_usd: Banknote, cash_zig: Banknote, ecocash: Smartphone, innbucks: Smartphone, card: CreditCard, bank: Building, account: UserRound, loyalty: Star,
}
const WALLETS: PaymentMethod[] = ['ecocash', 'innbucks']
const FINAL = new Set(['succeeded', 'failed', 'cancelled', 'review', 'refunded'])

export function PaymentDialog({ open, onClose, total, title = 'Complete payment', customerId, onComplete }: {
  open: boolean
  onClose: () => void
  /** Due in USD */
  total: number
  title?: string
  customerId?: string
  /** Records the sale. The dialog stays open when it resolves to false. */
  onComplete: (payments: Payment[]) => Promise<boolean>
}) {
  const biz = useBiz()
  const conn = useConnectivity()
  const providers = useApp((s) => s.providers)
  const cloudSession = useApp((s) => s.cloudSession)
  const customer = biz.customers.find((c) => c.id === customerId)
  const { zigRate, enabledPayments, settings } = biz.business
  const methods = enabledPayments.filter((m) => (m !== 'loyalty' || !!customer?.loyaltyPoints) && (m !== 'account' || !!customer?.creditEnabled))

  const [selected, setSelected] = useState<PaymentMethod>('cash_usd')
  const [legs, setLegs] = useState<Payment[]>([])
  const [amount, setAmount] = useState('')
  const [reference, setReference] = useState('')
  const [phone, setPhone] = useState('')
  const [intent, setIntent] = useState<PaymentIntent & { amount: number; method: PaymentMethod }>()
  const [busy, setBusy] = useState(false)

  const paid = round2(legs.reduce((s, p) => s + p.amount, 0))
  const remaining = round2(Math.max(0, total - paid))
  const inZig = selected === 'cash_zig'
  const suggest = (m: PaymentMethod, usd: number) => String(m === 'cash_zig' ? Math.ceil(usd * zigRate * 100 - 1e-6) / 100 : usd)
  const choose = (m: PaymentMethod, due = remaining) => {
    setSelected(m)
    setReference('')
    setAmount(suggest(m, due))
  }

  const wasOpen = useRef(false)
  useEffect(() => {
    if (open && !wasOpen.current) {
      setLegs([])
      setIntent(undefined)
      setPhone(customer?.phone ?? '')
      choose(methods[0] ?? 'cash_usd', total)
    }
    wasOpen.current = open
  })

  const typed = Math.max(0, Number(amount) || 0)
  const usd = inZig ? round2(typed / zigRate) : round2(typed)
  // A payment request proves that the money arrived. Without one, the cashier has to type a reference.
  const canRequest = !isCash(selected) && conn.online && cloudSession && providers.some((p) => p.method === selected)
  const mustRequest = WALLETS.includes(selected) && conn.online && !settings.unverifiedWallets
  const needsReference = !isCash(selected) && selected !== 'account' && selected !== 'loyalty'
  const valid = usd > 0 && (isCash(selected) || usd <= remaining + 0.001) && (!needsReference || (!mustRequest && !!reference.trim()))
  const leg = (): Payment => ({
    method: selected, amount: usd, tendered: isCash(selected) ? round2(typed) : undefined, currency: inZig ? 'ZiG' : 'USD', reference: reference.trim() || undefined,
  })
  const all = remaining > 0 && valid ? [...legs, leg()] : legs
  const covered = round2(all.reduce((s, p) => s + p.amount, 0))
  const enough = total <= 0 || covered >= total
  const change = round2(Math.max(0, covered - total))

  const add = (p: Payment) => {
    const next = [...legs, p]
    setLegs(next)
    choose(selected, round2(Math.max(0, total - next.reduce((s, x) => s + x.amount, 0))))
  }
  const request = () =>
    attempt(async () => {
      const due = Math.min(usd, remaining)
      setIntent({ ...(await till.requestPayment(selected, due, phone.trim() || undefined)), amount: due, method: selected })
    }, 'The payment request was not sent')

  // Ask how the request is doing until the provider has an answer.
  const intentId = intent && !FINAL.has(intent.status) ? intent.id : undefined
  useEffect(() => {
    if (!intentId || !open) return
    let over = false
    const timer = setInterval(async () => {
      const now = await till.checkPayment(intentId).catch(() => undefined)
      if (now && !over) setIntent((i) => i && { ...i, ...now, amount: i.amount, method: i.method })
    }, 4000)
    return () => {
      over = true
      clearInterval(timer)
    }
  }, [intentId, open])
  useEffect(() => {
    if (intent?.status !== 'succeeded') return
    add({ method: intent.method, amount: intent.amount, currency: 'USD', intent: intent.id, reference: String(intent.provider_reference ?? intent.reference ?? '') })
    setIntent(undefined)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intent?.status])

  const finish = async () => {
    setBusy(true)
    const ok = await onComplete(all)
    setBusy(false)
    if (ok) onClose()
  }
  const confirmed = legs.some((l) => l.intent) || !!intentId
  const close = () => {
    if (busy) return
    if (confirmed && !window.confirm('A payment request is open or already paid. Close anyway? A paid request can be used by its reference or refunded in Perus Cloud.')) return
    onClose()
  }

  return (
    <Modal
      open={open}
      onClose={close}
      dismissible={!confirmed && !busy}
      title={title}
      description={`1 USD = ${zig(zigRate)}. One or several payments.`}
      size="lg"
      footer={
        <>
          <Button variant="outline" onClick={close} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" size="lg" disabled={!enough || busy || !!intentId} onClick={finish}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Check className="h-4 w-4" aria-hidden="true" />}
            Complete sale · {money(total)}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {!conn.online && (
          <div className="flex items-center gap-2 rounded-md border border-warning-500/30 bg-warning-50 px-3 py-2 text-xs text-warning-700">
            <WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>No connection. The sale is kept on this till and sent later. Wallet payments cannot be confirmed: check the customer’s message yourself.</span>
          </div>
        )}

        <div className="grid grid-cols-3 gap-3 rounded-lg border border-line bg-ink-900 p-4 text-white">
          <div>
            <p className="text-[11px] uppercase tracking-wider text-ink-300">Amount due</p>
            <p className="mt-0.5 text-xl font-bold tabular">{money(total)}</p>
            <p className="text-[11px] text-ink-400 tabular">{zig(total * zigRate)}</p>
          </div>
          <div>
            <p className="text-[11px] uppercase tracking-wider text-ink-300">Remaining</p>
            <p className={cn('mt-0.5 text-xl font-bold tabular', remaining > 0 ? 'text-warning-500' : 'text-brand-400')}>{money(remaining)}</p>
          </div>
          <div>
            <p className="text-[11px] uppercase tracking-wider text-ink-300">Change (USD)</p>
            <p className="mt-0.5 text-xl font-bold text-brand-400 tabular">{money(change)}</p>
          </div>
        </div>

        <div>
          <p className="mb-2 text-xs font-medium text-ink-700">Payment method</p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {methods.map((m) => {
              const Icon = ICON[m]
              const active = selected === m
              return (
                <button
                  key={m}
                  type="button"
                  aria-pressed={active}
                  disabled={!!intentId}
                  onClick={() => choose(m)}
                  className={cn(
                    'flex items-center gap-2 rounded-lg border px-3 py-2.5 text-left text-xs font-medium transition-colors disabled:opacity-50',
                    active ? 'border-brand-500 bg-brand-50 text-brand-800 ring-1 ring-brand-500' : 'border-line bg-surface text-ink-700 hover:bg-ink-50',
                  )}
                >
                  <Icon className={cn('h-4 w-4 shrink-0', active ? 'text-brand-600' : 'text-ink-400')} aria-hidden="true" />
                  <span>{PAYMENT_LABELS[m]}</span>
                </button>
              )
            })}
          </div>
        </div>

        {intent ? (
          <Request intent={intent} onDrop={() => setIntent(undefined)} />
        ) : (
          remaining > 0 && (
            <div className="space-y-3 rounded-lg border border-line bg-ink-50/50 p-3.5">
              <div className="grid gap-3 sm:grid-cols-12">
                <Field
                  label={inZig ? 'Cash received (ZiG)' : isCash(selected) ? 'Cash received (USD)' : 'Amount (USD)'}
                  htmlFor="pay-amount"
                  className="sm:col-span-6"
                  hint={inZig ? `Equals ${money(usd)}` : undefined}
                >
                  <Input id="pay-amount" type="number" step="0.01" min="0" autoFocus value={amount} onChange={(e) => setAmount(e.target.value)} className="h-10 text-base font-semibold tabular" />
                </Field>
                {isCash(selected) ? (
                  <div className="flex flex-col justify-end sm:col-span-6">
                    <p className="mb-1 text-xs font-medium text-ink-600">Quick tender</p>
                    <div className="flex flex-wrap gap-1.5">
                      {(inZig ? [remaining] : quickTenders(remaining)).map((v) => (
                        <Button key={v} size="sm" variant="outline" onClick={() => setAmount(suggest(selected, v))} className="tabular">
                          {inZig ? zig(Number(suggest(selected, v))) : money(v)}
                        </Button>
                      ))}
                    </div>
                  </div>
                ) : canRequest && WALLETS.includes(selected) ? (
                  <Field label="Customer’s phone" htmlFor="pay-phone" className="sm:col-span-6">
                    <Input id="pay-phone" type="tel" placeholder="077 123 4567" value={phone} onChange={(e) => setPhone(e.target.value.replace(/[^\d+]/g, ''))} className="h-10" />
                  </Field>
                ) : (
                  needsReference && !mustRequest && (
                    <Field label="Reference from the slip or message" htmlFor="pay-ref" className="sm:col-span-6" required>
                      <Input id="pay-ref" value={reference} onChange={(e) => setReference(e.target.value)} className="h-10" />
                    </Field>
                  )
                )}
              </div>
              {mustRequest && !canRequest && (
                <p className="text-xs text-warning-700">
                  {providers.some((p) => p.method === selected)
                    ? 'Lock the till and sign in again while connected to send payment requests.'
                    : `${PAYMENT_LABELS[selected]} needs a merchant account in Perus Cloud under Payments, so each payment can be confirmed.`}
                </p>
              )}
              {selected === 'loyalty' && <p className="text-xs text-ink-500">{customer?.loyaltyPoints} points available.</p>}
              {selected === 'account' && <p className="text-xs text-ink-500">{customer?.name} already owes {money(customer?.balance ?? 0)}.</p>}
              <div className="flex flex-wrap items-center justify-end gap-2">
                {canRequest && (
                  <Button size="sm" variant="primary" disabled={usd <= 0 || (WALLETS.includes(selected) && phone.replace(/\D/g, '').length < 9)} onClick={request}>
                    <Smartphone className="h-3.5 w-3.5" aria-hidden="true" />
                    Request {money(Math.min(usd, remaining))}
                  </Button>
                )}
                <Button size="sm" variant="secondary" disabled={!valid} onClick={() => add(leg())}>
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  Add as part payment
                </Button>
              </div>
            </div>
          )
        )}

        {legs.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-ink-700">Payments so far</p>
            <ul className="divide-y divide-line rounded-lg border border-line">
              {legs.map((l, i) => (
                <li key={i} className="flex items-center justify-between px-3 py-2 text-xs">
                  <div className="flex items-center gap-2">
                    <Badge tone="brand">{PAYMENT_LABELS[l.method]}</Badge>
                    {l.intent && <Badge tone="success">Confirmed</Badge>}
                    {l.reference && <span className="font-mono text-ink-500">{l.reference}</span>}
                    {l.currency === 'ZiG' && l.tendered && <span className="text-ink-500 tabular">({zig(l.tendered)})</span>}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-ink-900 tabular">{money(l.amount)}</span>
                    {!l.intent && (
                      <button type="button" aria-label="Remove this payment" onClick={() => setLegs((cur) => cur.filter((_, k) => k !== i))} className="rounded p-1 text-ink-400 hover:bg-danger-50 hover:text-danger-600">
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}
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

function Request({ intent, onDrop }: { intent: PaymentIntent & { amount: number; method: PaymentMethod }; onDrop: () => void }) {
  const waiting = !FINAL.has(intent.status)
  const told = (intent.instructions ?? {}) as { authorization_code?: string; expires?: string; text?: string; pay_url?: string }
  return (
    <div role="status" className={cn('space-y-2 rounded-lg border p-4 text-sm', waiting ? 'border-info-500/30 bg-info-50 text-info-700' : 'border-danger-500/30 bg-danger-50 text-danger-700')}>
      <p className="flex items-center gap-2 font-medium">
        {waiting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
        {waiting
          ? `Waiting for the customer to pay ${money(intent.amount)} with ${PAYMENT_LABELS[intent.method]}`
          : intent.status === 'review'
            ? 'The provider’s answer needs checking in Perus Cloud before this payment can be used.'
            : `The payment did not go through. ${String(intent.failure ?? '')}`}
      </p>
      {waiting && told.text && <p>{told.text}</p>}
      {waiting && told.authorization_code && (
        <p>
          Code for the customer: <strong className="font-mono text-base">{told.authorization_code}</strong>
          {told.expires && <> (until {told.expires})</>}
        </p>
      )}
      {waiting && told.pay_url && (
        <div>
          <QrCode text={told.pay_url} className="h-36 w-36" />
          <p className="mt-1 text-xs">The customer scans this with their phone to enter their card details.</p>
        </div>
      )}
      <Button size="xs" variant="outline" onClick={onDrop}>
        {waiting ? 'Stop waiting' : 'Try again or pay another way'}
      </Button>
    </div>
  )
}
