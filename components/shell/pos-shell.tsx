'use client'

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useMemo, useState, type ReactNode } from 'react'
import {
  AlertTriangle,
  ArrowLeftRight,
  ChefHat,
  ChevronRight,
  Clock,
  Cloud,
  CloudOff,
  Delete,
  Eye,
  EyeOff,
  KeyRound,
  LayoutGrid,
  Lock,
  MapPin,
  Monitor,
  Network,
  PauseCircle,
  Receipt,
  RefreshCw,
  ShieldAlert,
  ShoppingCart,
  Store,
  Utensils,
  Wallet,
  Wifi,
  WifiOff,
  Wrench,
} from 'lucide-react'
import {
  expectedCash,
  useApp,
  useBiz,
  useCashier,
  useConnectivity,
  useHydrated,
  useIndustry,
  usePendingCount,
  usePendingStockCount,
  usePos,
  useTill,
} from '@/lib/store'
import {
  canEmployeeUseDevice,
  getDeviceContext,
  isEmployeeProvisionedOnDevice,
  resolveNetworkStatus,
} from '@/lib/hierarchy'
import { ROLE_LABELS } from '@/lib/mock/common'
import { money, relative } from '@/lib/format'
import { cn, initials } from '@/lib/utils'
import { PerusLogo } from '@/components/ui/brand'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input, Field } from '@/components/ui/input'
import { Modal } from '@/components/ui/dialog'
import { toast } from '@/components/ui/feedback'
import { DeviceSetupWizard } from '@/components/pos/setup/device-setup-wizard'
import { ConnectivityPill, OfflineStatusBanner } from './connectivity'

