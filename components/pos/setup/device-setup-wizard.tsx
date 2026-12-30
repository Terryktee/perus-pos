'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  Cloud,
  CloudOff,
  HardDrive,
  KeyRound,
  Loader2,
  Lock,
  MapPin,
  Monitor,
  Network,
  RefreshCw,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  Store,
  UtensilsCrossed,
  Wifi,
} from 'lucide-react'
import { useApp, useConnectivity } from '@/lib/store'
import { INDUSTRIES } from '@/lib/industry'
import { devicesInShop, shopsInLocation } from '@/lib/hierarchy'
import type { Device, DeviceKind, Industry } from '@/lib/types'
import { cn } from '@/lib/utils'
import { PerusLogo } from '@/components/ui/brand'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Field, Input, PasswordInput, Select } from '@/components/ui/input'
import { AlertBanner, toast } from '@/components/ui/feedback'

const SETUP_STEPS = [
  { n: 1, label: 'Welcome' },
  { n: 2, label: 'Connect & Sign In' },
  { n: 3, label: 'Business' },
  { n: 4, label: 'Location' },
  { n: 5, label: 'Shop' },
  { n: 6, label: 'Device Name' },
  { n: 7, label: 'Authorise' },
  { n: 8, label: 'Initial Sync' },
  { n: 9, label: 'Ready' },
]

interface SyncStage {
  id: string
  label: string
  detail: string
}

function buildSyncStages(bizName: string, locName: string, shopName: string, industry: Industry, counts: { emp: number; prod: number; cust: number; hasGateway: boolean }): SyncStage[] {
  const catLabel =
    industry === 'restaurant'
      ? `Menu categories, ${counts.prod} items & modifier groups`
      : industry === 'boutique'
        ? `Collections, ${counts.prod} styles & size/colour variants`
        : `Departments, ${counts.prod} products & EAN-13 barcodes`
  return [
    { id: 'biz', label: 'Business configuration', detail: `${bizName} profile, VAT & currency settings` },
    { id: 'loc', label: 'Location & shop binding', detail: `${locName} → ${shopName}${counts.hasGateway ? ' + local gateway discovery' : ''}` },
    { id: 'emp', label: 'Employee accounts', detail: `Provisioning ${counts.emp} shop-authorised staff for offline login` },
    { id: 'perm', label: 'Roles & permissions', detail: 'Discount caps, refund approvals & till policies' },
    { id: 'cat', label: 'Products & categories', detail: catLabel },
    { id: 'price', label: 'Prices & currency rates', detail: 'USD base prices & ZiG conversion table' },
    { id: 'inv', label: 'Shop inventory baseline', detail: `Downloading ${shopName} stock ledger & local projection seed` },
    { id: 'cust', label: 'Customers & loyalty', detail: `${counts.cust} customer profiles & loyalty balances` },
    { id: 'pos', label: 'POS settings', detail: 'Payment methods, scanner mode & till defaults' },
    { id: 'rcpt', label: 'Receipt configuration', detail: 'Header, ZIMRA tax block & thermal receipt footer' },
  ]
}

