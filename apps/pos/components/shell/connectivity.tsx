'use client'

import Link from 'next/link'
import { AlertTriangle, CloudOff, Network, RefreshCw, ShieldAlert, Wifi, WifiOff } from 'lucide-react'
import { useApp, useBiz, useConnectivity, usePendingCount, usePendingStockCount, usePos } from '@/lib/store'
import { getDeviceContext, resolveNetworkStatus } from '@/lib/hierarchy'
import { cn } from '@/lib/utils'

/**
 * Compact persistent connectivity, local network & sync indicator of the till.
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
          {net.shortLabel}
        </span>
        <span className={cn('h-1.5 w-1.5 rounded-full', dot)} aria-hidden="true" />
      </Link>
    </div>
  )
}

/** What the cashier should know about the connection while selling */
export function OfflineStatusBanner() {
  const conn = useConnectivity()
  const branch = useApp((s) => s.branch)
  const fiscal = useApp((s) => s.fiscal)
  const pending = usePendingCount()
  const kept = pending > 0 ? ` ${pending} sale${pending === 1 ? '' : 's'} waiting to be sent.` : ''
  const notes: { tone: 'danger' | 'warning'; icon: typeof AlertTriangle; title: string; text: string }[] = []
  if (!conn.deviceAuthorised) notes.push({ tone: 'danger', icon: ShieldAlert, title: 'This till was revoked in Perus Cloud.', text: `Its sales are kept here but no longer accepted.${kept}` })
  else if (conn.syncStatus === 'failed') notes.push({ tone: 'danger', icon: AlertTriangle, title: 'Synchronisation needs attention.', text: conn.lastError ?? '' })
  else if (!conn.online) notes.push({ tone: 'warning', icon: CloudOff, title: 'No connection to Perus Cloud.', text: `Selling goes on as usual.${kept}` })
  if (branch.state === 'unavailable') notes.push({ tone: 'warning', icon: Network, title: 'The branch network is down.', text: 'Orders, kitchen tickets and stock of the other tills are not up to date here.' })
  if (fiscal.enabled && (fiscal.error || fiscal.rejected || fiscal.day?.error)) {
    notes.push({ tone: 'danger', icon: AlertTriangle, title: 'Fiscal receipts need attention.', text: fiscal.day?.error ?? fiscal.error ?? `ZIMRA rejected ${fiscal.rejected} receipt${fiscal.rejected === 1 ? '' : 's'}.` })
  }
  return (
    <>
      {notes.map(({ tone, icon: Icon, title, text }) => (
        <div
          key={title}
          role="status"
          className={cn('flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2 text-xs', tone === 'danger' ? 'border-danger-500/30 bg-danger-50 text-danger-700' : 'border-warning-500/30 bg-warning-50 text-warning-700')}
        >
          <span className="flex items-center gap-2">
            <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              <strong>{title}</strong> {text}
            </span>
          </span>
          <Link href="/pos/sync" className="font-medium underline">
            Details
          </Link>
        </div>
      ))}
    </>
  )
}
