'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { ShoppingBag, ShoppingCart, UtensilsCrossed } from 'lucide-react'
import { api } from '@/lib/api'
import { loadSession, switchBusiness, useSession } from '@/lib/session'
import type { Industry } from '@/lib/types'
import { INDUSTRIES } from '@/lib/industry'
import { PAYMENT_LABELS } from '@/lib/format'
import { cn } from '@/lib/utils'
import { AuthFrame, useGate, Waiting } from '@/components/auth/frame'
import { Fields, useForm } from '@/components/kit/form'
import type { FieldDef } from '@/components/kit/form'
import { AlertBanner } from '@/components/ui/feedback'
import { Button } from '@/components/ui/button'

const ICONS = { retail: ShoppingCart, restaurant: UtensilsCrossed, boutique: ShoppingBag }
const STEPS: { title: string; text: string; fields: FieldDef[] }[] = [
  {
    title: 'Your business', text: 'These details are printed on receipts. You can change them later.',
    fields: [
      { name: 'name', label: 'Name of the business', required: true },
      { name: 'legal_name', label: 'Registered company name', half: true },
      { name: 'phone', label: 'Phone', type: 'tel', half: true },
      { name: 'city', label: 'City', half: true, required: true },
      { name: 'address', label: 'Address', half: true },
      { name: 'tin', label: 'TIN', half: true, hint: 'Needed for fiscal receipts.' },
      { name: 'vat_number', label: 'VAT number', half: true, hint: 'Only if you are registered for VAT.' },
    ],
  },
  {
    title: 'First location and shop', text: 'A location is a place, such as a branch or a mall. It can hold several shops.',
    fields: [
      { name: 'location_name', label: 'Location', required: true, half: true, placeholder: 'Harare CBD' },
      { name: 'shop_name', label: 'Shop', required: true, half: true, placeholder: 'Main shop' },
    ],
  },
  {
    title: 'Money', text: 'Check these with your accountant. Perus does not set rates for you.',
    fields: [
      { name: 'zig_rate', label: 'ZiG for one USD', type: 'number', required: true, half: true, hint: 'The rate your tills use.' },
      { name: 'tax_rate', label: 'VAT rate', type: 'percent', half: true, required: true, hint: '0 if you are not registered for VAT.' },
      { name: 'prices_include_tax', label: 'Prices include tax', type: 'switch' },
      { name: 'enabled_payments', label: 'How customers can pay', type: 'checks', required: true, options: Object.entries(PAYMENT_LABELS) },
    ],
  },
]
/** Where the answer's fields are on this form */
const mine = (key: string) => (key === 'location.name' ? 'location_name' : /^shops\.\d+\.name$/.test(key) ? 'shop_name' : key.split('.').at(-1)!)
const ALL = STEPS.flatMap((s) => s.fields)

export default function OnboardingPage() {
  const gate = useGate('/onboarding')
  const router = useRouter()
  const more = useSession((s) => !!s.membership)
  const [industry, setIndustry] = useState<Industry>()
  const [step, setStep] = useState(0)
  const form = useForm(ALL, { prices_include_tax: true, enabled_payments: ['cash_usd', 'cash_zig'] }, async (body) => {
    const { location_name, shop_name, ...business } = body
    const made = await api('onboarding', {
      body: { business: { ...business, industry }, location: { name: location_name, city: business.city, address: business.address }, shops: [{ name: shop_name }] },
    })
    await loadSession()
    switchBusiness(made.business.id)
    router.replace('/cloud?welcome=1')
  })
  if (!gate.ready && !form.busy) return <Waiting unreachable={gate.unreachable} />

  if (!industry)
    return (
      <AuthFrame wide title="What kind of business is it?" text="This decides which screens your tills show. It cannot be changed later.">
        <div className="grid gap-3 sm:grid-cols-3">
          {(Object.keys(INDUSTRIES) as Industry[]).map((key) => {
            const Icon = ICONS[key]
            return (
              <button key={key} type="button" onClick={() => setIndustry(key)} className="rounded-xl border border-line bg-surface p-4 text-left shadow-xs transition-colors hover:border-brand-500">
                <Icon className="h-6 w-6 text-brand-600" aria-hidden="true" />
                <span className="mt-3 block text-sm font-semibold text-ink-900">{INDUSTRIES[key].label}</span>
                <span className="mt-1 block text-xs text-ink-500">{INDUSTRIES[key].examples}</span>
              </button>
            )
          })}
        </div>
        {more && (
          <Button variant="ghost" className="mt-5" onClick={() => router.replace('/cloud')}>
            Back to your business
          </Button>
        )}
      </AuthFrame>
    )
  const now = STEPS[step]!
  const wrong = STEPS.findIndex((s) => s.fields.some((f) => Object.keys(form.errors).some((e) => mine(e) === f.name)))
  return (
    <AuthFrame wide title={now.title} text={now.text}>
      <ol className="mb-6 flex gap-2" aria-label="Steps">
        {STEPS.map((s, i) => (
          <li key={s.title} aria-current={i === step ? 'step' : undefined} className={cn('h-1 flex-1 rounded-full', i <= step ? 'bg-brand-500' : 'bg-ink-200')}>
            <span className="sr-only">{s.title}</span>
          </li>
        ))}
      </ol>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          if (step < STEPS.length - 1) setStep(step + 1)
          else void form.submit(e)
        }}
      >
        {form.problem && (
          <AlertBanner tone="danger" title={form.problem} action={wrong >= 0 && wrong !== step && <Button size="xs" variant="outline" onClick={() => setStep(wrong)}>Go there</Button>} />
        )}
        <Fields fields={now.fields} value={form.value} onChange={form.change} errors={Object.fromEntries(Object.entries(form.errors).map(([k, v]) => [mine(k), v]))} />
        <div className="flex justify-between">
          <Button variant="outline" onClick={() => (step ? setStep(step - 1) : setIndustry(undefined))}>
            Back
          </Button>
          <Button type="submit" variant="primary" disabled={form.busy}>
            {step < STEPS.length - 1 ? 'Continue' : 'Create business'}
          </Button>
        </div>
      </form>
    </AuthFrame>
  )
}
