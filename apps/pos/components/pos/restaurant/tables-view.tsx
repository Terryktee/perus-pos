'use client'

import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  ArrowRight,
  ArrowRightLeft,
  CalendarClock,
  CheckCircle2,
  Clock,
  Minus,
  Plus,
  Sparkles,
  Users,
  Utensils,
  XCircle,
} from 'lucide-react'
import type { RestaurantOrder, RestaurantTable, TableStatus } from '@/lib/types'
import { attempt, cartTotals, pos as till, useBiz } from '@/lib/store'
import { minutesSince, money } from '@/lib/format'
import { cn } from '@/lib/utils'
import { Badge, type Tone } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/dialog'
import { EmptyState, toast } from '@/components/ui/feedback'
import { Field, Input, Select } from '@/components/ui/input'

type AreaFilter = 'all' | RestaurantTable['area']

function getOrderKitchenPill(order: RestaurantOrder): { label: string; tone: Tone; pulse?: boolean } {
  if (order.items.length === 0) return { label: 'No items', tone: 'neutral' }
  if (order.tickets.some((t) => t.status === 'ready')) return { label: 'Ready', tone: 'success', pulse: true }
  if (order.tickets.some((t) => t.status === 'new' || t.status === 'preparing')) return { label: 'In Kitchen', tone: 'warning' }
  if (order.items.some((i) => i.status === 'draft')) return { label: 'Draft', tone: 'brand' }
  if (order.tickets.length > 0 && order.tickets.every((t) => t.status === 'completed')) return { label: 'Served', tone: 'success' }
  return { label: 'Open', tone: 'neutral' }
}

function TableShapeBadge({ shape, occupied }: { shape: RestaurantTable['shape']; occupied: boolean }) {
  const stroke = occupied ? 'border-ink-600 bg-ink-800/80' : 'border-line-strong bg-ink-50'
  if (shape === 'round') {
    return (
      <span
        aria-hidden="true"
        title="Round table"
        className={cn('inline-flex h-5 w-5 items-center justify-center rounded-full border', stroke)}
      >
        <span className={cn('h-2 w-2 rounded-full', occupied ? 'bg-brand-400' : 'bg-ink-300')} />
      </span>
    )
  }
  if (shape === 'rect') {
    return (
      <span
        aria-hidden="true"
        title="Rectangular table"
        className={cn('inline-flex h-4 w-7 items-center justify-center rounded border', stroke)}
      >
        <span className={cn('h-1 w-4 rounded-full', occupied ? 'bg-brand-400' : 'bg-ink-300')} />
      </span>
    )
  }
  return (
    <span
      aria-hidden="true"
      title="Square table"
      className={cn('inline-flex h-5 w-5 items-center justify-center rounded border', stroke)}
    >
      <span className={cn('h-2 w-2 rounded-[2px]', occupied ? 'bg-brand-400' : 'bg-ink-300')} />
    </span>
  )
}

