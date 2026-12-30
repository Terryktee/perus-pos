'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  AlertTriangle,
  Clock,
  Cloud,
  CloudOff,
  HardDrive,
  Monitor,
  Network,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Wifi,
  WifiOff,
  Wrench,
} from 'lucide-react'
import {
  useApp,
  useBiz,
  useConnectivity,
  usePendingCount,
  usePendingStockCount,
  usePos,
} from '@/lib/store'
import { getDeviceContext, resolveNetworkStatus } from '@/lib/hierarchy'
import { INDUSTRIES } from '@/lib/industry'
import { relative } from '@/lib/format'
import type { Industry } from '@/lib/types'
import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Drawer } from '@/components/ui/dialog'
import { Switch } from '@/components/ui/input'
import { toast } from '@/components/ui/feedback'

/**
 * Compact persistent connectivity, local network & sync indicator used in Cloud and Desktop POS headers.
 */
export function ConnectivityPill({
  href,
  tone = 'light',
  showLanBadge = false,
  className,
}: {
  href: string
  tone?: 'light' | 'dark'
  showLanBadge?: boolean
  className?: string
}) {
  const biz = useBiz()
  const pos = usePos()
  const conn = useConnectivity()
  const pendingTx = usePendingCount()
  const pendingMv = usePendingStockCount()
  const ctx = getDeviceContext(biz, pos.deviceId)
  const net = resolveNetworkStatus({
    conn,
    location: ctx.location,
    setupComplete: pos.setupComplete,
    pendingTx,
    pendingMovements: pendingMv,
  })

  let ring =
    tone === 'dark'
      ? 'border-ink-700 bg-ink-800 text-ink-100'
      : 'border-line bg-surface text-ink-800'
  let dot = 'bg-brand-500'
  let Icon = Wifi
  let spin = false

  if (net.mode === 'revoked') {
    ring = 'border-danger-500/40 bg-danger-50 text-danger-700'
    dot = 'bg-danger-500'
    Icon = ShieldAlert
  } else if (conn.sessionExpired) {
    ring = 'border-warning-500/40 bg-warning-50 text-warning-700'
    dot = 'bg-warning-500'
    Icon = Clock
  } else if (net.mode === 'syncing') {
    ring = 'border-info-500/30 bg-info-50 text-info-700'
    dot = 'bg-info-500'
    Icon = RefreshCw
    spin = true
  } else if (net.mode === 'sync_failed') {
    ring = 'border-danger-500/40 bg-danger-50 text-danger-700'
    dot = 'bg-danger-500'
    Icon = AlertTriangle
  } else if (net.mode === 'lan_only') {
    ring = 'border-warning-500/40 bg-warning-50 text-warning-700'
    dot = 'bg-brand-500'
    Icon = Network
  } else if (net.mode === 'independent' || net.mode === 'independent_gateway_down') {
    ring = 'border-warning-500/40 bg-warning-50 text-warning-700'
    dot = 'bg-warning-500'
    Icon = WifiOff
  } else if (net.mode === 'cloud_gateway_down' || pendingTx + pendingMv > 0) {
    ring = 'border-warning-500/40 bg-warning-50 text-warning-700'
    dot = 'bg-warning-500'
    Icon = net.mode === 'cloud_gateway_down' ? AlertTriangle : RefreshCw
  }

  return (
    <div className={cn('inline-flex items-center gap-1.5', className)}>
      {showLanBadge && ctx.location?.gateway && (
        <Link
          href={href}
          title={`${ctx.location.gateway.name} (${ctx.location.gateway.ip})`}
          className={cn(
            'hidden h-8 items-center gap-1.5 rounded-md border px-2 text-[11px] font-medium xl:inline-flex',
            net.lanActive
              ? tone === 'dark'
                ? 'border-brand-500/30 bg-brand-500/10 text-brand-200'
                : 'border-brand-200 bg-brand-50 text-brand-800'
              : 'border-warning-500/40 bg-warning-50 text-warning-700',
          )}
        >
          <Network className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="whitespace-nowrap">{net.lanActive ? 'LAN active' : 'Gateway down'}</span>
        </Link>
      )}
      <Link
        href={href}
        title={`${net.headline} · Last successful cloud sync: ${pos.configSyncedAt ?? conn.lastSyncAt ?? 'Never'}`}
        className={cn(
          'inline-flex h-8 items-center gap-2 rounded-md border px-2.5 text-xs font-medium transition-opacity hover:opacity-90',
          ring,
        )}
      >
        <Icon className={cn('h-3.5 w-3.5 shrink-0', spin && 'animate-spin')} aria-hidden="true" />
        <span className="whitespace-nowrap">
          {conn.sessionExpired ? 'Session expired' : net.shortLabel}
        </span>
        <span className={cn('h-1.5 w-1.5 rounded-full', dot)} aria-hidden="true" />
      </Link>
    </div>
  )
}