export function DeviceSetupWizard({ onFinished }: { onFinished?: () => void }) {
  const router = useRouter()
  const allData = useApp((s) => s.data)
  const currentIndustry = useApp((s) => s.industry)
  const conn = useConnectivity()
  const setOnline = useApp((s) => s.setOnline)
  const setForceSyncFailure = useApp((s) => s.setForceSyncFailure)
  const completeDeviceSetup = useApp((s) => s.completeDeviceSetup)

  const [step, setStep] = useState(1)
  const headingRef = useRef<HTMLHeadingElement>(null)

  // Step 2: Authorised setup user credentials
  const [setupEmail, setSetupEmail] = useState('tafadzwa@kudufreshmart.co.zw')
  const [setupPassword, setSetupPassword] = useState('PerusOwner2026!')
  const [authError, setAuthError] = useState('')
  const [authing, setAuthing] = useState(false)

  // Step 3-5: Hierarchy selection
  const [selectedIndustry, setSelectedIndustry] = useState<Industry>(currentIndustry)
  const selectedBiz = allData[selectedIndustry]
  const [locationId, setLocationId] = useState(selectedBiz.locations[0]?.id ?? '')
  const availableShops = useMemo(() => shopsInLocation(selectedBiz, locationId), [selectedBiz, locationId])
  const [shopId, setShopId] = useState(availableShops[0]?.id ?? selectedBiz.shops[0]?.id ?? '')

  // Keep locationId & shopId coherent when business/location changes
  useEffect(() => {
    const b = allData[selectedIndustry]
    const nextLoc = b.locations[0]?.id ?? ''
    setLocationId(nextLoc)
    const nextShops = shopsInLocation(b, nextLoc)
    setShopId(nextShops[0]?.id ?? b.shops[0]?.id ?? '')
  }, [selectedIndustry, allData])

  useEffect(() => {
    const list = shopsInLocation(selectedBiz, locationId)
    if (list.length && !list.some((s) => s.id === shopId)) {
      setShopId(list[0]!.id)
    }
  }, [selectedBiz, locationId, shopId])

  const selectedLocation = selectedBiz.locations.find((l) => l.id === locationId)
  const selectedShop = selectedBiz.shops.find((s) => s.id === shopId)
  const existingShopDevices = useMemo(
    () => (shopId ? devicesInShop(selectedBiz, shopId) : []),
    [selectedBiz, shopId],
  )
  const pendingDevicesInShop = existingShopDevices.filter((d) => d.status === 'pending')

  // Step 6: Device name & role
  const defaultName = useMemo(() => {
    const n = existingShopDevices.filter((d) => d.status !== 'revoked').length + 1
    const prefix = selectedIndustry === 'restaurant' ? 'Restaurant Till' : selectedIndustry === 'boutique' ? 'Boutique Counter' : 'Main Counter'
    return `${prefix} ${String(n).padStart(2, '0')}`
  }, [existingShopDevices, selectedIndustry])

  const [deviceName, setDeviceName] = useState(defaultName)
  const [deviceKind, setDeviceKind] = useState<DeviceKind>('pos')
  const [platform, setPlatform] = useState<Device['platform']>('Windows')
  const [pendingDeviceId, setPendingDeviceId] = useState<string>('')
  const [generatedHwId] = useState(
    () => `PRS-${Math.random().toString(16).slice(2, 6).toUpperCase()}-${Math.random().toString(16).slice(2, 6).toUpperCase()}`,
  )

  useEffect(() => {
    if (!pendingDeviceId) setDeviceName(defaultName)
  }, [defaultName, pendingDeviceId])

  // Step 8: Initial sync progress
  const [syncIndex, setSyncIndex] = useState(-1)
  const [syncErrorStage, setSyncErrorStage] = useState<number | null>(null)
  const [syncRunning, setSyncRunning] = useState(false)
  const [createdDevice, setCreatedDevice] = useState<Device | null>(null)

  const shopEmpCount = useMemo(
    () =>
      selectedBiz.employees.filter(
        (e) =>
          e.status === 'active' &&
          (e.scope === 'business' ||
            (e.scope === 'location' && e.locationIds.includes(locationId)) ||
            e.shopIds.includes(shopId)),
      ).length,
    [selectedBiz.employees, locationId, shopId],
  )

  const syncStages = useMemo(
    () =>
      buildSyncStages(
        selectedBiz.business.name,
        selectedLocation?.name ?? 'Location',
        selectedShop?.name ?? 'Shop',
        selectedIndustry,
        {
          emp: shopEmpCount,
          prod: selectedBiz.products.filter((p) => p.active).length,
          cust: selectedBiz.customers.length,
          hasGateway: !!selectedLocation?.gateway,
        },
      ),
    [selectedBiz, selectedLocation, selectedShop, selectedIndustry, shopEmpCount],
  )

  useEffect(() => {
    headingRef.current?.focus()
  }, [step])

  // Execute staged initial sync simulation
  useEffect(() => {
    if (step !== 8 || !syncRunning) return
    if (!conn.online) {
      setSyncErrorStage(Math.max(0, syncIndex))
      setSyncRunning(false)
      return
    }
    const nextIdx = syncIndex + 1
    if (nextIdx >= syncStages.length) {
      const dev = completeDeviceSetup({
        industry: selectedIndustry,
        locationId,
        shopId,
        deviceName: deviceName.trim() || defaultName,
        kind: deviceKind,
        platform,
        existingPendingDeviceId: pendingDeviceId || undefined,
      })
      setCreatedDevice(dev)
      setSyncRunning(false)
      const doneTimer = setTimeout(() => setStep(9), 420)
      return () => clearTimeout(doneTimer)
    }
    const timer = setTimeout(() => {
      if (conn.forceSyncFailure && nextIdx === 4) {
        setSyncErrorStage(nextIdx)
        setSyncRunning(false)
        return
      }
      setSyncIndex(nextIdx)
    }, 260)
    return () => clearTimeout(timer)
  }, [
    step,
    syncRunning,
    syncIndex,
    syncStages.length,
    conn.online,
    conn.forceSyncFailure,
    completeDeviceSetup,
    selectedIndustry,
    locationId,
    shopId,
    deviceName,
    defaultName,
    deviceKind,
    platform,
    pendingDeviceId,
  ])

  const startInitialSync = () => {
    setSyncErrorStage(null)
    setSyncIndex(-1)
    setSyncRunning(true)
    setStep(8)
  }

  const handleAuthenticate = (e: React.FormEvent) => {
    e.preventDefault()
    if (!conn.online) {
      setAuthError('Internet connection is required for initial device setup. Reconnect to Perus Cloud to continue.')
      return
    }
    if (!setupEmail.includes('@') || setupPassword.length < 4) {
      setAuthError('Enter the business owner or authorised setup user email and password.')
      return
    }
    setAuthError('')
    setAuthing(true)
    setTimeout(() => {
      setAuthing(false)
      toast('Account authenticated', 'Authorised setup access verified with Perus Cloud.')
      setStep(3)
    }, 450)
  }

  const progressPct = Math.round(((syncIndex + 1) / syncStages.length) * 100)

  return (
    <div className="flex min-h-dvh flex-col bg-ink-950 text-white">
      {/* Top chrome */}
      <header className="border-b border-ink-800 bg-ink-900/90">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3">
            <PerusLogo tone="dark" subtitle="Desktop POS Setup" />
            <Badge tone="info">Step {step} of 9</Badge>
          </div>
          <div className="flex items-center gap-2.5">
            <Badge tone={conn.online ? 'success' : 'danger'} dot>
              {conn.online ? 'Connected to Perus Cloud' : 'Internet unavailable'}
            </Badge>
            <Link
              href="/cloud"
              className="hidden rounded-md border border-ink-700 px-2.5 py-1 text-xs font-medium text-ink-300 hover:bg-ink-800 hover:text-white sm:inline-flex items-center gap-1.5"
            >
              <Cloud className="h-3.5 w-3.5" aria-hidden="true" />
              Perus Cloud
            </Link>
          </div>
        </div>

        {/* Stepper */}
        <nav aria-label="Device setup progress" className="border-t border-ink-800 bg-ink-950/60">
          <ol className="mx-auto flex max-w-5xl items-center gap-1 overflow-x-auto px-4 py-2 text-[11px] no-scrollbar sm:px-6">
            {SETUP_STEPS.map((st) => {
              const done = step > st.n
              const current = step === st.n
              return (
                <li
                  key={st.n}
                  aria-current={current ? 'step' : undefined}
                  className={cn(
                    'flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1 font-medium',
                    current ? 'bg-brand-500 text-white' : done ? 'text-brand-300' : 'text-ink-400',
                  )}
                >
                  <span
                    className={cn(
                      'flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-semibold',
                      current ? 'bg-white text-brand-700' : done ? 'bg-brand-500/20 text-brand-300' : 'bg-ink-800 text-ink-400',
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

      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center px-4 py-8 sm:px-6">
        <div className="rounded-xl border border-ink-800 bg-ink-900 p-6 shadow-lg sm:p-8">
          {/* STEP 1: Welcome */}
          {step === 1 && (
            <div className="space-y-6">
              <div>
                <Badge tone="brand" dot>
                  First-Time Computer Setup
                </Badge>
                <h1 ref={headingRef} tabIndex={-1} className="mt-3 text-2xl font-semibold tracking-tight text-white focus:outline-none">
                  Welcome to Perus Desktop POS
                </h1>
                <p className="mt-1.5 text-sm text-ink-300">
                  Register this computer once, bind it to a single shop, download its local database, and keep selling seamlessly even when the internet goes down.
                </p>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                {[
                  {
                    icon: Cloud,
                    title: '1. Authorise online',
                    desc: 'Sign in with an authorised owner or manager account to select the business, location and shop.',
                  },
                  {
                    icon: HardDrive,
                    title: '2. Initial shop sync',
                    desc: 'Only this shop’s products, prices, stock ledger and staff permissions are stored locally.',
                  },
                  {
                    icon: Network,
                    title: '3. Offline & LAN ready',
                    desc: 'Cashiers log in offline with local PINs. Connects to your local gateway and syncs when online.',
                  },
                ].map((c) => {
                  const Icon = c.icon
                  return (
                    <div key={c.title} className="rounded-lg border border-ink-800 bg-ink-950/60 p-4">
                      <Icon className="h-5 w-5 text-brand-400" aria-hidden="true" />
                      <h2 className="mt-2.5 text-xs font-semibold text-white">{c.title}</h2>
                      <p className="mt-1 text-xs leading-relaxed text-ink-400">{c.desc}</p>
                    </div>
                  )
                })}
              </div>

              {!conn.online && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warning-500/40 bg-warning-500/10 p-3.5 text-xs text-warning-100">
                  <div className="flex items-start gap-2.5">
                    <CloudOff className="mt-0.5 h-4 w-4 shrink-0 text-warning-500" aria-hidden="true" />
                    <div>
                      <p className="font-semibold text-white">Internet connection required for first setup</p>
                      <p className="mt-0.5 opacity-90">
                        Offline selling activates after initial synchronisation succeeds. Reconnect to Perus Cloud to register this computer.
                      </p>
                    </div>
                  </div>
                  <Button size="xs" variant="primary" onClick={() => setOnline(true)}>
                    <Wifi className="h-3.5 w-3.5" aria-hidden="true" />
                    Reconnect (demo)
                  </Button>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-ink-800 pt-5">
                <div className="text-xs text-ink-400">
                  Hardware ID: <span className="font-mono text-ink-200">{generatedHwId}</span>
                </div>
                <Button variant="primary" size="lg" onClick={() => setStep(2)}>
                  Begin device setup
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Button>
              </div>
            </div>
          )}

          {/* STEP 2: Connect & Authenticate */}
          {step === 2 && (
            <form onSubmit={handleAuthenticate} className="space-y-5">
              <div>
                <h1 ref={headingRef} tabIndex={-1} className="text-xl font-semibold text-white focus:outline-none">
                  Connect to Perus Cloud
                </h1>
                <p className="mt-1 text-sm text-ink-300">
                  Sign in with the business owner&apos;s Perus account or an authorised setup administrator. Cashiers will NOT need this login for daily shifts.
                </p>
              </div>

              {!conn.online && (
                <div className="flex items-center justify-between gap-2 rounded-lg border border-danger-500/40 bg-danger-500/15 p-3 text-xs text-danger-100">
                  <span className="flex items-center gap-2">
                    <CloudOff className="h-4 w-4 shrink-0 text-danger-500" aria-hidden="true" />
                    Cannot reach Perus Cloud while offline.
                  </span>
                  <Button size="xs" variant="outline" className="border-ink-600 bg-ink-800 text-white hover:bg-ink-700" onClick={() => setOnline(true)}>
                    Go online (demo)
                  </Button>
                </div>
              )}

              <div className="space-y-4">
                <div>
                  <label htmlFor="setup-email" className="mb-1.5 block text-xs font-medium text-ink-200">
                    Authorised setup email <span className="text-danger-500">*</span>
                  </label>
                  <input
                    id="setup-email"
                    name="email"
                    type="email"
                    autoComplete="username"
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    required
                    value={setupEmail}
                    onChange={(e) => {
                      setSetupEmail(e.target.value)
                      setAuthError('')
                    }}
                    className="h-10 w-full rounded-md border border-ink-700 bg-ink-950 px-3 text-sm text-white placeholder:text-ink-500 focus:border-brand-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="setup-pass" className="mb-1.5 block text-xs font-medium text-ink-200">
                    Password <span className="text-danger-500">*</span>
                  </label>
                  <input
                    id="setup-pass"
                    name="password"
                    type="password"
                    autoComplete="current-password"
                    required
                    value={setupPassword}
                    onChange={(e) => {
                      setSetupPassword(e.target.value)
                      setAuthError('')
                    }}
                    className="h-10 w-full rounded-md border border-ink-700 bg-ink-950 px-3 text-sm text-white placeholder:text-ink-500 focus:border-brand-500 focus:outline-none"
                  />
                </div>
                {authError && (
                  <p role="alert" className="rounded-md border border-danger-500/30 bg-danger-500/15 px-3 py-2 text-xs text-danger-100">
                    {authError}
                  </p>
                )}
              </div>

              <div className="flex items-center justify-between border-t border-ink-800 pt-5">
                <Button variant="ghost" className="text-ink-300 hover:bg-ink-800 hover:text-white" onClick={() => setStep(1)}>
                  <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                  Back
                </Button>
                <Button type="submit" variant="primary" loading={authing}>
                  Validate access &amp; continue
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Button>
              </div>
            </form>
          )}

          {/* STEP 3: Select Business */}
          {step === 3 && (
            <div className="space-y-5">
              <div>
                <h1 ref={headingRef} tabIndex={-1} className="text-xl font-semibold text-white focus:outline-none">
                  Select business account
                </h1>
                <p className="mt-1 text-sm text-ink-300">
                  Choose the registered business this computer belongs to.
                </p>
              </div>

              <div role="radiogroup" aria-label="Available businesses" className="space-y-2.5">
                {(['retail', 'restaurant', 'boutique'] as Industry[]).map((ind) => {
                  const b = allData[ind]
                  const selected = selectedIndustry === ind
                  const Icon = ind === 'restaurant' ? UtensilsCrossed : ind === 'boutique' ? ShoppingBag : ShoppingCart
                  return (
                    <button
                      key={ind}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => setSelectedIndustry(ind)}
                      className={cn(
                        'flex w-full items-start gap-3.5 rounded-lg border p-4 text-left transition-colors',
                        selected
                          ? 'border-brand-500 bg-brand-500/15 text-white'
                          : 'border-ink-800 bg-ink-950/60 text-ink-200 hover:border-ink-700',
                      )}
                    >
                      <div className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-lg', selected ? 'bg-brand-500 text-white' : 'bg-ink-800 text-ink-300')}>
                        <Icon className="h-5 w-5" aria-hidden="true" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-white">{b.business.name}</span>
                          <Badge tone="neutral" className="border-ink-700 bg-ink-800 text-ink-200">
                            {INDUSTRIES[ind].shortLabel}
                          </Badge>
                        </div>
                        <p className="mt-0.5 text-xs text-ink-400">
                          {b.business.legalName} · {b.business.city}, {b.business.country}
                        </p>
                        <p className="mt-1 text-[11px] text-brand-300">
                          {b.locations.length} locations · {b.shops.length} shops · {b.devices.filter((d) => d.status === 'active').length} active devices
                        </p>
                      </div>
                      <span className={cn('mt-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border', selected ? 'border-brand-400 bg-brand-500 text-white' : 'border-ink-600')}>
                        {selected && <Check className="h-3 w-3" aria-hidden="true" />}
                      </span>
                    </button>
                  )
                })}
              </div>

              <div className="flex items-center justify-between border-t border-ink-800 pt-5">
                <Button variant="ghost" className="text-ink-300 hover:bg-ink-800 hover:text-white" onClick={() => setStep(2)}>
                  <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                  Back
                </Button>
                <Button variant="primary" onClick={() => setStep(4)}>
                  Select location
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Button>
              </div>
            </div>
          )}

          {/* STEP 4: Select Location */}
          {step === 4 && (
            <div className="space-y-5">
              <div>
                <p className="text-xs font-medium text-brand-400">{selectedBiz.business.name}</p>
                <h1 ref={headingRef} tabIndex={-1} className="mt-0.5 text-xl font-semibold text-white focus:outline-none">
                  Select physical location
                </h1>
                <p className="mt-1 text-sm text-ink-300">
                  Locations group shops at the same physical site and optionally provide a local branch gateway for LAN sharing.
                </p>
              </div>

              <div role="radiogroup" aria-label="Operating locations" className="space-y-2.5">
                {selectedBiz.locations.map((loc) => {
                  const selected = locationId === loc.id
                  const locShops = shopsInLocation(selectedBiz, loc.id)
                  return (
                    <button
                      key={loc.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => setLocationId(loc.id)}
                      className={cn(
                        'flex w-full items-start gap-3.5 rounded-lg border p-4 text-left transition-colors',
                        selected
                          ? 'border-brand-500 bg-brand-500/15 text-white'
                          : 'border-ink-800 bg-ink-950/60 text-ink-200 hover:border-ink-700',
                      )}
                    >
                      <div className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-lg', selected ? 'bg-brand-500 text-white' : 'bg-ink-800 text-ink-300')}>
                        <MapPin className="h-5 w-5" aria-hidden="true" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-white">{loc.name}</span>
                          <span className="font-mono text-[11px] text-ink-400">{loc.code}</span>
                          {loc.gateway ? (
                            <Badge tone={loc.gateway.status === 'online' ? 'success' : 'warning'} dot>
                              LAN Gateway {loc.gateway.status === 'online' ? loc.gateway.ip : 'offline'}
                            </Badge>
                          ) : (
                            <Badge tone="neutral" className="border-ink-700 bg-ink-800 text-ink-300">
                              Standalone site
                            </Badge>
                          )}
                        </div>
                        <p className="mt-0.5 text-xs text-ink-400">
                          {loc.address} · {loc.city}
                        </p>
                        <p className="mt-1 text-[11px] text-ink-300">
                          {locShops.length} shop{locShops.length === 1 ? '' : 's'}: {locShops.map((s) => s.name).join(', ')}
                        </p>
                      </div>
                      <span className={cn('mt-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border', selected ? 'border-brand-400 bg-brand-500 text-white' : 'border-ink-600')}>
                        {selected && <Check className="h-3 w-3" aria-hidden="true" />}
                      </span>
                    </button>
                  )
                })}
              </div>

              <div className="flex items-center justify-between border-t border-ink-800 pt-5">
                <Button variant="ghost" className="text-ink-300 hover:bg-ink-800 hover:text-white" onClick={() => setStep(3)}>
                  <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                  Back
                </Button>
                <Button variant="primary" disabled={!locationId} onClick={() => setStep(5)}>
                  Select shop
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Button>
              </div>
            </div>
          )}

          {/* STEP 5: Select Shop */}
          {step === 5 && (
            <div className="space-y-5">
              <div>
                <p className="text-xs font-medium text-brand-400">
                  {selectedBiz.business.name} → {selectedLocation?.name}
                </p>
                <h1 ref={headingRef} tabIndex={-1} className="mt-0.5 text-xl font-semibold text-white focus:outline-none">
                  Select assigned shop
                </h1>
                <p className="mt-1 text-sm text-ink-300">
                  Every POS computer is strictly bound to one shop. It will only download and synchronise data for the shop chosen below.
                </p>
              </div>

              <div role="radiogroup" aria-label="Shops at this location" className="space-y-2.5">
                {availableShops.map((sh) => {
                  const selected = shopId === sh.id
                  const devs = devicesInShop(selectedBiz, sh.id).filter((d) => d.status !== 'revoked')
                  return (
                    <button
                      key={sh.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => {
                        setShopId(sh.id)
                        setPendingDeviceId('')
                      }}
                      className={cn(
                        'flex w-full items-start gap-3.5 rounded-lg border p-4 text-left transition-colors',
                        selected
                          ? 'border-brand-500 bg-brand-500/15 text-white'
                          : 'border-ink-800 bg-ink-950/60 text-ink-200 hover:border-ink-700',
                      )}
                    >
                      <div className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-lg', selected ? 'bg-brand-500 text-white' : 'bg-ink-800 text-ink-300')}>
                        <Store className="h-5 w-5" aria-hidden="true" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-white">{sh.name}</span>
                          <span className="font-mono text-[11px] text-ink-400">{sh.code}</span>
                          <Badge tone="neutral" className="border-ink-700 bg-ink-800 text-ink-200">
                            {sh.kind}
                          </Badge>
                        </div>
                        <p className="mt-0.5 text-xs text-ink-400">
                          {sh.address} · {sh.openingHours}
                        </p>
                        <p className="mt-1 text-[11px] text-ink-300">
                          {devs.length} registered POS computer{devs.length === 1 ? '' : 's'}:{' '}
                          {devs.length ? devs.map((d) => d.name).join(', ') : 'None yet'}
                        </p>
                      </div>
                      <span className={cn('mt-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border', selected ? 'border-brand-400 bg-brand-500 text-white' : 'border-ink-600')}>
                        {selected && <Check className="h-3 w-3" aria-hidden="true" />}
                      </span>
                    </button>
                  )
                })}
              </div>

              <div className="flex items-start gap-2.5 rounded-lg border border-brand-500/30 bg-brand-500/10 p-3 text-xs text-brand-100">
                <Lock className="mt-0.5 h-4 w-4 shrink-0 text-brand-400" aria-hidden="true" />
                <span>
                  <strong>Shop isolation enforced:</strong> This device will only synchronise <strong>{selectedShop?.name}</strong>&apos;s inventory ledger, transactions and authorised staff — it cannot accidentally pull or overwrite another shop&apos;s data.
                </span>
              </div>

              <div className="flex items-center justify-between border-t border-ink-800 pt-5">
                <Button variant="ghost" className="text-ink-300 hover:bg-ink-800 hover:text-white" onClick={() => setStep(4)}>
                  <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                  Back
                </Button>
                <Button variant="primary" disabled={!shopId} onClick={() => setStep(6)}>
                  Name this computer
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Button>
              </div>
            </div>
          )}

          {/* STEP 6: Name Device */}
          {step === 6 && (
            <div className="space-y-5">
              <div>
                <p className="text-xs font-medium text-brand-400">
                  {selectedBiz.business.name} → {selectedLocation?.name} → {selectedShop?.name}
                </p>
                <h1 ref={headingRef} tabIndex={-1} className="mt-0.5 text-xl font-semibold text-white focus:outline-none">
                  Name this POS computer
                </h1>
                <p className="mt-1 text-sm text-ink-300">
                  Give this terminal a clear counter or lane name so cash-ups, receipts and sync reports identify it unambiguously.
                </p>
              </div>

              {pendingDevicesInShop.length > 0 && (
                <div className="rounded-lg border border-brand-500/30 bg-brand-500/10 p-3.5 text-xs">
                  <p className="font-semibold text-brand-200">Pre-registered pending terminal found in Perus Cloud</p>
                  <p className="mt-0.5 text-ink-300">You can claim this pending registration or create a new computer entry:</p>
                  <div className="mt-2.5 flex flex-wrap gap-2">
                    {pendingDevicesInShop.map((pd) => (
                      <button
                        key={pd.id}
                        type="button"
                        onClick={() => {
                          setPendingDeviceId(pd.id)
                          setDeviceName(pd.name)
                          setDeviceKind(pd.kind)
                        }}
                        className={cn(
                          'rounded-md border px-2.5 py-1.5 text-xs font-medium',
                          pendingDeviceId === pd.id
                            ? 'border-brand-400 bg-brand-500 text-white'
                            : 'border-ink-700 bg-ink-950 text-ink-200 hover:border-ink-500',
                        )}
                      >
                        Claim: {pd.name} (Code {pd.pairingCode})
                      </button>
                    ))}
                    {pendingDeviceId && (
                      <button
                        type="button"
                        onClick={() => {
                          setPendingDeviceId('')
                          setDeviceName(defaultName)
                        }}
                        className="rounded-md border border-ink-700 px-2.5 py-1.5 text-xs text-ink-300 hover:text-white"
                      >
                        Register as new instead
                      </button>
                    )}
                  </div>
                </div>
              )}

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label htmlFor="setup-dev-name" className="mb-1.5 block text-xs font-medium text-ink-200">
                    Device name <span className="text-danger-500">*</span>
                  </label>
                  <input
                    id="setup-dev-name"
                    type="text"
                    value={deviceName}
                    onChange={(e) => setDeviceName(e.target.value)}
                    placeholder="e.g. Main Counter 01, Restaurant Till 02, Boutique Counter 01"
                    className="h-10 w-full rounded-md border border-ink-700 bg-ink-950 px-3 text-sm text-white placeholder:text-ink-500 focus:border-brand-500 focus:outline-none"
                  />
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {(selectedIndustry === 'restaurant'
                      ? ['Restaurant Till 01', 'Restaurant Till 02', 'Patio Tablet 01', 'Kitchen Display 01']
                      : selectedIndustry === 'boutique'
                        ? ['Boutique Counter 01', 'Boutique Counter 02', 'Fitting-Room Tablet 01']
                        : ['Main Counter 01', 'Express Lane 02', 'Bulk Counter 03']
                    ).map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setDeviceName(preset)}
                        className="rounded border border-ink-700 bg-ink-950 px-2 py-0.5 text-[11px] text-ink-300 hover:border-brand-500 hover:text-white"
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label htmlFor="setup-dev-kind" className="mb-1.5 block text-xs font-medium text-ink-200">
                    Terminal role
                  </label>
                  <select
                    id="setup-dev-kind"
                    value={deviceKind}
                    onChange={(e) => setDeviceKind(e.target.value as DeviceKind)}
                    className="h-10 w-full rounded-md border border-ink-700 bg-ink-950 px-3 text-sm text-white focus:border-brand-500 focus:outline-none"
                  >
                    <option value="pos">Point of Sale (Checkout / Order Terminal)</option>
                    {selectedIndustry === 'restaurant' && <option value="kds">Kitchen Display System (KDS)</option>}
                    <option value="back_office">Back-office / Stock Terminal</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="setup-dev-os" className="mb-1.5 block text-xs font-medium text-ink-200">
                    Operating system
                  </label>
                  <select
                    id="setup-dev-os"
                    value={platform}
                    onChange={(e) => setPlatform(e.target.value as Device['platform'])}
                    className="h-10 w-full rounded-md border border-ink-700 bg-ink-950 px-3 text-sm text-white focus:border-brand-500 focus:outline-none"
                  >
                    <option value="Windows">Windows Desktop</option>
                    <option value="Linux">Linux POS Terminal</option>
                    <option value="macOS">macOS</option>
                  </select>
                </div>
              </div>

              <div className="flex items-center justify-between border-t border-ink-800 pt-5">
                <Button variant="ghost" className="text-ink-300 hover:bg-ink-800 hover:text-white" onClick={() => setStep(5)}>
                  <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                  Back
                </Button>
                <Button
                  variant="primary"
                  disabled={!deviceName.trim()}
                  onClick={() => setStep(7)}
                >
                  Review &amp; authorise
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Button>
              </div>
            </div>
          )}

          {/* STEP 7: Authorise Computer */}
          {step === 7 && (
            <div className="space-y-5">
              <div>
                <h1 ref={headingRef} tabIndex={-1} className="text-xl font-semibold text-white focus:outline-none">
                  Authorise this computer
                </h1>
                <p className="mt-1 text-sm text-ink-300">
                  Verify the exact business hierarchy binding before issuing a device certificate and starting the initial shop synchronisation.
                </p>
              </div>

              <div className="rounded-xl border border-ink-700 bg-ink-950/80 p-4 text-xs space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-ink-400">Business</span>
                  <span className="font-semibold text-white">
                    {selectedBiz.business.name} ({INDUSTRIES[selectedIndustry].shortLabel})
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-ink-400">Location</span>
                  <span className="font-semibold text-white">
                    {selectedLocation?.name} · {selectedLocation?.city}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-ink-400">Assigned shop (exclusive sync scope)</span>
                  <span className="font-semibold text-brand-300">
                    {selectedShop?.name} ({selectedShop?.code})
                  </span>
                </div>
                <div className="flex items-center justify-between border-t border-ink-800 pt-2.5">
                  <span className="text-ink-400">Device name</span>
                  <span className="font-semibold text-white">{deviceName}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-ink-400">Hardware ID</span>
                  <span className="font-mono text-brand-300">{generatedHwId}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-ink-400">Local branch gateway</span>
                  <span className="text-ink-200">
                    {selectedLocation?.gateway
                      ? `${selectedLocation.gateway.name} (${selectedLocation.gateway.ip})`
                      : 'Standalone (no gateway configured)'}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-ink-400">Authorised by</span>
                  <span className="text-ink-200">{setupEmail}</span>
                </div>
              </div>

              {!conn.online && (
                <div className="flex items-center justify-between rounded-lg border border-danger-500/40 bg-danger-500/15 p-3 text-xs text-danger-100">
                  <span>Internet connection is required to authorise and run initial synchronisation.</span>
                  <Button size="xs" variant="primary" onClick={() => setOnline(true)}>
                    Reconnect (demo)
                  </Button>
                </div>
              )}

              <div className="flex items-center justify-between border-t border-ink-800 pt-5">
                <Button variant="ghost" className="text-ink-300 hover:bg-ink-800 hover:text-white" onClick={() => setStep(6)}>
                  <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                  Back
                </Button>
                <Button variant="primary" size="lg" disabled={!conn.online} onClick={startInitialSync}>
                  <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                  Authorise &amp; start initial sync
                </Button>
              </div>
            </div>
          )}

          {/* STEP 8: Initial Synchronisation */}
          {step === 8 && (
            <div className="space-y-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h1 ref={headingRef} tabIndex={-1} className="text-xl font-semibold text-white focus:outline-none">
                    Initial shop synchronisation
                  </h1>
                  <p className="mt-1 text-sm text-ink-300">
                    Provisioning local encrypted database for <strong>{selectedShop?.name}</strong> on <strong>{deviceName}</strong>…
                  </p>
                </div>
                <span className="font-mono text-lg font-semibold text-brand-300 tabular">{Math.max(0, progressPct)}%</span>
              </div>

              {/* Progress bar */}
              <div className="h-2 w-full overflow-hidden rounded-full bg-ink-800" role="progressbar" aria-valuenow={Math.max(0, progressPct)} aria-valuemin={0} aria-valuemax={100}>
                <div
                  className={cn(
                    'h-full rounded-full transition-all duration-300',
                    syncErrorStage !== null ? 'bg-danger-500' : 'bg-brand-500',
                  )}
                  style={{ width: `${Math.max(4, progressPct)}%` }}
                />
              </div>

              {/* Individual stages */}
              <ul className="divide-y divide-ink-800 rounded-lg border border-ink-800 bg-ink-950/70">
                {syncStages.map((stage, idx) => {
                  const done = syncIndex >= idx && syncErrorStage !== idx
                  const failed = syncErrorStage === idx
                  const active = syncRunning && syncIndex + 1 === idx
                  return (
                    <li key={stage.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs">
                      <div className="flex items-center gap-2.5 min-w-0">
                        {failed ? (
                          <AlertTriangle className="h-4 w-4 shrink-0 text-danger-500" aria-hidden="true" />
                        ) : done ? (
                          <CheckCircle2 className="h-4 w-4 shrink-0 text-brand-400" aria-hidden="true" />
                        ) : active ? (
                          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-info-500" aria-hidden="true" />
                        ) : (
                          <span className="h-3.5 w-3.5 shrink-0 rounded-full border border-ink-700" aria-hidden="true" />
                        )}
                        <div className="min-w-0">
                          <p className={cn('font-medium', done ? 'text-white' : failed ? 'text-danger-100' : active ? 'text-brand-200' : 'text-ink-400')}>
                            {stage.label}
                          </p>
                          <p className="truncate text-[11px] text-ink-400">{stage.detail}</p>
                        </div>
                      </div>
                      <span className="shrink-0 text-[11px] font-medium">
                        {failed ? (
                          <span className="text-danger-400">Failed</span>
                        ) : done ? (
                          <span className="text-brand-400">Done</span>
                        ) : active ? (
                          <span className="text-info-400">Syncing…</span>
                        ) : (
                          <span className="text-ink-500">Waiting</span>
                        )}
                      </span>
                    </li>
                  )
                })}
              </ul>

              {syncErrorStage !== null && (
                <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-danger-500/40 bg-danger-500/15 p-3.5 text-xs text-danger-100">
                  <div>
                    <p className="font-semibold text-white">
                      Synchronisation interrupted at stage {syncErrorStage + 1}: {syncStages[syncErrorStage]?.label}
                    </p>
                    <p className="mt-0.5 opacity-90">
                      {!conn.online
                        ? 'Internet connection dropped before initial database setup completed.'
                        : 'Perus Cloud returned a temporary error (simulated 503). Your partial download was verified safely.'}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    {!conn.online && (
                      <Button size="xs" variant="outline" className="border-ink-600 bg-ink-800 text-white" onClick={() => setOnline(true)}>
                        Reconnect
                      </Button>
                    )}
                    {conn.forceSyncFailure && (
                      <Button
                        size="xs"
                        variant="outline"
                        className="border-ink-600 bg-ink-800 text-white"
                        onClick={() => {
                          setForceSyncFailure(false)
                          setSyncErrorStage(null)
                          setSyncRunning(true)
                        }}
                      >
                        Clear error &amp; retry
                      </Button>
                    )}
                    <Button
                      size="xs"
                      variant="primary"
                      onClick={() => {
                        setSyncErrorStage(null)
                        setSyncRunning(true)
                      }}
                    >
                      <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                      Retry
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* STEP 9: Setup Complete */}
          {step === 9 && (
            <div className="space-y-6 py-2 text-center">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-brand-500/20 text-brand-400">
                <CheckCircle2 className="h-8 w-8" aria-hidden="true" />
              </div>

              <div>
                <h1 ref={headingRef} tabIndex={-1} className="text-2xl font-semibold text-white focus:outline-none">
                  Device ready for offline operations
                </h1>
                <p className="mt-1.5 text-sm text-ink-300">
                  <strong>{createdDevice?.name ?? deviceName}</strong> is now authorised and synchronised for{' '}
                  <strong>{selectedShop?.name}</strong>. Authorised staff can log in and sell even without internet.
                </p>
              </div>

              <div className="mx-auto max-w-md rounded-xl border border-ink-700 bg-ink-950/70 p-4 text-left text-xs space-y-2">
                <div className="flex justify-between">
                  <span className="text-ink-400">Business</span>
                  <span className="font-semibold text-white">{selectedBiz.business.name}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-ink-400">Location</span>
                  <span className="font-semibold text-white">{selectedLocation?.name}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-ink-400">Shop</span>
                  <span className="font-semibold text-brand-300">{selectedShop?.name}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-ink-400">POS Device</span>
                  <span className="font-semibold text-white">{createdDevice?.name ?? deviceName}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-ink-400">Hardware ID</span>
                  <span className="font-mono text-ink-200">{createdDevice?.hardwareId ?? generatedHwId}</span>
                </div>
                <div className="flex justify-between border-t border-ink-800 pt-2">
                  <span className="text-ink-400">Local database</span>
                  <span className="text-brand-300">
                    {shopEmpCount} staff · {selectedBiz.products.filter((p) => p.active).length} items synced
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                <Button
                  variant="primary"
                  size="lg"
                  onClick={() => {
                    toast('Setup complete', `${createdDevice?.name ?? deviceName} is ready for operator sign-in.`)
                    if (onFinished) onFinished()
                    else router.push(INDUSTRIES[selectedIndustry].posHome)
                  }}
                >
                  <KeyRound className="h-4 w-4" aria-hidden="true" />
                  Continue to operator sign-in
                </Button>
                <Button variant="outline" size="lg" className="border-ink-700 bg-ink-800 text-white hover:bg-ink-700" onClick={() => router.push('/cloud/devices')}>
                  <Cloud className="h-4 w-4" aria-hidden="true" />
                  View device in Perus Cloud
                </Button>
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  )
}
