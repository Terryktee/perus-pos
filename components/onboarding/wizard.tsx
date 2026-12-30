'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Cloud,
  MapPin,
  Monitor,
  Plus,
  ShoppingBag,
  ShoppingCart,
  Store,
  Trash2,
  UtensilsCrossed,
  Wrench,
} from 'lucide-react'
import { useApp } from '@/lib/store'
import { INDUSTRIES } from '@/lib/industry'
import { ACCESS_SCOPE_LABELS } from '@/lib/hierarchy'
import { PAYMENT_LABELS } from '@/lib/format'
import type { AccessScope, Industry, PaymentMethod, Role } from '@/lib/types'
import { cn } from '@/lib/utils'
import { PerusLogo } from '@/components/ui/brand'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Field, Input, Select, Switch } from '@/components/ui/input'
import { toast } from '@/components/ui/feedback'

const STEPS = [
  { n: 4, label: 'Business profile' },
  { n: 5, label: 'Category' },
  { n: 6, label: 'Operations' },
  { n: 7, label: 'Location & shops' },
  { n: 8, label: 'Payments & tax' },
  { n: 9, label: 'Initial catalogue' },
  { n: 10, label: 'Employees' },
  { n: 11, label: 'Device prep' },
  { n: 12, label: 'Complete' },
]

const ALL_PAYMENTS: PaymentMethod[] = ['cash_usd', 'cash_zig', 'ecocash', 'innbucks', 'card', 'bank']

