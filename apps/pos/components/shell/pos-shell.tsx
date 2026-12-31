'use client'

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowLeftRight, ChefHat, ChevronRight, LayoutGrid, Lock, MapPin, Monitor, Network, PauseCircle, Receipt, RefreshCw, Settings, ShoppingCart, Store,
  Utensils, Wallet, Wifi, WifiOff,
} from 'lucide-react'
import {
  attempt,
  connect,
  pos as till_,
  useApp,
  useBiz,
  useCashier,
  useConnectivity,
  useIndustry,
  usePendingCount,
  usePendingStockCount,
  usePos,
  useTill,
} from '@/lib/store'
import { getDeviceContext, resolveNetworkStatus } from '@/lib/hierarchy'
import { ROLE_LABELS } from '@/lib/roles'
import { money, relative, zig } from '@/lib/format'
import { cn, initials } from '@/lib/utils'
import { PerusLogo } from '@/components/ui/brand'
import { Button } from '@/components/ui/button'
import { Input, Field } from '@/components/ui/input'
import { Modal } from '@/components/ui/dialog'
import { toast } from '@/components/ui/feedback'
import { PairingScreen } from '@/components/pos/setup/pairing'
import { Prompts } from '@/components/pos/shared/prompts'
import { LoginScreen } from './login'
import { ConnectivityPill, OfflineStatusBanner } from './connectivity'

export function PosShell({ children }: { children: ReactNode }) {
  const pathname = usePathname()
  const router = useRouter()
  const phase = useApp((s) => s.phase)
  const biz = useBiz()
  const ind = useIndustry()
  const industryKey = useApp((s) => s.industry)
  const pos = usePos()
  const conn = useConnectivity()
  const cashier = useCashier()
  const till = useTill()
  const pendingTx = usePendingCount()
  const pendingMv = usePendingStockCount()

  useEffect(connect, [])
  useIdleLock(!!cashier && cashier.role !== 'kitchen')
  // Whoever signs in next must not find the previous person's cart.
  const last = useRef<string>(undefined)
  if (cashier) last.current = cashier.id

  const ctx = getDeviceContext(biz, pos.deviceId)
  const net = resolveNetworkStatus({
    conn,
    location: ctx.location,
    setupComplete: pos.setupComplete,
    pendingTx,
    pendingMovements: pendingMv,
  })

  const [openTillModal, setOpenTillModal] = useState(false)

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
          { href: '/pos/sync', label: 'Sync', icon: RefreshCw, count: pendingTx || undefined },
          { href: '/pos/settings', label: 'Settings', icon: Settings },
        ]
      : industryKey === 'boutique'
        ? [
            { href: '/pos/sale', label: 'Checkout', icon: ShoppingCart },
            { href: '/pos/exchanges', label: 'Exchanges & Returns', icon: ArrowLeftRight },
            { href: '/pos/held', label: 'Held', icon: PauseCircle, count: biz.heldSales.length || undefined },
            { href: '/pos/transactions', label: 'Transactions', icon: Receipt },
            { href: '/pos/cash', label: 'Cash-Up', icon: Wallet },
            { href: '/pos/sync', label: 'Sync', icon: RefreshCw, count: pendingTx || undefined },
          { href: '/pos/settings', label: 'Settings', icon: Settings },
          ]
        : [
            { href: '/pos/sale', label: 'Checkout', icon: ShoppingCart },
            { href: '/pos/held', label: 'Held Sales', icon: PauseCircle, count: biz.heldSales.length || undefined },
            { href: '/pos/transactions', label: 'Transactions', icon: Receipt },
            { href: '/pos/cash', label: 'Cash-Up', icon: Wallet },
            { href: '/pos/sync', label: 'Sync', icon: RefreshCw, count: pendingTx || undefined },
          { href: '/pos/settings', label: 'Settings', icon: Settings },
          ]

  if (phase === 'loading' || phase === 'unreachable') {
    return (
      <div className="flex h-dvh flex-col items-center justify-center gap-4 bg-ink-900 text-white">
        <PerusLogo tone="dark" subtitle="Desktop POS" />
        {phase === 'unreachable' && (
          <p role="alert" className="max-w-sm text-center text-sm text-ink-300">
            The Perus POS service on this computer is not answering. It is tried again every second. If this stays, restart Perus POS from the Start menu; recorded sales are safe.
          </p>
        )}
      </div>
    )
  }
  if (phase === 'unpaired') return <PairingScreen />
  if (!last.current) return <LoginScreen />

  return (
    <>
    {!cashier && <LoginScreen />}
    <Prompts />
    <div key={last.current} hidden={!cashier} className={cn('h-dvh flex-col overflow-hidden bg-canvas', cashier && 'flex')}>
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
                    'flex h-8 items-center gap-1.5 rounded-md px-2.5 text-sm font-medium whitespace-nowrap transition-colors',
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
              <span className="tabular">Till open · {money(till.expected.USD)}{till.expected.ZiG ? ` · ${zig(till.expected.ZiG)}` : ''}</span>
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
            onClick={() => void till_.signOut()}
            title={cashier && `${cashier.name} (${ROLE_LABELS[cashier.role]}). Click to lock the till or change over.`}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-ink-700 bg-ink-800 px-2 text-xs font-medium text-ink-100 hover:bg-ink-700"
          >
            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-brand-500 text-[10px] font-semibold text-white">
              {initials(cashier?.name ?? '')}
            </span>
            <span className="hidden max-w-[110px] truncate sm:inline">{cashier?.name}</span>
            <Lock className="h-3 w-3 text-ink-400" aria-hidden="true" />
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
      <OfflineStatusBanner />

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
                <strong>{biz.business.name}</strong> is set up as {ind.label}, which does not use this screen.
              </p>
              <div className="mt-4 flex flex-wrap justify-center gap-2">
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

      <OpenTillModal open={openTillModal} onClose={() => setOpenTillModal(false)} description={`${cashier?.name} · ${ctx.shop?.name ?? ''} · ${ctx.device?.name ?? ''}`} />
    </div>
    </>
  )
}