export function RestaurantTablesView() {
  const router = useRouter()
  const biz = useBiz()
  const setTableStatus = (id: string, status: 'available' | 'cleaning') => attempt(() => till.tableStatus(id, status), 'Table not changed')
  const AREAS = useMemo(() => [...new Set(biz.tables.map((t) => t.area))], [biz.tables])

  const cleaningEnabled = biz.business.settings.cleaningStatusEnabled

  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30000)
    return () => clearInterval(t)
  }, [])

  const [areaFilter, setAreaFilter] = useState<AreaFilter>('all')
  const [statusFilter, setStatusFilter] = useState<TableStatus | 'all'>('all')

  // Interactive modals
  const [availableTable, setAvailableTable] = useState<RestaurantTable | null>(null)
  const [reservedTable, setReservedTable] = useState<RestaurantTable | null>(null)
  const [moveSource, setMoveSource] = useState<{ table: RestaurantTable; order: RestaurantOrder } | null>(null)
  const [reserveModalOpen, setReserveModalOpen] = useState(false)

  // Map tableId -> open order reliably
  const openOrderByTable = useMemo(() => {
    const map = new Map<string, RestaurantOrder>()
    for (const o of biz.orders) {
      if (o.status === 'open' && o.tableId) map.set(o.tableId, o)
    }
    return map
  }, [biz.orders])

  const effectiveStatus = (t: RestaurantTable): TableStatus => {
    if (openOrderByTable.has(t.id) || t.status === 'occupied') return 'occupied'
    if (t.status === 'cleaning' && !cleaningEnabled) return 'available'
    return t.status
  }

  const tablesInArea = useMemo(() => {
    if (areaFilter === 'all') return biz.tables
    return biz.tables.filter((t) => t.area === areaFilter)
  }, [biz.tables, areaFilter])

  const counts = useMemo(() => {
    const c = { available: 0, occupied: 0, reserved: 0, cleaning: 0 }
    for (const t of tablesInArea) {
      c[effectiveStatus(t)] += 1
    }
    return c
  }, [tablesInArea, openOrderByTable, cleaningEnabled])

  const areasToRender = useMemo(() => {
    const list = areaFilter === 'all' ? AREAS : [areaFilter]
    return list
      .map((area) => {
        const items = biz.tables.filter((t) => {
          if (t.area !== area) return false
          if (statusFilter !== 'all' && effectiveStatus(t) !== statusFilter) return false
          return true
        })
        return { area, tables: items }
      })
      .filter((section) => section.tables.length > 0)
  }, [areaFilter, statusFilter, biz.tables, openOrderByTable, cleaningEnabled])

  const openOrStartDineIn = async (table: RestaurantTable, guests: number, customerName?: string, note?: string) => {
    // Hard guard: never open a duplicate order on an already-occupied table
    const existing = openOrderByTable.get(table.id) ?? (table.orderId ? biz.orders.find((o) => o.id === table.orderId && o.status === 'open') : undefined)
    if (existing) {
      toast(`Opened existing Order #${existing.number}`, `${table.label} already has an active order.`, 'info')
      router.push(`/pos/orders?order=${existing.id}`)
      return
    }
    let orderId = ''
    const input = { type: 'dine_in' as const, tableId: table.id, guests, customerName: customerName?.trim() || undefined, note: note?.trim() || undefined }
    if (!(await attempt(async () => (orderId = await till.createOrder(input)), 'Table not seated'))) return
    toast(`Table ${table.label} seated`, `Dine-in order started for ${guests} guest${guests === 1 ? '' : 's'}.`)
    router.push(`/pos/orders?order=${orderId}`)
  }

  const saveReservation = async (tableId: string, name: string, timeStr: string, guests: number) => {
    const target = biz.tables.find((t) => t.id === tableId)
    if (!target || effectiveStatus(target) === 'occupied') {
      toast('Cannot reserve occupied table', 'Please choose an available table.', 'error')
      return
    }
    if (!(await attempt(() => till.tableStatus(tableId, 'reserved', { name: name.trim(), time: timeStr.trim(), guests }), 'Table not reserved'))) return
    toast(`${target.label} reserved`, `${name.trim()} · ${guests} guests at ${timeStr}.`)
  }

  const toggleStatusFilter = (s: TableStatus) => {
    setStatusFilter((cur) => (cur === s ? 'all' : s))
  }

  return (
    <div className="flex h-full flex-col overflow-hidden bg-canvas">
      {/* Top Bar: Area Tabs, Status Summary Legend, Reserve Action */}
      <header className="shrink-0 border-b border-line bg-surface px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Area Tabs */}
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar" role="tablist" aria-label="Floor areas">
            <button
              type="button"
              role="tab"
              aria-selected={areaFilter === 'all'}
              onClick={() => setAreaFilter('all')}
              className={cn(
                'inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-xs font-medium whitespace-nowrap transition-colors',
                areaFilter === 'all' ? 'bg-ink-900 text-white' : 'bg-ink-50 text-ink-700 hover:bg-ink-100',
              )}
            >
              All areas
              <span
                className={cn(
                  'rounded-full px-1.5 text-[10px] font-semibold tabular',
                  areaFilter === 'all' ? 'bg-white/20 text-white' : 'bg-white text-ink-600',
                )}
              >
                {biz.tables.length}
              </span>
            </button>
            {AREAS.map((area) => {
              const count = biz.tables.filter((t) => t.area === area).length
              const active = areaFilter === area
              return (
                <button
                  key={area}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setAreaFilter(area)}
                  className={cn(
                    'inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-xs font-medium whitespace-nowrap transition-colors',
                    active ? 'bg-ink-900 text-white' : 'bg-ink-50 text-ink-700 hover:bg-ink-100',
                  )}
                >
                  {area}
                  <span
                    className={cn(
                      'rounded-full px-1.5 text-[10px] font-semibold tabular',
                      active ? 'bg-white/20 text-white' : 'bg-white text-ink-600',
                    )}
                  >
                    {count}
                  </span>
                </button>
              )
            })}
          </div>

          {/* Status Summary Legend + Reserve Button */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Table status summary">
              <button
                type="button"
                onClick={() => toggleStatusFilter('available')}
                aria-pressed={statusFilter === 'available'}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors',
                  statusFilter === 'available'
                    ? 'border-brand-500 bg-brand-50 text-brand-800 ring-1 ring-brand-500'
                    : 'border-line bg-surface text-ink-700 hover:bg-ink-50',
                )}
              >
                <span className="h-2 w-2 rounded-full bg-brand-500" aria-hidden="true" />
                Available <strong className="tabular">{counts.available}</strong>
              </button>

              <button
                type="button"
                onClick={() => toggleStatusFilter('occupied')}
                aria-pressed={statusFilter === 'occupied'}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors',
                  statusFilter === 'occupied'
                    ? 'border-ink-900 bg-ink-900 text-white'
                    : 'border-line bg-surface text-ink-700 hover:bg-ink-50',
                )}
              >
                <span
                  className={cn('h-2 w-2 rounded-full', statusFilter === 'occupied' ? 'bg-brand-400' : 'bg-ink-900')}
                  aria-hidden="true"
                />
                Occupied <strong className="tabular">{counts.occupied}</strong>
              </button>

              <button
                type="button"
                onClick={() => toggleStatusFilter('reserved')}
                aria-pressed={statusFilter === 'reserved'}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors',
                  statusFilter === 'reserved'
                    ? 'border-warning-500 bg-warning-50 text-warning-700 ring-1 ring-warning-500'
                    : 'border-line bg-surface text-ink-700 hover:bg-ink-50',
                )}
              >
                <span className="h-2 w-2 rounded-full bg-warning-500" aria-hidden="true" />
                Reserved <strong className="tabular">{counts.reserved}</strong>
              </button>

              {cleaningEnabled && (
                <button
                  type="button"
                  onClick={() => toggleStatusFilter('cleaning')}
                  aria-pressed={statusFilter === 'cleaning'}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors',
                    statusFilter === 'cleaning'
                      ? 'border-danger-500 bg-danger-50 text-danger-700 ring-1 ring-danger-500'
                      : 'border-line bg-surface text-ink-700 hover:bg-ink-50',
                  )}
                >
                  <span className="h-2 w-2 rounded-full bg-danger-500" aria-hidden="true" />
                  Needs cleaning <strong className="tabular">{counts.cleaning}</strong>
                </button>
              )}
            </div>

            <Button variant="primary" size="sm" onClick={() => setReserveModalOpen(true)}>
              <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
              Reserve table
            </Button>
          </div>
        </div>
      </header>

      {/* Floor Plan Area Sections */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-6 scrollbar-thin">
        <div className="mx-auto max-w-7xl space-y-6">
          {areasToRender.length === 0 ? (
            <EmptyState
              icon={<Utensils className="h-5 w-5" aria-hidden="true" />}
              title="No tables match this filter"
              description="Try clearing the status filter or switching to All areas."
              action={
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setAreaFilter('all')
                    setStatusFilter('all')
                  }}
                >
                  Show all tables
                </Button>
              }
            />
          ) : (
            areasToRender.map(({ area, tables }) => {
              const occupiedInSection = tables.filter((t) => effectiveStatus(t) === 'occupied').length
              return (
                <section key={area} aria-label={area} className="space-y-3">
                  <div className="flex items-center justify-between border-b border-line pb-2">
                    <div className="flex items-center gap-2">
                      <h2 className="text-sm font-semibold text-ink-900">{area}</h2>
                      <span className="text-xs text-ink-500 tabular">
                        {tables.length} {tables.length === 1 ? 'table' : 'tables'}
                        {occupiedInSection > 0 ? ` · ${occupiedInSection} occupied` : ''}
                      </span>
                    </div>
                  </div>

                  {/* Responsive visual floor grid styled by table shape */}
                  <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                    {tables.map((table) => {
                      const status = effectiveStatus(table)
                      const order =
                        openOrderByTable.get(table.id) ??
                        (table.orderId ? biz.orders.find((o) => o.id === table.orderId && o.status === 'open') : undefined)
                      const orderTotals = order
                        ? cartTotals(order.items, order.cartDiscount, order.customerId)
                        : null
                      const kitchenPill = order ? getOrderKitchenPill(order) : null
                      const waiter = order ? biz.employees.find((e) => e.id === order.waiterId) : undefined

                      const shapeRadius =
                        table.shape === 'round'
                          ? 'rounded-2xl'
                          : table.shape === 'rect'
                            ? 'rounded-xl'
                            : 'rounded-xl'
                      const shapeSpan = table.shape === 'rect' && table.seats >= 6 ? 'sm:col-span-2' : ''

                      /* OCCUPIED TABLE CARD */
                      if (status === 'occupied' && order && orderTotals) {
                        return (
                          <div
                            key={table.id}
                            className={cn(
                              'group relative flex flex-col justify-between border-2 border-ink-900 bg-ink-900 p-4 text-white shadow-sm transition-all hover:bg-ink-800',
                              shapeRadius,
                              shapeSpan,
                            )}
                          >
                            <button
                              type="button"
                              onClick={() => router.push(`/pos/orders?order=${order.id}`)}
                              className="flex flex-1 flex-col text-left focus-visible:outline-offset-2"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="flex items-center gap-2">
                                  <span className="flex h-10 min-w-10 items-center justify-center rounded-lg bg-brand-500 px-2.5 text-base font-bold text-white shadow-xs">
                                    {table.label}
                                  </span>
                                  <div>
                                    <div className="flex items-center gap-1.5">
                                      <span className="font-mono text-xs font-bold text-brand-300 tabular">
                                        Order #{order.number}
                                      </span>
                                      <TableShapeBadge shape={table.shape} occupied />
                                    </div>
                                    <p className="mt-0.5 flex items-center gap-1 text-[11px] text-ink-300 tabular">
                                      <Users className="h-3 w-3" aria-hidden="true" />
                                      {order.guests ?? table.seats} / {table.seats} seats
                                      {waiter ? ` · ${waiter.name.split(' ')[0]}` : ''}
                                    </p>
                                  </div>
                                </div>
                                {kitchenPill && (
                                  <Badge
                                    tone={kitchenPill.tone}
                                    dot
                                    pulse={kitchenPill.pulse}
                                    className="border-white/15"
                                  >
                                    {kitchenPill.label}
                                  </Badge>
                                )}
                              </div>

                              <div className="mt-4 flex items-end justify-between gap-2 border-t border-ink-800 pt-3">
                                <div>
                                  <p className="text-[11px] text-ink-400 tabular">
                                    {orderTotals.itemCount} {orderTotals.itemCount === 1 ? 'item' : 'items'} ·{' '}
                                    {minutesSince(order.createdAt, now)}m elapsed
                                  </p>
                                  <p className="mt-0.5 text-lg font-bold tracking-tight text-white tabular">
                                    {money(orderTotals.total)}
                                  </p>
                                </div>
                                <span className="inline-flex items-center gap-1 text-xs font-medium text-brand-300 group-hover:translate-x-0.5 transition-transform">
                                  Open order
                                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                                </span>
                              </div>
                            </button>

                            {/* Secondary Move Table action — never creates duplicate */}
                            <div className="mt-3 flex items-center justify-between gap-2 border-t border-ink-800/80 pt-2.5">
                              <span className="text-[11px] text-ink-400">Active service</span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  setMoveSource({ table, order })
                                }}
                                className="inline-flex h-7 items-center gap-1 rounded-md border border-ink-700 bg-ink-800 px-2.5 text-[11px] font-medium text-ink-200 transition-colors hover:border-ink-600 hover:bg-ink-700 hover:text-white"
                              >
                                <ArrowRightLeft className="h-3 w-3" aria-hidden="true" />
                                Move table
                              </button>
                            </div>
                          </div>
                        )
                      }

                      /* RESERVED TABLE CARD */
                      if (status === 'reserved') {
                        return (
                          <button
                            key={table.id}
                            type="button"
                            onClick={() => setReservedTable(table)}
                            className={cn(
                              'flex flex-col justify-between border-2 border-warning-500/70 bg-warning-50/55 p-4 text-left shadow-xs transition-all hover:border-warning-500 hover:bg-warning-50',
                              shapeRadius,
                              shapeSpan,
                            )}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <span className="flex h-10 min-w-10 items-center justify-center rounded-lg bg-warning-500 px-2.5 text-base font-bold text-ink-950">
                                  {table.label}
                                </span>
                                <div>
                                  <div className="flex items-center gap-1.5">
                                    <span className="text-xs font-semibold text-ink-900">
                                      {table.reservation?.name ?? 'Reserved'}
                                    </span>
                                    <TableShapeBadge shape={table.shape} occupied={false} />
                                  </div>
                                  <p className="mt-0.5 flex items-center gap-1 text-[11px] text-ink-600 tabular">
                                    <Users className="h-3 w-3 text-ink-400" aria-hidden="true" />
                                    {table.reservation?.guests ?? table.seats} guests · {table.seats} seats
                                  </p>
                                </div>
                              </div>
                              <Badge tone="warning" dot>
                                Reserved
                              </Badge>
                            </div>

                            <div className="mt-4 flex items-center justify-between border-t border-warning-500/25 pt-3 text-xs">
                              <span className="inline-flex items-center gap-1 font-semibold text-warning-700 tabular">
                                <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                                {table.reservation?.time ?? 'Booked'}
                              </span>
                              <span className="font-medium text-ink-700">Seat or cancel →</span>
                            </div>
                          </button>
                        )
                      }

                      /* NEEDS CLEANING CARD */
                      if (status === 'cleaning') {
                        return (
                          <div
                            key={table.id}
                            className={cn(
                              'flex flex-col justify-between border-2 border-danger-500/45 bg-danger-50/45 p-4 shadow-xs',
                              shapeRadius,
                              shapeSpan,
                            )}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <span className="flex h-10 min-w-10 items-center justify-center rounded-lg bg-danger-100 px-2.5 text-base font-bold text-danger-700">
                                  {table.label}
                                </span>
                                <div>
                                  <div className="flex items-center gap-1.5">
                                    <span className="text-xs font-semibold text-ink-900">{table.area}</span>
                                    <TableShapeBadge shape={table.shape} occupied={false} />
                                  </div>
                                  <p className="mt-0.5 flex items-center gap-1 text-[11px] text-ink-600 tabular">
                                    <Users className="h-3 w-3 text-ink-400" aria-hidden="true" />
                                    {table.seats} {table.seats === 1 ? 'seat' : 'seats'}
                                  </p>
                                </div>
                              </div>
                              <Badge tone="danger" dot>
                                Needs cleaning
                              </Badge>
                            </div>

                            <div className="mt-4 border-t border-danger-500/20 pt-3">
                              <Button
                                variant="primary"
                                size="sm"
                                className="w-full"
                                onClick={() => {
                                  setTableStatus(table.id, 'available')
                                  toast(`${table.label} ready`, 'Table marked clean and available.')
                                }}
                              >
                                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                                Mark Clean &amp; Available
                              </Button>
                            </div>
                          </div>
                        )
                      }

                      /* AVAILABLE TABLE CARD */
                      return (
                        <button
                          key={table.id}
                          type="button"
                          onClick={() => setAvailableTable(table)}
                          className={cn(
                            'group flex flex-col justify-between border-2 border-brand-200/80 bg-surface p-4 text-left shadow-xs transition-all hover:border-brand-500 hover:shadow-sm',
                            shapeRadius,
                            shapeSpan,
                          )}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span className="flex h-10 min-w-10 items-center justify-center rounded-lg bg-brand-50 px-2.5 text-base font-bold text-brand-800 group-hover:bg-brand-500 group-hover:text-white transition-colors">
                                {table.label}
                              </span>
                              <div>
                                <div className="flex items-center gap-1.5">
                                  <span className="text-xs font-semibold text-ink-900">{table.area}</span>
                                  <TableShapeBadge shape={table.shape} occupied={false} />
                                </div>
                                <p className="mt-0.5 flex items-center gap-1 text-[11px] text-ink-500 tabular">
                                  <Users className="h-3 w-3 text-ink-400" aria-hidden="true" />
                                  {table.seats} {table.seats === 1 ? 'seat' : 'seats'}
                                </p>
                              </div>
                            </div>
                            <Badge tone="success" dot>
                              Available
                            </Badge>
                          </div>

                          <div className="mt-4 flex items-center justify-between border-t border-line pt-3 text-xs">
                            <span className="text-ink-500">Ready for guests</span>
                            <span className="font-semibold text-brand-700 group-hover:underline">
                              Seat or reserve →
                            </span>
                          </div>
                        </button>
                      )
                    })}
                  </div>
                </section>
              )
            })
          )}
        </div>
      </div>

      {/* ------------------------------------------------------------------ */}
      {/* MODALS                                                             */}
      {/* ------------------------------------------------------------------ */}

      {/* Available Table Quick Action Modal (Start Dine-in OR Reserve) */}
      <AvailableTableModal
        table={availableTable}
        onClose={() => setAvailableTable(null)}
        onStartOrder={(table, guests, customerName, note) => {
          setAvailableTable(null)
          openOrStartDineIn(table, guests, customerName, note)
        }}
        onReserve={(table, name, timeStr, guests) => {
          saveReservation(table.id, name, timeStr, guests)
          setAvailableTable(null)
        }}
      />

      {/* Reserved Table Action Modal (Seat Guests & Open Order OR Cancel Reservation) */}
      {reservedTable && (
        <Modal
          open={!!reservedTable}
          onClose={() => setReservedTable(null)}
          title={`Reservation · ${reservedTable.label}`}
          description={`${reservedTable.area} · ${reservedTable.seats} seats`}
          size="sm"
        >
          <div className="space-y-4">
            <div className="rounded-lg border border-warning-500/40 bg-warning-50/70 p-3.5 space-y-1.5 text-sm">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-ink-900">
                  {reservedTable.reservation?.name ?? 'Reserved party'}
                </span>
                <Badge tone="warning">{reservedTable.reservation?.time ?? 'Booked'}</Badge>
              </div>
              <p className="text-xs text-ink-600 tabular">
                Party of {reservedTable.reservation?.guests ?? reservedTable.seats} guests
              </p>
            </div>

            <div className="grid grid-cols-1 gap-2">
              <Button
                variant="primary"
                size="lg"
                className="w-full"
                onClick={() => {
                  const t = reservedTable
                  setReservedTable(null)
                  openOrStartDineIn(
                    t,
                    t.reservation?.guests ?? t.seats,
                    t.reservation?.name,
                    t.reservation?.time ? `Reservation ${t.reservation.time}` : undefined,
                  )
                }}
              >
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                Seat Guests &amp; Open Order
              </Button>
              <Button
                variant="outline"
                size="md"
                className="w-full text-danger-600 hover:bg-danger-50 hover:text-danger-700"
                onClick={() => {
                  const label = reservedTable.label
                  setTableStatus(reservedTable.id, 'available')
                  toast(`Reservation cancelled`, `${label} is now available.`, 'warning')
                  setReservedTable(null)
                }}
              >
                <XCircle className="h-4 w-4" aria-hidden="true" />
                Cancel Reservation
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {/* Move Occupied Table Modal */}
      {moveSource && (
        <Modal
          open={!!moveSource}
          onClose={() => setMoveSource(null)}
          title={`Move ${moveSource.table.label} · Order #${moveSource.order.number}`}
          description="Choose an available table to move this party and their active ticket."
          size="md"
        >
          {(() => {
            const candidates = biz.tables.filter(
              (t) => t.id !== moveSource.table.id && effectiveStatus(t) !== 'occupied' && !t.orderId,
            )
            if (candidates.length === 0) {
              return <EmptyState title="No available tables" description="All other tables are currently occupied." />
            }
            return (
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {candidates.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      void attempt(() => till.moveOrder(moveSource.order.id, t.id), 'Table not moved')
                      toast('Table moved', `Order #${moveSource.order.number} moved from ${moveSource.table.label} to ${t.label}.`)
                      setMoveSource(null)
                    }}
                    className="flex flex-col rounded-lg border border-line bg-surface p-3 text-left transition-colors hover:border-brand-500 hover:bg-brand-50/50"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-bold text-ink-900">{t.label}</span>
                      <span className="text-xs text-ink-500 tabular">{t.seats} seats</span>
                    </div>
                    <span className="mt-1 text-[11px] text-ink-500">{t.area}</span>
                    <span
                      className={cn(
                        'mt-1.5 text-[10px] font-semibold',
                        effectiveStatus(t) === 'available'
                          ? 'text-success-700'
                          : effectiveStatus(t) === 'reserved'
                            ? 'text-warning-700'
                            : 'text-danger-600',
                      )}
                    >
                      {effectiveStatus(t) === 'available'
                        ? 'Available'
                        : effectiveStatus(t) === 'reserved'
                          ? `Reserved (${t.reservation?.time ?? ''})`
                          : 'Needs cleaning'}
                    </span>
                  </button>
                ))}
              </div>
            )
          })()}
        </Modal>
      )}

      {/* Global "+ Reserve Table" Modal */}
      <ReserveAnyTableModal
        open={reserveModalOpen}
        availableTables={biz.tables.filter((t) => effectiveStatus(t) === 'available')}
        onClose={() => setReserveModalOpen(false)}
        onReserve={(tableId, name, timeStr, guests) => {
          saveReservation(tableId, name, timeStr, guests)
          setReserveModalOpen(false)
        }}
      />
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Available Table Modal (Start Dine-in Order / Mark Reserved)        */
/* ------------------------------------------------------------------ */

