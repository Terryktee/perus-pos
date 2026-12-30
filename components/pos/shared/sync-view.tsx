'use client'

import Link from 'next/link'
import {
  AlertTriangle,
  Boxes,
  CheckCircle2,
  Cloud,
  CloudOff,
  Database,
  HardDrive,
  Monitor,
  Network,
  RefreshCw,
  Server,
  ShieldAlert,
  Wifi,
  WifiOff,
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
import { dateTime, money, relative } from '@/lib/format'
import { cn } from '@/lib/utils'
import { Card, CardHeader, StatCard } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DataTable } from '@/components/ui/table'
import { AlertBanner, EmptyState } from '@/components/ui/feedback'

export function SyncStatusView({ scope }: { scope: 'pos' | 'cloud' }) {
  const biz = useBiz()
  const pos = usePos()
  const conn = useConnectivity()
  const pendingTxCount = usePendingCount()
  const pendingMvCount = usePendingStockCount()
  const syncNow = useApp((s) => s.syncNow)
  const setOnline = useApp((s) => s.setOnline)
  const setLanAvailable = useApp((s) => s.setLanAvailable)
  const setForceSyncFailure = useApp((s) => s.setForceSyncFailure)

  const ctx = getDeviceContext(biz, pos.deviceId)
  const net = resolveNetworkStatus({
    conn,
    location: ctx.location,
    setupComplete: pos.setupComplete,
    pendingTx: pendingTxCount,
    pendingMovements: pendingMvCount,
  })

  const pendingTxs = biz.transactions.filter((t) => t.sync !== 'synced')
  const pendingMovements = biz.stockMovements.filter(
    (m) => m.sync && m.sync !== 'synced' && (scope === 'cloud' || m.deviceId === pos.deviceId),
  )

  const prodMap = new Map(biz.products.map((p) => [p.id, p]))
  const shopMap = new Map(biz.shops.map((s) => [s.id, s]))
  const locMap = new Map(biz.locations.map((l) => [l.id, l]))
  const devMap = new Map(biz.devices.map((d) => [d.id, d]))

  const totalFleetPendingTx = biz.devices.reduce((s, d) => s + d.pendingTransactions, 0)
  const totalFleetPendingMv = biz.devices.reduce((s, d) => s + d.pendingStockMovements, 0)

  return (
    <div className={cn(scope === 'pos' ? 'h-full overflow-y-auto p-4 sm:p-6 scrollbar-thin' : '')}>
      <div className={cn(scope === 'pos' ? 'mx-auto max-w-6xl space-y-5' : 'space-y-5')}>
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold text-ink-900">
              {scope === 'cloud' ? 'Fleet Synchronisation & Local Network Monitor' : 'Device Synchronisation & Local Network'}
            </h1>
            <p className="mt-0.5 text-xs text-ink-500">
              <strong className="text-ink-800">{biz.business.name}</strong> › {ctx.location?.name ?? '—'} ›{' '}
              <strong className="text-brand-700">{ctx.shop?.name ?? '—'}</strong> › {ctx.device?.name ?? pos.deviceId} (
              <span className="font-mono">{ctx.device?.hardwareId}</span>)
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" onClick={() => setOnline(!conn.online)}>
              {conn.online ? <CloudOff className="h-3.5 w-3.5" aria-hidden="true" /> : <Wifi className="h-3.5 w-3.5" aria-hidden="true" />}
              {conn.online ? 'Drop internet (demo)' : 'Restore internet'}
            </Button>
            {ctx.location?.gateway && (
              <Button size="sm" variant="outline" onClick={() => setLanAvailable(!conn.lanAvailable)}>
                <Network className="h-3.5 w-3.5" aria-hidden="true" />
                {conn.lanAvailable ? 'Drop LAN gateway' : 'Restore LAN gateway'}
              </Button>
            )}
            <Button
              size="sm"
              variant="primary"
              disabled={!conn.online || conn.syncStatus === 'syncing'}
              onClick={syncNow}
            >
              <RefreshCw className={cn('h-3.5 w-3.5', conn.syncStatus === 'syncing' && 'animate-spin')} aria-hidden="true" />
              {conn.syncStatus === 'syncing' ? 'Synchronising…' : 'Sync now'}
            </Button>
          </div>
        </div>

        {/* Status alert banners */}
        {!conn.deviceAuthorised && (
          <AlertBanner
            tone="danger"
            title="Device authorisation revoked"
            description="Synchronisation is paused until this computer is re-authorised in Perus Cloud → POS Devices."
          />
        )}
        {conn.syncStatus === 'failed' && conn.lastError && (
          <AlertBanner
            tone="danger"
            title="Last synchronisation failed"
            description={conn.lastError}
            action={
              conn.forceSyncFailure ? (
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => {
                    setForceSyncFailure(false)
                    syncNow()
                  }}
                >
                  Clear simulated 503 &amp; retry
                </Button>
              ) : (
                <Button size="xs" variant="danger" onClick={syncNow}>
                  Retry now
                </Button>
              )
            }
          />
        )}

        {/* Operating Mode & Local Location Network Topology Card */}
        <Card>
          <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-line">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold text-ink-900">Operating mode &amp; local location network</h2>
                <Badge tone={net.tone} dot>
                  {net.headline}
                </Badge>
              </div>
              <p className="mt-1 text-xs text-ink-500">{net.detail}</p>
            </div>
            <Badge tone="neutral">
              Shop scope: {ctx.shop?.name ?? '—'} only
            </Badge>
          </div>

          {/* 3-node topology strip: This Computer <-> Local Branch Gateway <-> Perus Cloud */}
          <div className="mt-4 grid gap-3 md:grid-cols-3">
            {/* Node 1: This POS Computer */}
            <div className="rounded-lg border border-brand-200 bg-brand-50/40 p-3.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 font-semibold text-ink-900">
                  <Monitor className="h-4 w-4 text-brand-600" aria-hidden="true" />
                  {ctx.device?.name ?? 'This POS computer'}
                </span>
                <Badge tone={ctx.device?.localDb.status === 'healthy' ? 'success' : 'warning'}>
                  Local DB {ctx.device?.localDb.status ?? 'healthy'}
                </Badge>
              </div>
              <p className="mt-1 text-ink-600">
                Shop: <strong>{ctx.shop?.name}</strong> · <span className="font-mono">{ctx.device?.hardwareId}</span>
              </p>
              <div className="mt-2 flex items-center justify-between border-t border-brand-200/70 pt-2 text-[11px] text-ink-600">
                <span>DB {ctx.device?.localDb.sizeMb ?? 42} MB ({ctx.device?.localDb.schema ?? 'v14'})</span>
                <span>Creds synced {relative(pos.configSyncedAt ?? conn.lastSyncAt)}</span>
              </div>
            </div>

            {/* Node 2: Local Location Gateway */}
            <div
              className={cn(
                'rounded-lg border p-3.5 text-xs',
                net.lanActive
                  ? 'border-brand-200 bg-surface'
                  : ctx.location?.gateway
                    ? 'border-warning-500/40 bg-warning-50/50'
                    : 'border-dashed border-line bg-ink-50/40',
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-semibold text-ink-900">
                  <Server className="h-4 w-4 text-ink-600" aria-hidden="true" />
                  {ctx.location?.gateway?.name ?? 'Local branch gateway'}
                </span>
                <Badge tone={net.lanActive ? 'success' : ctx.location?.gateway ? 'warning' : 'neutral'} dot>
                  {net.lanLabel}
                </Badge>
              </div>
              <p className="mt-1 text-ink-600">
                {ctx.location?.gateway ? (
                  <>
                    LAN <span className="font-mono">{ctx.location.gateway.ip}</span> · {ctx.locationPeers.length} peer device
                    {ctx.locationPeers.length === 1 ? '' : 's'} at {ctx.location.name}
                  </>
                ) : (
                  'No local gateway configured at this location — computers run standalone when offline.'
                )}
              </p>
              <div className="mt-2 border-t border-line pt-2 text-[11px] text-ink-500">
                {net.lanActive
                  ? 'Sharing: local sales, shop stock updates, restaurant kitchen tickets & table status.'
                  : 'Standalone mode: this computer still completes sales independently.'}
              </div>
            </div>

            {/* Node 3: Perus Cloud */}
            <div
              className={cn(
                'rounded-lg border p-3.5 text-xs',
                conn.online ? 'border-line bg-surface' : 'border-warning-500/40 bg-warning-50/50',
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-semibold text-ink-900">
                  {conn.online ? (
                    <Cloud className="h-4 w-4 text-brand-600" aria-hidden="true" />
                  ) : (
                    <CloudOff className="h-4 w-4 text-warning-700" aria-hidden="true" />
                  )}
                  Perus Cloud
                </span>
                <Badge tone={conn.online ? 'success' : 'warning'} dot>
                  {net.internetLabel}
                </Badge>
              </div>
              <p className="mt-1 text-ink-600">
                Last cloud sync: <strong>{relative(conn.lastSyncAt)}</strong>
              </p>
              <div className="mt-2 border-t border-line pt-2 text-[11px] text-ink-500">
                {conn.online
                  ? 'Central analytics, confirmed inventory ledger & staff credentials sync automatically.'
                  : 'Central analytics exclude queued records until internet connectivity returns.'}
              </div>
            </div>
          </div>

          {/* Peer computers at this physical location */}
          {ctx.locationPeers.length > 0 && (
            <div className="mt-3.5 flex flex-wrap items-center gap-2 border-t border-line pt-3 text-xs">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-400">
                Peers at {ctx.location?.name}:
              </span>
              {ctx.locationPeers.map((peer) => (
                <span
                  key={peer.id}
                  className="inline-flex items-center gap-1.5 rounded-md border border-line bg-ink-50/70 px-2 py-1 text-[11px] text-ink-700"
                >
                  <span
                    className={cn(
                      'h-1.5 w-1.5 rounded-full',
                      net.lanActive && peer.lan === 'connected' ? 'bg-brand-500' : 'bg-ink-300',
                    )}
                    aria-hidden="true"
                  />
                  <span className="font-medium">{peer.name}</span>
                  <span className="text-ink-400">({shopMap.get(peer.shopId)?.code})</span>
                </span>
              ))}
            </div>
          )}
        </Card>

        {/* Summary KPIs */}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard
            label="Pending tx (this computer)"
            value={String(pendingTxCount)}
            sublabel={pendingTxCount ? 'Safely stored in local DB' : 'Queue empty'}
            icon={<HardDrive className={cn('h-4 w-4', pendingTxCount ? 'text-warning-500' : 'text-ink-300')} />}
          />
          <StatCard
            label="Pending stock movements"
            value={String(pendingMovements.length)}
            sublabel={scope === 'cloud' ? 'Across offline terminals' : 'Local stock projections'}
            icon={<Boxes className={cn('h-4 w-4', pendingMovements.length ? 'text-warning-500' : 'text-ink-300')} />}
          />
          <StatCard
            label="Local database status"
            value={ctx.device?.localDb.status === 'healthy' ? 'Healthy' : 'Attention'}
            sublabel={`${ctx.device?.localDb.sizeMb ?? 42} MB · Schema ${ctx.device?.localDb.schema ?? 'v14'}`}
            icon={<Database className="h-4 w-4 text-brand-500" />}
          />
          <StatCard
            label="Fleet pending queue"
            value={`${totalFleetPendingTx} tx`}
            sublabel={`${totalFleetPendingMv} stock mv across ${biz.devices.filter((d) => d.status === 'active').length} computers`}
            icon={<Monitor className="h-4 w-4 text-ink-400" />}
          />
        </div>

        {/* Pending Transactions Queue */}
        <Card padded={false}>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
            <div>
              <h2 className="text-sm font-semibold text-ink-900">Pending local transactions</h2>
              <p className="text-xs text-ink-500">
                Sales and refunds recorded on this computer wait here until acknowledged by Perus Cloud.
              </p>
            </div>
            <Badge tone={net.tone} dot>
              {net.shortLabel}
            </Badge>
          </div>
          <DataTable
            rows={pendingTxs}
            rowKey={(t) => t.id}
            compact
            empty={
              <EmptyState
                icon={<CheckCircle2 className="h-5 w-5 text-brand-500" />}
                title="No pending transactions on this computer"
                description="All transactions recorded on this terminal have synced. Click 'Drop internet (demo)' above and ring up a sale to watch local queueing and LAN relay in action."
              />
            }
            columns={[
              { key: 'num', header: 'Receipt #', render: (t) => <span className="font-mono text-xs font-semibold">{t.number}</span> },
              { key: 'at', header: 'Recorded locally', render: (t) => <span className="text-xs tabular">{dateTime(t.createdAt)}</span> },
              { key: 'kind', header: 'Type', render: (t) => <Badge tone={t.kind === 'refund' ? 'danger' : 'neutral'}>{t.kind}</Badge> },
              { key: 'total', header: 'Amount', align: 'right', render: (t) => <span className="font-semibold tabular">{money(t.total)}</span> },
              {
                key: 'lan',
                header: 'Local network',
                render: (t) =>
                  t.relayedAt ? (
                    <Badge tone="brand">Relayed via LAN</Badge>
                  ) : (
                    <span className="text-xs text-ink-400">Device local only</span>
                  ),
              },
              {
                key: 'state',
                header: 'Cloud sync',
                render: (t) => (
                  <div>
                    <Badge tone={t.sync === 'failed' ? 'danger' : 'warning'} dot>
                      {t.sync === 'failed' ? 'Upload failed' : 'Pending upload'}
                    </Badge>
                    {t.syncError && <p className="mt-0.5 text-[11px] text-danger-600">{t.syncError}</p>}
                  </div>
                ),
              },
            ]}
          />
        </Card>

        {/* Pending Inventory Movements Queue */}
        <Card padded={false}>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
            <div>
              <h2 className="text-sm font-semibold text-ink-900">Pending inventory movements</h2>
              <p className="text-xs text-ink-500">
                Stock deltas recorded per device. Confirmed Cloud stock reconciles these traceable movements upon upload — never a blind overwrite.
              </p>
            </div>
            <Badge tone={pendingMovements.length > 0 ? 'warning' : 'success'} dot>
              {pendingMovements.length} pending
            </Badge>
          </div>
          <DataTable
            rows={pendingMovements}
            rowKey={(m) => m.id}
            compact
            empty={
              <EmptyState
                icon={<Boxes className="h-5 w-5 text-brand-500" />}
                title="All inventory movements synchronised"
                description="Device local stock projections match confirmed Perus Cloud shop balances."
              />
            }
            columns={[
              {
                key: 'prod',
                header: 'Item',
                render: (m) => (
                  <div>
                    <p className="text-xs font-medium text-ink-900">{prodMap.get(m.productId)?.name ?? m.productId}</p>
                    {m.reference && <p className="font-mono text-[11px] text-ink-400">{m.reference}</p>}
                  </div>
                ),
              },
              {
                key: 'source',
                header: 'Shop & Device',
                render: (m) => (
                  <div className="text-xs">
                    <p className="font-medium text-ink-800">{shopMap.get(m.shopId)?.name ?? m.shopId}</p>
                    <p className="text-[11px] text-ink-500">{m.deviceId ? devMap.get(m.deviceId)?.name ?? m.deviceId : 'Perus Cloud'}</p>
                  </div>
                ),
              },
              {
                key: 'qty',
                header: 'Delta',
                align: 'right',
                render: (m) => (
                  <span className={cn('font-mono text-xs font-semibold tabular', m.qty < 0 ? 'text-danger-600' : 'text-brand-700')}>
                    {m.qty > 0 ? `+${m.qty}` : m.qty}
                  </span>
                ),
              },
              {
                key: 'bal',
                header: 'Projected bal.',
                align: 'right',
                render: (m) => <span className="font-mono text-xs text-ink-700 tabular">{m.balanceAfter}</span>,
              },
              {
                key: 'at',
                header: 'Recorded',
                render: (m) => <span className="text-xs text-ink-500 tabular">{relative(m.createdAt)}</span>,
              },
              {
                key: 'sync',
                header: 'Status',
                render: (m) => (
                  <Badge tone={m.sync === 'failed' ? 'danger' : 'warning'} dot>
                    {m.sync === 'failed' ? 'Failed' : 'Pending upload'}
                  </Badge>
                ),
              },
            ]}
          />
        </Card>

        {/* Fleet Synchronisation & Activity Log */}
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader
              title="Fleet synchronisation status"
              description="Every registered computer across all locations & shops"
              action={
                scope === 'cloud' ? (
                  <Link href="/cloud/devices" className="text-xs font-medium text-brand-700 hover:underline">
                    Manage devices →
                  </Link>
                ) : undefined
              }
            />
            <ul className="max-h-80 divide-y divide-line overflow-y-auto pr-1 scrollbar-thin">
              {biz.devices.map((d) => {
                const sh = shopMap.get(d.shopId)
                const loc = sh ? locMap.get(sh.locationId) : undefined
                return (
                  <li key={d.id} className="flex items-center justify-between gap-3 py-2.5 text-xs">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-medium text-ink-900">{d.name}</span>
                        {d.id === pos.deviceId && <Badge tone="brand">This PC</Badge>}
                      </div>
                      <p className="truncate text-ink-500">
                        {loc?.name} › {sh?.name} · Sync {relative(d.lastSyncAt)}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {d.pendingTransactions > 0 && (
                        <Badge tone="warning" className="tabular">
                          {d.pendingTransactions} tx / {d.pendingStockMovements} mv
                        </Badge>
                      )}
                      <Badge
                        tone={
                          d.status === 'revoked'
                            ? 'danger'
                            : d.status === 'pending'
                              ? 'info'
                              : d.online
                                ? 'success'
                                : d.lan === 'connected'
                                  ? 'warning'
                                  : 'neutral'
                        }
                        dot
                      >
                        {d.status === 'revoked'
                          ? 'Revoked'
                          : d.status === 'pending'
                            ? 'Pending'
                            : d.online
                              ? 'Cloud'
                              : d.lan === 'connected'
                                ? 'LAN only'
                                : 'Offline'}
                      </Badge>
                    </div>
                  </li>
                )
              })}
            </ul>
          </Card>

          <Card>
            <CardHeader title="Synchronisation & error log" description="Recent connectivity, LAN gateway and upload events on this computer" />
            <ul className="max-h-80 divide-y divide-line overflow-y-auto pr-1 scrollbar-thin">
              {conn.log.map((entry) => (
                <li key={entry.id} className="flex items-start justify-between gap-3 py-2 text-xs">
                  <div className="flex items-start gap-2">
                    {entry.status === 'failed' ? (
                      <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-danger-500" aria-hidden="true" />
                    ) : entry.status === 'success' ? (
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand-500" aria-hidden="true" />
                    ) : (
                      <RefreshCw className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-400" aria-hidden="true" />
                    )}
                    <span className="text-ink-800">{entry.message}</span>
                  </div>
                  <span className="shrink-0 text-[11px] text-ink-400 tabular">{relative(entry.at)}</span>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
    </div>
  )
}
