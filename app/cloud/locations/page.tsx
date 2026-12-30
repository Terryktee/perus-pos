'use client'

import Link from 'next/link'
import { useEffect, useMemo, useState } from 'react'
import {
  Building2,
  ChevronDown,
  ChevronRight,
  Clock,
  MapPin,
  Monitor,
  Network,
  Pencil,
  Phone,
  Plus,
  Server,
  Store,
  TrendingUp,
  UserCheck,
  Users,
  Wifi,
  WifiOff,
} from 'lucide-react'
import { useApp, useBiz } from '@/lib/store'
import { byLocation, byShop, cloudDataset, filterTx } from '@/lib/analytics'
import { devicesInLocation, devicesInShop, shopsInLocation } from '@/lib/hierarchy'
import { gateway } from '@/lib/mock/common'
import { money, percent, rangeFromPreset, relative } from '@/lib/format'
import { cn, round2, sum, uid } from '@/lib/utils'
import type { Location, Shop } from '@/lib/types'
import { EmptyState, PageHeader, Tabs, toast } from '@/components/ui/feedback'
import { Card, StatCard } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { DataTable, type Column } from '@/components/ui/table'
import { Modal } from '@/components/ui/dialog'
import { Field, Input, SearchInput, Select, Switch } from '@/components/ui/input'