function AvailableTableModal({
  table,
  onClose,
  onStartOrder,
  onReserve,
}: {
  table: RestaurantTable | null
  onClose: () => void
  onStartOrder: (table: RestaurantTable, guests: number, customerName?: string, note?: string) => void
  onReserve: (table: RestaurantTable, name: string, timeStr: string, guests: number) => void
}) {
  const [mode, setMode] = useState<'seat' | 'reserve'>('seat')
  const [guests, setGuests] = useState(2)
  const [guestName, setGuestName] = useState('')
  const [note, setNote] = useState('')
  const [resTime, setResTime] = useState('19:00')

  useEffect(() => {
    if (!table) return
    setMode('seat')
    setGuests(Math.min(2, table.seats))
    setGuestName('')
    setNote('')
    setResTime('19:00')
  }, [table])

  if (!table) return null

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (mode === 'seat') {
      onStartOrder(table, guests, guestName, note)
    } else {
      if (!guestName.trim()) return
      onReserve(table, guestName, resTime, guests)
    }
  }

  return (
    <Modal
      open={!!table}
      onClose={onClose}
      title={`Table ${table.label}`}
      description={`${table.area} · ${table.seats} ${table.seats === 1 ? 'seat' : 'seats'} · Available`}
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="avail-table-form" variant="primary" disabled={mode === 'reserve' && !guestName.trim()}>
            {mode === 'seat' ? 'Start Dine-in Order' : 'Mark Reserved'}
          </Button>
        </>
      }
    >
      <form id="avail-table-form" onSubmit={submit} className="space-y-4">
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setMode('seat')}
            className={cn(
              'flex items-center justify-center gap-1.5 rounded-md border py-2 text-xs font-semibold transition-colors',
              mode === 'seat'
                ? 'border-brand-500 bg-brand-50 text-brand-800 ring-1 ring-brand-500'
                : 'border-line bg-surface text-ink-600 hover:bg-ink-50',
            )}
          >
            <Utensils className="h-3.5 w-3.5" aria-hidden="true" />
            Start Dine-in
          </button>
          <button
            type="button"
            onClick={() => setMode('reserve')}
            className={cn(
              'flex items-center justify-center gap-1.5 rounded-md border py-2 text-xs font-semibold transition-colors',
              mode === 'reserve'
                ? 'border-warning-500 bg-warning-50 text-warning-700 ring-1 ring-warning-500'
                : 'border-line bg-surface text-ink-600 hover:bg-ink-50',
            )}
          >
            <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
            Mark Reserved
          </button>
        </div>

        <div className="space-y-1">
          <span className="block text-xs font-medium text-ink-700">Party size</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-label="Decrease guests"
              onClick={() => setGuests((g) => Math.max(1, g - 1))}
              className="flex h-9 w-9 items-center justify-center rounded-md border border-line-strong bg-surface text-ink-700 hover:bg-ink-50"
            >
              <Minus className="h-4 w-4" aria-hidden="true" />
            </button>
            <span className="inline-flex h-9 min-w-[4rem] items-center justify-center gap-1.5 rounded-md border border-line bg-ink-50 px-3 text-sm font-bold text-ink-900 tabular">
              <Users className="h-3.5 w-3.5 text-ink-400" aria-hidden="true" />
              {guests}
            </span>
            <button
              type="button"
              aria-label="Increase guests"
              onClick={() => setGuests((g) => Math.min(20, g + 1))}
              className="flex h-9 w-9 items-center justify-center rounded-md border border-line-strong bg-surface text-ink-700 hover:bg-ink-50"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        <Field
          label={mode === 'reserve' ? 'Guest name' : 'Guest name (optional)'}
          htmlFor="at-guest-name"
          required={mode === 'reserve'}
        >
          <Input
            id="at-guest-name"
            autoFocus
            required={mode === 'reserve'}
            value={guestName}
            onChange={(e) => setGuestName(e.target.value)}
            placeholder="e.g. Mr Moyo"
          />
        </Field>

        {mode === 'reserve' ? (
          <Field label="Reservation time" htmlFor="at-res-time" required>
            <Input id="at-res-time" type="time" value={resTime} onChange={(e) => setResTime(e.target.value)} required />
          </Field>
        ) : (
          <Field label="Table note (optional)" htmlFor="at-note">
            <Input
              id="at-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. Window request, birthday"
            />
          </Field>
        )}
      </form>
    </Modal>
  )
}