export function PosShell({ children }: { children: ReactNode }) {
  const pathname = usePathname()
  const router = useRouter()
  const hydrated = useHydrated()
  const biz = useBiz()
  const ind = useIndustry()
  const industryKey = useApp((s) => s.industry)
  const pos = usePos()
  const conn = useConnectivity()
  const cashier = useCashier()
  const till = useTill()
  const pendingTx = usePendingCount()
  const pendingMv = usePendingStockCount()

  const posLogout = useApp((s) => s.posLogout)
  const openTill = useApp((s) => s.openTill)
  const authoriseThisDevice = useApp((s) => s.authoriseThisDevice)

  const ctx = getDeviceContext(biz, pos.deviceId)
  const net = resolveNetworkStatus({
    conn,
    location: ctx.location,
    setupComplete: pos.setupComplete,
    pendingTx,
    pendingMovements: pendingMv,
  })

  const [openTillModal, setOpenTillModal] = useState(false)
  const [floatAmt, setFloatAmt] = useState('50')

  const totalPending = pendingTx + pendingMv

  const navItems =
    industryKey === 'restaurant'
      ? [
          { href: '/pos/orders', label: 'Order Line', icon: Utensils, count: biz.orders.filter((o) => o.status === 'open').length },
          { href: '/pos/tables', label: 'Tables', icon: LayoutGrid },
          {
            href: '/pos/kitchen',
            label: 'Kitchen',
            icon: ChefHat,
            count: biz.orders.flatMap((o) => o.tickets).filter((t) => t.status === 'new' || t.status === 'preparing').length,
          },
          { href: '/pos/transactions', label: 'Order History', icon: Receipt },
          { href: '/pos/cash', label: 'Cash-Up', icon: Wallet },
          { href: '/pos/sync', label: 'Sync', icon: RefreshCw, count: totalPending || undefined },
        ]
      : industryKey === 'boutique'
        ? [
            { href: '/pos/sale', label: 'Checkout', icon: ShoppingCart },
            { href: '/pos/exchanges', label: 'Exchanges & Returns', icon: ArrowLeftRight },
            { href: '/pos/held', label: 'Held', icon: PauseCircle, count: biz.heldSales.length || undefined },
            { href: '/pos/transactions', label: 'Transactions', icon: Receipt },
            { href: '/pos/cash', label: 'Cash-Up', icon: Wallet },
            { href: '/pos/sync', label: 'Sync', icon: RefreshCw, count: totalPending || undefined },
          ]
        : [
            { href: '/pos/sale', label: 'Checkout', icon: ShoppingCart },
            { href: '/pos/held', label: 'Held Sales', icon: PauseCircle, count: biz.heldSales.length || undefined },
            { href: '/pos/transactions', label: 'Transactions', icon: Receipt },
            { href: '/pos/cash', label: 'Cash-Up', icon: Wallet },
            { href: '/pos/sync', label: 'Sync', icon: RefreshCw, count: totalPending || undefined },
          ]

  if (!hydrated) {
    return (
      <div className="flex h-dvh items-center justify-center bg-ink-900 text-white">
        <PerusLogo tone="dark" subtitle="Desktop POS" />
      </div>
    )
  }

  /* Dedicated first-launch setup route */
  if (pathname === '/pos/setup') {
    return <>{children}</>
  }

  /* 0. Initial Device Setup Gate */
  if (!pos.setupComplete) {
    return <DeviceSetupWizard />
  }

  /* 1. Device Authorisation Gate */
  if (!conn.deviceAuthorised) {
    return (
      <DeviceAuthorisationScreen
        deviceName={ctx.device?.name ?? 'Unpaired terminal'}
        hardwareId={ctx.device?.hardwareId ?? 'PRS-NEW-0001'}
        locationName={ctx.location?.name}
        shopName={ctx.shop?.name}
        onAuthorise={authoriseThisDevice}
      />
    )
  }

  /* 2. Offline-Ready Employee Login Gate */
  if (!cashier) {
    return <CashierLoginScreen />
  }

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-canvas">
      {/* Primary POS navigation bar */}
      <header className="flex h-12 shrink-0 items-center justify-between gap-2 bg-ink-900 px-3 text-white">
        <div className="flex min-w-0 items-center gap-3">
          <Link href={ind.posHome} className="shrink-0">
            <PerusLogo tone="dark" compact />
          </Link>

          <nav aria-label="POS workspace" className="flex items-center gap-0.5 overflow-x-auto no-scrollbar">
            {navItems.map((item) => {
              const active = pathname === item.href
              const Icon = item.icon
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'flex h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium whitespace-nowrap transition-colors',
                    active ? 'bg-brand-500 text-white' : 'text-ink-300 hover:bg-ink-800 hover:text-white',
                  )}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{item.label}</span>
                  {item.count !== undefined && item.count > 0 && (
                    <span
                      className={cn(
                        'rounded-full px-1.5 text-[10px] font-semibold tabular',
                        active ? 'bg-white/20 text-white' : 'bg-ink-700 text-ink-100',
                      )}
                    >
                      {item.count}
                    </span>
                  )}
                </Link>
              )
            })}
          </nav>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {/* Till status pill */}
          {till ? (
            <Link
              href="/pos/cash"
              className="hidden h-8 items-center gap-1.5 rounded-md border border-brand-500/30 bg-brand-500/15 px-2.5 text-xs font-medium text-brand-200 hover:bg-brand-500/25 md:inline-flex"
            >
              <Wallet className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="tabular">Till open · {money(expectedCash(till))}</span>
            </Link>
          ) : (
            <Button
              size="xs"
              variant="outline"
              className="hidden border-warning-500/50 bg-warning-500/15 text-warning-100 hover:bg-warning-500/25 md:inline-flex"
              onClick={() => setOpenTillModal(true)}
            >
              <Wallet className="h-3.5 w-3.5" aria-hidden="true" />
              Open till
            </Button>
          )}

          <ConnectivityPill href="/pos/sync" tone="dark" />

          {/* Current employee & lock */}
          <button
            type="button"
            onClick={posLogout}
            title={`Signed in as ${cashier.name} (${ROLE_LABELS[cashier.role]}) — click to switch employee or lock`}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-ink-700 bg-ink-800 px-2 text-xs font-medium text-ink-100 hover:bg-ink-700"
          >
            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-brand-500 text-[10px] font-semibold text-white">
              {initials(cashier.name)}
            </span>
            <span className="hidden max-w-[110px] truncate sm:inline">{cashier.name}</span>
            <Lock className="h-3 w-3 text-ink-400" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => router.push('/cloud')}
            title="Open Perus Cloud management dashboard"
            className="hidden h-8 items-center gap-1 rounded-md border border-ink-700 px-2.5 text-xs font-medium text-ink-300 hover:bg-ink-800 hover:text-white lg:inline-flex"
          >
            <Cloud className="h-3.5 w-3.5" aria-hidden="true" />
            Cloud
          </button>
        </div>
      </header>

      {/* Persistent Terminal Identity & Network Context Strip: Business › Location › Shop › Device | Internet · Local LAN · Sync */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-ink-800 bg-ink-950 px-3 py-1.5 text-[11px] text-ink-300">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <span className="font-semibold text-white">{biz.business.name}</span>
          <ChevronRight className="h-3 w-3 text-ink-500 shrink-0" aria-hidden="true" />
          <span className="inline-flex items-center gap-1 text-ink-200">
            <MapPin className="h-3 w-3 text-brand-400 shrink-0" aria-hidden="true" />
            {ctx.location?.name ?? 'Location'}
          </span>
          <ChevronRight className="h-3 w-3 text-ink-500 shrink-0" aria-hidden="true" />
          <span className="inline-flex items-center gap-1 font-medium text-brand-300">
            <Store className="h-3 w-3 shrink-0" aria-hidden="true" />
            {ctx.shop?.name ?? 'Shop'}
          </span>
          <ChevronRight className="h-3 w-3 text-ink-500 shrink-0" aria-hidden="true" />
          <span className="inline-flex items-center gap-1 text-ink-200">
            <Monitor className="h-3 w-3 text-ink-400 shrink-0" aria-hidden="true" />
            {ctx.device?.name ?? pos.deviceId}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1">
            {conn.online ? (
              <Wifi className="h-3 w-3 text-brand-400" aria-hidden="true" />
            ) : (
              <WifiOff className="h-3 w-3 text-warning-500" aria-hidden="true" />
            )}
            <span className={conn.online ? 'text-ink-200' : 'text-warning-100'}>{net.internetLabel}</span>
          </span>
          <span className="text-ink-700" aria-hidden="true">·</span>
          <span className="inline-flex items-center gap-1">
            <Network className={cn('h-3 w-3', net.lanActive ? 'text-brand-400' : ctx.location?.gateway ? 'text-warning-500' : 'text-ink-500')} aria-hidden="true" />
            <span className={net.lanActive ? 'text-brand-300' : ctx.location?.gateway ? 'text-warning-100' : 'text-ink-400'}>
              {net.lanLabel}
              {net.lanActive && ctx.location?.gateway ? ` (${ctx.location.gateway.ip})` : ''}
            </span>
          </span>
          <span className="hidden text-ink-700 md:inline" aria-hidden="true">·</span>
          <Link href="/pos/sync" className="hidden items-center gap-1 text-ink-300 hover:text-white md:inline-flex">
            <RefreshCw className={cn('h-3 w-3', conn.syncStatus === 'syncing' && 'animate-spin text-info-500')} aria-hidden="true" />
            <span>
              Sync: {totalPending > 0 ? `${totalPending} pending` : relative(pos.configSyncedAt ?? conn.lastSyncAt)}
            </span>
          </Link>
        </div>
      </div>

      {/* Offline / LAN-only / sync failure alert strip */}
      <OfflineStatusBanner context="pos" />

      {/* Main POS workspace */}
      <main className="min-h-0 flex-1 overflow-hidden">
        {(['/pos/orders', '/pos/tables', '/pos/kitchen'].includes(pathname) && industryKey !== 'restaurant') ||
        (pathname === '/pos/exchanges' && industryKey !== 'boutique') ? (
          <div className="flex h-full flex-col items-center justify-center p-6 text-center">
            <div className="max-w-md rounded-xl border border-line bg-surface p-6 shadow-xs">
              <h1 className="text-base font-semibold text-ink-900">
                {pathname === '/pos/exchanges' ? 'Boutique-only workflow' : 'Restaurant-only workflow'}
              </h1>
              <p className="mt-1.5 text-xs text-ink-500">
                You are currently viewing <strong>{biz.business.name}</strong> ({ind.label}). Switch to the{' '}
                {pathname === '/pos/exchanges' ? 'Boutique (Ndoro Threads)' : 'Restaurant (Msasa Grill & Café)'} demo to open this screen, or return to your active checkout.
              </p>
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => useApp.getState().setIndustry(pathname === '/pos/exchanges' ? 'boutique' : 'restaurant')}
                >
                  Switch to {pathname === '/pos/exchanges' ? 'Ndoro Threads' : 'Msasa Grill & Café'}
                </Button>
                <Button size="sm" variant="outline" onClick={() => router.push(ind.posHome)}>
                  Go to {ind.terms.checkout}
                </Button>
              </div>
            </div>
          </div>
        ) : (
          children
        )}
      </main>

      {/* Open Till Modal */}
      <Modal
        open={openTillModal}
        onClose={() => setOpenTillModal(false)}
        title="Open till session"
        description={`${cashier.name} · ${ctx.shop?.name ?? ''} · ${ctx.device?.name ?? 'POS Terminal'}`}
        size="sm"
        footer={
          <>
            <Button variant="outline" onClick={() => setOpenTillModal(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                const v = Math.max(0, Number(floatAmt) || 0)
                openTill(v, ctx.device?.name ?? 'POS 01')
                setOpenTillModal(false)
                toast('Till session opened', `Opening float: ${money(v)}`)
              }}
            >
              Open till
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label="Opening cash float (USD)" htmlFor="open-till-float">
            <Input
              id="open-till-float"
              type="number"
              step="0.01"
              min="0"
              value={floatAmt}
              onChange={(e) => setFloatAmt(e.target.value)}
              className="text-base font-semibold tabular"
            />
          </Field>
          <div className="flex flex-wrap gap-1.5">
            {[0, 20, 50, 100, 200].map((v) => (
              <Button key={v} size="xs" variant="secondary" onClick={() => setFloatAmt(String(v))}>
                {money(v)}
              </Button>
            ))}
          </div>
        </div>
      </Modal>

      {/* Session Expired Overlay (preserves cart & page state underneath!) */}
      {conn.sessionExpired && <SessionExpiredModal cashierName={cashier.name} expectedPin={cashier.pin} />}
    </div>
  )
}

