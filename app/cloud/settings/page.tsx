'use client'

import { useEffect, useMemo, useState } from 'react'
import {
  Building2,
  Coins,
  Printer,
  RotateCcw,
  Save,
  ShieldCheck,
  UtensilsCrossed,
} from 'lucide-react'
import { useApp, useBiz, useIndustry } from '@/lib/store'
import { money, PAYMENT_LABELS, zig } from '@/lib/format'
import { cn, round2 } from '@/lib/utils'
import type { Business, PaymentMethod } from '@/lib/types'
import { PageHeader, toast } from '@/components/ui/feedback'
import { Card, CardHeader } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Field, Input, Select, Switch, Textarea } from '@/components/ui/input'

const TIMEZONES = [
  'Africa/Harare',
  'Africa/Johannesburg',
  'Africa/Lusaka',
  'Africa/Gaborone',
  'Africa/Maputo',
  'Africa/Nairobi',
  'UTC',
]

const ALL_PAYMENTS: PaymentMethod[] = ['cash_usd', 'cash_zig', 'ecocash', 'innbucks', 'card', 'bank']

function cloneBusiness(b: Business): Business {
  return {
    ...b,
    enabledPayments: [...b.enabledPayments],
    settings: { ...b.settings },
  }
}

export default function CloudSettingsPage() {
  const biz = useBiz()
  const ind = useIndustry()
  const mutate = useApp((s) => s.mutate)

  const [form, setForm] = useState<Business>(() => cloneBusiness(biz.business))
  const [taxPctText, setTaxPctText] = useState(() => String(round2(biz.business.taxRate * 100)))
  const [zigRateText, setZigRateText] = useState(() => String(biz.business.zigRate))

  // Re-sync when switching demo business or after resetDemo
  useEffect(() => {
    setForm(cloneBusiness(biz.business))
    setTaxPctText(String(round2(biz.business.taxRate * 100)))
    setZigRateText(String(biz.business.zigRate))
  }, [biz.business])

  const isDirty = useMemo(() => {
    const parsedTax = round2((parseFloat(taxPctText) || 0) / 100)
    const parsedZig = round2(parseFloat(zigRateText) || 0)
    const candidate: Business = { ...form, taxRate: parsedTax, zigRate: parsedZig }
    return JSON.stringify(candidate) !== JSON.stringify(biz.business)
  }, [form, taxPctText, zigRateText, biz.business])

  const updateField = <K extends keyof Business>(key: K, value: Business[K]) => {
    setForm((cur) => ({ ...cur, [key]: value }))
  }

  const updateSetting = <K extends keyof Business['settings']>(key: K, value: Business['settings'][K]) => {
    setForm((cur) => ({ ...cur, settings: { ...cur.settings, [key]: value } }))
  }

  const togglePayment = (method: PaymentMethod) => {
    setForm((cur) => {
      const exists = cur.enabledPayments.includes(method)
      if (exists && cur.enabledPayments.length <= 1) {
        toast('At least one payment method must stay enabled', undefined, 'warning')
        return cur
      }
      return {
        ...cur,
        enabledPayments: exists ? cur.enabledPayments.filter((m) => m !== method) : [...cur.enabledPayments, method],
      }
    })
  }

  const handleReset = () => {
    setForm(cloneBusiness(biz.business))
    setTaxPctText(String(round2(biz.business.taxRate * 100)))
    setZigRateText(String(biz.business.zigRate))
    toast('Unsaved changes discarded', undefined, 'info')
  }

  const handleSave = () => {
    if (!form.name.trim()) {
      toast('Business trading name is required', undefined, 'error')
      return
    }
    const taxRate = Math.max(0, Math.min(0.5, round2((parseFloat(taxPctText) || 0) / 100)))
    const zigRate = Math.max(1, round2(parseFloat(zigRateText) || 26.8))
    const cleanCode = (form.code.trim() || form.name.trim().slice(0, 3)).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5)

    mutate((draft) => {
      draft.business = {
        ...form,
        name: form.name.trim(),
        legalName: form.legalName.trim() || form.name.trim(),
        code: cleanCode,
        tagline: form.tagline.trim(),
        email: form.email.trim(),
        phone: form.phone.trim(),
        address: form.address.trim(),
        city: form.city.trim(),
        vatNumber: form.vatNumber.trim(),
        tin: form.tin.trim(),
        taxRate,
        zigRate,
        receiptFooter: form.receiptFooter.trim(),
        enabledPayments: [...form.enabledPayments],
        settings: { ...form.settings },
      }
    })
    toast('Settings saved', 'Updated configuration will sync to authorised POS devices.')
  }

  // Sample receipt preview numbers
  const previewTaxRate = Math.max(0, (parseFloat(taxPctText) || 0) / 100)
  const previewZigRate = Math.max(1, parseFloat(zigRateText) || 26.8)
  const sampleItems =
    biz.business.industry === 'restaurant'
      ? [
          { qty: '1 ×', name: 'T-Bone Steak 350g', total: 14.0 },
          { qty: '2 ×', name: 'Zambezi Lager 340ml', total: 5.0 },
        ]
      : biz.business.industry === 'boutique'
        ? [
            { qty: '1 ×', name: 'Chiedza Wrap Dress (M · Terracotta)', total: 48.0 },
            { qty: '1 ×', name: 'Woven Ilala Tote (One size)', total: 26.0 },
          ]
        : [
            { qty: '1 ×', name: 'Gold Star Roller Meal 10kg', total: 7.5 },
            { qty: '2 ×', name: 'Dairibord Fresh Milk 2L', total: 5.2 },
          ]
  const sampleSub = round2(sampleItems.reduce((a, b) => a + b.total, 0))
  const sampleTax = form.pricesIncludeTax
    ? round2(sampleSub - sampleSub / (1 + previewTaxRate))
    : round2(sampleSub * previewTaxRate)
  const sampleTotal = form.pricesIncludeTax ? sampleSub : round2(sampleSub + sampleTax)

  return (
    <div className="space-y-5">
      <PageHeader
        breadcrumbs={[{ label: 'Perus Cloud', href: '/cloud' }, { label: 'Settings' }]}
        title="Business Settings"
        description={`Configure ${biz.business.name} profile, currency & tax rules, POS controls and thermal receipt template.`}
        badge={isDirty ? <Badge tone="warning" dot>Unsaved changes</Badge> : <Badge tone="brand">{ind.shortLabel}</Badge>}
        actions={
          <>
            {isDirty && (
              <Button variant="outline" size="sm" onClick={handleReset}>
                <RotateCcw className="h-3.5 w-3.5" />
                Discard
              </Button>
            )}
            <Button variant="primary" size="sm" onClick={handleSave} disabled={!isDirty}>
              <Save className="h-3.5 w-3.5" />
              Save changes
            </Button>
          </>
        }
      />

      <div className="grid gap-5 lg:grid-cols-12">
        {/* Left column: configuration sections */}
        <div className="space-y-5 lg:col-span-8">
          {/* Section 1: Business Profile */}
          <Card>
            <CardHeader
              title="Business profile"
              description="Appears on customer receipts, purchase orders and ZIMRA tax summaries."
              action={<Building2 className="h-4 w-4 text-ink-400" />}
            />
            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="Trading name" htmlFor="set-name" required className="sm:col-span-2">
                  <Input id="set-name" value={form.name} onChange={(e) => updateField('name', e.target.value)} />
                </Field>
                <Field label="Receipt prefix code" htmlFor="set-code" hint="2–5 chars e.g. KFM">
                  <Input
                    id="set-code"
                    value={form.code}
                    maxLength={5}
                    onChange={(e) => updateField('code', e.target.value.toUpperCase())}
                    className="font-mono uppercase"
                  />
                </Field>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Registered legal name" htmlFor="set-legal">
                  <Input id="set-legal" value={form.legalName} onChange={(e) => updateField('legalName', e.target.value)} />
                </Field>
                <Field label="Tagline" htmlFor="set-tag">
                  <Input id="set-tag" value={form.tagline} onChange={(e) => updateField('tagline', e.target.value)} />
                </Field>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Business email" htmlFor="set-email">
                  <Input id="set-email" type="email" value={form.email} onChange={(e) => updateField('email', e.target.value)} />
                </Field>
                <Field label="Phone number" htmlFor="set-phone">
                  <Input id="set-phone" value={form.phone} onChange={(e) => updateField('phone', e.target.value)} />
                </Field>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="Street address" htmlFor="set-addr">
                  <Input id="set-addr" value={form.address} onChange={(e) => updateField('address', e.target.value)} />
                </Field>
                <Field label="City" htmlFor="set-city">
                  <Input id="set-city" value={form.city} onChange={(e) => updateField('city', e.target.value)} />
                </Field>
                <Field label="Time zone" htmlFor="set-tz">
                  <Select
                    id="set-tz"
                    value={form.timezone || 'Africa/Harare'}
                    onChange={(e) => updateField('timezone', e.target.value)}
                  >
                    {TIMEZONES.map((tz) => (
                      <option key={tz} value={tz}>
                        {tz}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="VAT registration #" htmlFor="set-vat">
                  <Input id="set-vat" value={form.vatNumber} onChange={(e) => updateField('vatNumber', e.target.value)} className="font-mono" />
                </Field>
                <Field label="Taxpayer Identification Number (TIN)" htmlFor="set-tin">
                  <Input id="set-tin" value={form.tin} onChange={(e) => updateField('tin', e.target.value)} className="font-mono" />
                </Field>
              </div>
            </div>
          </Card>

          {/* Section 2: Currency, Tax & Payment Methods */}
          <Card>
            <CardHeader
              title="Currency, tax & payment methods"
              description="Multi-currency USD / ZiG exchange rate, VAT handling and accepted checkout tenders."
              action={<Coins className="h-4 w-4 text-ink-400" />}
            />
            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="Base currency" htmlFor="set-curr">
                  <Input id="set-curr" value="USD (US Dollar)" disabled />
                </Field>
                <Field label="ZiG rate (per 1 USD)" htmlFor="set-zig" hint={`$1.00 = ${zig(previewZigRate)}`}>
                  <Input
                    id="set-zig"
                    type="number"
                    step="0.1"
                    min="1"
                    value={zigRateText}
                    onChange={(e) => setZigRateText(e.target.value)}
                    className="tabular"
                  />
                </Field>
                <Field label="Standard VAT rate (%)" htmlFor="set-tax">
                  <Input
                    id="set-tax"
                    type="number"
                    step="0.5"
                    min="0"
                    max="50"
                    value={taxPctText}
                    onChange={(e) => setTaxPctText(e.target.value)}
                    className="tabular"
                  />
                </Field>
              </div>

              <div className="border-t border-line pt-3">
                <Switch
                  label="Catalogue prices include VAT"
                  description="When enabled, VAT is extracted from shelf/menu prices rather than added on top at checkout."
                  checked={form.pricesIncludeTax}
                  onChange={(v) => updateField('pricesIncludeTax', v)}
                />
              </div>

              <div className="space-y-2 border-t border-line pt-3">
                <p className="text-xs font-semibold text-ink-800">
                  Accepted payment methods ({form.enabledPayments.length} enabled)
                </p>
                <div className="grid gap-2 sm:grid-cols-3">
                  {ALL_PAYMENTS.map((method) => {
                    const active = form.enabledPayments.includes(method)
                    return (
                      <button
                        key={method}
                        type="button"
                        role="checkbox"
                        aria-checked={active}
                        onClick={() => togglePayment(method)}
                        className={cn(
                          'flex items-center justify-between gap-2 rounded-lg border px-3 py-2.5 text-left text-xs font-medium transition-colors',
                          active
                            ? 'border-brand-500 bg-brand-50/50 text-ink-900'
                            : 'border-line bg-surface text-ink-500 hover:bg-ink-50',
                        )}
                      >
                        <span>{PAYMENT_LABELS[method]}</span>
                        <span
                          className={cn(
                            'h-2.5 w-2.5 rounded-full',
                            active ? 'bg-brand-500' : 'bg-ink-200',
                          )}
                        />
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>
          </Card>

          {/* Section 3: Operational & Industry Settings */}
          <Card>
            <CardHeader
              title="Operational controls"
              description="POS supervisor approvals, stock protection and receipt automation."
              action={<ShieldCheck className="h-4 w-4 text-ink-400" />}
            />
            <div className="divide-y divide-line">
              <div className="py-3 first:pt-0">
                <Switch
                  label="Require manager PIN for refunds"
                  description="Cashiers must enter a supervisor or manager PIN before completing a refund."
                  checked={form.settings.requireManagerForRefund}
                  onChange={(v) => updateSetting('requireManagerForRefund', v)}
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <label htmlFor="set-disc-cap" className="block text-sm font-medium text-ink-900">
                    Require manager approval for discounts above
                  </label>
                  <p className="mt-0.5 text-xs text-ink-500">
                    Discounts exceeding this percentage require manager authorisation on POS.
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <Input
                    id="set-disc-cap"
                    type="number"
                    min="0"
                    max="100"
                    value={form.settings.requireManagerForDiscountAbove}
                    onChange={(e) =>
                      updateSetting('requireManagerForDiscountAbove', Math.max(0, Math.min(100, parseInt(e.target.value, 10) || 0)))
                    }
                    className="w-20 text-right tabular"
                  />
                  <span className="text-xs font-medium text-ink-500">%</span>
                </div>
              </div>

              <div className="py-3">
                <Switch
                  label="Allow negative stock sales"
                  description="Permit POS checkout even when local stock count reaches zero."
                  checked={form.settings.allowNegativeStock}
                  onChange={(v) => updateSetting('allowNegativeStock', v)}
                />
              </div>

              <div className="py-3">
                <Switch
                  label="Auto-print receipt after checkout"
                  description="Automatically trigger the connected 80mm thermal printer once payment succeeds."
                  checked={form.settings.autoPrintReceipt}
                  onChange={(v) => updateSetting('autoPrintReceipt', v)}
                />
              </div>

              <div className="py-3 last:pb-0">
                <Switch
                  label="Low-stock email alerts"
                  description="Send daily summary alerts to shop managers when items fall below reorder level."
                  checked={form.settings.lowStockEmailAlerts}
                  onChange={(v) => updateSetting('lowStockEmailAlerts', v)}
                />
              </div>
            </div>
          </Card>

          {/* Restaurant-specific workflow settings */}
          {biz.business.industry === 'restaurant' && (
            <Card>
              <CardHeader
                title="Restaurant service settings"
                description="Controls for floor plan table status and off-premise order channels."
                action={<UtensilsCrossed className="h-4 w-4 text-brand-500" />}
              />
              <div className="divide-y divide-line">
                <div className="py-3 first:pt-0">
                  <Switch
                    label="Enable delivery orders"
                    description="Allows staff to capture delivery addresses and dispatch delivery orders on POS."
                    checked={form.settings.deliveryEnabled}
                    onChange={(v) => updateSetting('deliveryEnabled', v)}
                  />
                </div>
                <div className="py-3 last:pb-0">
                  <Switch
                    label="Track table cleaning status"
                    description="Automatically transitions tables to 'Needs cleaning' after a bill is settled."
                    checked={form.settings.cleaningStatusEnabled}
                    onChange={(v) => updateSetting('cleaningStatusEnabled', v)}
                  />
                </div>
              </div>
            </Card>
          )}

          {/* Section 4: Receipt Footer Editor */}
          <Card>
            <CardHeader
              title="Receipt template"
              description="Customise the message printed at the bottom of every customer receipt."
              action={<Printer className="h-4 w-4 text-ink-400" />}
            />
            <Field
              label="Receipt footer message"
              htmlFor="set-footer"
              hint="Include return/exchange policies, Wi-Fi notes, or a thank-you line."
            >
              <Textarea
                id="set-footer"
                rows={3}
                value={form.receiptFooter}
                onChange={(e) => updateField('receiptFooter', e.target.value)}
                placeholder="Thank you for shopping with us!"
              />
            </Field>
          </Card>
        </div>

        {/* Right column: Sticky live thermal receipt preview */}
        <div className="lg:col-span-4">
          <div className="sticky top-20 space-y-3">
            <Card>
              <CardHeader
                title="Live receipt preview"
                description="80mm thermal print preview updating as you type."
              />
              <div className="mx-auto w-full max-w-[300px] rounded-lg border border-line bg-white p-4 font-mono text-[11px] leading-relaxed text-ink-900 shadow-xs">
                <div className="text-center">
                  <p className="text-sm font-bold tracking-wide uppercase">{form.name || 'BUSINESS NAME'}</p>
                  {form.tagline && <p className="text-[10px] text-ink-500">{form.tagline}</p>}
                  <p className="mt-1 text-[10px] text-ink-600">{form.address || 'Street address'}</p>
                  <p className="text-[10px] text-ink-600">
                    {form.phone} · {form.city}
                  </p>
                  {(form.vatNumber || form.tin) && (
                    <p className="mt-0.5 text-[10px] text-ink-500">
                      {form.vatNumber ? `VAT #${form.vatNumber}` : ''}
                      {form.vatNumber && form.tin ? ' · ' : ''}
                      {form.tin ? `TIN ${form.tin}` : ''}
                    </p>
                  )}
                </div>

                <div className="my-2.5 border-t border-dashed border-ink-300" />

                <div className="space-y-0.5 text-[10px]">
                  <div className="flex justify-between">
                    <span className="text-ink-500">RECEIPT #</span>
                    <span className="font-semibold">{form.code || 'PRS'}-MAIN-004211</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-ink-500">CASHIER</span>
                    <span>{biz.employees[0]?.name ?? 'Staff'}</span>
                  </div>
                </div>

                <div className="my-2.5 border-t border-dashed border-ink-300" />

                <div className="space-y-1">
                  {sampleItems.map((it) => (
                    <div key={it.name} className="flex justify-between gap-2">
                      <span className="truncate">
                        {it.qty} {it.name}
                      </span>
                      <span className="shrink-0 tabular">{money(it.total)}</span>
                    </div>
                  ))}
                </div>

                <div className="my-2.5 border-t border-dashed border-ink-300" />

                <div className="space-y-0.5">
                  <div className="flex justify-between text-ink-600">
                    <span>Subtotal</span>
                    <span className="tabular">{money(sampleSub)}</span>
                  </div>
                  <div className="flex justify-between text-ink-600">
                    <span>
                      VAT ({Math.round(previewTaxRate * 100)}% {form.pricesIncludeTax ? 'incl.' : 'excl.'})
                    </span>
                    <span className="tabular">{money(sampleTax)}</span>
                  </div>
                  <div className="flex justify-between pt-1 text-xs font-bold">
                    <span>TOTAL</span>
                    <span className="tabular">{money(sampleTotal)}</span>
                  </div>
                  {form.enabledPayments.includes('cash_zig') && (
                    <div className="flex justify-between text-[10px] text-ink-500">
                      <span>Equiv. ZiG (@ {previewZigRate})</span>
                      <span className="tabular">{zig(sampleTotal * previewZigRate)}</span>
                    </div>
                  )}
                </div>

                <div className="my-2.5 border-t border-dashed border-ink-300" />

                <p className="text-center text-[10px] text-ink-600 whitespace-pre-wrap">
                  {form.receiptFooter || 'Thank you for your business!'}
                </p>
                <p className="mt-2 text-center text-[9px] text-ink-400">Powered by Perus POS · Local receipt</p>
              </div>
            </Card>
          </div>
        </div>
      </div>
    </div>
  )
}
