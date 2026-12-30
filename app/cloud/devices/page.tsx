'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useState } from 'react'
import {
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Database,
  KeyRound,
  Laptop,
  MapPin,
  Monitor,
  Network,
  Pencil,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldBan,
  Store,
  UploadCloud,
  Wifi,
  WifiOff,
  Wrench,
} from 'lucide-react'
import { useApp, useBiz, useConnectivity, usePos } from '@/lib/store'
import { shopsInLocation } from '@/lib/hierarchy'
import { date, dateTime, relative } from '@/lib/format'
import { sum } from '@/lib/utils'
import type { Device, DeviceKind, DeviceStatus } from '@/lib/types'
import { AlertBanner, EmptyState, PageHeader, toast } from '@/components/ui/feedback'
import { StatCard } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge, type Tone } from '@/components/ui/badge'
import { DataTable, type Column } from '@/components/ui/table'
import { ConfirmDialog, Drawer, Modal } from '@/components/ui/dialog'
import { Field, Input, SearchInput, Select } from '@/components/ui/input'

const STATUS_META: Record<DeviceStatus, { label: string; tone: Tone }> = {
  active: { label: 'Authorised', tone: 'success' },
  pending: { label: 'Pending setup', tone: 'warning' },
  revoked: { label: 'Revoked', tone: 'danger' },
}

const KIND_LABELS: Record<DeviceKind, string> = {
  pos: 'POS Terminal',
  kds: 'Kitchen Display',
  back_office: 'Back-office',
}