/**
 * Contextual banner for offline, local network (LAN gateway), failed sync, or pending-sync awareness.
 */
export function OfflineStatusBanner({ context }: { context: 'cloud' | 'pos' }) {
  const conn = useConnectivity()
  const biz = useBiz()
  const pos = usePos()
  const pendingTx = usePendingCount()
  const pendingMv = usePendingStockCount()
  const syncNow = useApp((s) => s.syncNow)
  const setOnline = useApp((s) => s.setOnline)
  const setLanAvailable = useApp((s) => s.setLanAvailable)

  const ctx = getDeviceContext(biz, pos.deviceId)
  const net = resolveNetworkStatus({
    conn,
    location: ctx.location,
    setupComplete: pos.setupComplete,
    pendingTx,
    pendingMovements: pendingMv,
  })

  const totalDevicePendingTx = biz.devices.reduce((s, d) => s + d.pendingTransactions, 0)
  const totalDevicePendingMv = biz.devices.reduce((s, d) => s + d.pendingStockMovements, 0)
  const offlineDevices = biz.devices.filter((d) => d.status === 'active' && !d.online)
  const offlineGateways = biz.locations.filter((l) => l.gateway && l.gateway.status === 'offline')

  if (context === 'pos') {
    if (net.mode === 'sync_failed') {
      return (
        <div role="status" className="flex flex-wrap items-center justify-between gap-2 border-b border-danger-500/30 bg-danger-50 px-4 py-2 text-xs text-danger-700">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              <strong>Synchronisation failed.</strong> {net.detail} ({pendingTx} tx, {pendingMv} stock movements queued)
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Link href="/pos/sync" className="font-medium underline">
              Inspect queue
            </Link>
            <Button size="xs" variant="danger" onClick={syncNow}>
              <RefreshCw className="h-3 w-3" aria-hidden="true" />
              Retry sync
            </Button>
          </div>
        </div>
      )
    }

    if (net.mode === 'syncing') {
      return (
        <div role="status" className="flex items-center gap-2 border-b border-info-500/20 bg-info-50 px-4 py-1.5 text-xs text-info-700">
          <RefreshCw className="h-3.5 w-3.5 animate-spin shrink-0" aria-hidden="true" />
          <span>
            Synchronising <strong>{ctx.shop?.name}</strong> ({pendingTx} tx, {pendingMv} stock movements) with Perus Cloud…
          </span>
        </div>
      )
    }

    if (net.mode === 'lan_only') {
      return (
        <div role="status" className="flex flex-wrap items-center justify-between gap-2 border-b border-warning-500/30 bg-warning-50 px-4 py-2 text-xs text-warning-700">
          <div className="flex items-center gap-2">
            <Network className="h-4 w-4 shrink-0 text-brand-700" aria-hidden="true" />
            <span>
              <strong>Local network available, internet unavailable.</strong> Connected to{' '}
              <strong>{ctx.location?.gateway?.name}</strong> ({ctx.location?.gateway?.ip}) — sharing local orders, kitchen tickets and shop stock with{' '}
              {ctx.locationPeers.length} peer device{ctx.locationPeers.length === 1 ? '' : 's'}. Cloud upload queued ({pendingTx} tx, {pendingMv} stock).
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Link href="/pos/sync" className="font-medium underline">
              Network &amp; queue
            </Link>
            <Button size="xs" variant="outline" onClick={() => setOnline(true)}>
              Reconnect cloud (demo)
            </Button>
          </div>
        </div>
      )
    }

    if (net.mode === 'independent' || net.mode === 'independent_gateway_down') {
      return (
        <div role="status" className="flex flex-wrap items-center justify-between gap-2 border-b border-warning-500/30 bg-warning-50 px-4 py-2 text-xs text-warning-700">
          <div className="flex items-center gap-2">
            <HardDrive className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              <strong>{net.headline}.</strong> Sales &amp; local stock projections are stored on this computer’s local database
              {pendingTx + pendingMv > 0 ? ` (${pendingTx} tx, ${pendingMv} stock movements pending)` : ''}.
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Link href="/pos/sync" className="font-medium underline">
              Sync queue
            </Link>
            {net.mode === 'independent_gateway_down' && (
              <Button size="xs" variant="outline" onClick={() => setLanAvailable(true)}>
                Restore LAN
              </Button>
            )}
            <Button size="xs" variant="outline" onClick={() => setOnline(true)}>
              Reconnect internet
            </Button>
          </div>
        </div>
      )
    }

    if (net.mode === 'cloud_gateway_down') {
      return (
        <div role="status" className="flex flex-wrap items-center justify-between gap-2 border-b border-warning-500/30 bg-warning-50 px-4 py-1.5 text-xs text-warning-700">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>
              <strong>Local gateway unavailable.</strong> Direct Perus Cloud sync is online, but LAN sharing via{' '}
              {ctx.location?.gateway?.name} is unreachable.
            </span>
          </div>
          <Button size="xs" variant="outline" onClick={() => setLanAvailable(true)}>
            Reconnect gateway (demo)
          </Button>
        </div>
      )
    }

    return null
  }

  // Cloud context: never pretend analytics are complete while devices remain offline or pending
  if (!conn.online || conn.syncStatus === 'failed' || pendingTx > 0 || pendingMv > 0 || offlineDevices.length > 0 || offlineGateways.length > 0) {
    return (
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warning-500/30 bg-warning-50 px-4 py-2.5 text-xs text-warning-700">
        <div className="flex items-start gap-2.5">
          <CloudOff className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <div>
            <p className="font-medium">
              {!conn.online
                ? 'Simulated internet outage on active terminal — Cloud figures exclude unsynced POS transactions & stock movements'
                : conn.syncStatus === 'failed'
                  ? `Synchronisation failed on ${ctx.device?.name ?? 'local terminal'} (${pendingTx} tx, ${pendingMv} stock movements pending)`
                  : `${offlineDevices.length} POS device${offlineDevices.length === 1 ? '' : 's'} offline · ${totalDevicePendingTx} unsynced tx & ${totalDevicePendingMv} pending stock movements across shops`}
            </p>
            <p className="mt-0.5 opacity-90">
              Perus Cloud analytics and confirmed inventory only include synchronised data.
              {offlineGateways.length > 0 && ` ${offlineGateways.length} local branch gateway${offlineGateways.length === 1 ? '' : 's'} currently offline.`}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Link href="/cloud/sync">
            <Button size="xs" variant="outline">
              Sync monitor
            </Button>
          </Link>
          {conn.online && pendingTx + pendingMv > 0 && (
            <Button size="xs" variant="primary" onClick={syncNow}>
              <RefreshCw className="h-3 w-3" aria-hidden="true" />
              Sync now
            </Button>
          )}
        </div>
      </div>
    )
  }

  return null
}