export function OnboardingWizard() {
  const router = useRouter()
  const draft = useApp((s) => s.onboarding)
  const update = useApp((s) => s.updateOnboarding)
  const completeOnboarding = useApp((s) => s.completeOnboarding)
  const createPendingDevice = useApp((s) => s.createPendingDevice)
  const setIndustry = useApp((s) => s.setIndustry)
  const startDeviceSetup = useApp((s) => s.startDeviceSetup)

  const [step, setStep] = useState(Math.max(4, Math.min(12, draft.step || 4)))
  const headingRef = useRef<HTMLHeadingElement>(null)

  // Step 4: Business profile
  const [bizName, setBizName] = useState(draft.business?.name ?? 'Msasa Trading Co.')
  const [legalName, setLegalName] = useState(draft.business?.legalName ?? 'Msasa Trading (Private) Limited')
  const [country, setCountry] = useState(draft.business?.country ?? 'Zimbabwe')
  const [timezone, setTimezone] = useState(draft.business?.timezone ?? 'Africa/Harare')
  const [city, setCity] = useState(draft.business?.city ?? 'Harare')
  const [address, setAddress] = useState(draft.business?.address ?? '45 Nelson Mandela Ave')
  const [phone, setPhone] = useState(draft.business?.phone ?? '+263 242 701 440')
  const [vat, setVat] = useState(draft.business?.vatNumber ?? '10088241')
  const [tin, setTin] = useState(draft.business?.tin ?? '2000882410')

  // Step 5: Business category (STRICTLY 3)
  const [category, setCategory] = useState<Industry>(draft.industry ?? 'retail')

  // Step 6: Category-specific operational setup
  const [useBarcodes, setUseBarcodes] = useState(true)
  const [useWeightScale, setUseWeightScale] = useState(true)
  const [tableCount, setTableCount] = useState('12')
  const [enableDelivery, setEnableDelivery] = useState(true)
  const [enableCleaning, setEnableCleaning] = useState(true)
  const [sizeSystem, setSizeSystem] = useState('XS–XL + EU Footwear')
  const [exchangeDays, setExchangeDays] = useState('14')

  // Step 7: First Location & Shops (supports multiple shops inside a location!)
  const [locName, setLocName] = useState(draft.location?.name ?? 'Harare CBD Complex')
  const [locCode, setLocCode] = useState(draft.location?.code ?? 'HRE-CBD')
  const [locCity, setLocCity] = useState(draft.location?.city ?? 'Harare')
  const [locAddress, setLocAddress] = useState(draft.location?.address ?? '45 Nelson Mandela Ave, Harare')
  const [enableGateway, setEnableGateway] = useState(draft.location?.enableGateway ?? true)
  const [shops, setShops] = useState<{ name: string; kind: string; code: string; openingHours: string }[]>(
    draft.shops ?? [
      { name: 'Shop 1 · Main Floor', kind: 'Supermarket', code: 'SHP1', openingHours: 'Mon–Sun 07:30–19:30' },
    ],
  )
  const [newShopName, setNewShopName] = useState('')
  const [newShopKind, setNewShopKind] = useState('Bakery / Express')

  // Step 8: Currency & payments
  const [zigEnabled, setZigEnabled] = useState(draft.currency?.zigEnabled ?? true)
  const [zigRate, setZigRate] = useState(String(draft.currency?.zigRate ?? 26.8))
  const [taxRate, setTaxRate] = useState(String((draft.currency?.taxRate ?? 0.15) * 100))
  const [taxIncluded, setTaxIncluded] = useState(draft.currency?.pricesIncludeTax ?? true)
  const [payments, setPayments] = useState<PaymentMethod[]>(
    draft.currency?.payments ?? ['cash_usd', 'cash_zig', 'ecocash', 'innbucks', 'card'],
  )

  // Step 9: Category-aware initial items
  type WizardItem = { name: string; price: number; category: string; sku?: string; barcode?: string; sizes?: string; colors?: string; stock?: number }
  const defaultItems = (ind: Industry): WizardItem[] =>
    ind === 'retail'
      ? [
          { name: 'Lobels White Bread 700g', price: 1.1, category: 'Bakery', barcode: '6009880001014', stock: 40 },
          { name: 'Zimgold Cooking Oil 2L', price: 4.9, category: 'Pantry', barcode: '6009880002028', stock: 24 },
          { name: 'Mazoe Orange Crush 2L', price: 4.5, category: 'Beverages', barcode: '6009880003032', stock: 30 },
        ]
      : ind === 'restaurant'
        ? [
            { name: 'Sadza & Beef Stew', price: 6.0, category: 'Traditional', sku: 'Sides: Covo, Chakalaka' },
            { name: 'T-Bone Steak 350g', price: 14.0, category: 'Grills', sku: 'Modifiers: Doneness, Side, Sauce' },
            { name: 'Cappuccino', price: 2.8, category: 'Hot Drinks', sku: 'Modifiers: Size, Milk' },
          ]
        : [
            { name: 'Chiedza Wrap Dress', price: 48.0, category: 'Dresses', sizes: 'XS, S, M, L, XL', colors: 'Terracotta, Emerald, Black' },
            { name: 'Linen Camp Shirt', price: 32.0, category: 'Tops', sizes: 'S, M, L, XL', colors: 'White, Sand, Navy' },
          ]

  const [items, setItems] = useState<WizardItem[]>(draft.products ?? defaultItems(category))
  const [newItemName, setNewItemName] = useState('')
  const [newItemPrice, setNewItemPrice] = useState('')
  const [newItemMeta, setNewItemMeta] = useState('')

  // Step 10: Employees with scope & active status
  type WizardInvite = { name: string; email: string; role: Role; scope: AccessScope; active: boolean }
  const [invites, setInvites] = useState<WizardInvite[]>(
    draft.invites ?? [
      { name: 'Ruvimbo Chirwa', email: 'ruvimbo@business.co.zw', role: 'manager', scope: 'location', active: true },
      { name: 'Tariro Nyathi', email: 'tariro@business.co.zw', role: category === 'restaurant' ? 'waiter' : 'cashier', scope: 'shop', active: true },
    ],
  )
  const [invName, setInvName] = useState('')
  const [invEmail, setInvEmail] = useState('')
  const [invRole, setInvRole] = useState<Role>('cashier')
  const [invScope, setInvScope] = useState<AccessScope>('shop')

  // Step 11: First POS device pre-registration
  const [deviceName, setDeviceName] = useState(draft.device?.name ?? 'Main Counter 01')
  const [pairingCode, setPairingCode] = useState(draft.device?.pairingCode ?? '739 415')

  useEffect(() => {
    headingRef.current?.focus()
  }, [step])

  const indConfig = INDUSTRIES[category]

  const togglePayment = (m: PaymentMethod) =>
    setPayments((cur) => (cur.includes(m) ? (cur.length > 1 ? cur.filter((x) => x !== m) : cur) : [...cur, m]))

  const goNext = () => {
    if (step === 4) {
      update({
        business: {
          name: bizName,
          legalName,
          phone,
          email: draft.account?.email ?? '',
          country,
          city,
          address,
          timezone,
          vatNumber: vat,
          tin,
        },
        step: 5,
      })
    } else if (step === 5) {
      update({ industry: category, step: 6 })
      setItems(defaultItems(category))
      setShops([
        {
          name:
            category === 'restaurant'
              ? 'Shop 1 · Main Dining & Grill'
              : category === 'boutique'
                ? 'Shop 1 · Flagship Boutique'
                : 'Shop 1 · Main Supermarket',
          kind: category === 'restaurant' ? 'Restaurant' : category === 'boutique' ? 'Boutique' : 'Supermarket',
          code: 'SHP1',
          openingHours: category === 'restaurant' ? 'Mon–Sun 07:00–22:00' : 'Mon–Sat 08:00–19:00',
        },
      ])
    } else if (step === 6) {
      update({ step: 7 })
    } else if (step === 7) {
      update({
        location: { name: locName, code: locCode, city: locCity, address: locAddress, phone, enableGateway },
        shops,
        step: 8,
      })
    } else if (step === 8) {
      update({
        currency: {
          zigEnabled,
          zigRate: Number(zigRate) || 26.8,
          taxRate: (Number(taxRate) || 15) / 100,
          pricesIncludeTax: taxIncluded,
          payments,
        },
        step: 9,
      })
    } else if (step === 9) {
      update({ products: items, step: 10 })
    } else if (step === 10) {
      update({ invites, step: 11 })
    } else if (step === 11) {
      setIndustry(category)
      completeOnboarding(false)
      const firstShopId = useApp.getState().data[category].shops[0]?.id ?? ''
      const created = createPendingDevice(deviceName, firstShopId, 'pos')
      setPairingCode(created.pairingCode ?? pairingCode)
      update({ device: { name: deviceName, pairingCode: created.pairingCode ?? pairingCode }, step: 12 })
      toast('Online business setup complete', `${bizName} is ready — now install and authorise your Desktop POS computers.`)
    }
    setStep((s) => Math.min(12, s + 1))
  }

  return (
    <div className="flex min-h-dvh flex-col bg-canvas">
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex max-w-4xl items-center justify-between px-4 py-3.5 sm:px-6">
          <Link href="/">
            <PerusLogo subtitle="Online Business Setup" />
          </Link>
          <div className="flex items-center gap-3">
            <Badge tone="brand">Step {step} of 12</Badge>
            <Link href="/cloud" className="text-xs font-medium text-ink-500 hover:text-ink-900">
              Skip to demo
            </Link>
          </div>
        </div>
        <nav aria-label="Onboarding progress" className="border-t border-line bg-ink-50/60">
          <ol className="mx-auto flex max-w-4xl items-center gap-1 overflow-x-auto px-4 py-2 text-xs no-scrollbar sm:px-6">
            {STEPS.map((st) => {
              const done = step > st.n
              const current = step === st.n
              return (
                <li
                  key={st.n}
                  aria-current={current ? 'step' : undefined}
                  className={cn(
                    'flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1 font-medium',
                    current ? 'bg-ink-900 text-white' : done ? 'text-brand-700' : 'text-ink-400',
                  )}
                >
                  <span
                    className={cn(
                      'flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-semibold',
                      current ? 'bg-brand-500 text-white' : done ? 'bg-brand-100 text-brand-700' : 'bg-ink-200 text-ink-600',
                    )}
                  >
                    {done ? <Check className="h-2.5 w-2.5" aria-hidden="true" /> : st.n}
                  </span>
                  <span className="whitespace-nowrap">{st.label}</span>
                </li>
              )
            })}
          </ol>
        </nav>
      </header>

      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-8 sm:px-6">
        <div className="rounded-xl border border-line bg-surface p-6 shadow-xs sm:p-8">
          {/* STEP 4: Business Profile */}
          {step === 4 && (
            <div className="space-y-5">
              <div>
                <h1 ref={headingRef} tabIndex={-1} className="text-xl font-semibold text-ink-900 focus:outline-none">
                  Create your business profile
                </h1>
                <p className="mt-1 text-sm text-ink-500">
                  These details appear on customer receipts, tax invoices, purchase orders and synced POS terminals.
                </p>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Trading name" htmlFor="ob-bname" required>
                  <Input id="ob-bname" value={bizName} onChange={(e) => setBizName(e.target.value)} />
                </Field>
                <Field label="Registered legal name" htmlFor="ob-lname">
                  <Input id="ob-lname" value={legalName} onChange={(e) => setLegalName(e.target.value)} />
                </Field>
                <Field label="Country" htmlFor="ob-country" required>
                  <Select id="ob-country" value={country} onChange={(e) => setCountry(e.target.value)}>
                    <option value="Zimbabwe">Zimbabwe</option>
                    <option value="South Africa">South Africa</option>
                    <option value="Zambia">Zambia</option>
                    <option value="Botswana">Botswana</option>
                    <option value="Kenya">Kenya</option>
                  </Select>
                </Field>
                <Field label="Time zone" htmlFor="ob-tz" required>
                  <Select id="ob-tz" value={timezone} onChange={(e) => setTimezone(e.target.value)}>
                    <option value="Africa/Harare">Africa/Harare (CAT · UTC+2)</option>
                    <option value="Africa/Johannesburg">Africa/Johannesburg (SAST · UTC+2)</option>
                    <option value="Africa/Lusaka">Africa/Lusaka (CAT · UTC+2)</option>
                    <option value="Africa/Nairobi">Africa/Nairobi (EAT · UTC+3)</option>
                  </Select>
                </Field>
                <Field label="City" htmlFor="ob-city" required>
                  <Input id="ob-city" value={city} onChange={(e) => setCity(e.target.value)} />
                </Field>
                <Field label="Business phone" htmlFor="ob-phone" required>
                  <Input id="ob-phone" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
                </Field>
                <Field label="Street address" htmlFor="ob-addr" className="sm:col-span-2">
                  <Input id="ob-addr" value={address} onChange={(e) => setAddress(e.target.value)} />
                </Field>
                <Field label="ZIMRA VAT number (optional)" htmlFor="ob-vat">
                  <Input id="ob-vat" value={vat} onChange={(e) => setVat(e.target.value)} />
                </Field>
                <Field label="Tax Identification Number (TIN)" htmlFor="ob-tin">
                  <Input id="ob-tin" value={tin} onChange={(e) => setTin(e.target.value)} />
                </Field>
              </div>
            </div>
          )}

          {/* STEP 5: Choose Business Category (STRICTLY 3) */}
          {step === 5 && (
            <div className="space-y-5">
              <div>
                <h1 ref={headingRef} tabIndex={-1} className="text-xl font-semibold text-ink-900 focus:outline-none">
                  Select your business category
                </h1>
                <p className="mt-1 text-sm text-ink-500">
                  Perus POS is purpose-built for three commercial sectors. Your selection shapes checkout, catalogue, inventory and reports.
                </p>
              </div>

              <div role="radiogroup" aria-label="Business category" className="grid gap-3">
                {(
                  [
                    ['retail', ShoppingCart, 'Barcodes, units of measurement, fast lanes, stock reorder levels'],
                    ['restaurant', UtensilsCrossed, 'Menus, modifiers, floor plan & tables, kitchen display tickets over LAN'],
                    ['boutique', ShoppingBag, 'Size & colour variants, per-variant barcodes, exchanges & returns'],
                  ] as [Industry, typeof ShoppingCart, string][]
                ).map(([id, Icon, features]) => {
                  const selected = category === id
                  return (
                    <button
                      key={id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => setCategory(id)}
                      className={cn(
                        'flex items-start gap-4 rounded-lg border p-4 text-left transition-colors',
                        selected ? 'border-brand-500 bg-brand-50/50 ring-1 ring-brand-500' : 'border-line hover:border-line-strong hover:bg-ink-50/40',
                      )}
                    >
                      <div className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-lg', selected ? 'bg-brand-500 text-white' : 'bg-ink-100 text-ink-700')}>
                        <Icon className="h-5 w-5" aria-hidden="true" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-ink-900">{INDUSTRIES[id].label}</p>
                        <p className="mt-0.5 text-xs text-ink-600">{INDUSTRIES[id].description}</p>
                        <p className="mt-1.5 text-[11px] font-medium text-brand-700">{features}</p>
                      </div>
                      <span
                        className={cn(
                          'mt-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border',
                          selected ? 'border-brand-500 bg-brand-500 text-white' : 'border-line-strong',
                        )}
                      >
                        {selected && <Check className="h-3 w-3" aria-hidden="true" />}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          {/* STEP 6: Category-Specific Operations */}
          {step === 6 && (
            <div className="space-y-5">
              <div>
                <Badge tone="brand">{indConfig.label}</Badge>
                <h1 ref={headingRef} tabIndex={-1} className="mt-2 text-xl font-semibold text-ink-900 focus:outline-none">
                  Configure {indConfig.shortLabel.toLowerCase()} workflows
                </h1>
                <p className="mt-1 text-sm text-ink-500">
                  Tailored operational settings that will sync down to every authorised POS computer.
                </p>
              </div>

              {category === 'retail' && (
                <div className="space-y-4 rounded-lg border border-line bg-ink-50/40 p-4">
                  <Switch
                    checked={useBarcodes}
                    onChange={setUseBarcodes}
                    label="Barcode scanner checkout"
                    description="Auto-focus barcode field at the till for USB and Bluetooth scanners."
                  />
                  <Switch
                    checked={useWeightScale}
                    onChange={setUseWeightScale}
                    label="Weighed fresh produce & butchery items (kg)"
                    description="Prompt cashier for weight when ringing up loose produce or meat."
                  />
                </div>
              )}

              {category === 'restaurant' && (
                <div className="space-y-4 rounded-lg border border-line bg-ink-50/40 p-4">
                  <Field label="Number of dining tables" htmlFor="ob-tables">
                    <Input id="ob-tables" type="number" min="0" max="100" value={tableCount} onChange={(e) => setTableCount(e.target.value)} className="max-w-[160px]" />
                  </Field>
                  <Switch
                    checked={enableDelivery}
                    onChange={setEnableDelivery}
                    label="Enable delivery order type"
                    description="Support dine-in, takeaway, collection and configurable delivery orders."
                  />
                  <Switch
                    checked={enableCleaning}
                    onChange={setEnableCleaning}
                    label="Track “Needs cleaning” table status"
                    description="After payment, mark tables as Needs Cleaning before reseating."
                  />
                </div>
              )}

              {category === 'boutique' && (
                <div className="space-y-4 rounded-lg border border-line bg-ink-50/40 p-4">
                  <Field label="Default sizing convention" htmlFor="ob-sizes">
                    <Select id="ob-sizes" value={sizeSystem} onChange={(e) => setSizeSystem(e.target.value)}>
                      <option>XS–XL + EU Footwear</option>
                      <option>UK 6–18 + UK Footwear</option>
                      <option>S–XXL + Waist 28–40</option>
                    </Select>
                  </Field>
                  <Field label="Customer exchange window (days)" htmlFor="ob-exdays" hint="Printed on every boutique receipt.">
                    <Input id="ob-exdays" type="number" min="0" max="90" value={exchangeDays} onChange={(e) => setExchangeDays(e.target.value)} className="max-w-[160px]" />
                  </Field>
                </div>
              )}
            </div>
          )}

          {/* STEP 7: Configure First Location & Shops */}
          {step === 7 && (
            <div className="space-y-5">
              <div>
                <h1 ref={headingRef} tabIndex={-1} className="text-xl font-semibold text-ink-900 focus:outline-none">
                  Configure your first location &amp; shops
                </h1>
                <p className="mt-1 text-sm text-ink-500">
                  A <strong>Location</strong> is a physical branch site; it can contain one or multiple <strong>Shops</strong> (each with its own stock ledger and multiple POS computers).
                </p>
              </div>

              <div className="space-y-3 rounded-lg border border-line bg-ink-50/40 p-4">
                <div className="flex items-center gap-2 text-xs font-semibold text-ink-900">
                  <MapPin className="h-4 w-4 text-brand-600" aria-hidden="true" />
                  Physical Location
                </div>
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field label="Location name" htmlFor="ob-locname" required className="sm:col-span-2">
                    <Input id="ob-locname" value={locName} onChange={(e) => setLocName(e.target.value)} placeholder="e.g. Bulawayo — Fife Street" />
                  </Field>
                  <Field label="Location code" htmlFor="ob-loccode">
                    <Input id="ob-loccode" value={locCode} onChange={(e) => setLocCode(e.target.value.toUpperCase())} className="font-mono uppercase" />
                  </Field>
                  <Field label="City / town" htmlFor="ob-loccity" required>
                    <Input id="ob-loccity" value={locCity} onChange={(e) => setLocCity(e.target.value)} />
                  </Field>
                  <Field label="Street address" htmlFor="ob-locaddr" className="sm:col-span-2">
                    <Input id="ob-locaddr" value={locAddress} onChange={(e) => setLocAddress(e.target.value)} />
                  </Field>
                </div>
                <Switch
                  checked={enableGateway}
                  onChange={setEnableGateway}
                  label="Enable local branch gateway (LAN) at this location"
                  description="Allows multiple POS computers and kitchen screens at this site to communicate over the local network even without internet."
                />
              </div>

              {/* Multiple shops within this location */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink-900">
                    <Store className="h-4 w-4 text-brand-600" aria-hidden="true" />
                    Shops inside {locName || 'this location'} ({shops.length})
                  </span>
                </div>

                <ul className="divide-y divide-line rounded-lg border border-line">
                  {shops.map((sh, i) => (
                    <li key={`${sh.code}-${i}`} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-ink-900">{sh.name}</span>
                          <span className="font-mono text-ink-400">{sh.code}</span>
                          <Badge tone="neutral">{sh.kind}</Badge>
                        </div>
                        <p className="text-ink-500">{sh.openingHours}</p>
                      </div>
                      {shops.length > 1 && (
                        <button
                          type="button"
                          aria-label={`Remove ${sh.name}`}
                          onClick={() => setShops((cur) => cur.filter((_, idx) => idx !== i))}
                          className="rounded p-1 text-ink-400 hover:bg-danger-50 hover:text-danger-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </li>
                  ))}
                </ul>

                <div className="grid gap-2 rounded-lg border border-dashed border-line-strong bg-ink-50/40 p-3 sm:grid-cols-12">
                  <Input
                    placeholder="Add another shop here (e.g. Shop 2 · Butchery)"
                    value={newShopName}
                    onChange={(e) => setNewShopName(e.target.value)}
                    className="sm:col-span-6"
                  />
                  <Input
                    placeholder="Shop type (e.g. Deli, Café)"
                    value={newShopKind}
                    onChange={(e) => setNewShopKind(e.target.value)}
                    className="sm:col-span-4"
                  />
                  <Button
                    variant="dark"
                    className="sm:col-span-2"
                    onClick={() => {
                      if (!newShopName.trim()) return
                      setShops((cur) => [
                        ...cur,
                        {
                          name: newShopName.trim(),
                          kind: newShopKind.trim() || 'Shop',
                          code: `SHP${cur.length + 1}`,
                          openingHours: 'Mon–Sat 08:00–18:00',
                        },
                      ])
                      setNewShopName('')
                    }}
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    Add
                  </Button>
                </div>
              </div>
            </div>
          )}

          {/* STEP 8: Currency & Payment Methods */}
          {step === 8 && (
            <div className="space-y-5">
              <div>
                <h1 ref={headingRef} tabIndex={-1} className="text-xl font-semibold text-ink-900 focus:outline-none">
                  Currency, tax &amp; payment methods
                </h1>
                <p className="mt-1 text-sm text-ink-500">
                  Configure base pricing currency, optional ZiG conversion rate, VAT, and accepted payment methods.
                </p>
              </div>

              <div className="grid gap-4 sm:grid-cols-3">
                <Field label="Base currency" htmlFor="ob-curr">
                  <Input id="ob-curr" value="USD ($)" disabled />
                </Field>
                <Field label="VAT rate (%)" htmlFor="ob-tax">
                  <Input id="ob-tax" type="number" step="0.5" value={taxRate} onChange={(e) => setTaxRate(e.target.value)} />
                </Field>
                <Field label="ZiG per 1 USD" htmlFor="ob-zig">
                  <Input id="ob-zig" type="number" step="0.1" disabled={!zigEnabled} value={zigRate} onChange={(e) => setZigRate(e.target.value)} />
                </Field>
              </div>

              <div className="space-y-3 rounded-lg border border-line bg-ink-50/40 p-4">
                <Switch checked={zigEnabled} onChange={setZigEnabled} label="Accept ZiG cash payments" description="Automatically convert USD totals at the till using your configured rate." />
                <Switch checked={taxIncluded} onChange={setTaxIncluded} label="Prices include VAT" description="Standard shelf pricing with tax extracted on receipts." />
              </div>

              <div>
                <p className="mb-2 text-xs font-medium text-ink-700">Accepted payment methods at checkout</p>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {ALL_PAYMENTS.map((m) => {
                    const on = payments.includes(m)
                    return (
                      <button
                        key={m}
                        type="button"
                        onClick={() => togglePayment(m)}
                        className={cn(
                          'flex items-center justify-between rounded-lg border px-3 py-2.5 text-xs font-medium transition-colors',
                          on ? 'border-brand-500 bg-brand-50 text-brand-800' : 'border-line bg-surface text-ink-600 hover:bg-ink-50',
                        )}
                      >
                        <span>{PAYMENT_LABELS[m]}</span>
                        {on && <Check className="h-3.5 w-3.5 text-brand-600" aria-hidden="true" />}
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>
          )}

          {/* STEP 9: Add Products / Menu Items / Boutique Styles */}
          {step === 9 && (
            <div className="space-y-5">
              <div>
                <h1 ref={headingRef} tabIndex={-1} className="text-xl font-semibold text-ink-900 focus:outline-none">
                  Add your first {indConfig.terms.products.toLowerCase()}
                </h1>
                <p className="mt-1 text-sm text-ink-500">
                  {category === 'retail'
                    ? 'Add core products with barcodes and opening stock. Saved directly into your catalogue.'
                    : category === 'restaurant'
                      ? 'Add menu items and modifier notes. Saved directly into your restaurant menu.'
                      : 'Add styles with sizes and colours — Perus generates each size/colour variant automatically.'}
                </p>
              </div>

              <div className="grid gap-2 rounded-lg border border-line bg-ink-50/50 p-3 sm:grid-cols-12">
                <Input
                  placeholder={category === 'restaurant' ? 'Menu item name' : category === 'boutique' ? 'Style name' : 'Product name'}
                  value={newItemName}
                  onChange={(e) => setNewItemName(e.target.value)}
                  className="sm:col-span-5"
                />
                <Input
                  type="number"
                  step="0.01"
                  placeholder="Price ($)"
                  value={newItemPrice}
                  onChange={(e) => setNewItemPrice(e.target.value)}
                  className="sm:col-span-2"
                />
                <Input
                  placeholder={category === 'retail' ? 'Barcode (optional)' : category === 'restaurant' ? 'Modifiers / notes' : 'Sizes (e.g. S,M,L)'}
                  value={newItemMeta}
                  onChange={(e) => setNewItemMeta(e.target.value)}
                  className="sm:col-span-3"
                />
                <Button
                  variant="dark"
                  className="sm:col-span-2"
                  onClick={() => {
                    if (!newItemName.trim() || !Number(newItemPrice)) return
                    setItems((cur) => [
                      ...cur,
                      {
                        name: newItemName.trim(),
                        price: Number(newItemPrice),
                        category: 'General',
                        barcode: category === 'retail' ? newItemMeta || undefined : undefined,
                        sizes: category === 'boutique' ? newItemMeta || 'S, M, L' : undefined,
                        colors: category === 'boutique' ? 'Black, Navy' : undefined,
                        sku: category === 'restaurant' ? newItemMeta || undefined : undefined,
                        stock: category === 'retail' ? 20 : undefined,
                      },
                    ])
                    setNewItemName('')
                    setNewItemPrice('')
                    setNewItemMeta('')
                  }}
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  Add
                </Button>
              </div>

              <ul className="divide-y divide-line rounded-lg border border-line">
                {items.map((it, idx) => (
                  <li key={`${it.name}-${idx}`} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-sm">
                    <div className="min-w-0">
                      <p className="truncate font-medium text-ink-900">{it.name}</p>
                      <p className="text-xs text-ink-500">
                        {it.category}
                        {it.barcode && ` · Barcode ${it.barcode}`}
                        {it.sizes && ` · Sizes: ${it.sizes}`}
                        {it.colors && ` · Colours: ${it.colors}`}
                        {it.sku && ` · ${it.sku}`}
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="font-semibold text-ink-900 tabular">${it.price.toFixed(2)}</span>
                      <button
                        type="button"
                        aria-label={`Remove ${it.name}`}
                        onClick={() => setItems((cur) => cur.filter((_, i) => i !== idx))}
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

          {/* STEP 10: Configure Employees with Scope */}
          {step === 10 && (
            <div className="space-y-5">
              <div>
                <h1 ref={headingRef} tabIndex={-1} className="text-xl font-semibold text-ink-900 focus:outline-none">
                  Configure your team &amp; access scopes
                </h1>
                <p className="mt-1 text-sm text-ink-500">
                  Assign roles and access scopes (Business, Location, or Shop). Staff accounts sync down to their authorised POS computers during device setup for offline login.
                </p>
              </div>

              <div className="grid gap-2 rounded-lg border border-line bg-ink-50/50 p-3 sm:grid-cols-12">
                <Input placeholder="Full name" value={invName} onChange={(e) => setInvName(e.target.value)} className="sm:col-span-3" />
                <Input type="email" placeholder="Email" value={invEmail} onChange={(e) => setInvEmail(e.target.value)} className="sm:col-span-3" />
                <Select value={invRole} onChange={(e) => setInvRole(e.target.value as Role)} className="sm:col-span-2">
                  <option value="manager">Manager</option>
                  <option value="supervisor">Supervisor</option>
                  <option value="cashier">Cashier</option>
                  {category === 'restaurant' && <option value="waiter">Waiter</option>}
                  {category === 'restaurant' && <option value="kitchen">Kitchen</option>}
                  <option value="stock_clerk">Stock clerk</option>
                </Select>
                <Select value={invScope} onChange={(e) => setInvScope(e.target.value as AccessScope)} className="sm:col-span-2">
                  <option value="shop">Shop</option>
                  <option value="location">Location</option>
                  <option value="business">Business</option>
                </Select>
                <Button
                  variant="dark"
                  className="sm:col-span-2"
                  onClick={() => {
                    if (!invName.trim() || !invEmail.trim()) return
                    setInvites((cur) => [...cur, { name: invName.trim(), email: invEmail.trim(), role: invRole, scope: invScope, active: true }])
                    setInvName('')
                    setInvEmail('')
                  }}
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  Add
                </Button>
              </div>

              <ul className="divide-y divide-line rounded-lg border border-line">
                {invites.map((inv, idx) => (
                  <li key={`${inv.email}-${idx}`} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-sm">
                    <div>
                      <p className="font-medium text-ink-900">{inv.name}</p>
                      <p className="text-xs text-ink-500">{inv.email}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge tone="neutral">{inv.role}</Badge>
                      <Badge tone="brand">{ACCESS_SCOPE_LABELS[inv.scope]}</Badge>
                      <button
                        type="button"
                        aria-label={`Remove ${inv.name}`}
                        onClick={() => setInvites((cur) => cur.filter((_, i) => i !== idx))}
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

          {/* STEP 11: Prepare First POS Device */}
          {step === 11 && (
            <div className="space-y-5">
              <div>
                <h1 ref={headingRef} tabIndex={-1} className="text-xl font-semibold text-ink-900 focus:outline-none">
                  Prepare your first POS computer
                </h1>
                <p className="mt-1 text-sm text-ink-500">
                  Pre-register a name for your first counter PC under <strong>{locName} › {shops[0]?.name}</strong>. You can add additional POS computers per shop at any time.
                </p>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Device name" htmlFor="ob-devname" required>
                  <Input id="ob-devname" value={deviceName} onChange={(e) => setDeviceName(e.target.value)} />
                </Field>
                <Field label="Assigned location › shop" htmlFor="ob-devbr">
                  <Input id="ob-devbr" value={`${locName} › ${shops[0]?.name ?? 'Shop 1'}`} disabled />
                </Field>
              </div>

              <div className="rounded-lg border border-line bg-ink-900 p-5 text-white">
                <p className="text-xs font-medium text-brand-300">Next: Install &amp; connect Perus Desktop POS</p>
                <ol className="mt-2.5 space-y-1.5 text-xs text-ink-200 list-decimal list-inside">
                  <li>Install Perus Desktop POS on each Windows, Linux or macOS till computer.</li>
                  <li>Sign in with your Perus Cloud account, pick <strong>{bizName} → {locName} → {shops[0]?.name}</strong> and authorise the computer.</li>
                  <li>Initial synchronisation downloads your shop catalogue, prices, stock ledger and staff PINs so cashiers can sell offline immediately.</li>
                </ol>
              </div>
            </div>
          )}

          {/* STEP 12: Online Setup Complete */}
          {step === 12 && (
            <div className="space-y-6 text-center py-3">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-brand-50 text-brand-600">
                <CheckCircle2 className="h-8 w-8" aria-hidden="true" />
              </div>
              <div>
                <h1 ref={headingRef} tabIndex={-1} className="text-2xl font-semibold text-ink-900 focus:outline-none">
                  {bizName} is configured online
                </h1>
                <p className="mt-1.5 text-sm text-ink-500">
                  Your {indConfig.shortLabel.toLowerCase()} account, location (<strong>{locName}</strong>), and {shops.length} shop{shops.length === 1 ? '' : 's'} are ready. Next, install Perus POS on your counter computer(s) and run initial synchronisation.
                </p>
              </div>

              <div className="mx-auto max-w-md rounded-xl border border-line bg-ink-50/70 p-4 text-left text-xs space-y-2">
                <div className="flex justify-between">
                  <span className="text-ink-500">Category</span>
                  <span className="font-semibold text-ink-900">{indConfig.label}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-ink-500">Location</span>
                  <span className="font-semibold text-ink-900">{locName} ({locCity})</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-ink-500">Shops configured</span>
                  <span className="font-semibold text-ink-900">{shops.map((s) => s.name).join(', ')}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-ink-500">Pre-registered device</span>
                  <span className="font-semibold text-ink-900">{deviceName}</span>
                </div>
                <div className="flex items-center justify-between border-t border-line pt-2">
                  <span className="text-ink-500">6-digit pairing code</span>
                  <span className="rounded bg-ink-900 px-2.5 py-1 font-mono text-sm font-semibold tracking-widest text-brand-300">
                    {pairingCode}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                <Button
                  variant="primary"
                  size="lg"
                  onClick={() => {
                    startDeviceSetup(category)
                    router.push('/pos/setup')
                  }}
                >
                  <Wrench className="h-4 w-4" aria-hidden="true" />
                  Install &amp; set up Desktop POS
                </Button>
                <Button variant="outline" size="lg" onClick={() => router.push('/cloud')}>
                  <Cloud className="h-4 w-4" aria-hidden="true" />
                  Open Perus Cloud
                </Button>
              </div>
            </div>
          )}

          {/* Footer buttons */}
          {step < 12 && (
            <div className="mt-8 flex items-center justify-between border-t border-line pt-5">
              <Button variant="outline" onClick={() => (step === 4 ? router.push('/verify') : setStep((s) => s - 1))}>
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                Back
              </Button>
              <Button variant="primary" onClick={goNext}>
                {step === 11 ? 'Complete online setup' : 'Save & continue'}
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>
          )}
        </div>
      </main>
    </div>
  )
}