export default function CloudDevicesPage() {
  const router = useRouter()
  const biz = useBiz()
  const posSession = usePos()
  const connectivity = useConnectivity()
  const createPendingDevice = useApp((s) => s.createPendingDevice)
  const approveDevice = useApp((s) => s.approveDevice)
  const revokeDevice = useApp((s) => s.revokeDevice)
  const renameDevice = useApp((s) => s.renameDevice)
  const startDeviceSetup = useApp((s) => s.startDeviceSetup)

  const [search, setSearch] = useState('')
  const [locationFilter, setLocationFilter] = useState('all')
  const [shopFilter, setShopFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState<'all' | DeviceStatus>('all')

  const [registerOpen, setRegisterOpen] = useState(false)
  const [inspectDeviceId, setInspectDeviceId] = useState<string | null>(null)
  const [pairingDevice, setPairingDevice] = useState<Device | null>(null)
  const [renamingDevice, setRenamingDevice] = useState<Device | null>(null)
  const [revokingDevice, setRevokingDevice] = useState<Device | null>(null)

  useEffect(() => {
    setSearch('')
    setLocationFilter('all')
    setShopFilter('all')
    setStatusFilter('all')
    setRegisterOpen(false)
    setInspectDeviceId(null)
    setPairingDevice(null)
    setRenamingDevice(null)
    setRevokingDevice(null)
  }, [biz.business.id])

  const shopMap = useMemo(() => new Map(biz.shops.map((s) => [s.id, s])), [biz.shops])
  const locMap = useMemo(() => new Map(biz.locations.map((l) => [l.id, l])), [biz.locations])

  const shopsForFilter = useMemo(
    () => (locationFilter === 'all' ? biz.shops : shopsInLocation(biz, locationFilter)),
    [biz, locationFilter],
  )

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return biz.devices.filter((d) => {
      const sh = shopMap.get(d.shopId)
      if (locationFilter !== 'all' && sh?.locationId !== locationFilter) return false
      if (shopFilter !== 'all' && d.shopId !== shopFilter) return false
      if (statusFilter !== 'all' && d.status !== statusFilter) return false
      if (!q) return true
      const shName = sh?.name.toLowerCase() ?? ''
      const locName = sh ? locMap.get(sh.locationId)?.name.toLowerCase() ?? '' : ''
      return (
        d.name.toLowerCase().includes(q) ||
        d.hardwareId.toLowerCase().includes(q) ||
        d.platform.toLowerCase().includes(q) ||
        shName.includes(q) ||
        locName.includes(q)
      )
    })
  }, [biz.devices, locationFilter, shopFilter, statusFilter, search, shopMap, locMap])

  const activeCount = biz.devices.filter((d) => d.status === 'active').length
  const onlineCount = biz.devices.filter((d) => d.status === 'active' && d.online).length
  const totalPendingTx = sum(biz.devices, (d) => d.pendingTransactions)
  const totalPendingMv = sum(biz.devices, (d) => d.pendingStockMovements)

  const inspectedDevice = useMemo(
    () => (inspectDeviceId ? biz.devices.find((d) => d.id === inspectDeviceId) ?? null : null),
    [biz.devices, inspectDeviceId],
  )

  const handleApprove = (d: Device) => {
    approveDevice(d.id)
    toast('Device authorised', `${d.name} is now active and synchronised to its assigned shop.`)
  }

  const handleRevoke = () => {
    if (!revokingDevice) return
    const isDemoTerminal = revokingDevice.id === posSession.deviceId
    revokeDevice(revokingDevice.id)
    toast(
      'Device access revoked',
      isDemoTerminal
        ? `${revokingDevice.name} revoked — Desktop POS is now locked until re-authorised.`
        : `${revokingDevice.name} can no longer sync with Perus Cloud.`,
      'warning',
    )
  }

  const columns: Column<Device>[] = [
    {
      key: 'name',
      header: 'Device',
      sortBy: (d) => d.name,
      render: (d) => {
        const isCurrent = d.id === posSession.deviceId
        return (
          <div className="min-w-[200px]">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-medium text-ink-900">{d.name}</span>
              {d.kind !== 'pos' && <Badge tone="info">{KIND_LABELS[d.kind]}</Badge>}
              {isCurrent && <Badge tone="brand">This computer</Badge>}
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-ink-400">
              <span className="font-mono text-ink-600">{d.hardwareId}</span>
              <span>· {d.platform} v{d.appVersion}</span>
              {d.status === 'pending' && d.pairingCode && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    setPairingDevice(d)
                  }}
                  className="inline-flex items-center gap-1 rounded bg-warning-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-warning-700 hover:bg-warning-100"
                >
                  <KeyRound className="h-3 w-3" />
                  {d.pairingCode}
                </button>
              )}
            </div>
          </div>
        )
      },
    },
    {
      key: 'hierarchy',
      header: 'Location & Shop',
      sortBy: (d) => shopMap.get(d.shopId)?.name ?? '',
      render: (d) => {
        const sh = shopMap.get(d.shopId)
        const loc = sh ? locMap.get(sh.locationId) : undefined
        return (
          <div className="text-xs min-w-[165px]">
            <div className="font-medium text-ink-900">{sh?.name ?? d.shopId}</div>
            <div className="text-ink-500">{loc?.name ?? '—'}</div>
          </div>
        )
      },
    },
    {
      key: 'status',
      header: 'Auth status',
      sortBy: (d) => d.status,
      render: (d) => {
        const meta = STATUS_META[d.status]
        return (
          <Badge tone={meta.tone} dot>
            {meta.label}
          </Badge>
        )
      },
    },
    {
      key: 'network',
      header: 'Cloud & LAN',
      sortBy: (d) => (d.online ? 2 : d.lan === 'connected' ? 1 : 0),
      render: (d) => (
        <div className="flex flex-col gap-1">
          <Badge tone={d.online ? 'success' : 'warning'} dot>
            {d.online ? 'Cloud online' : 'Internet offline'}
          </Badge>
          <span className="text-[11px] text-ink-500">
            {d.lan === 'connected'
              ? 'LAN gateway connected'
              : d.lan === 'unavailable'
                ? 'Gateway unavailable'
                : 'Standalone'}
          </span>
        </div>
      ),
    },
    {
      key: 'pending',
      header: 'Pending queue',
      align: 'right',
      sortBy: (d) => d.pendingTransactions + d.pendingStockMovements,
      render: (d) =>
        d.pendingTransactions > 0 || d.pendingStockMovements > 0 ? (
          <div className="text-right tabular">
            <Badge tone="warning">{d.pendingTransactions} tx</Badge>
            <div className="mt-0.5 text-[11px] text-ink-500">{d.pendingStockMovements} stock mv</div>
          </div>
        ) : (
          <span className="text-xs text-ink-400 tabular">Synced</span>
        ),
    },
    {
      key: 'db',
      header: 'Local DB & sync',
      align: 'right',
      sortBy: (d) => d.lastSyncAt ?? '',
      render: (d) => (
        <div className="text-right text-xs">
          <div className="text-ink-800">{relative(d.lastSyncAt)}</div>
          <div className="text-[11px] text-ink-400 tabular">
            DB {d.localDb.status} · {d.localDb.sizeMb} MB
          </div>
        </div>
      ),
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (d) => (
        <div className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
          {d.status === 'pending' && (
            <>
              <Button variant="outline" size="xs" onClick={() => setPairingDevice(d)}>
                <KeyRound className="h-3 w-3" />
                Code
              </Button>
              <Button variant="primary" size="xs" onClick={() => handleApprove(d)}>
                <CheckCircle2 className="h-3 w-3" />
                Approve
              </Button>
            </>
          )}
          <Button variant="ghost" size="xs" aria-label={`Edit ${d.name}`} onClick={() => setRenamingDevice(d)}>
            <Pencil className="h-3.5 w-3.5" />
          </Button>
          {d.status !== 'revoked' && (
            <Button
              variant="ghost"
              size="xs"
              className="text-danger-600 hover:bg-danger-50"
              aria-label={`Revoke ${d.name}`}
              onClick={() => setRevokingDevice(d)}
            >
              <ShieldBan className="h-3.5 w-3.5" />
              Revoke
            </Button>
          )}
        </div>
      ),
    },
  ]

  return (
    <div className="space-y-5">
      <PageHeader
        breadcrumbs={[{ label: 'Perus Cloud', href: '/cloud' }, { label: 'POS Devices' }]}
        title="POS Devices"
        description="Register and authorise individual POS computers per shop, monitor per-device sync queues, local database health and LAN gateway connectivity."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                startDeviceSetup()
                router.push('/pos/setup')
              }}
            >
              <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
              Desktop setup wizard
            </Button>
            <Button variant="primary" size="sm" onClick={() => setRegisterOpen(true)}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Register POS device
            </Button>
          </div>
        }
      />

      {!connectivity.deviceAuthorised && (
        <AlertBanner
          tone="danger"
          title="The active demo Desktop POS computer is currently revoked"
          description="Register a new POS device to issue a 6-digit pairing code or launch the Desktop POS setup wizard to re-authorise."
          action={
            <div className="flex items-center gap-2">
              <Button variant="outline" size="xs" onClick={() => setRegisterOpen(true)}>
                Generate pairing code
              </Button>
              <Link
                href="/pos"
                className="inline-flex h-7 items-center rounded-md bg-ink-900 px-2.5 text-xs font-medium text-white hover:bg-ink-800"
              >
                Open Desktop POS
              </Link>
            </div>
          }
        />
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Authorised devices"
          value={String(activeCount)}
          sublabel={`Across ${biz.locations.length} locations & ${biz.shops.length} shops`}
          icon={<Monitor className="h-4 w-4" />}
        />
        <StatCard
          label="Cloud connected"
          value={`${onlineCount} / ${activeCount}`}
          sublabel={`${activeCount - onlineCount} operating offline or LAN-only`}
          icon={onlineCount > 0 ? <Wifi className="h-4 w-4 text-brand-500" /> : <WifiOff className="h-4 w-4 text-ink-400" />}
        />
        <StatCard
          label="Pending transactions"
          value={String(totalPendingTx)}
          sublabel="Queued on offline computers"
          icon={<UploadCloud className="h-4 w-4 text-warning-500" />}
        />
        <StatCard
          label="Pending stock movements"
          value={String(totalPendingMv)}
          sublabel="Local projections awaiting upload"
          icon={<Database className="h-4 w-4 text-ink-400" />}
        />
      </div>

      <div className="flex flex-wrap items-center gap-2.5">
        <SearchInput value={search} onChange={setSearch} placeholder="Search device, hardware ID, location or shop…" className="min-w-[240px] max-w-sm" />
        <Select
          aria-label="Filter by location"
          value={locationFilter}
          onChange={(e) => {
            setLocationFilter(e.target.value)
            setShopFilter('all')
          }}
          className="w-auto min-w-[165px]"
        >
          <option value="all">All locations ({biz.locations.length})</option>
          {biz.locations.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </Select>
        <Select aria-label="Filter by shop" value={shopFilter} onChange={(e) => setShopFilter(e.target.value)} className="w-auto min-w-[175px]">
          <option value="all">All shops ({shopsForFilter.length})</option>
          {shopsForFilter.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </Select>
        <Select aria-label="Filter by status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)} className="w-auto min-w-[145px]">
          <option value="all">All statuses</option>
          <option value="active">Authorised</option>
          <option value="pending">Pending setup</option>
          <option value="revoked">Revoked</option>
        </Select>
      </div>

      <DataTable
        rows={filtered}
        columns={columns}
        rowKey={(d) => d.id}
        onRowClick={(d) => setInspectDeviceId(d.id)}
        caption="Registered POS devices"
        empty={
          <EmptyState
            icon={<Monitor className="h-5 w-5" />}
            title="No devices match your filters"
            description="Register a new POS device to issue a 6-digit pairing code."
            action={
              <Button variant="primary" size="sm" onClick={() => setRegisterOpen(true)}>
                <Plus className="h-3.5 w-3.5" />
                Register POS device
              </Button>
            }
          />
        }
      />

      {/* Device Telemetry & Sync History Drawer */}
      {inspectedDevice && (
        <DeviceDetailDrawer
          device={inspectedDevice}
          isCurrent={inspectedDevice.id === posSession.deviceId}
          shopName={shopMap.get(inspectedDevice.shopId)?.name ?? inspectedDevice.shopId}
          location={shopMap.get(inspectedDevice.shopId) ? locMap.get(shopMap.get(inspectedDevice.shopId)!.locationId) : undefined}
          onRename={() => {
            setRenamingDevice(inspectedDevice)
            setInspectDeviceId(null)
          }}
          onRevoke={() => {
            setRevokingDevice(inspectedDevice)
            setInspectDeviceId(null)
          }}
          onApprove={() => handleApprove(inspectedDevice)}
          onClose={() => setInspectDeviceId(null)}
        />
      )}

      {registerOpen && (
        <RegisterDeviceModal
          onClose={() => setRegisterOpen(false)}
          onCreated={(dev) => {
            setRegisterOpen(false)
            setPairingDevice(dev)
          }}
          createPendingDevice={createPendingDevice}
        />
      )}

      {pairingDevice && (
        <PairingCodeModal
          device={biz.devices.find((x) => x.id === pairingDevice.id) ?? pairingDevice}
          shopName={shopMap.get(pairingDevice.shopId)?.name ?? pairingDevice.shopId}
          locationName={
            shopMap.get(pairingDevice.shopId)
              ? locMap.get(shopMap.get(pairingDevice.shopId)!.locationId)?.name
              : undefined
          }
          onApprove={() => {
            handleApprove(pairingDevice)
            setPairingDevice(null)
          }}
          onClose={() => setPairingDevice(null)}
        />
      )}

      {renamingDevice && (
        <RenameDeviceModal
          device={renamingDevice}
          onSave={(name, shopId) => {
            renameDevice(renamingDevice.id, name, shopId)
            toast('Device updated', `${name} · ${shopMap.get(shopId)?.name ?? shopId}`)
            setRenamingDevice(null)
          }}
          onClose={() => setRenamingDevice(null)}
        />
      )}

      <ConfirmDialog
        open={!!revokingDevice}
        onClose={() => setRevokingDevice(null)}
        onConfirm={handleRevoke}
        title={`Revoke ${revokingDevice?.name ?? 'device'}?`}
        message={
          revokingDevice?.id === posSession.deviceId
            ? 'This is the active demo Desktop POS computer. Revoking access immediately locks Desktop POS until re-authorised.'
            : 'This computer will be blocked from synchronising new transactions, stock movements or downloading shop configuration.'
        }
        confirmLabel="Revoke access"
        variant="danger"
      >
        {revokingDevice && (
          <div className="rounded-md border border-line bg-ink-50 px-3 py-2 font-mono text-xs text-ink-700">
            Device ID: {revokingDevice.id} · Hardware: {revokingDevice.hardwareId}
          </div>
        )}
      </ConfirmDialog>
    </div>
  )
}

/* ================================================================== */
/* Device Sync & Telemetry Detail Drawer                               */
/* ================================================================== */

function DeviceDetailDrawer({
  device,
  isCurrent,
  shopName,
  location,
  onRename,
  onRevoke,
  onApprove,
  onClose,
}: {
  device: Device
  isCurrent: boolean
  shopName: string
  location?: { name: string; city: string; gateway?: { name: string; ip: string; status: 'online' | 'offline' } }
  onRename: () => void
  onRevoke: () => void
  onApprove: () => void
  onClose: () => void
}) {
  const biz = useBiz()
  const meta = STATUS_META[device.status]

  return (
    <Drawer
      open
      onClose={onClose}
      title={device.name}
      description={`${biz.business.name} › ${location?.name ?? 'Location'} › ${shopName}`}
      footer={
        <>
          <Button variant="outline" onClick={onRename}>
            <Pencil className="h-3.5 w-3.5" />
            Rename / reassign
          </Button>
          {device.status === 'pending' && (
            <Button variant="primary" onClick={onApprove}>
              <CheckCircle2 className="h-3.5 w-3.5" />
              Approve device
            </Button>
          )}
          {device.status !== 'revoked' && (
            <Button variant="danger" onClick={onRevoke}>
              <ShieldBan className="h-3.5 w-3.5" />
              Revoke
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-5">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={meta.tone} dot>
            {meta.label}
          </Badge>
          <Badge tone={device.online ? 'success' : 'warning'} dot>
            {device.online ? 'Connected to cloud' : 'Internet offline'}
          </Badge>
          <Badge tone={device.lan === 'connected' ? 'brand' : device.lan === 'unavailable' ? 'warning' : 'neutral'} dot>
            {device.lan === 'connected'
              ? 'Local network connected'
              : device.lan === 'unavailable'
                ? 'Local gateway unavailable'
                : 'Standalone'}
          </Badge>
          {isCurrent && <Badge tone="ink">Active demo computer</Badge>}
        </div>

        {/* Device identity & isolation binding */}
        <div className="rounded-lg border border-line bg-ink-50/50 p-3.5 text-xs space-y-2">
          <p className="font-semibold text-ink-900">Device identity &amp; shop binding</p>
          <div className="flex justify-between">
            <span className="text-ink-500">Unique Device ID</span>
            <span className="font-mono text-ink-900">{device.id}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-ink-500">Hardware ID</span>
            <span className="font-mono text-ink-900">{device.hardwareId}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-ink-500">Assigned business</span>
            <span className="font-medium text-ink-900">{biz.business.name}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-ink-500">Assigned location</span>
            <span className="font-medium text-ink-900">{location?.name ?? '—'}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-ink-500">Assigned shop (exclusive sync scope)</span>
            <span className="font-semibold text-brand-700">{shopName}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-ink-500">Platform &amp; role</span>
            <span className="text-ink-900">
              {KIND_LABELS[device.kind]} · {device.platform} v{device.appVersion}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-ink-500">Registered</span>
            <span className="text-ink-700">{date(device.registeredAt)}</span>
          </div>
        </div>

        {/* Sync & local DB status */}
        <div className="grid grid-cols-2 gap-2.5 text-xs">
          <div className="rounded-lg border border-line bg-surface p-3">
            <p className="text-ink-500">Pending transactions</p>
            <p className="mt-1 text-lg font-semibold text-ink-900 tabular">{device.pendingTransactions}</p>
            <p className="text-[11px] text-ink-400">Waiting on device</p>
          </div>
          <div className="rounded-lg border border-line bg-surface p-3">
            <p className="text-ink-500">Pending stock movements</p>
            <p className="mt-1 text-lg font-semibold text-ink-900 tabular">{device.pendingStockMovements}</p>
            <p className="text-[11px] text-ink-400">Local projections</p>
          </div>
          <div className="rounded-lg border border-line bg-surface p-3">
            <p className="text-ink-500">Last successful sync</p>
            <p className="mt-1 text-sm font-semibold text-ink-900">{relative(device.lastSyncAt)}</p>
            <p className="text-[11px] text-ink-400">{device.lastSyncAt ? dateTime(device.lastSyncAt) : 'Never'}</p>
          </div>
          <div className="rounded-lg border border-line bg-surface p-3">
            <p className="text-ink-500">Local database</p>
            <p className="mt-1 text-sm font-semibold text-brand-700 capitalize">{device.localDb.status}</p>
            <p className="text-[11px] text-ink-400 tabular">
              {device.localDb.sizeMb} MB · {device.localDb.schema}
            </p>
          </div>
        </div>

        {location?.gateway && (
          <div className="flex items-start gap-2.5 rounded-lg border border-line bg-canvas p-3 text-xs">
            <Network className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" aria-hidden="true" />
            <div>
              <p className="font-semibold text-ink-900">{location.gateway.name}</p>
              <p className="text-ink-500">
                LAN IP <span className="font-mono">{location.gateway.ip}</span> · Gateway is{' '}
                <strong>{location.gateway.status}</strong>.
              </p>
            </div>
          </div>
        )}

        {/* Sync & Error History */}
        <div>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-ink-500">
            Synchronisation &amp; error history
          </h3>
          {device.syncHistory.length === 0 ? (
            <p className="rounded-lg border border-line p-3 text-xs text-ink-500">
              No synchronisation events recorded yet for this device.
            </p>
          ) : (
            <ul className="divide-y divide-line rounded-lg border border-line">
              {device.syncHistory.map((ev) => (
                <li key={ev.id} className="flex items-start justify-between gap-3 px-3 py-2.5 text-xs">
                  <div className="flex items-start gap-2">
                    {ev.status === 'failed' ? (
                      <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-danger-500" aria-hidden="true" />
                    ) : ev.status === 'success' ? (
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand-500" aria-hidden="true" />
                    ) : (
                      <RefreshCw className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-400" aria-hidden="true" />
                    )}
                    <span className="text-ink-800">{ev.message}</span>
                  </div>
                  <span className="shrink-0 text-[11px] text-ink-400 tabular">{relative(ev.at)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Drawer>
  )
}

/* ================================================================== */
/* Register POS Device Modal (Location → Shop cascading)               */
/* ================================================================== */

function RegisterDeviceModal({
  onClose,
  onCreated,
  createPendingDevice,
}: {
  onClose: () => void
  onCreated: (dev: Device) => void
  createPendingDevice: (name: string, shopId: string, kind?: DeviceKind) => Device
}) {
  const biz = useBiz()
  const cloudLoc = useApp((s) => s.cloud.locationId)
  const cloudShop = useApp((s) => s.cloud.shopId)

  const [locationId, setLocationId] = useState(
    cloudLoc !== 'all' ? cloudLoc : biz.locations[0]?.id ?? '',
  )
  const locShops = useMemo(() => shopsInLocation(biz, locationId), [biz, locationId])
  const [shopId, setShopId] = useState(
    cloudShop !== 'all' && locShops.some((s) => s.id === cloudShop) ? cloudShop : locShops[0]?.id ?? biz.shops[0]?.id ?? '',
  )
  const [name, setName] = useState('')
  const [kind, setKind] = useState<DeviceKind>('pos')

  useEffect(() => {
    const next = shopsInLocation(biz, locationId)
    if (next.length && !next.some((s) => s.id === shopId)) setShopId(next[0]!.id)
  }, [biz, locationId, shopId])

  const handleSubmit = () => {
    if (!name.trim()) {
      toast('Enter a device name', undefined, 'error')
      return
    }
    if (!shopId) {
      toast('Select a shop', undefined, 'error')
      return
    }
    const dev = createPendingDevice(name.trim(), shopId, kind)
    toast('Pairing code generated', `${dev.name} · Code ${dev.pairingCode}`)
    onCreated(dev)
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Register POS device"
      description="Bind a new computer to a specific location and shop, and issue a one-time 6-digit pairing code."
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={handleSubmit}>
            Generate pairing code
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Physical location" htmlFor="reg-dev-loc" required>
          <Select id="reg-dev-loc" value={locationId} onChange={(e) => setLocationId(e.target.value)}>
            {biz.locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name} ({l.city})
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Assigned shop (exclusive sync scope)" htmlFor="reg-dev-shop" required>
          <Select id="reg-dev-shop" value={shopId} onChange={(e) => setShopId(e.target.value)}>
            {locShops.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name} ({b.code})
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Device name" htmlFor="reg-dev-name" required hint="e.g. POS 03 · Main Counter or KDS 02 · Grill.">
          <Input
            id="reg-dev-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={`POS 0${biz.devices.filter((d) => d.shopId === shopId).length + 1} · Counter`}
            autoFocus
          />
        </Field>
        <Field label="Device type" htmlFor="reg-dev-kind">
          <Select id="reg-dev-kind" value={kind} onChange={(e) => setKind(e.target.value as DeviceKind)}>
            <option value="pos">Point of Sale Terminal</option>
            {biz.business.industry === 'restaurant' && <option value="kds">Kitchen Display (KDS)</option>}
            <option value="back_office">Back-office PC</option>
          </Select>
        </Field>
      </div>
    </Modal>
  )
}

/* ================================================================== */
/* Pairing Code Modal                                                  */
/* ================================================================== */

function PairingCodeModal({
  device,
  shopName,
  locationName,
  onApprove,
  onClose,
}: {
  device: Device
  shopName: string
  locationName?: string
  onApprove: () => void
  onClose: () => void
}) {
  const [copied, setCopied] = useState(false)

  const copyCode = async () => {
    if (!device.pairingCode) return
    try {
      await navigator.clipboard.writeText(device.pairingCode.replace(/\s/g, ''))
      setCopied(true)
      toast('Pairing code copied', device.pairingCode, 'info')
      setTimeout(() => setCopied(false), 2000)
    } catch {
      toast('Copy unavailable', `Enter ${device.pairingCode} manually.`, 'info')
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Authorise Desktop POS computer"
      description={`${device.name} · ${locationName ? `${locationName} › ` : ''}${shopName}`}
      size="md"
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          {device.status === 'pending' ? (
            <Button variant="outline" size="sm" onClick={onApprove}>
              <CheckCircle2 className="h-3.5 w-3.5" />
              Approve directly
            </Button>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-2">
            <Link
              href="/pos/setup"
              className="inline-flex h-9 items-center rounded-md border border-line-strong bg-surface px-3.5 text-sm font-medium text-ink-800 hover:bg-ink-50"
            >
              Launch Desktop Setup
            </Link>
            <Button variant="primary" onClick={onClose}>
              Done
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="rounded-xl border border-brand-200 bg-brand-50/50 p-5 text-center">
          <p className="text-xs font-medium uppercase tracking-wider text-brand-800">6-Digit Pairing Code</p>
          <p className="mt-2 font-mono text-4xl font-bold tracking-[0.22em] text-ink-900 tabular">
            {device.pairingCode ?? 'PAIRED'}
          </p>
          <div className="mt-3 flex items-center justify-center gap-2">
            <Button variant="outline" size="xs" onClick={copyCode} disabled={!device.pairingCode}>
              {copied ? <Check className="h-3.5 w-3.5 text-brand-600" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? 'Copied' : 'Copy code'}
            </Button>
            <span className="font-mono text-[11px] text-ink-500">HW: {device.hardwareId}</span>
          </div>
        </div>

        <div className="space-y-2 rounded-lg border border-line bg-ink-50/40 p-3.5 text-xs text-ink-700">
          <p className="font-semibold text-ink-900">Next steps on the counter computer</p>
          <ol className="list-decimal space-y-1.5 pl-4">
            <li>Install and open Perus Desktop POS on the till computer.</li>
            <li>Sign in with an authorised setup account or claim this pending device using code <strong>{device.pairingCode}</strong>.</li>
            <li>Initial synchronisation downloads <strong>{shopName}</strong>&apos;s catalogue, prices, stock ledger and staff permissions for offline selling.</li>
          </ol>
        </div>
      </div>
    </Modal>
  )
}

/* ================================================================== */
/* Rename / Reassign Shop Modal                                        */
/* ================================================================== */

function RenameDeviceModal({
  device,
  onSave,
  onClose,
}: {
  device: Device
  onSave: (name: string, shopId: string) => void
  onClose: () => void
}) {
  const biz = useBiz()
  const locMap = useMemo(() => new Map(biz.locations.map((l) => [l.id, l])), [biz.locations])
  const [name, setName] = useState(device.name)
  const [shopId, setShopId] = useState(device.shopId)

  return (
    <Modal
      open
      onClose={onClose}
      title="Rename or reassign computer"
      description={`Device ID ${device.id} · Hardware ${device.hardwareId}`}
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            onClick={() => {
              if (!name.trim()) {
                toast('Device name is required', undefined, 'error')
                return
              }
              onSave(name.trim(), shopId)
            }}
          >
            Save device
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Device name" htmlFor="ren-dev-name" required>
          <Input id="ren-dev-name" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Assigned location › shop" htmlFor="ren-dev-shop" required hint="Reassigning a computer triggers a fresh shop database sync.">
          <Select id="ren-dev-shop" value={shopId} onChange={(e) => setShopId(e.target.value)}>
            {biz.shops.map((s) => (
              <option key={s.id} value={s.id}>
                {locMap.get(s.locationId)?.name ?? 'Location'} › {s.name} ({s.code})
              </option>
            ))}
          </Select>
        </Field>
      </div>
    </Modal>
  )
}