/* ------------------------------------------------------------------ */
/* Reserve Any Available Table Modal                                   */
/* ------------------------------------------------------------------ */

function ReserveAnyTableModal({
  open,
  availableTables,
  onClose,
  onReserve,
}: {
  open: boolean
  availableTables: RestaurantTable[]
  onClose: () => void
  onReserve: (tableId: string, name: string, timeStr: string, guests: number) => void
}) {
  const [tableId, setTableId] = useState('')
  const [name, setName] = useState('')
  const [timeStr, setTimeStr] = useState('19:00')
  const [guests, setGuests] = useState(2)

  useEffect(() => {
    if (!open) return
    const first = availableTables[0]
    setTableId(first?.id ?? '')
    setName('')
    setTimeStr('19:00')
    setGuests(first ? Math.min(4, first.seats) : 2)
    // Only when it opens: another till changing a table must not wipe what is being typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!tableId || !name.trim()) return
    onReserve(tableId, name, timeStr, guests)
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Reserve a table"
      description="Hold an available table for an upcoming party."
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            form="reserve-any-form"
            variant="primary"
            disabled={!tableId || !name.trim() || availableTables.length === 0}
          >
            Confirm reservation
          </Button>
        </>
      }
    >
      {availableTables.length === 0 ? (
        <EmptyState
          title="No available tables to reserve"
          description="All tables are currently occupied, reserved, or awaiting cleaning."
        />
      ) : (
        <form id="reserve-any-form" onSubmit={submit} className="space-y-3.5">
          <Field label="Table" htmlFor="res-table" required>
            <Select
              id="res-table"
              value={tableId}
              onChange={(e) => {
                setTableId(e.target.value)
                const t = availableTables.find((x) => x.id === e.target.value)
                if (t) setGuests((g) => Math.min(Math.max(1, g), t.seats))
              }}
            >
              {availableTables.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label} — {t.area} ({t.seats} seats)
                </option>
              ))}
            </Select>
          </Field>

          <Field label="Guest / party name" htmlFor="res-name" required>
            <Input
              id="res-name"
              autoFocus
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Mrs Chikore"
            />
          </Field>

          <div className="grid grid-cols-2 gap-3">
            <Field label="Time" htmlFor="res-time" required>
              <Input id="res-time" type="time" value={timeStr} onChange={(e) => setTimeStr(e.target.value)} required />
            </Field>
            <Field label="Guests" htmlFor="res-guests" required>
              <Input
                id="res-guests"
                type="number"
                min={1}
                max={20}
                value={guests}
                onChange={(e) => setGuests(Math.max(1, Number(e.target.value) || 1))}
                className="tabular"
                required
              />
            </Field>
          </div>
        </form>
      )}
    </Modal>
  )
}
