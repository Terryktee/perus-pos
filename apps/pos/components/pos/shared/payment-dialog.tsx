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

export function PaymentDialog({ open, onClose, total, title = 'Take payment', customerId, onComplete }: {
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

  const [split, setSplit] = useState(false)
  // Nothing is chosen for the cashier: a sale recorded as cash by mistake shows only when the drawer is counted.
  const [selected, setSelected] = useState<PaymentMethod>()
  const [legs, setLegs] = useState<Payment[]>([])
  const [amount, setAmount] = useState('')
  const [reference, setReference] = useState('')
  const [phone, setPhone] = useState('')
  const [intent, setIntent] = useState<PaymentIntent & { amount: number; method: PaymentMethod }>()
  const [busy, setBusy] = useState(false)

  const paid = round2(legs.reduce((s, p) => s + p.amount, 0))
  const remaining = round2(Math.max(0, total - paid))
  const cash = !!selected && isCash(selected)
  const inZig = selected === 'cash_zig'
  const suggest = (m: PaymentMethod, usd: number) => String(m === 'cash_zig' ? Math.ceil(usd * zigRate * 100 - 1e-6) / 100 : usd)
  const choose = (m?: PaymentMethod, due = remaining) => {
    setSelected(m)
    setReference('')
    setAmount(m ? suggest(m, due) : '')
  }
  const setMode = (toSplit: boolean) => {
    setSplit(toSplit)
    setLegs([])
    choose(undefined)
  }

  const wasOpen = useRef(false)
  useEffect(() => {
    if (open && !wasOpen.current) {
      setIntent(undefined)
      setPhone(customer?.phone ?? '')
      setMode(false)
    }
    wasOpen.current = open
  })

  const typed = Math.max(0, Number(amount) || 0)
  const usd = inZig ? round2(typed / zigRate) : round2(typed)
  // A payment request proves that the money arrived. Without one, the cashier has to type a reference.
  const canRequest = !!selected && !cash && conn.online && cloudSession && providers.some((p) => p.method === selected)
  const mustRequest = !!selected && WALLETS.includes(selected) && conn.online && !settings.unverifiedWallets
  const needsReference = !!selected && !cash && selected !== 'account' && selected !== 'loyalty'
  const valid = !!selected && usd > 0 && (cash || usd <= remaining + 0.001) && (!needsReference || (!mustRequest && !!reference.trim()))
  const leg = (): Payment => ({
    method: selected!, amount: usd, tendered: cash ? round2(typed) : undefined, currency: inZig ? 'ZiG' : 'USD', reference: reference.trim() || undefined,
  })
  // In a split, only what was added counts. Otherwise the one payment on the screen is the payment.
  const all = !split && remaining > 0 && valid ? [...legs, leg()] : legs
  const covered = round2(all.reduce((s, p) => s + p.amount, 0))
  const enough = total <= 0 || covered >= total
  const change = round2(Math.max(0, covered - total))

  const add = (p: Payment) => {
    setLegs((cur) => [...cur, p])
    choose(undefined)
  }
  const request = () =>
    attempt(async () => {
      const due = Math.min(usd, remaining)
      setIntent({ ...(await till.requestPayment(selected!, due, phone.trim() || undefined)), amount: due, method: selected! })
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

  const next = enough
    ? change > 0 ? `Give ${money(change)} change` : total <= 0 ? 'Nothing to pay' : legs.length ? 'Paid in full' : cash ? 'No change to give' : 'Ready to complete'
    : !selected ? (split && legs.length ? `${money(remaining)} still to pay. Choose how.` : 'Choose how the customer pays')
      : split ? 'Enter the amount, then add the payment'
        : cash ? `${money(round2(remaining - usd))} short`
          : canRequest ? 'Send the request to the customer' : needsReference && !mustRequest ? 'Type the reference to finish' : 'Not paid yet'

  return (
    <Modal
      open={open}
      onClose={close}
      dismissible={!confirmed && !busy}
      title={title}
      size="lg"
      footer={
        <>
          <Button variant="outline" size="lg" onClick={close} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" size="lg" className="flex-1 text-base sm:flex-none sm:px-6" disabled={!enough || busy || !!intentId} onClick={finish}>
            {busy ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> : <Check className="h-5 w-5" aria-hidden="true" />}
            Complete sale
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

        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2 rounded-lg bg-ink-900 px-4 py-3.5 text-white">
          <div>
            <p className="text-sm text-ink-200">{legs.length > 0 && remaining > 0 ? `Still to pay, of ${money(total)}` : 'Total to pay'}</p>
            <p className="text-4xl font-bold tracking-tight tabular">{money(legs.length > 0 && remaining > 0 ? remaining : total)}</p>
            <p className="text-xs text-ink-300 tabular">
              {zig((legs.length > 0 && remaining > 0 ? remaining : total) * zigRate)} · 1 USD = {zig(zigRate)}
            </p>
          </div>
          <p role="status" className={cn('text-base font-semibold tabular', enough ? 'text-brand-300' : 'text-warning-500')}>
            {next}
          </p>
        </div>

        {total > 0 && (
          <div role="group" aria-label="One payment or several" className="grid grid-cols-2 gap-1 rounded-lg bg-ink-100 p-1">
            {([[false, 'One payment'], [true, 'Split payment']] as const).map(([value, label]) => (
              <button
                key={label}
                type="button"
                aria-pressed={split === value}
                disabled={confirmed || busy}
                onClick={() => split !== value && setMode(value)}
                className={cn('h-10 rounded-md text-sm font-semibold transition-colors disabled:opacity-50', split === value ? 'bg-surface text-ink-900 shadow-xs' : 'text-ink-600 hover:text-ink-900')}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        {legs.length > 0 && (
          <ul aria-label="Payments so far" className="divide-y divide-line rounded-lg border border-line">
            {legs.map((l, i) => (
              <li key={i} className="flex min-h-11 items-center justify-between gap-2 px-3 py-1.5 text-sm">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <Check className="h-4 w-4 text-brand-600" aria-hidden="true" />
                  <span className="font-medium text-ink-900">{PAYMENT_LABELS[l.method]}</span>
                  {l.intent && <Badge tone="success">Confirmed</Badge>}
                  {l.reference && <span className="font-mono text-xs text-ink-500">{l.reference}</span>}
                  {l.currency === 'ZiG' && l.tendered && <span className="text-xs text-ink-500 tabular">({zig(l.tendered)})</span>}
                </div>
                <div className="flex items-center gap-2">
                  <span className="font-bold text-ink-900 tabular">{money(l.amount)}</span>
                  {!l.intent && (
                    <button type="button" aria-label="Remove this payment" onClick={() => (setLegs((cur) => cur.filter((_, k) => k !== i)), choose(undefined))} className="rounded p-2 text-ink-400 hover:bg-danger-50 hover:text-danger-600">
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}

        {remaining > 0 && (
          <div role="group" aria-label="Payment method" className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {methods.map((m) => {
              const Icon = ICON[m]
              const active = selected === m
              return (
                <button
                  key={m}
                  type="button"
                  aria-pressed={active}
                  disabled={!!intent || busy}
                  onClick={() => choose(m)}
                  className={cn(
                    'flex min-h-14 items-center gap-2.5 rounded-lg border-2 px-3 text-left text-sm font-semibold transition-colors disabled:opacity-50',
                    active ? 'border-brand-500 bg-brand-50 text-brand-800' : 'border-line bg-surface text-ink-800 hover:border-brand-300 hover:bg-ink-50',
                  )}
                >
                  <Icon className={cn('h-5 w-5 shrink-0', active ? 'text-brand-600' : 'text-ink-400')} aria-hidden="true" />
                  <span className="flex-1">{PAYMENT_LABELS[m]}</span>
                  {active && <Check className="h-4 w-4 shrink-0 text-brand-600" aria-hidden="true" />}
                </button>
              )
            })}
          </div>
        )}

        {intent ? (
          <Request intent={intent} onDrop={() => setIntent(undefined)} />
        ) : (
          selected && remaining > 0 && (
            <div className="space-y-3 rounded-lg border border-line bg-ink-50/50 p-3.5">
              <div className="grid gap-3 sm:grid-cols-2">
                {(cash || split) && (
                  <Field
                    label={inZig ? 'Cash received (ZiG)' : cash ? 'Cash received (USD)' : 'Amount (USD)'}
                    htmlFor="pay-amount"
                    hint={inZig ? `Equals ${money(usd)}` : undefined}
                  >
                    <Input key={selected} id="pay-amount" type="number" step="0.01" min="0" autoFocus onFocus={(e) => e.target.select()} value={amount} onChange={(e) => setAmount(e.target.value)} className="h-12 text-xl font-bold tabular" />
                  </Field>
                )}
                {canRequest && WALLETS.includes(selected) ? (
                  <Field label="Customer’s phone" htmlFor="pay-phone">
                    <Input id="pay-phone" type="tel" placeholder="077 123 4567" value={phone} onChange={(e) => setPhone(e.target.value.replace(/[^\d+]/g, ''))} className="h-12 text-base" />
                  </Field>
                ) : (
                  needsReference && !mustRequest && (
                    <Field label="Reference from the slip or message" htmlFor="pay-ref" required>
                      <Input key={selected} id="pay-ref" autoFocus={!split} value={reference} onChange={(e) => setReference(e.target.value)} className="h-12 text-base" />
                    </Field>
                  )
                )}
              </div>
              {mustRequest && !canRequest && (
                <p className="text-sm text-warning-700">
                  {providers.some((p) => p.method === selected)
                    ? 'Lock the till and sign in again while connected to send payment requests.'
                    : `${PAYMENT_LABELS[selected]} needs a merchant account in Perus Cloud under Payments, so each payment can be confirmed.`}
                </p>
              )}
              {selected === 'loyalty' && <p className="text-sm text-ink-500">{customer?.loyaltyPoints} points available.</p>}
              {selected === 'account' && <p className="text-sm text-ink-500">{customer?.name} already owes {money(customer?.balance ?? 0)}.</p>}
              <div className="flex flex-wrap items-center justify-between gap-2">
                {(cash || split) && (
                  <div role="group" aria-label="Quick amounts" className="flex flex-wrap gap-2">
                    {(split ? [round2(remaining / 2), remaining] : inZig ? [remaining] : quickTenders(remaining)).map((v, i) => (
                      <Button key={i} size="lg" variant="outline" onClick={() => setAmount(suggest(selected, v))} className="tabular">
                        {split ? `${i ? 'All' : 'Half'} · ` : v === remaining ? 'Exact · ' : ''}
                        {inZig ? zig(Number(suggest(selected, v))) : money(v)}
                      </Button>
                    ))}
                  </div>
                )}
                <div className="ml-auto flex flex-wrap gap-2">
                  {canRequest && (
                    <Button size="lg" variant={mustRequest || !split ? 'primary' : 'outline'} disabled={usd <= 0 || (WALLETS.includes(selected) && phone.replace(/\D/g, '').length < 9)} onClick={request}>
                      <Smartphone className="h-4 w-4" aria-hidden="true" />
                      Request {money(Math.min(usd, remaining))}
                    </Button>
                  )}
                  {split && !mustRequest && (
                    <Button size="lg" variant="dark" disabled={!valid} onClick={() => add(leg())}>
                      <Plus className="h-4 w-4" aria-hidden="true" />
                      Add payment
                    </Button>
                  )}
                </div>
              </div>
            </div>
          )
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