function OpenTillModal({ open, onClose, description }: { open: boolean; onClose: () => void; description: string }) {
  const [usd, setUsd] = useState('')
  const [zigFloat, setZigFloat] = useState('')
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (await attempt(() => till_.openTill({ USD: Number(usd) || 0, ZiG: Number(zigFloat) || 0 }), 'Till not opened')) {
      toast('Till opened')
      onClose()
    }
  }
  return (
    <Modal open={open} onClose={onClose} title="Open the till" description={description} size="sm">
      <form onSubmit={submit} className="space-y-4">
        <Field label="Cash in the drawer now (USD)" htmlFor="open-usd">
          <Input id="open-usd" type="number" step="0.01" min="0" autoFocus placeholder="0.00" value={usd} onChange={(e) => setUsd(e.target.value)} className="text-base font-semibold tabular" />
        </Field>
        <Field label="Cash in the drawer now (ZiG)" htmlFor="open-zig">
          <Input id="open-zig" type="number" step="0.01" min="0" placeholder="0.00" value={zigFloat} onChange={(e) => setZigFloat(e.target.value)} className="tabular" />
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary">
            Open till
          </Button>
        </div>
      </form>
    </Modal>
  )
}

const IDLE_MINUTES = 10
/** Lock a till nobody is using. The cart stays for the person who left it. */
function useIdleLock(on: boolean) {
  useEffect(() => {
    if (!on) return
    let timer: ReturnType<typeof setTimeout>
    const reset = () => {
      clearTimeout(timer)
      timer = setTimeout(() => void till_.signOut(), IDLE_MINUTES * 60_000)
    }
    reset()
    const events = ['pointerdown', 'keydown'] as const
    for (const e of events) window.addEventListener(e, reset)
    return () => {
      clearTimeout(timer)
      for (const e of events) window.removeEventListener(e, reset)
    }
  }, [on])
}
