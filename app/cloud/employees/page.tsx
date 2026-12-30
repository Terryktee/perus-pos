'use client'

import { useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  MapPin,
  Monitor,
  RefreshCw,
  Shield,
  ShieldAlert,
  Store,
  UserCheck,
  UserPlus,
  Users,
} from 'lucide-react'
import { useApp, useBiz, useConnectivity, usePos } from '@/lib/store'
import { ACCESS_SCOPE_LABELS, employeeSyncSummary } from '@/lib/hierarchy'
import { ROLE_LABELS, ROLE_PERMISSIONS } from '@/lib/mock/common'
import { date, relative } from '@/lib/format'
import { cn, initials, uid } from '@/lib/utils'
import type { AccessScope, Employee, Permission, Role } from '@/lib/types'
import { AlertBanner, EmptyState, PageHeader, toast } from '@/components/ui/feedback'
import { StatCard } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge, type Tone } from '@/components/ui/badge'
import { DataTable, type Column } from '@/components/ui/table'
import { Drawer, Modal } from '@/components/ui/dialog'
import { Field, Input, SearchInput, Select, Switch } from '@/components/ui/input'

const ROLES: Role[] = ['owner', 'manager', 'supervisor', 'cashier', 'waiter', 'kitchen', 'stock_clerk']
const SCOPES: AccessScope[] = ['business', 'location', 'shop', 'device']

const POS_PERMISSIONS: { key: Permission; label: string; description: string }[] = [
  { key: 'pos.sell', label: 'Process sales & orders', description: 'Ring up items and complete checkout on POS.' },
  { key: 'pos.discount', label: 'Apply discounts', description: 'Apply line-item or cart-level discounts.' },
  { key: 'pos.refund', label: 'Issue refunds & exchanges', description: 'Process customer returns and exchanges.' },
  { key: 'pos.void', label: 'Void items & orders', description: 'Remove items or cancel open orders.' },
  { key: 'pos.cash_out', label: 'Cash pay-outs & drops', description: 'Record cash-out movements from the drawer.' },
  { key: 'pos.open_till', label: 'Open & close till', description: 'Start shifts and reconcile end-of-day cash.' },
]

const CLOUD_PERMISSIONS: { key: Permission; label: string; description: string }[] = [
  { key: 'cloud.view_reports', label: 'View reports & dashboards', description: 'Access Cloud overview, sales and financial reports.' },
  { key: 'cloud.manage_products', label: 'Manage products & pricing', description: 'Create or edit catalogue items, modifiers and prices.' },
  { key: 'cloud.manage_inventory', label: 'Manage inventory & POs', description: 'Adjust stock, dispatch transfers and receive POs.' },
  { key: 'cloud.manage_employees', label: 'Manage employees', description: 'Invite staff, reset PINs and configure permissions.' },
  { key: 'cloud.manage_devices', label: 'Manage POS devices', description: 'Register, approve or revoke desktop POS terminals.' },
  { key: 'cloud.manage_settings', label: 'Manage business settings', description: 'Change tax rates, currency, payments and receipt footer.' },
]

const STATUS_META: Record<Employee['status'], { label: string; tone: Tone }> = {
  active: { label: 'Active', tone: 'success' },
  invited: { label: 'Invited', tone: 'info' },
  suspended: { label: 'Suspended', tone: 'danger' },
}

function randomPin() {
  return String(Math.floor(1000 + Math.random() * 9000))
}