export default function CloudLocationsAndShopsPage() {
  const biz = useBiz()
  const mutate = useApp((s) => s.mutate)

  const [view, setView] = useState<'hierarchy' | 'shops'>('hierarchy')
  const [search, setSearch] = useState('')
  const [locationFilter, setLocationFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all')
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})

  const [creatingLocation, setCreatingLocation] = useState(false)
  const [editingLocation, setEditingLocation] = useState<Location | null>(null)
  const [creatingShopForLoc, setCreatingShopForLoc] = useState<string | null>(null)
  const [editingShop, setEditingShop] = useState<Shop | null>(null)

  useEffect(() => {
    setSearch('')
    setLocationFilter('all')
    setStatusFilter('all')
    setCollapsed({})
    setCreatingLocation(false)
    setEditingLocation(null)
    setCreatingShopForLoc(null)
    setEditingShop(null)
  }, [biz.business.id])

  const empMap = useMemo(() => new Map(biz.employees.map((e) => [e.id, e])), [biz.employees])
  const locMap = useMemo(() => new Map(biz.locations.map((l) => [l.id, l])), [biz.locations])

  const { shopSales30d, locSales30d } = useMemo(() => {
    const { synced } = cloudDataset(biz)
    const txs30 = filterTx(synced, rangeFromPreset('30d'), 'all')
    return {
      shopSales30d: new Map(byShop(txs30, biz).map((b) => [b.key, b])),
      locSales30d: new Map(byLocation(txs30, biz).map((l) => [l.key, l])),
    }
  }, [biz])

  const filteredShops = useMemo(() => {
    const q = search.trim().toLowerCase()
    return biz.shops.filter((s) => {
      if (locationFilter !== 'all' && s.locationId !== locationFilter) return false
      if (statusFilter !== 'all' && s.status !== statusFilter) return false
      if (!q) return true
      const locName = locMap.get(s.locationId)?.name.toLowerCase() ?? ''
      const mgr = s.managerId ? empMap.get(s.managerId)?.name.toLowerCase() ?? '' : ''
      return (
        s.name.toLowerCase().includes(q) ||
        s.code.toLowerCase().includes(q) ||
        s.kind.toLowerCase().includes(q) ||
        s.city.toLowerCase().includes(q) ||
        locName.includes(q) ||
        mgr.includes(q)
      )
    })
  }, [biz.shops, locationFilter, statusFilter, search, locMap, empMap])

  const total30dSales = round2(sum([...shopSales30d.values()], (b) => b.value))
  const onlineGateways = biz.locations.filter((l) => l.gateway?.status === 'online').length
  const configuredGateways = biz.locations.filter((l) => !!l.gateway).length
  const totalActiveDevices = biz.devices.filter((d) => d.status === 'active').length
  const totalOnlineDevices = biz.devices.filter((d) => d.status === 'active' && d.online).length

  const toggleGatewayStatus = (loc: Location) => {
    if (!loc.gateway) return
    const nextStatus = loc.gateway.status === 'online' ? 'offline' : 'online'
    mutate((draft) => {
      const target = draft.locations.find((l) => l.id === loc.id)
      if (!target?.gateway) return
      target.gateway.status = nextStatus
      target.gateway.lastSeenAt = new Date().toISOString()
      const locShopIds = new Set(draft.shops.filter((s) => s.locationId === loc.id).map((s) => s.id))
      for (const dev of draft.devices) {
        if (locShopIds.has(dev.shopId) && dev.status === 'active') {
          dev.lan = nextStatus === 'online' ? 'connected' : 'unavailable'
        }
      }
    })
    toast(
      nextStatus === 'online' ? 'Local gateway online' : 'Local gateway offline',
      `${loc.gateway.name} (${loc.gateway.ip}) is now ${nextStatus}.`,
      nextStatus === 'online' ? 'success' : 'warning',
    )
  }

  const shopColumns: Column<Shop>[] = [
    {
      key: 'name',
      header: 'Shop',
      sortBy: (s) => s.name,
      render: (s) => (
        <div className="min-w-[200px]">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium text-ink-900">{s.name}</span>
            <span className="font-mono text-[11px] text-ink-400">{s.code}</span>
            {s.isMain && <Badge tone="brand">Main</Badge>}
          </div>
          <p className="text-xs text-ink-500">
            {s.kind} · {s.address}
          </p>
        </div>
      ),
    },
    {
      key: 'location',
      header: 'Location',
      sortBy: (s) => locMap.get(s.locationId)?.name ?? '',
      render: (s) => {
        const loc = locMap.get(s.locationId)
        return (
          <div className="text-xs">
            <div className="font-medium text-ink-800">{loc?.name ?? '—'}</div>
            <div className="text-ink-400">{loc?.city}</div>
          </div>
        )
      },
    },
    {
      key: 'manager',
      header: 'Shop manager',
      sortBy: (s) => (s.managerId ? empMap.get(s.managerId)?.name ?? '' : ''),
      render: (s) => (
        <span className="text-xs font-medium text-ink-700">
          {s.managerId ? empMap.get(s.managerId)?.name ?? '—' : <span className="text-ink-400">Unassigned</span>}
        </span>
      ),
    },
    {
      key: 'devices',
      header: 'POS devices',
      align: 'center',
      sortBy: (s) => devicesInShop(biz, s.id).filter((d) => d.status === 'active').length,
      render: (s) => {
        const devs = devicesInShop(biz, s.id).filter((d) => d.status === 'active')
        const online = devs.filter((d) => d.online).length
        return (
          <div className="inline-flex flex-col items-center text-xs tabular">
            <Badge tone={devs.length > 0 ? 'neutral' : 'warning'}>{devs.length} POS</Badge>
            {devs.length > 0 && <span className="mt-0.5 text-[10px] text-ink-400">{online} online</span>}
          </div>
        )
      },
    },
    {
      key: 'sales30d',
      header: '30-day sales',
      align: 'right',
      sortBy: (s) => shopSales30d.get(s.id)?.value ?? 0,
      render: (s) => {
        const stat = shopSales30d.get(s.id)
        return (
          <div className="text-right tabular">
            <div className="font-semibold text-ink-900">{money(stat?.value ?? 0)}</div>
            <div className="text-[11px] text-ink-400">
              {stat?.count ?? 0} tx · {percent(stat?.share ?? 0, 0)}
            </div>
          </div>
        )
      },
    },
    {
      key: 'status',
      header: 'Status',
      align: 'center',
      sortBy: (s) => s.status,
      render: (s) => (
        <Badge tone={s.status === 'active' ? 'success' : 'neutral'} dot>
          {s.status === 'active' ? 'Active' : 'Inactive'}
        </Badge>
      ),
    },
    {
      key: 'edit',
      header: '',
      align: 'right',
      render: (s) => (
        <Button
          variant="ghost"
          size="xs"
          onClick={(e) => {
            e.stopPropagation()
            setEditingShop(s)
          }}
        >
          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
          Edit
        </Button>
      ),
    },
  ]

  return (
    <div className="space-y-5">
      <PageHeader
        breadcrumbs={[{ label: 'Perus Cloud', href: '/cloud' }, { label: 'Locations & Shops' }]}
        title="Locations & Shops"
        description={`Business hierarchy for ${biz.business.name}: Business → Physical Locations → Shops → POS Devices. Each location can run a local branch gateway for offline LAN sharing.`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => setCreatingShopForLoc(biz.locations[0]?.id ?? '')} disabled={!biz.locations.length}>
              <Store className="h-3.5 w-3.5" aria-hidden="true" />
              Add shop
            </Button>
            <Button variant="primary" size="sm" onClick={() => setCreatingLocation(true)}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Add location
            </Button>
          </div>
        }
      />

      {/* Hierarchy KPIs */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Physical locations"
          value={String(biz.locations.length)}
          sublabel={`${onlineGateways}/${configuredGateways} local gateways online`}
          icon={<MapPin className="h-4 w-4 text-brand-500" />}
        />
        <StatCard
          label="Operating shops"
          value={String(biz.shops.length)}
          sublabel={`${biz.shops.filter((s) => s.status === 'active').length} active across locations`}
          icon={<Store className="h-4 w-4" />}
        />
        <StatCard
          label="Registered POS devices"
          value={String(totalActiveDevices)}
          sublabel={`${totalOnlineDevices} online · ${totalActiveDevices - totalOnlineDevices} offline`}
          icon={<Monitor className="h-4 w-4" />}
        />
        <StatCard
          label="Combined 30-day sales"
          value={money(total30dSales)}
          sublabel="Synced transactions only"
          icon={<TrendingUp className="h-4 w-4 text-brand-500" />}
        />
      </div>

      {/* View switch */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs
          value={view}
          onChange={setView}
          items={[
            { key: 'hierarchy', label: 'Hierarchy view', count: biz.locations.length },
            { key: 'shops', label: 'All shops table', count: biz.shops.length },
          ]}
        />
        <div className="flex items-center gap-2 text-xs text-ink-500">
          <Building2 className="h-3.5 w-3.5 text-ink-400" aria-hidden="true" />
          <span>{biz.business.name}</span>
          <ChevronRight className="h-3 w-3 text-ink-400" aria-hidden="true" />
          <span>{biz.locations.length} locations</span>
          <ChevronRight className="h-3 w-3 text-ink-400" aria-hidden="true" />
          <span>{biz.shops.length} shops</span>
          <ChevronRight className="h-3 w-3 text-ink-400" aria-hidden="true" />
          <span>{totalActiveDevices} active devices</span>
        </div>
      </div>

      {/* HIERARCHY VIEW */}
      {view === 'hierarchy' && (
        <div className="space-y-4">
          {biz.locations.map((loc) => {
            const locShops = shopsInLocation(biz, loc.id)
            const locDevs = devicesInLocation(biz, loc.id).filter((d) => d.status !== 'revoked')
            const locStat = locSales30d.get(loc.id)
            const locMgr = loc.managerId ? empMap.get(loc.managerId) : undefined
            const isCollapsed = !!collapsed[loc.id]
            const pendingInLoc = locDevs.reduce((acc, d) => acc + d.pendingTransactions, 0)

            return (
              <Card key={loc.id} padded={false} className="overflow-hidden">
                {/* Location Header */}
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line bg-ink-50/60 px-4 py-3.5 sm:px-5">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <button
                      type="button"
                      aria-expanded={!isCollapsed}
                      aria-label={`${isCollapsed ? 'Expand' : 'Collapse'} ${loc.name}`}
                      onClick={() => setCollapsed((c) => ({ ...c, [loc.id]: !c[loc.id] }))}
                      className="mt-0.5 rounded p-1 text-ink-500 hover:bg-ink-100 hover:text-ink-900"
                    >
                      {isCollapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                    </button>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <MapPin className="h-4 w-4 shrink-0 text-brand-600" aria-hidden="true" />
                        <h2 className="text-sm font-semibold text-ink-900">{loc.name}</h2>
                        <span className="font-mono text-[11px] text-ink-400">{loc.code}</span>
                        <Badge tone={loc.status === 'active' ? 'success' : 'neutral'} dot>
                          {loc.status === 'active' ? 'Active location' : 'Inactive'}
                        </Badge>
                        {pendingInLoc > 0 && (
                          <Badge tone="warning">{pendingInLoc} pending tx</Badge>
                        )}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink-500">
                        <span>{loc.address}</span>
                        <span className="tabular">{loc.phone}</span>
                        <span>
                          Location manager: <strong className="font-medium text-ink-700">{locMgr?.name ?? 'Unassigned'}</strong>
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="mr-2 text-right tabular">
                      <p className="text-[11px] text-ink-500">30-day synced sales</p>
                      <p className="text-sm font-semibold text-ink-900">{money(locStat?.value ?? 0)}</p>
                    </div>
                    <Button size="xs" variant="outline" onClick={() => setCreatingShopForLoc(loc.id)}>
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      Add shop here
                    </Button>
                    <Button size="xs" variant="ghost" onClick={() => setEditingLocation(loc)}>
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      Edit location
                    </Button>
                  </div>
                </div>

                {!isCollapsed && (
                  <div className="space-y-4 p-4 sm:p-5">
                    {/* Local Location Network / Gateway bar */}
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-canvas/70 px-3.5 py-2.5 text-xs">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Server
                          className={cn(
                            'h-4 w-4 shrink-0',
                            loc.gateway?.status === 'online' ? 'text-brand-600' : loc.gateway ? 'text-warning-700' : 'text-ink-400',
                          )}
                          aria-hidden="true"
                        />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-ink-900">
                              {loc.gateway ? loc.gateway.name : 'No local branch gateway configured'}
                            </span>
                            {loc.gateway ? (
                              <>
                                <Badge tone={loc.gateway.status === 'online' ? 'success' : 'warning'} dot>
                                  {loc.gateway.status === 'online' ? 'Local network online' : 'Local gateway unavailable'}
                                </Badge>
                                <span className="font-mono text-[11px] text-ink-500">
                                  {loc.gateway.ip} · {loc.gateway.hardwareId}
                                </span>
                              </>
                            ) : (
                              <Badge tone="neutral">Standalone devices</Badge>
                            )}
                          </div>
                          <p className="mt-0.5 text-[11px] text-ink-500">
                            {loc.gateway
                              ? loc.gateway.status === 'online'
                                ? `Enables local transaction sharing, shared shop operations, kitchen tickets and local inventory updates across all ${locDevs.length} computers at this location even without internet.`
                                : 'Gateway unreachable — computers at this location operate independently on their local databases until LAN returns.'
                              : 'Each computer at this location syncs directly with Perus Cloud and operates independently when offline.'}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        {loc.gateway ? (
                          <Button size="xs" variant="outline" onClick={() => toggleGatewayStatus(loc)}>
                            <Network className="h-3.5 w-3.5" aria-hidden="true" />
                            {loc.gateway.status === 'online' ? 'Simulate gateway down' : 'Bring gateway online'}
                          </Button>
                        ) : (
                          <Button size="xs" variant="outline" onClick={() => setEditingLocation(loc)}>
                            Configure gateway
                          </Button>
                        )}
                      </div>
                    </div>

                    {/* Shops inside this Location */}
                    {locShops.length === 0 ? (
                      <EmptyState
                        icon={<Store className="h-5 w-5" />}
                        title="No shops at this location yet"
                        description="Create one or more shops (e.g. Main Supermarket, Butchery, Café) inside this physical location."
                        action={
                          <Button size="sm" variant="primary" onClick={() => setCreatingShopForLoc(loc.id)}>
                            <Plus className="h-3.5 w-3.5" />
                            Create first shop
                          </Button>
                        }
                      />
                    ) : (
                      <div className="grid gap-3 md:grid-cols-2">
                        {locShops.map((shop) => {
                          const shopDevs = devicesInShop(biz, shop.id).filter((d) => d.status !== 'revoked')
                          const shopStaff = biz.employees.filter((e) => e.status === 'active' && e.shopIds.includes(shop.id))
                          const shopStat = shopSales30d.get(shop.id)
                          const shopMgr = shop.managerId ? empMap.get(shop.managerId) : undefined

                          return (
                            <div
                              key={shop.id}
                              className="flex flex-col justify-between rounded-lg border border-line bg-surface p-4 shadow-2xs"
                            >
                              <div>
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <Store className="h-3.5 w-3.5 shrink-0 text-brand-600" aria-hidden="true" />
                                      <h3 className="text-sm font-semibold text-ink-900">{shop.name}</h3>
                                      <span className="font-mono text-[11px] text-ink-400">{shop.code}</span>
                                      {shop.isMain && <Badge tone="brand">Main</Badge>}
                                    </div>
                                    <p className="mt-0.5 text-xs text-ink-500">
                                      {shop.kind} · {shop.address}
                                    </p>
                                  </div>
                                  <Button variant="ghost" size="xs" onClick={() => setEditingShop(shop)}>
                                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                                  </Button>
                                </div>

                                <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-ink-600">
                                  <span className="inline-flex items-center gap-1">
                                    <UserCheck className="h-3 w-3 text-ink-400" aria-hidden="true" />
                                    Manager: <strong>{shopMgr?.name ?? 'Unassigned'}</strong>
                                  </span>
                                  <span className="inline-flex items-center gap-1">
                                    <Users className="h-3 w-3 text-ink-400" aria-hidden="true" />
                                    {shopStaff.length} staff
                                  </span>
                                  <span className="inline-flex items-center gap-1">
                                    <Clock className="h-3 w-3 text-ink-400" aria-hidden="true" />
                                    {shop.openingHours}
                                  </span>
                                </div>

                                {/* Nested POS Devices inside this Shop */}
                                <div className="mt-3 rounded-md border border-line bg-ink-50/40 p-2.5">
                                  <div className="mb-1.5 flex items-center justify-between text-[11px]">
                                    <span className="font-semibold text-ink-700">
                                      POS Devices ({shopDevs.length})
                                    </span>
                                    <Link href="/cloud/devices" className="font-medium text-brand-700 hover:underline">
                                      Manage fleet →
                                    </Link>
                                  </div>
                                  {shopDevs.length === 0 ? (
                                    <p className="text-[11px] text-ink-400">No POS computers registered to this shop yet.</p>
                                  ) : (
                                    <ul className="space-y-1.5">
                                      {shopDevs.map((dev) => (
                                        <li key={dev.id} className="flex items-center justify-between gap-2 text-xs">
                                          <div className="flex items-center gap-1.5 min-w-0">
                                            {dev.online ? (
                                              <Wifi className="h-3 w-3 shrink-0 text-brand-600" aria-hidden="true" />
                                            ) : (
                                              <WifiOff className="h-3 w-3 shrink-0 text-warning-700" aria-hidden="true" />
                                            )}
                                            <span className="truncate font-medium text-ink-800">{dev.name}</span>
                                            {dev.kind === 'kds' && <Badge tone="info">KDS</Badge>}
                                          </div>
                                          <div className="flex shrink-0 items-center gap-1.5 text-[11px]">
                                            {dev.status === 'pending' ? (
                                              <Badge tone="warning">Pending {dev.pairingCode}</Badge>
                                            ) : dev.pendingTransactions > 0 ? (
                                              <Badge tone="warning" className="tabular">{dev.pendingTransactions} pending</Badge>
                                            ) : (
                                              <span className="text-ink-400">{relative(dev.lastSyncAt)}</span>
                                            )}
                                          </div>
                                        </li>
                                      ))}
                                    </ul>
                                  )}
                                </div>
                              </div>

                              <div className="mt-3 flex items-center justify-between border-t border-line pt-2.5 text-xs">
                                <span className="text-ink-500">30-day synced sales</span>
                                <span className="font-semibold text-ink-900 tabular">
                                  {money(shopStat?.value ?? 0)}{' '}
                                  <span className="font-normal text-ink-400">({shopStat?.count ?? 0} tx)</span>
                                </span>
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )}
              </Card>
            )
          })}
        </div>
      )}

      {/* FLAT SHOPS TABLE VIEW */}
      {view === 'shops' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <SearchInput value={search} onChange={setSearch} placeholder="Search shop name, code, location or manager…" className="min-w-[220px] max-w-sm" />
            <Select aria-label="Filter by location" value={locationFilter} onChange={(e) => setLocationFilter(e.target.value)} className="w-auto min-w-[175px]">
              <option value="all">All locations ({biz.locations.length})</option>
              {biz.locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </Select>
            <Select aria-label="Filter by status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)} className="w-auto min-w-[140px]">
              <option value="all">All statuses</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </Select>
          </div>

          <DataTable
            rows={filteredShops}
            columns={shopColumns}
            rowKey={(s) => s.id}
            onRowClick={(s) => setEditingShop(s)}
            caption="Shops across all locations"
            empty={
              <EmptyState
                icon={<Store className="h-5 w-5" />}
                title="No shops match your search"
                description="Add a new shop to a location or clear your filters."
              />
            }
          />
        </div>
      )}

      {(creatingLocation || editingLocation) && (
        <LocationFormModal
          location={editingLocation}
          onClose={() => {
            setCreatingLocation(false)
            setEditingLocation(null)
          }}
        />
      )}

      {(creatingShopForLoc !== null || editingShop) && (
        <ShopFormModal
          shop={editingShop}
          defaultLocationId={creatingShopForLoc ?? editingShop?.locationId ?? biz.locations[0]?.id ?? ''}
          onClose={() => {
            setCreatingShopForLoc(null)
            setEditingShop(null)
          }}
        />
      )}
    </div>
  )
}

/* ================================================================== */
/* Add / Edit Location Modal (includes Local Gateway configuration)    */
/* ================================================================== */

function LocationFormModal({ location, onClose }: { location: Location | null; onClose: () => void }) {
  const biz = useBiz()
  const mutate = useApp((s) => s.mutate)
  const isEdit = !!location

  const [name, setName] = useState(location?.name ?? '')
  const [code, setCode] = useState(location?.code ?? '')
  const [city, setCity] = useState(location?.city ?? biz.business.city)
  const [address, setAddress] = useState(location?.address ?? '')
  const [phone, setPhone] = useState(location?.phone ?? '')
  const [managerId, setManagerId] = useState(location?.managerId ?? '')
  const [status, setStatus] = useState<'active' | 'inactive'>(location?.status ?? 'active')
  const [enableGateway, setEnableGateway] = useState(!!location?.gateway)
  const [gwName, setGwName] = useState(location?.gateway?.name ?? '')
  const [gwIp, setGwIp] = useState(location?.gateway?.ip ?? '192.168.10.2')

  const handleSave = () => {
    if (!name.trim()) {
      toast('Location name is required', undefined, 'error')
      return
    }
    const cleanCode = (code.trim() || name.trim().slice(0, 6)).toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 8)
    mutate((draft) => {
      if (isEdit && location) {
        const t = draft.locations.find((l) => l.id === location.id)
        if (!t) return
        t.name = name.trim()
        t.code = cleanCode
        t.city = city.trim() || draft.business.city
        t.address = address.trim()
        t.phone = phone.trim()
        t.managerId = managerId || undefined
        t.status = status
        if (enableGateway) {
          t.gateway = t.gateway
            ? { ...t.gateway, name: gwName.trim() || `${name.trim()} Gateway`, ip: gwIp.trim() || '192.168.10.2' }
            : gateway(uid('gw'), gwName.trim() || `${name.trim()} Gateway`, gwIp.trim() || '192.168.10.2', 'online')
        } else {
          t.gateway = undefined
        }
      } else {
        const locId = uid('loc')
        draft.locations.push({
          id: locId,
          name: name.trim(),
          code: cleanCode,
          city: city.trim() || draft.business.city,
          address: address.trim(),
          phone: phone.trim(),
          managerId: managerId || undefined,
          status,
          gateway: enableGateway
            ? gateway(uid('gw'), gwName.trim() || `${name.trim()} Branch Server`, gwIp.trim() || '192.168.10.2', 'online')
            : undefined,
        })
      }
    })
    toast(isEdit ? 'Location updated' : 'Location created', `${name.trim()} (${cleanCode})`)
    onClose()
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={isEdit ? `Edit ${location.name}` : 'Add physical location'}
      description="A location is a physical operating site or branch that can contain one or more shops and an optional local LAN gateway."
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={handleSave}>
            {isEdit ? 'Save location' : 'Create location'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-3 gap-3">
          <Field label="Location name" htmlFor="loc-name" required className="col-span-2">
            <Input id="loc-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Bulawayo — Fife Street" />
          </Field>
          <Field label="Code" htmlFor="loc-code">
            <Input id="loc-code" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="BYO-FIFE" maxLength={8} className="font-mono uppercase" />
          </Field>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Field label="City / town" htmlFor="loc-city">
            <Input id="loc-city" value={city} onChange={(e) => setCity(e.target.value)} placeholder="Bulawayo" />
          </Field>
          <Field label="Phone" htmlFor="loc-phone">
            <Input id="loc-phone" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+263 292 ..." />
          </Field>
        </div>

        <Field label="Physical address" htmlFor="loc-addr">
          <Input id="loc-addr" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Street address or shopping complex" />
        </Field>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Location manager" htmlFor="loc-mgr">
            <Select id="loc-mgr" value={managerId} onChange={(e) => setManagerId(e.target.value)}>
              <option value="">Unassigned</option>
              {biz.employees.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Status" htmlFor="loc-status">
            <Select id="loc-status" value={status} onChange={(e) => setStatus(e.target.value as 'active' | 'inactive')}>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </Select>
          </Field>
        </div>

        <div className="space-y-3 rounded-lg border border-line bg-ink-50/50 p-3.5">
          <Switch
            checked={enableGateway}
            onChange={setEnableGateway}
            label="Enable local branch server / gateway (LAN)"
            description="Lets POS computers & kitchen screens at this location share transactions, orders and stock locally when internet drops."
          />
          {enableGateway && (
            <div className="grid grid-cols-2 gap-3 pt-1">
              <Field label="Gateway name" htmlFor="loc-gwn">
                <Input id="loc-gwn" value={gwName} onChange={(e) => setGwName(e.target.value)} placeholder={`${name || 'Branch'} Local Gateway`} />
              </Field>
              <Field label="LAN IP address" htmlFor="loc-gwip">
                <Input id="loc-gwip" value={gwIp} onChange={(e) => setGwIp(e.target.value)} placeholder="192.168.10.2" className="font-mono" />
              </Field>
            </div>
          )}
        </div>
      </div>
    </Modal>
  )
}

/* ================================================================== */
/* Add / Edit Shop Modal (assigned to a Location)                      */
/* ================================================================== */

function ShopFormModal({
  shop,
  defaultLocationId,
  onClose,
}: {
  shop: Shop | null
  defaultLocationId: string
  onClose: () => void
}) {
  const biz = useBiz()
  const mutate = useApp((s) => s.mutate)
  const isEdit = !!shop

  const [locationId, setLocationId] = useState(shop?.locationId ?? defaultLocationId)
  const [name, setName] = useState(shop?.name ?? '')
  const [kind, setKind] = useState(
    shop?.kind ??
      (biz.business.industry === 'restaurant' ? 'Restaurant / Café' : biz.business.industry === 'boutique' ? 'Boutique Outlet' : 'Retail Shop'),
  )
  const [code, setCode] = useState(shop?.code ?? '')
  const [address, setAddress] = useState(shop?.address ?? '')
  const [phone, setPhone] = useState(shop?.phone ?? '')
  const [openingHours, setOpeningHours] = useState(shop?.openingHours ?? 'Mon–Sat 08:00–18:00')
  const [managerId, setManagerId] = useState(shop?.managerId ?? '')
  const [isMain, setIsMain] = useState(shop?.isMain ?? false)
  const [status, setStatus] = useState<'active' | 'inactive'>(shop?.status ?? 'active')

  const handleSave = () => {
    if (!name.trim() || !locationId) {
      toast('Shop name and location are required', undefined, 'error')
      return
    }
    const loc = biz.locations.find((l) => l.id === locationId)
    const cleanCode = (code.trim() || name.trim().slice(0, 4)).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4)
    mutate((draft) => {
      if (isMain) {
        for (const b of draft.shops) b.isMain = false
      }
      if (isEdit && shop) {
        const t = draft.shops.find((x) => x.id === shop.id)
        if (!t) return
        t.locationId = locationId
        t.name = name.trim()
        t.kind = kind.trim() || 'Shop'
        t.code = cleanCode
        t.city = loc?.city ?? draft.business.city
        t.address = address.trim() || loc?.address || ''
        t.phone = phone.trim() || loc?.phone || ''
        t.openingHours = openingHours.trim()
        t.managerId = managerId || undefined
        t.isMain = isMain
        t.status = status
      } else {
        const newId = uid('sh')
        draft.shops.push({
          id: newId,
          locationId,
          name: name.trim(),
          kind: kind.trim() || 'Shop',
          code: cleanCode,
          city: loc?.city ?? draft.business.city,
          address: address.trim() || loc?.address || '',
          phone: phone.trim() || loc?.phone || '',
          openingHours: openingHours.trim(),
          managerId: managerId || undefined,
          isMain,
          status,
        })
        for (const p of draft.products) {
          if (p.variants?.length) {
            for (const v of p.variants) v.stock[newId] = 0
          } else if (p.trackStock) {
            p.stock[newId] = 0
          }
        }
      }
    })
    toast(isEdit ? 'Shop updated' : 'Shop created', `${name.trim()} (${cleanCode}) under ${loc?.name ?? 'location'}`)
    onClose()
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={isEdit ? `Edit ${shop.name}` : 'Add shop to location'}
      description="Each shop maintains its own inventory ledger, POS devices and receipt prefix."
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={handleSave}>
            {isEdit ? 'Save shop' : 'Create shop'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Parent location" htmlFor="sh-loc" required>
          <Select id="sh-loc" value={locationId} onChange={(e) => setLocationId(e.target.value)}>
            {biz.locations.map((loc) => (
              <option key={loc.id} value={loc.id}>
                {loc.name} ({loc.city})
              </option>
            ))}
          </Select>
        </Field>

        <div className="grid grid-cols-3 gap-3">
          <Field label="Shop name" htmlFor="sh-name" required className="col-span-2">
            <Input id="sh-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Shop 3 · Express Bakery" />
          </Field>
          <Field label="Code" htmlFor="sh-code" required>
            <Input id="sh-code" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="BYO3" maxLength={4} className="font-mono uppercase" />
          </Field>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Shop type / unit" htmlFor="sh-kind">
            <Input id="sh-kind" value={kind} onChange={(e) => setKind(e.target.value)} placeholder="Supermarket, Butchery, Café…" />
          </Field>
          <Field label="Phone" htmlFor="sh-phone">
            <Input id="sh-phone" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+263 ..." />
          </Field>
        </div>

        <Field label="Unit / floor within location" htmlFor="sh-addr">
          <Input id="sh-addr" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Unit 3, Ground Floor" />
        </Field>

        <Field label="Opening hours" htmlFor="sh-hours">
          <Input id="sh-hours" value={openingHours} onChange={(e) => setOpeningHours(e.target.value)} placeholder="Mon–Sun 08:00–19:00" />
        </Field>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Shop manager" htmlFor="sh-mgr">
            <Select id="sh-mgr" value={managerId} onChange={(e) => setManagerId(e.target.value)}>
              <option value="">Unassigned</option>
              {biz.employees.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Status" htmlFor="sh-status">
            <Select id="sh-status" value={status} onChange={(e) => setStatus(e.target.value as 'active' | 'inactive')}>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </Select>
          </Field>
        </div>

        <Switch
          label="Mark as primary flagship shop"
          description="Highlights this shop as the main operational outlet."
          checked={isMain}
          onChange={setIsMain}
        />
      </div>
    </Modal>
  )
}