/* ---------------- Offline-Capable Employee Login Screen ---------------- */

function CashierLoginScreen() {
  const router = useRouter()
  const biz = useBiz()
  const pos = usePos()
  const conn = useConnectivity()
  const pendingTx = usePendingCount()
  const pendingMv = usePendingStockCount()
  const posLogin = useApp((s) => s.posLogin)
  const openTill = useApp((s) => s.openTill)
  const syncNow = useApp((s) => s.syncNow)
  const startDeviceSetup = useApp((s) => s.startDeviceSetup)

  const ctx = getDeviceContext(biz, pos.deviceId)
  const lastSyncRef = pos.configSyncedAt ?? ctx.device?.lastSyncAt
  const net = resolveNetworkStatus({
    conn,
    location: ctx.location,
    setupComplete: pos.setupComplete,
    pendingTx,
    pendingMovements: pendingMv,
  })

  // Employees authorised for THIS specific shop/device
  const { provisionedStaff, awaitingSyncStaff } = useMemo(() => {
    const eligible = biz.employees.filter((e) => e.status === 'active' && canEmployeeUseDevice(biz, e, pos.deviceId))
    const provisioned = eligible.filter((e) => isEmployeeProvisionedOnDevice(e, lastSyncRef))
    const awaiting = eligible.filter((e) => !isEmployeeProvisionedOnDevice(e, lastSyncRef))
    return { provisionedStaff: provisioned, awaitingSyncStaff: awaiting }
  }, [biz, pos.deviceId, lastSyncRef])

  const [selectedId, setSelectedId] = useState(
    provisionedStaff.find((e) => e.role === 'cashier' || e.role === 'waiter')?.id ?? provisionedStaff[0]?.id ?? '',
  )
  const [identifier, setIdentifier] = useState('')
  const [pin, setPin] = useState('')
  const [error, setError] = useState('')
  const [showDemoHints, setShowDemoHints] = useState(false)

  const selected = provisionedStaff.find((e) => e.id === selectedId) ?? provisionedStaff[0]

  const authenticate = (code: string) => {
    // If user typed an identifier, look up across ALL employees so we can show accurate scope/sync errors!
    if (identifier.trim()) {
      const q = identifier.trim().toLowerCase()
      const match = biz.employees.find(
        (e) => e.email.toLowerCase() === q || e.name.toLowerCase() === q || e.id.toLowerCase() === q,
      )
      if (!match) {
        setError(`No local employee account matches "${identifier.trim()}".`)
        setPin('')
        return
      }
      if (match.status === 'suspended') {
        setError(`${match.name}'s account is suspended and cannot sign in.`)
        setPin('')
        return
      }
      if (match.status === 'invited') {
        setError(`${match.name}'s account is still pending activation in Perus Cloud.`)
        setPin('')
        return
      }
      if (!canEmployeeUseDevice(biz, match, pos.deviceId)) {
        setError(`${match.name} is not authorised for ${ctx.shop?.name ?? 'this shop'} / ${ctx.device?.name ?? 'this device'}.`)
        setPin('')
        return
      }
      if (!isEmployeeProvisionedOnDevice(match, lastSyncRef)) {
        setError(
          `${match.name}'s account or permissions were updated in Perus Cloud after this device's last sync (${relative(lastSyncRef)}). Connect to the internet and synchronise before offline sign-in.`,
        )
        setPin('')
        return
      }
      if (code !== match.pin) {
        setError(`Incorrect local PIN for ${match.name}.`)
        setPin('')
        return
      }
      completeLogin(match.id, match.role)
      return
    }

    if (!selected) return
    if (code === selected.pin) {
      completeLogin(selected.id, selected.role)
    } else {
      setError(`Incorrect PIN for ${selected.name}. Toggle "Demo PIN hints" below if reviewing.`)
      setPin('')
    }
  }

  const completeLogin = (employeeId: string, role: string) => {
    posLogin(employeeId)
    const hasOpen = biz.tillSessions.some((t) => t.status === 'open' && t.deviceId === pos.deviceId && t.cashierId === employeeId)
    if (!hasOpen && role !== 'kitchen') {
      openTill(50, ctx.device?.name ?? 'POS 01')
    }
    setPin('')
    setError('')
  }

  const press = (d: string) => {
    if (pin.length >= 4) return
    const next = pin + d
    setPin(next)
    setError('')
    if (next.length === 4) setTimeout(() => authenticate(next), 120)
  }

  return (
    <div className="flex min-h-dvh flex-col bg-ink-950 text-white">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-ink-800 bg-ink-900/90 px-5 py-3.5">
        <div className="flex items-center gap-3">
          <PerusLogo tone="dark" subtitle="Desktop POS" />
          <div className="hidden h-5 w-px bg-ink-800 sm:block" aria-hidden="true" />
          <div className="hidden text-xs sm:block">
            <span className="font-semibold text-white">{biz.business.name}</span>
            <span className="mx-1.5 text-ink-500">›</span>
            <span className="text-ink-300">{ctx.location?.name}</span>
            <span className="mx-1.5 text-ink-500">›</span>
            <span className="font-medium text-brand-300">{ctx.shop?.name}</span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={conn.online ? 'success' : 'warning'} dot>
            {conn.online ? 'Connected to cloud' : 'Offline · Local credentials active'}
          </Badge>
          {ctx.location?.gateway && (
            <Badge tone={net.lanActive ? 'brand' : 'warning'} dot>
              {net.lanActive ? `LAN ${ctx.location.gateway.ip}` : 'Gateway unavailable'}
            </Badge>
          )}
          <Button
            size="xs"
            variant="outline"
            className="border-ink-700 bg-ink-900 text-ink-200 hover:bg-ink-800"
            onClick={() => {
              startDeviceSetup()
              router.push('/pos/setup')
            }}
          >
            <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
            Re-run setup
          </Button>
          <Button size="xs" variant="outline" className="border-ink-700 bg-ink-900 text-ink-200 hover:bg-ink-800" onClick={() => router.push('/cloud')}>
            <Cloud className="h-3.5 w-3.5" aria-hidden="true" />
            Perus Cloud
          </Button>
        </div>
      </header>

      <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col items-center justify-center gap-6 px-5 py-8 lg:flex-row lg:items-stretch">
        {/* Left: Provisioned staff & unsynced-account notice */}
        <div className="flex w-full flex-1 flex-col justify-between rounded-xl border border-ink-800 bg-ink-900 p-5">
          <div>
            <div className="flex flex-wrap items-start justify-between gap-2 pb-4 border-b border-ink-800">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-brand-400">
                  {ctx.location?.name} · {ctx.shop?.name}
                </p>
                <h1 className="mt-0.5 text-lg font-semibold text-white">Operator sign-in</h1>
                <p className="mt-0.5 text-xs text-ink-400">
                  Device: <strong className="text-ink-200">{ctx.device?.name}</strong> ({ctx.device?.hardwareId}) · Credentials synced{' '}
                  {relative(lastSyncRef)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowDemoHints((v) => !v)}
                className="inline-flex items-center gap-1 rounded-md border border-ink-700 bg-ink-950 px-2 py-1 text-[11px] text-ink-300 hover:text-white"
              >
                {showDemoHints ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                {showDemoHints ? 'Hide demo PINs' : 'Demo PIN hints'}
              </button>
            </div>

            {/* Optional identifier lookup (supports testing error handling for unsynced / wrong-shop staff) */}
            <div className="mt-3.5">
              <label htmlFor="pos-emp-lookup" className="mb-1 block text-[11px] font-medium text-ink-400">
                Sign in by employee name / email (optional) or pick a provisioned operator below
              </label>
              <input
                id="pos-emp-lookup"
                type="text"
                autoCorrect="off"
                autoCapitalize="none"
                placeholder="e.g. tariro@kudufreshmart.co.zw (leave blank to use selected tile)"
                value={identifier}
                onChange={(e) => {
                  setIdentifier(e.target.value)
                  setError('')
                }}
                className="h-9 w-full rounded-md border border-ink-700 bg-ink-950 px-3 text-xs text-white placeholder:text-ink-500 focus:border-brand-500 focus:outline-none"
              />
            </div>

            {/* Provisioned staff grid */}
            <div className="mt-3.5 grid max-h-[270px] gap-2 overflow-y-auto pr-1 scrollbar-thin sm:grid-cols-2">
              {provisionedStaff.map((emp) => {
                const active = !identifier.trim() && emp.id === selected?.id
                return (
                  <button
                    key={emp.id}
                    type="button"
                    onClick={() => {
                      setSelectedId(emp.id)
                      setIdentifier('')
                      setPin('')
                      setError('')
                    }}
                    className={cn(
                      'flex items-center gap-3 rounded-lg border p-3 text-left transition-colors',
                      active
                        ? 'border-brand-500 bg-brand-500/15 text-white'
                        : 'border-ink-800 bg-ink-950/60 text-ink-300 hover:border-ink-700 hover:text-white',
                    )}
                  >
                    <span
                      className={cn(
                        'flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold',
                        active ? 'bg-brand-500 text-white' : 'bg-ink-800 text-ink-200',
                      )}
                    >
                      {initials(emp.name)}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{emp.name}</p>
                      <p className="text-[11px] text-ink-400">
                        {ROLE_LABELS[emp.role]}
                        {showDemoHints && (
                          <>
                            {' '}· PIN <span className="font-mono text-brand-300">{emp.pin}</span>
                          </>
                        )}
                      </p>
                    </div>
                  </button>
                )
              })}
            </div>
          </div>

          {/* Unsynced employee credentials notice */}
          {awaitingSyncStaff.length > 0 && (
            <div className="mt-4 rounded-lg border border-warning-500/30 bg-warning-500/10 p-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning-500" aria-hidden="true" />
                  <div>
                    <p className="font-semibold text-warning-100">
                      {awaitingSyncStaff.length} staff update{awaitingSyncStaff.length === 1 ? '' : 's'} awaiting device sync
                    </p>
                    <p className="mt-0.5 text-[11px] text-ink-300">
                      <strong>{awaitingSyncStaff.map((e) => e.name).join(', ')}</strong> cannot sign in offline until this computer synchronises updated credentials from Perus Cloud.
                    </p>
                  </div>
                </div>
                {conn.online ? (
                  <Button
                    size="xs"
                    variant="primary"
                    disabled={conn.syncStatus === 'syncing'}
                    onClick={syncNow}
                  >
                    <RefreshCw className={cn('h-3 w-3', conn.syncStatus === 'syncing' && 'animate-spin')} aria-hidden="true" />
                    {conn.syncStatus === 'syncing' ? 'Syncing…' : 'Sync credentials'}
                  </Button>
                ) : (
                  <Badge tone="warning">Connect to sync</Badge>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Right: Local PIN pad */}
        <div className="flex w-full max-w-xs flex-col justify-between rounded-xl border border-ink-800 bg-ink-900 p-5">
          <div>
            <p className="text-center text-xs text-ink-400">
              {identifier.trim() ? 'Local authentication for' : 'Signing in as'}
            </p>
            <p className="mt-0.5 truncate text-center text-base font-semibold">
              {identifier.trim() || selected?.name || '—'}
            </p>
            <p className="mt-0.5 text-center text-[11px] text-ink-400">
              {conn.online ? 'Local PIN verified on device' : 'Offline local PIN authentication'}
            </p>

            {/* PIN dots */}
            <div className="my-5 flex items-center justify-center gap-3" aria-label={`PIN entered: ${pin.length} of 4 digits`}>
              {[0, 1, 2, 3].map((i) => (
                <span
                  key={i}
                  className={cn(
                    'h-3.5 w-3.5 rounded-full border transition-colors',
                    pin.length > i ? 'border-brand-400 bg-brand-400' : 'border-ink-600 bg-transparent',
                  )}
                />
              ))}
            </div>

            {error && (
              <p role="alert" className="mb-3 rounded-md border border-danger-500/30 bg-danger-500/15 px-2.5 py-2 text-center text-xs text-danger-100">
                {error}
              </p>
            )}

            <div className="grid grid-cols-3 gap-2">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => press(d)}
                  className="h-12 rounded-lg border border-ink-700 bg-ink-800/80 text-lg font-semibold text-white transition-colors hover:bg-ink-700 active:bg-brand-500"
                >
                  {d}
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  setPin('')
                  setError('')
                }}
                className="h-12 rounded-lg border border-ink-800 bg-ink-950/60 text-xs font-medium text-ink-300 hover:bg-ink-800"
              >
                Clear
              </button>
              <button
                type="button"
                onClick={() => press('0')}
                className="h-12 rounded-lg border border-ink-700 bg-ink-800/80 text-lg font-semibold text-white hover:bg-ink-700"
              >
                0
              </button>
              <button
                type="button"
                aria-label="Backspace"
                onClick={() => setPin((p) => p.slice(0, -1))}
                className="flex h-12 items-center justify-center rounded-lg border border-ink-800 bg-ink-950/60 text-ink-300 hover:bg-ink-800"
              >
                <Delete className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          {selected && !identifier.trim() && (
            <Button variant="primary" size="md" className="mt-4 w-full" onClick={() => authenticate(selected.pin)}>
              Demo quick sign-in ({selected.name.split(' ')[0]})
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}

/* ---------------- Device Authorisation Flow ---------------- */

function DeviceAuthorisationScreen({
  deviceName,
  hardwareId,
  locationName,
  shopName,
  onAuthorise,
}: {
  deviceName: string
  hardwareId: string
  locationName?: string
  shopName?: string
  onAuthorise: (code: string) => boolean
}) {
  const router = useRouter()
  const biz = useBiz()
  const startDeviceSetup = useApp((s) => s.startDeviceSetup)
  const [code, setCode] = useState('')
  const [err, setErr] = useState('')

  const pendingCodes = biz.devices.filter((d) => d.status === 'pending' && d.pairingCode)

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (onAuthorise(code)) {
      toast('Device authorised', 'This computer is now authorised and connected to its assigned shop.')
    } else {
      setErr('Invalid pairing code. Use a pending code from Perus Cloud → Devices, or demo code 000000.')
    }
  }

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-ink-950 px-4 py-10 text-white">
      <div className="w-full max-w-md rounded-xl border border-ink-800 bg-ink-900 p-6 shadow-lg">
        <div className="flex items-center justify-between">
          <PerusLogo tone="dark" subtitle="Desktop POS" />
          <Badge tone="danger" dot>
            Device not authorised
          </Badge>
        </div>

        <div className="mt-6 flex items-start gap-3 rounded-lg border border-danger-500/30 bg-danger-500/10 p-3.5 text-xs text-danger-100">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-danger-500" aria-hidden="true" />
          <div>
            <p className="font-semibold text-white">Computer authorisation required</p>
            <p className="mt-0.5 opacity-90">
              This POS computer has been revoked or is awaiting pairing. Enter a 6-digit pairing code from Perus Cloud → Devices, or run full device setup.
            </p>
          </div>
        </div>

        <div className="mt-4 rounded-lg border border-ink-800 bg-ink-950/60 p-3 text-xs space-y-1">
          <div className="flex justify-between">
            <span className="text-ink-400">Business</span>
            <span className="font-medium text-white">{biz.business.name}</span>
          </div>
          {locationName && (
            <div className="flex justify-between">
              <span className="text-ink-400">Location</span>
              <span className="font-medium text-white">{locationName}</span>
            </div>
          )}
          {shopName && (
            <div className="flex justify-between">
              <span className="text-ink-400">Shop</span>
              <span className="font-medium text-brand-300">{shopName}</span>
            </div>
          )}
          <div className="flex justify-between">
            <span className="text-ink-400">Terminal</span>
            <span className="font-medium text-white">{deviceName}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-ink-400">Hardware ID</span>
            <span className="font-mono text-brand-300">{hardwareId}</span>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div>
            <label htmlFor="pairing-code" className="block text-xs font-medium text-ink-300">
              6-digit pairing code
            </label>
            <input
              id="pairing-code"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              placeholder="e.g. 000 000"
              value={code}
              onChange={(e) => {
                setCode(e.target.value)
                setErr('')
              }}
              className="mt-1.5 h-11 w-full rounded-lg border border-ink-700 bg-ink-950 px-3 text-center font-mono text-lg tracking-[0.25em] text-white placeholder:text-ink-500 focus:border-brand-500 focus:outline-none"
            />
            {err && (
              <p role="alert" className="mt-1.5 text-xs text-danger-500">
                {err}
              </p>
            )}
            <p className="mt-1.5 text-[11px] text-ink-400">
              Demo shortcut: enter{' '}
              <button type="button" onClick={() => setCode('000000')} className="font-mono text-brand-300 underline">
                000000
              </button>
              {pendingCodes.length > 0 && (
                <>
                  {' '}or pending code{' '}
                  <button type="button" onClick={() => setCode(pendingCodes[0]!.pairingCode!)} className="font-mono text-brand-300 underline">
                    {pendingCodes[0]!.pairingCode}
                  </button>
                </>
              )}
              .
            </p>
          </div>
          <Button type="submit" variant="primary" size="lg" className="w-full">
            <KeyRound className="h-4 w-4" aria-hidden="true" />
            Authorise this POS computer
          </Button>
        </form>

        <div className="mt-4 flex flex-wrap justify-between gap-2 border-t border-ink-800 pt-4 text-xs text-ink-400">
          <button
            type="button"
            onClick={() => {
              startDeviceSetup()
              router.push('/pos/setup')
            }}
            className="text-brand-300 hover:underline"
          >
            Run full setup wizard
          </button>
          <button type="button" onClick={() => router.push('/cloud/devices')} className="hover:text-white">
            Perus Cloud → Devices
          </button>
        </div>
      </div>
    </div>
  )
}

/* ---------------- Session Expired Modal ---------------- */

function SessionExpiredModal({ cashierName, expectedPin }: { cashierName: string; expectedPin: string }) {
  const setSessionExpired = useApp((s) => s.setSessionExpired)
  const posLogout = useApp((s) => s.posLogout)
  const [pin, setPin] = useState('')
  const [err, setErr] = useState('')

  const unlock = (e: React.FormEvent) => {
    e.preventDefault()
    if (pin === expectedPin) {
      setSessionExpired(false)
      toast('Session resumed', `Welcome back, ${cashierName}.`)
    } else {
      setErr(`Incorrect PIN. Demo PIN is ${expectedPin}.`)
    }
  }

  return (
    <Modal open dismissible={false} onClose={() => {}} title="Session expired" description="Re-enter your PIN to resume. Your active cart and pending sales are safe." size="sm">
      <form onSubmit={unlock} className="space-y-4">
        <div className="flex items-center gap-2.5 rounded-lg border border-warning-100 bg-warning-50 p-3 text-xs text-warning-700">
          <Clock className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            Operator: <strong>{cashierName}</strong> (Demo PIN: <span className="font-mono">{expectedPin}</span>)
          </span>
        </div>
        <Field label="4-digit PIN" htmlFor="reauth-pin" error={err}>
          <Input
            id="reauth-pin"
            type="password"
            inputMode="numeric"
            maxLength={4}
            autoFocus
            value={pin}
            onChange={(e) => {
              setPin(e.target.value.replace(/\D/g, ''))
              setErr('')
            }}
            placeholder="••••"
            className="text-center font-mono text-lg tracking-[0.4em]"
          />
        </Field>
        <div className="flex items-center justify-between gap-2 pt-1">
          <Button variant="ghost" onClick={posLogout}>
            Switch operator
          </Button>
          <Button type="submit" variant="primary">
            Resume shift
          </Button>
        </div>
      </form>
    </Modal>
  )
}