export default function CloudEmployeesPage() {
  const biz = useBiz()
  const pos = usePos()
  const conn = useConnectivity()
  const syncNow = useApp((s) => s.syncNow)

  const [search, setSearch] = useState('')
  const [roleFilter, setRoleFilter] = useState<'all' | Role>('all')
  const [scopeFilter, setScopeFilter] = useState<'all' | AccessScope>('all')
  const [statusFilter, setStatusFilter] = useState<'all' | Employee['status']>('all')
  const [revealedPins, setRevealedPins] = useState<Record<string, boolean>>({})
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [inviteOpen, setInviteOpen] = useState(false)

  useEffect(() => {
    setSearch('')
    setRoleFilter('all')
    setScopeFilter('all')
    setStatusFilter('all')
    setRevealedPins({})
    setSelectedId(null)
    setInviteOpen(false)
  }, [biz.business.id])

  const shopMap = useMemo(() => new Map(biz.shops.map((s) => [s.id, s])), [biz.shops])
  const locMap = useMemo(() => new Map(biz.locations.map((l) => [l.id, l])), [biz.locations])
  const devMap = useMemo(() => new Map(biz.devices.map((d) => [d.id, d])), [biz.devices])

  const syncByEmpId = useMemo(
    () => new Map(biz.employees.map((e) => [e.id, employeeSyncSummary(biz, e, pos)])),
    [biz, pos],
  )

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return biz.employees.filter((e) => {
      if (roleFilter !== 'all' && e.role !== roleFilter) return false
      if (scopeFilter !== 'all' && e.scope !== scopeFilter) return false
      if (statusFilter !== 'all' && e.status !== statusFilter) return false
      if (!q) return true
      return (
        e.name.toLowerCase().includes(q) ||
        e.email.toLowerCase().includes(q) ||
        e.phone.toLowerCase().includes(q) ||
        ROLE_LABELS[e.role].toLowerCase().includes(q) ||
        ACCESS_SCOPE_LABELS[e.scope].toLowerCase().includes(q)
      )
    })
  }, [biz.employees, roleFilter, scopeFilter, statusFilter, search])

  const activeCount = biz.employees.filter((e) => e.status === 'active').length
  const pendingProvisionCount = biz.employees.filter((e) => {
    if (e.status !== 'active') return false
    const st = syncByEmpId.get(e.id)
    return st && (st.state === 'pending' || st.state === 'partial')
  }).length
  const suspendedCount = biz.employees.filter((e) => e.status === 'suspended').length

  const selectedEmployee = useMemo(
    () => (selectedId ? biz.employees.find((e) => e.id === selectedId) ?? null : null),
    [biz.employees, selectedId],
  )

  const togglePinVisibility = (id: string) => {
    setRevealedPins((cur) => ({ ...cur, [id]: !cur[id] }))
  }

  const columns: Column<Employee>[] = [
    {
      key: 'name',
      header: 'Employee',
      sortBy: (e) => e.name,
      render: (e) => (
        <div className="flex items-center gap-2.5 min-w-[200px]">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ink-900 text-xs font-semibold text-white">
            {initials(e.name)}
          </div>
          <div className="min-w-0">
            <div className="truncate font-medium text-ink-900">{e.name}</div>
            <p className="truncate text-xs text-ink-500">{e.email}</p>
          </div>
        </div>
      ),
    },
    {
      key: 'role',
      header: 'Role',
      sortBy: (e) => ROLE_LABELS[e.role],
      render: (e) => (
        <Badge tone={e.role === 'owner' ? 'ink' : e.role === 'manager' ? 'brand' : 'neutral'}>
          {ROLE_LABELS[e.role]}
        </Badge>
      ),
    },
    {
      key: 'scope',
      header: 'Access scope & assignment',
      sortBy: (e) => e.scope,
      render: (e) => {
        if (e.scope === 'business') {
          return (
            <div className="space-y-0.5">
              <Badge tone="ink">Business-wide</Badge>
              <p className="text-[11px] text-ink-500">All {biz.locations.length} locations &amp; {biz.shops.length} shops</p>
            </div>
          )
        }
        if (e.scope === 'location') {
          return (
            <div className="space-y-1 max-w-[230px]">
              <Badge tone="brand">Location scope</Badge>
              <div className="flex flex-wrap gap-1">
                {e.locationIds.map((lid) => (
                  <span key={lid} className="rounded bg-ink-50 px-1.5 py-0.5 text-[11px] text-ink-700 border border-line">
                    {locMap.get(lid)?.name ?? lid}
                  </span>
                ))}
              </div>
            </div>
          )
        }
        if (e.scope === 'device') {
          return (
            <div className="space-y-1 max-w-[230px]">
              <Badge tone="info">Device scope</Badge>
              <div className="flex flex-wrap gap-1">
                {e.deviceIds.map((did) => (
                  <span key={did} className="rounded bg-ink-50 px-1.5 py-0.5 text-[11px] text-ink-700 border border-line">
                    {devMap.get(did)?.name ?? did}
                  </span>
                ))}
              </div>
            </div>
          )
        }
        return (
          <div className="space-y-1 max-w-[230px]">
            <Badge tone="neutral">Shop scope</Badge>
            <div className="flex flex-wrap gap-1">
              {e.shopIds.map((sid) => (
                <span key={sid} className="rounded bg-ink-50 px-1.5 py-0.5 text-[11px] text-ink-700 border border-line">
                  {shopMap.get(sid)?.name ?? sid}
                </span>
              ))}
            </div>
          </div>
        )
      },
    },
    {
      key: 'syncStatus',
      header: 'Device sync status',
      sortBy: (e) => syncByEmpId.get(e.id)?.syncedDevices ?? 0,
      render: (e) => {
        if (e.status !== 'active') {
          return <Badge tone={STATUS_META[e.status].tone} dot>{STATUS_META[e.status].label}</Badge>
        }
        const st = syncByEmpId.get(e.id)
        if (!st || st.state === 'no_devices') {
          return <span className="text-xs text-ink-400">No active devices</span>
        }
        if (st.state === 'synced') {
          return (
            <div className="space-y-0.5">
              <Badge tone="success" dot>
                Synced ({st.syncedDevices}/{st.totalDevices})
              </Badge>
              <p className="text-[11px] text-ink-400">Offline login ready</p>
            </div>
          )
        }
        return (
          <div className="space-y-0.5">
            <Badge tone="warning" dot>
              {st.state === 'partial'
                ? `Partial (${st.syncedDevices}/${st.totalDevices})`
                : `Pending sync (${st.pendingDevices.length})`}
            </Badge>
            <p className="text-[11px] text-warning-700">Must sync before offline login</p>
          </div>
        )
      },
    },
    {
      key: 'pin',
      header: 'POS PIN',
      render: (e) => {
        const shown = !!revealedPins[e.id]
        return (
          <div className="inline-flex items-center gap-1.5" onClick={(ev) => ev.stopPropagation()}>
            <span className="w-10 font-mono text-xs font-medium tracking-wider text-ink-800">
              {shown ? e.pin : '••••'}
            </span>
            <button
              type="button"
              aria-label={shown ? `Hide PIN for ${e.name}` : `Reveal PIN for ${e.name}`}
              onClick={() => togglePinVisibility(e.id)}
              className="rounded p-1 text-ink-400 hover:bg-ink-100 hover:text-ink-700"
            >
              {shown ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            </button>
          </div>
        )
      },
    },
    {
      key: 'permissions',
      header: 'Perms',
      align: 'right',
      sortBy: (e) => e.permissions.length,
      render: (e) => <span className="tabular text-xs font-medium text-ink-600">{e.permissions.length}/12</span>,
    },
    {
      key: 'lastActive',
      header: 'Last active',
      align: 'right',
      sortBy: (e) => e.lastActive ?? '',
      render: (e) => <span className="whitespace-nowrap text-xs text-ink-500">{relative(e.lastActive)}</span>,
    },
  ]

  return (
    <div className="space-y-5">
      <PageHeader
        breadcrumbs={[{ label: 'Perus Cloud', href: '/cloud' }, { label: 'Employees' }]}
        title="Employees & Scoped Access"
        description="Assign staff permissions at Business, Location, Shop, or Device scope. New employees and permission updates become available for offline POS login once their authorised computers synchronise."
        actions={
          <Button variant="primary" size="sm" onClick={() => setInviteOpen(true)}>
            <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
            Add / invite employee
          </Button>
        }
      />

      {pendingProvisionCount > 0 && (
        <AlertBanner
          tone="warning"
          title={`${pendingProvisionCount} employee account${pendingProvisionCount === 1 ? '' : 's'} have updates not yet synchronised to all authorised POS computers`}
          description="Employees can only sign in offline after their credentials and permission changes have been securely synchronised to their assigned POS devices while online."
          action={
            conn.online ? (
              <Button size="xs" variant="primary" disabled={conn.syncStatus === 'syncing'} onClick={syncNow}>
                <RefreshCw className={cn('h-3 w-3', conn.syncStatus === 'syncing' && 'animate-spin')} />
                Sync active terminal now
              </Button>
            ) : undefined
          }
        />
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Total staff" value={String(biz.employees.length)} sublabel={`${activeCount} active accounts`} icon={<Users className="h-4 w-4" />} />
        <StatCard label="Synced for offline login" value={String(activeCount - pendingProvisionCount)} sublabel="All assigned devices up to date" icon={<CheckCircle2 className="h-4 w-4 text-brand-500" />} />
        <StatCard label="Awaiting device sync" value={String(pendingProvisionCount)} sublabel="New or edited credentials" icon={<AlertTriangle className="h-4 w-4 text-warning-500" />} />
        <StatCard label="Suspended" value={String(suspendedCount)} sublabel="Blocked from POS & Cloud" icon={<ShieldAlert className="h-4 w-4 text-danger-500" />} />
      </div>

      <div className="flex flex-wrap items-center gap-2.5">
        <SearchInput value={search} onChange={setSearch} placeholder="Search name, email, role or scope…" className="min-w-[220px] max-w-sm" />
        <Select aria-label="Filter by access scope" value={scopeFilter} onChange={(e) => setScopeFilter(e.target.value as typeof scopeFilter)} className="w-auto min-w-[155px]">
          <option value="all">All scopes</option>
          {SCOPES.map((sc) => (
            <option key={sc} value={sc}>
              {ACCESS_SCOPE_LABELS[sc]}
            </option>
          ))}
        </Select>
        <Select aria-label="Filter by role" value={roleFilter} onChange={(e) => setRoleFilter(e.target.value as typeof roleFilter)} className="w-auto min-w-[155px]">
          <option value="all">All roles</option>
          {ROLES.map((r) => (
            <option key={r} value={r}>
              {ROLE_LABELS[r]}
            </option>
          ))}
        </Select>
        <Select aria-label="Filter by status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)} className="w-auto min-w-[140px]">
          <option value="all">All statuses</option>
          <option value="active">Active</option>
          <option value="invited">Invited</option>
          <option value="suspended">Suspended</option>
        </Select>
      </div>

      <DataTable
        rows={filtered}
        columns={columns}
        rowKey={(e) => e.id}
        onRowClick={(e) => setSelectedId(e.id)}
        caption="Employees and scoped permissions"
        empty={
          <EmptyState
            icon={<Users className="h-5 w-5" />}
            title="No staff members match your filters"
            description="Adjust your filters or add a new employee."
          />
        }
      />

      {selectedEmployee && (
        <EmployeeDetailDrawer
          employee={selectedEmployee}
          syncInfo={syncByEmpId.get(selectedEmployee.id)}
          onClose={() => setSelectedId(null)}
        />
      )}
      {inviteOpen && <InviteEmployeeModal onClose={() => setInviteOpen(false)} />}
    </div>
  )
}

/* ================================================================== */
/* Shared Scope Selector (Business / Location / Shop / Device)         */
/* ================================================================== */

function ScopeAssignmentSection({
  scope,
  setScope,
  locationIds,
  setLocationIds,
  shopIds,
  setShopIds,
  deviceIds,
  setDeviceIds,
}: {
  scope: AccessScope
  setScope: (s: AccessScope) => void
  locationIds: string[]
  setLocationIds: (ids: string[]) => void
  shopIds: string[]
  setShopIds: (ids: string[]) => void
  deviceIds: string[]
  setDeviceIds: (ids: string[]) => void
}) {
  const biz = useBiz()
  const shopMap = useMemo(() => new Map(biz.shops.map((s) => [s.id, s])), [biz.shops])

  const toggle = (list: string[], id: string, setter: (v: string[]) => void) => {
    setter(list.includes(id) ? list.filter((x) => x !== id) : [...list, id])
  }

  return (
    <div className="space-y-3 rounded-lg border border-line p-3.5">
      <div>
        <p className="text-xs font-semibold text-ink-900">Permission scope</p>
        <p className="text-[11px] text-ink-500">Choose the exact operational level this employee is authorised to access.</p>
      </div>

      <div role="radiogroup" aria-label="Permission scope" className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
        {(
          [
            ['business', 'Business', Building2],
            ['location', 'Location', MapPin],
            ['shop', 'Shop', Store],
            ['device', 'Device', Monitor],
          ] as [AccessScope, string, typeof Building2][]
        ).map(([sc, label, Icon]) => {
          const active = scope === sc
          return (
            <button
              key={sc}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => setScope(sc)}
              className={cn(
                'flex items-center justify-center gap-1.5 rounded-md border px-2 py-2 text-xs font-medium transition-colors',
                active ? 'border-brand-500 bg-brand-50 text-brand-800' : 'border-line bg-surface text-ink-600 hover:bg-ink-50',
              )}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {label}
            </button>
          )
        })}
      </div>

      {scope === 'business' && (
        <p className="rounded-md bg-ink-50 px-3 py-2 text-xs text-ink-600">
          Grants access across all <strong>{biz.locations.length} locations</strong>, <strong>{biz.shops.length} shops</strong>, and registered POS computers in <strong>{biz.business.name}</strong>.
        </p>
      )}

      {scope === 'location' && (
        <div className="space-y-1.5">
          <p className="text-[11px] font-medium text-ink-600">Select physical locations ({locationIds.length})</p>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {biz.locations.map((loc) => {
              const checked = locationIds.includes(loc.id)
              const count = biz.shops.filter((s) => s.locationId === loc.id).length
              return (
                <label
                  key={loc.id}
                  className={cn(
                    'flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-2 text-xs',
                    checked ? 'border-brand-500 bg-brand-50/40' : 'border-line hover:bg-ink-50',
                  )}
                >
                  <input type="checkbox" checked={checked} onChange={() => toggle(locationIds, loc.id, setLocationIds)} className="accent-brand-500" />
                  <span className="truncate font-medium text-ink-900">{loc.name}</span>
                  <span className="ml-auto text-[10px] text-ink-400">{count} shops</span>
                </label>
              )
            })}
          </div>
        </div>
      )}

      {scope === 'shop' && (
        <div className="space-y-2.5">
          <p className="text-[11px] font-medium text-ink-600">Select shops ({shopIds.length})</p>
          {biz.locations.map((loc) => {
            const locShops = biz.shops.filter((s) => s.locationId === loc.id)
            if (!locShops.length) return null
            return (
              <div key={loc.id} className="space-y-1">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-ink-400">{loc.name}</p>
                <div className="grid gap-1.5 sm:grid-cols-2">
                  {locShops.map((sh) => {
                    const checked = shopIds.includes(sh.id)
                    return (
                      <label
                        key={sh.id}
                        className={cn(
                          'flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-2 text-xs',
                          checked ? 'border-brand-500 bg-brand-50/40' : 'border-line hover:bg-ink-50',
                        )}
                      >
                        <input type="checkbox" checked={checked} onChange={() => toggle(shopIds, sh.id, setShopIds)} className="accent-brand-500" />
                        <span className="truncate font-medium text-ink-900">{sh.name}</span>
                        <span className="ml-auto font-mono text-[10px] text-ink-400">{sh.code}</span>
                      </label>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {scope === 'device' && (
        <div className="space-y-1.5">
          <p className="text-[11px] font-medium text-ink-600">Select specific POS computers ({deviceIds.length})</p>
          <div className="grid max-h-44 gap-1.5 overflow-y-auto pr-1 scrollbar-thin sm:grid-cols-2">
            {biz.devices
              .filter((d) => d.status !== 'revoked')
              .map((dev) => {
                const checked = deviceIds.includes(dev.id)
                return (
                  <label
                    key={dev.id}
                    className={cn(
                      'flex cursor-pointer items-start gap-2 rounded-md border px-2.5 py-2 text-xs',
                      checked ? 'border-brand-500 bg-brand-50/40' : 'border-line hover:bg-ink-50',
                    )}
                  >
                    <input type="checkbox" checked={checked} onChange={() => toggle(deviceIds, dev.id, setDeviceIds)} className="mt-0.5 accent-brand-500" />
                    <div className="min-w-0">
                      <p className="truncate font-medium text-ink-900">{dev.name}</p>
                      <p className="truncate text-[10px] text-ink-500">{shopMap.get(dev.shopId)?.name}</p>
                    </div>
                  </label>
                )
              })}
          </div>
        </div>
      )}
    </div>
  )
}

/* ================================================================== */
/* Employee Permissions & Provisioning Drawer                          */
/* ================================================================== */

function EmployeeDetailDrawer({
  employee,
  syncInfo,
  onClose,
}: {
  employee: Employee
  syncInfo?: ReturnType<typeof employeeSyncSummary>
  onClose: () => void
}) {
  const biz = useBiz()
  const mutate = useApp((s) => s.mutate)

  const [name, setName] = useState(employee.name)
  const [email, setEmail] = useState(employee.email)
  const [phone, setPhone] = useState(employee.phone)
  const [role, setRole] = useState<Role>(employee.role)
  const [status, setStatus] = useState<Employee['status']>(employee.status)
  const [pin, setPin] = useState(employee.pin)
  const [showPin, setShowPin] = useState(false)
  const [scope, setScope] = useState<AccessScope>(employee.scope)
  const [locationIds, setLocationIds] = useState<string[]>(employee.locationIds)
  const [shopIds, setShopIds] = useState<string[]>(employee.shopIds)
  const [deviceIds, setDeviceIds] = useState<string[]>(employee.deviceIds)
  const [permissions, setPermissions] = useState<Permission[]>(employee.permissions)

  const togglePermission = (perm: Permission) => {
    setPermissions((cur) => (cur.includes(perm) ? cur.filter((p) => p !== perm) : [...cur, perm]))
  }

  const applyRoleDefaults = (r: Role) => {
    setPermissions([...ROLE_PERMISSIONS[r]])
    toast('Default permissions loaded', `Applied standard ${ROLE_LABELS[r]} permissions.`, 'info')
  }

  const handleSave = () => {
    if (!name.trim()) {
      toast('Employee name is required', undefined, 'error')
      return
    }
    if (!/^\d{4}$/.test(pin)) {
      toast('POS PIN must be exactly 4 digits', undefined, 'error')
      return
    }
    if (scope === 'location' && !locationIds.length) {
      toast('Select at least one location', undefined, 'error')
      return
    }
    if (scope === 'shop' && !shopIds.length) {
      toast('Select at least one shop', undefined, 'error')
      return
    }
    if (scope === 'device' && !deviceIds.length) {
      toast('Select at least one POS device', undefined, 'error')
      return
    }

    const materialisedShopIds =
      scope === 'business'
        ? biz.shops.map((s) => s.id)
        : scope === 'location'
          ? biz.shops.filter((s) => locationIds.includes(s.locationId)).map((s) => s.id)
          : scope === 'device'
            ? [...new Set(biz.devices.filter((d) => deviceIds.includes(d.id)).map((d) => d.shopId))]
            : shopIds

    mutate((draft) => {
      const t = draft.employees.find((x) => x.id === employee.id)
      if (!t) return
      t.name = name.trim()
      t.email = email.trim()
      t.phone = phone.trim()
      t.role = role
      t.status = status
      t.pin = pin
      t.scope = scope
      t.locationIds = scope === 'business' ? draft.locations.map((l) => l.id) : scope === 'location' ? locationIds : []
      t.shopIds = materialisedShopIds
      t.deviceIds = scope === 'device' ? deviceIds : []
      t.permissions = permissions
      // Bump credential timestamp so POS terminals require a sync before new PIN/permissions work offline
      t.credentialsUpdatedAt = new Date().toISOString()
    })
    toast('Employee updated', `${name.trim()} saved — POS devices will pull updated credentials on next sync.`)
    onClose()
  }

  return (
    <Drawer
      open
      onClose={onClose}
      title={employee.name}
      description={`${ROLE_LABELS[employee.role]} · ${ACCESS_SCOPE_LABELS[employee.scope]} · Hired ${date(employee.hiredAt)}`}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={handleSave}>
            Save changes
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        {/* Account & credential sync status */}
        <div className="space-y-2.5 rounded-lg border border-line bg-ink-50/50 p-3.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="font-semibold text-ink-900">Account status</span>
              <Badge tone={STATUS_META[status].tone} dot>
                {STATUS_META[status].label}
              </Badge>
            </div>
            <Button
              variant={status === 'suspended' ? 'primary' : 'outline'}
              size="xs"
              onClick={() => setStatus(status === 'suspended' ? 'active' : 'suspended')}
            >
              {status === 'suspended' ? 'Activate' : 'Suspend'}
            </Button>
          </div>
          {syncInfo && status === 'active' && (
            <div className="flex items-start justify-between gap-2 border-t border-line pt-2.5">
              <div>
                <p className="font-medium text-ink-800">
                  Offline credential provisioning: {syncInfo.syncedDevices}/{syncInfo.totalDevices} devices
                </p>
                <p className="mt-0.5 text-[11px] text-ink-500">
                  {syncInfo.state === 'synced'
                    ? 'Synced to all authorised computers — employee can sign in offline.'
                    : `Pending sync on: ${syncInfo.pendingDevices.map((d) => d.name).join(', ')}.`}
                </p>
              </div>
              <Badge tone={syncInfo.state === 'synced' ? 'success' : 'warning'}>
                {syncInfo.state === 'synced' ? 'Synced' : 'Pending sync'}
              </Badge>
            </div>
          )}
        </div>

        {/* Profile */}
        <div className="space-y-3">
          <Field label="Full name" htmlFor="ed-name" required>
            <Input id="ed-name" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Email" htmlFor="ed-email">
              <Input id="ed-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </Field>
            <Field label="Phone" htmlFor="ed-phone">
              <Input id="ed-phone" value={phone} onChange={(e) => setPhone(e.target.value)} />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Role" htmlFor="ed-role">
              <Select id="ed-role" value={role} onChange={(e) => setRole(e.target.value as Role)}>
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABELS[r]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="4-digit POS PIN" htmlFor="ed-pin" required>
              <div className="flex gap-1.5">
                <Input
                  id="ed-pin"
                  type={showPin ? 'text' : 'password'}
                  inputMode="numeric"
                  maxLength={4}
                  value={pin}
                  onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  className="font-mono tracking-widest"
                />
                <Button variant="outline" size="icon" aria-label={showPin ? 'Hide PIN' : 'Show PIN'} onClick={() => setShowPin((v) => !v)}>
                  {showPin ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </Button>
                <Button
                  variant="outline"
                  size="icon"
                  aria-label="Generate random PIN"
                  onClick={() => {
                    setPin(randomPin())
                    setShowPin(true)
                  }}
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                </Button>
              </div>
            </Field>
          </div>
        </div>

        {/* Scoped hierarchy assignment */}
        <ScopeAssignmentSection
          scope={scope}
          setScope={setScope}
          locationIds={locationIds}
          setLocationIds={setLocationIds}
          shopIds={shopIds}
          setShopIds={setShopIds}
          deviceIds={deviceIds}
          setDeviceIds={setDeviceIds}
        />

        {/* Granular permissions */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <Shield className="h-4 w-4 text-brand-600" />
              <h3 className="text-xs font-semibold text-ink-900">Permissions ({permissions.length} / 12)</h3>
            </div>
            <Button variant="ghost" size="xs" onClick={() => applyRoleDefaults(role)}>
              Reset to {ROLE_LABELS[role]} defaults
            </Button>
          </div>

          <div className="space-y-1.5 rounded-lg border border-line p-3">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-500">POS Permissions (6)</p>
            <div className="divide-y divide-line">
              {POS_PERMISSIONS.map((perm) => (
                <label key={perm.key} className="flex cursor-pointer items-start gap-2.5 py-2">
                  <input type="checkbox" checked={permissions.includes(perm.key)} onChange={() => togglePermission(perm.key)} className="mt-0.5 accent-brand-500" />
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-ink-900">{perm.label}</div>
                    <div className="text-[11px] text-ink-500">{perm.description}</div>
                  </div>
                </label>
              ))}
            </div>
          </div>

          <div className="space-y-1.5 rounded-lg border border-line p-3">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-500">Cloud Permissions (6)</p>
            <div className="divide-y divide-line">
              {CLOUD_PERMISSIONS.map((perm) => (
                <label key={perm.key} className="flex cursor-pointer items-start gap-2.5 py-2">
                  <input type="checkbox" checked={permissions.includes(perm.key)} onChange={() => togglePermission(perm.key)} className="mt-0.5 accent-brand-500" />
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-ink-900">{perm.label}</div>
                    <div className="text-[11px] text-ink-500">{perm.description}</div>
                  </div>
                </label>
              ))}
            </div>
          </div>
        </div>
      </div>
    </Drawer>
  )
}

/* ================================================================== */
/* Add / Invite Employee Modal                                         */
/* ================================================================== */

function InviteEmployeeModal({ onClose }: { onClose: () => void }) {
  const biz = useBiz()
  const mutate = useApp((s) => s.mutate)

  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [role, setRole] = useState<Role>('cashier')
  const [scope, setScope] = useState<AccessScope>('shop')
  const [locationIds, setLocationIds] = useState<string[]>(biz.locations[0] ? [biz.locations[0].id] : [])
  const [shopIds, setShopIds] = useState<string[]>(biz.shops[0] ? [biz.shops[0].id] : [])
  const [deviceIds, setDeviceIds] = useState<string[]>(biz.devices[0] ? [biz.devices[0].id] : [])
  const [pin, setPin] = useState(() => randomPin())
  const [activateImmediately, setActivateImmediately] = useState(true)

  const handleInvite = () => {
    if (!name.trim() || !email.trim()) {
      toast('Name and email are required', undefined, 'error')
      return
    }
    if (!/^\d{4}$/.test(pin)) {
      toast('POS PIN must be 4 digits', undefined, 'error')
      return
    }
    const materialisedShopIds =
      scope === 'business'
        ? biz.shops.map((s) => s.id)
        : scope === 'location'
          ? biz.shops.filter((s) => locationIds.includes(s.locationId)).map((s) => s.id)
          : scope === 'device'
            ? [...new Set(biz.devices.filter((d) => deviceIds.includes(d.id)).map((d) => d.shopId))]
            : shopIds

    if (!materialisedShopIds.length && scope !== 'business') {
      toast('Assign at least one location, shop or device', undefined, 'error')
      return
    }

    const now = new Date().toISOString()
    mutate((draft) => {
      draft.employees.unshift({
        id: uid('emp'),
        name: name.trim(),
        email: email.trim(),
        phone: phone.trim() || '+263 77 000 0000',
        role,
        scope,
        locationIds: scope === 'business' ? draft.locations.map((l) => l.id) : scope === 'location' ? locationIds : [],
        shopIds: materialisedShopIds,
        deviceIds: scope === 'device' ? deviceIds : [],
        pin,
        status: activateImmediately ? 'active' : 'invited',
        permissions: [...ROLE_PERMISSIONS[role]],
        hiredAt: now,
        credentialsUpdatedAt: now,
      })
    })
    toast(
      activateImmediately ? 'Employee added (pending POS sync)' : 'Invitation sent',
      `${name.trim()} (${ROLE_LABELS[role]}) · Sync their assigned POS computer before offline sign-in.`,
    )
    onClose()
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Add / invite employee"
      description="Configure role, permission scope (business, location, shop or device) and 4-digit local POS PIN."
      size="lg"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={handleInvite}>
            <UserPlus className="h-3.5 w-3.5" />
            {activateImmediately ? 'Add employee' : 'Send invite'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Full name" htmlFor="inv-name" required>
          <Input id="inv-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Tatenda Moyo" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Email" htmlFor="inv-email" required>
            <Input id="inv-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="staff@business.co.zw" />
          </Field>
          <Field label="Phone" htmlFor="inv-phone">
            <Input id="inv-phone" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+263 77 ..." />
          </Field>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Role" htmlFor="inv-role" hint={`Grants ${ROLE_PERMISSIONS[role].length} default permissions.`}>
            <Select id="inv-role" value={role} onChange={(e) => setRole(e.target.value as Role)}>
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABELS[r]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="4-digit POS PIN" htmlFor="inv-pin" required>
            <div className="flex gap-1.5">
              <Input
                id="inv-pin"
                inputMode="numeric"
                maxLength={4}
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                className="font-mono tracking-widest"
              />
              <Button variant="outline" size="icon" aria-label="Generate PIN" onClick={() => setPin(randomPin())}>
                <KeyRound className="h-4 w-4" />
              </Button>
            </div>
          </Field>
        </div>

        <ScopeAssignmentSection
          scope={scope}
          setScope={setScope}
          locationIds={locationIds}
          setLocationIds={setLocationIds}
          shopIds={shopIds}
          setShopIds={setShopIds}
          deviceIds={deviceIds}
          setDeviceIds={setDeviceIds}
        />

        <Switch
          label="Activate immediately"
          description="Account will become eligible for offline POS login once assigned computers sync while online."
          checked={activateImmediately}
          onChange={setActivateImmediately}
        />
      </div>
    </Modal>
  )
}