/**
 * Global Demo & Offline Simulation Controls drawer.
 */
export function DemoControlsDrawer() {
  const router = useRouter()
  const open = useApp((s) => s.demoPanelOpen)
  const setOpen = useApp((s) => s.setDemoPanelOpen)
  const currentIndustry = useApp((s) => s.industry)
  const setIndustry = useApp((s) => s.setIndustry)
  const conn = useConnectivity()
  const pos = usePos()
  const biz = useBiz()
  const pendingTx = usePendingCount()
  const pendingMv = usePendingStockCount()
  const allData = useApp((s) => s.data)

  const setOnline = useApp((s) => s.setOnline)
  const setLanAvailable = useApp((s) => s.setLanAvailable)
  const setForceSyncFailure = useApp((s) => s.setForceSyncFailure)
  const setDeviceAuthorised = useApp((s) => s.setDeviceAuthorised)
  const setSessionExpired = useApp((s) => s.setSessionExpired)
  const startDeviceSetup = useApp((s) => s.startDeviceSetup)
  const syncNow = useApp((s) => s.syncNow)
  const resetDemo = useApp((s) => s.resetDemo)

  const ctx = getDeviceContext(biz, pos.deviceId)
  const net = resolveNetworkStatus({
    conn,
    location: ctx.location,
    setupComplete: pos.setupComplete,
    pendingTx,
    pendingMovements: pendingMv,
  })

  const switchTo = (ind: Industry, target: 'cloud' | 'pos') => {
    setIndustry(ind)
    setOpen(false)
    router.push(target === 'cloud' ? '/cloud' : INDUSTRIES[ind].posHome)
    toast(`Switched to ${INDUSTRIES[ind].shortLabel}`, `Viewing ${target === 'cloud' ? 'Perus Cloud' : 'Desktop POS'}`, 'info')
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Open demo and offline simulation controls"
        className="fixed bottom-4 left-4 z-40 inline-flex items-center gap-2 rounded-full border border-ink-700 bg-ink-900 px-3.5 py-2 text-xs font-medium text-white shadow-md transition-colors hover:bg-ink-800 print:hidden"
      >
        <SlidersHorizontal className="h-3.5 w-3.5 text-brand-400" aria-hidden="true" />
        <span>Demo controls</span>
        {!conn.online && <span className="h-2 w-2 rounded-full bg-warning-500" title="Internet offline" />}
        {!conn.lanAvailable && <span className="h-2 w-2 rounded-full bg-danger-500" title="Local gateway unavailable" />}
        {pendingTx + pendingMv > 0 && (
          <span className="rounded-full bg-brand-500 px-1.5 text-[10px] font-semibold text-white tabular">
            {pendingTx + pendingMv}
          </span>
        )}
      </button>

      <Drawer
        open={open}
        onClose={() => setOpen(false)}
        title="Perus POS — Demo & Offline Controls"
        description="Frontend prototype with local demonstration data. Switch industries or simulate internet, local LAN gateway & device setup states."
      >
        <div className="space-y-6">
          {/* Demo business switcher */}
          <section className="space-y-2.5">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-500">1. Demo businesses (3 industries)</h2>
            <div className="space-y-2">
              {(['retail', 'restaurant', 'boutique'] as Industry[]).map((ind) => {
                const active = currentIndustry === ind
                const b = allData[ind]
                return (
                  <div
                    key={ind}
                    className={cn(
                      'rounded-lg border p-3 transition-colors',
                      active ? 'border-brand-500 bg-brand-50/50' : 'border-line bg-surface',
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <p className="text-sm font-semibold text-ink-900">{b.business.name}</p>
                        <p className="text-xs text-ink-500">
                          {INDUSTRIES[ind].shortLabel} · {b.locations.length} loc · {b.shops.length} shops · {b.devices.filter((d) => d.status !== 'revoked').length} devices
                        </p>
                      </div>
                      {active && <Badge tone="brand">Active</Badge>}
                    </div>
                    <div className="mt-2.5 flex gap-2">
                      <Button size="xs" variant={active ? 'primary' : 'outline'} onClick={() => switchTo(ind, 'cloud')} className="flex-1">
                        <Cloud className="h-3.5 w-3.5" aria-hidden="true" />
                        Perus Cloud
                      </Button>
                      <Button size="xs" variant={active ? 'dark' : 'outline'} onClick={() => switchTo(ind, 'pos')} className="flex-1">
                        <Monitor className="h-3.5 w-3.5" aria-hidden="true" />
                        Desktop POS
                      </Button>
                    </div>
                  </div>
                )
              })}
            </div>
            <div className="grid grid-cols-2 gap-2 pt-1">
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setOpen(false)
                  router.push('/onboarding')
                }}
              >
                <Sparkles className="h-3.5 w-3.5 text-brand-600" aria-hidden="true" />
                Cloud onboarding
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  startDeviceSetup(currentIndustry)
                  setOpen(false)
                  router.push('/pos/setup')
                }}
              >
                <Wrench className="h-3.5 w-3.5 text-brand-600" aria-hidden="true" />
                Desktop setup
              </Button>
            </div>
          </section>

          {/* Connectivity, Local Gateway & Sync simulation */}
          <section className="space-y-3 border-t border-line pt-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-500">2. Network &amp; offline states</h2>
              <Badge tone={net.tone} dot>
                {net.shortLabel}
              </Badge>
            </div>

            <div className="rounded-lg border border-line bg-ink-50/60 p-3 text-xs text-ink-600 space-y-1">
              <div className="flex justify-between gap-2">
                <span>Business</span>
                <span className="font-medium text-ink-900 truncate">{biz.business.name}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span>Location</span>
                <span className="font-medium text-ink-900 truncate">{ctx.location?.name ?? '—'}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span>Shop</span>
                <span className="font-medium text-ink-900 truncate">{ctx.shop?.name ?? '—'}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span>POS Device</span>
                <span className="font-medium text-ink-900 truncate">{ctx.device?.name ?? pos.deviceId}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span>Local gateway</span>
                <span className="font-medium text-ink-900">
                  {ctx.location?.gateway ? `${ctx.location.gateway.ip} (${net.lanActive ? 'connected' : 'unavailable'})` : 'Not configured'}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span>Last sync</span>
                <span className="font-medium text-ink-900">{relative(pos.configSyncedAt ?? conn.lastSyncAt)}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span>Pending on device</span>
                <span className="font-semibold text-ink-900 tabular">{pendingTx} tx · {pendingMv} stock</span>
              </div>
            </div>

            <div className="space-y-3.5 pt-1">
              <Switch
                checked={conn.online}
                onChange={setOnline}
                label="Internet connected (Perus Cloud)"
                description="Turn off to test offline selling. If LAN gateway is on, shows Local Network Only mode."
              />
              <Switch
                checked={conn.lanAvailable}
                onChange={setLanAvailable}
                label="Local branch gateway reachable (LAN)"
                description="Turn off to simulate gateway outage & standalone independent operation."
              />
              <Switch
                checked={conn.forceSyncFailure}
                onChange={setForceSyncFailure}
                label="Simulate server sync failure (503)"
                description="Sync attempts fail while keeping pending transactions & stock movements safe."
              />
              <Switch
                checked={!conn.deviceAuthorised}
                onChange={(revoked) => setDeviceAuthorised(!revoked)}
                label="Device not authorised / revoked"
                description="Locks the Desktop POS behind device re-authorisation (demo code: 000000)."
              />
              <Switch
                checked={conn.sessionExpired}
                onChange={setSessionExpired}
                label="Cashier session expired"
                description="Prompts the cashier to re-enter their 4-digit PIN without losing active cart."
              />
            </div>

            <div className="flex gap-2 pt-2">
              <Button size="sm" variant="primary" disabled={!conn.online || conn.syncStatus === 'syncing'} onClick={syncNow} className="flex-1">
                <RefreshCw className={cn('h-3.5 w-3.5', conn.syncStatus === 'syncing' && 'animate-spin')} aria-hidden="true" />
                {conn.syncStatus === 'syncing' ? 'Synchronising…' : 'Manual sync now'}
              </Button>
            </div>
          </section>

          {/* Reset */}
          <section className="border-t border-line pt-5">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-500">3. Local prototype data</h2>
            <p className="mt-1 text-xs text-ink-500">
              All changes are simulated locally in your browser&apos;s storage. Reset restores the initial demo businesses.
            </p>
            <div className="mt-3 flex gap-2">
              <Button
                size="sm"
                variant="outline"
                className="flex-1"
                onClick={() => {
                  setOpen(false)
                  router.push('/')
                }}
              >
                Login / launcher
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="flex-1 text-danger-600 hover:bg-danger-50"
                onClick={() => {
                  resetDemo()
                  toast('Demo data reset', 'All sample businesses restored to their initial state.', 'info')
                }}
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                Reset demo
              </Button>
            </div>
          </section>
        </div>
      </Drawer>
    </>
  )
}
