'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  Bell,
  BellOff,
  CheckCheck,
  ChefHat,
  Clock,
  Coffee,
  Flame,
  Layers,
  Network,
  Play,
  Radio,
  RotateCcw,
  ShoppingBag,
  Truck,
  Undo2,
  Utensils,
} from 'lucide-react'
import type { KitchenStatus, KitchenTicket, OrderItem, OrderType, Product, RestaurantOrder } from '@/lib/types'
import { attempt, pos as till, useBiz, useConnectivity, usePos } from '@/lib/store'
import { getDeviceContext, resolveNetworkStatus } from '@/lib/hierarchy'
import { minutesSince, ORDER_TYPE_LABELS, time } from '@/lib/format'
import { cn } from '@/lib/utils'
import { Badge, type Tone } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/feedback'

type StationFilter = 'all' | NonNullable<Product['prepStation']>

interface HydratedTicket {
  ticket: KitchenTicket
  order: RestaurantOrder
  tableLabel?: string
  waiterName: string
  allItems: { item: OrderItem; station: NonNullable<Product['prepStation']> }[]
  visibleItems: { item: OrderItem; station: NonNullable<Product['prepStation']> }[]
  otherStationCount: number
}

const STATIONS: { key: StationFilter; label: string; icon: typeof Layers }[] = [
  { key: 'all', label: 'All stations', icon: Layers },
  { key: 'kitchen', label: 'Kitchen', icon: ChefHat },
  { key: 'grill', label: 'Grill', icon: Flame },
  { key: 'bar', label: 'Bar', icon: Coffee },
]

const COLUMNS: {
  status: KitchenStatus
  title: string
  emptyText: string
  headerAccent: string
  badgeTone: Tone
  dotColor: string
}[] = [
  {
    status: 'new',
    title: 'New Orders',
    emptyText: 'No new tickets waiting',
    headerAccent: 'border-t-info-500',
    badgeTone: 'info',
    dotColor: 'bg-info-500',
  },
  {
    status: 'preparing',
    title: 'Preparing',
    emptyText: 'Nothing currently on the line',
    headerAccent: 'border-t-warning-500',
    badgeTone: 'warning',
    dotColor: 'bg-warning-500',
  },
  {
    status: 'ready',
    title: 'Ready for Service',
    emptyText: 'No orders awaiting pickup',
    headerAccent: 'border-t-brand-500',
    badgeTone: 'success',
    dotColor: 'bg-brand-500',
  },
  {
    status: 'completed',
    title: 'Completed',
    emptyText: 'Completed tickets appear here',
    headerAccent: 'border-t-ink-300',
    badgeTone: 'neutral',
    dotColor: 'bg-ink-400',
  },
]

const ORDER_TYPE_ICON: Record<OrderType, typeof Utensils> = {
  dine_in: Utensils,
  takeaway: ShoppingBag,
  collection: Clock,
  delivery: Truck,
}

const COURSE_LABELS: Record<NonNullable<OrderItem['course']>, string> = {
  starter: 'Starter',
  main: 'Main',
  dessert: 'Dessert',
  drink: 'Drink',
}

function elapsedTone(mins: number): Tone {
  if (mins > 20) return 'danger'
  if (mins >= 10) return 'warning'
  return 'neutral'
}

function StationTag({ station }: { station: NonNullable<Product['prepStation']> }) {
  if (station === 'grill') {
    return (
      <span className="inline-flex items-center gap-0.5 rounded bg-danger-50 px-1.5 py-0.5 text-[10px] font-semibold text-danger-700">
        <Flame className="h-2.5 w-2.5" aria-hidden="true" />
        Grill
      </span>
    )
  }
  if (station === 'bar') {
    return (
      <span className="inline-flex items-center gap-0.5 rounded bg-info-50 px-1.5 py-0.5 text-[10px] font-semibold text-info-700">
        <Coffee className="h-2.5 w-2.5" aria-hidden="true" />
        Bar
      </span>
    )
  }
  return (
    <span className="inline-flex items-center gap-0.5 rounded bg-ink-100 px-1.5 py-0.5 text-[10px] font-semibold text-ink-600">
      <ChefHat className="h-2.5 w-2.5" aria-hidden="true" />
      Kitchen
    </span>
  )
}

function chime() {
  try {
    const ctx = new AudioContext()
    ;[880, 1320].forEach((frequency, i) => {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.frequency.value = frequency
      gain.gain.value = 0.12
      osc.connect(gain).connect(ctx.destination)
      osc.start(ctx.currentTime + i * 0.18)
      osc.stop(ctx.currentTime + i * 0.18 + 0.16)
      if (i) osc.onended = () => void ctx.close()
    })
  } catch {
    // The browser may refuse sound until somebody touches the screen.
  }
}

export function KitchenDisplayView() {
  const biz = useBiz()
  const pos = usePos()
  const conn = useConnectivity()
  const ctx = getDeviceContext(biz, pos.deviceId)
  const net = resolveNetworkStatus({
    conn,
    location: ctx.location,
    setupComplete: pos.setupComplete,
    pendingTx: 0,
    pendingMovements: 0,
  })
  const gatewayDown = net.mode === 'cloud_gateway_down' || net.mode === 'independent_gateway_down'

  const [stationFilter, setStationFilter] = useState<StationFilter>('all')
  const [soundEnabled, setSoundEnabled] = useState(true)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 15000)
    return () => clearInterval(id)
  }, [])

  const productMap = useMemo(() => new Map(biz.products.map((p) => [p.id, p])), [biz.products])
  const tableMap = useMemo(() => new Map(biz.tables.map((t) => [t.id, t])), [biz.tables])
  const employeeMap = useMemo(() => new Map(biz.employees.map((e) => [e.id, e])), [biz.employees])

  // Build hydrated ticket records across non-cancelled orders
  const allHydrated = useMemo<HydratedTicket[]>(() => {
    const list: HydratedTicket[] = []
    for (const order of biz.orders) {
      if (order.status === 'cancelled') continue
      const table = order.tableId ? tableMap.get(order.tableId) : undefined
      const waiter = employeeMap.get(order.waiterId)
      for (const ticket of order.tickets) {
        const allItems = ticket.itemIds
          .map((id) => order.items.find((i) => i.id === id))
          .filter((item): item is OrderItem => Boolean(item))
          .map((item) => ({
            item,
            station: productMap.get(item.productId)?.prepStation ?? ('kitchen' as const),
          }))

        if (allItems.length === 0) continue

        const visibleItems =
          stationFilter === 'all' ? allItems : allItems.filter((entry) => entry.station === stationFilter)

        list.push({
          ticket,
          order,
          tableLabel: table?.label,
          waiterName: waiter?.name.split(' ')[0] ?? 'Staff',
          allItems,
          visibleItems,
          otherStationCount: allItems.length - visibleItems.length,
        })
      }
    }
    return list
  }, [biz.orders, productMap, tableMap, employeeMap, stationFilter])

  // Active ticket counts per station (new + preparing) for the station pills
  const stationActiveCounts = useMemo(() => {
    const c: Record<StationFilter, number> = { all: 0, kitchen: 0, grill: 0, bar: 0 }
    for (const h of allHydrated) {
      if (h.ticket.status !== 'new' && h.ticket.status !== 'preparing') continue
      c.all += 1
      const stationsInTicket = new Set(h.allItems.map((x) => x.station))
      for (const s of stationsInTicket) c[s] += 1
    }
    return c
  }, [allHydrated])

  const filteredTickets = useMemo(() => {
    return stationFilter === 'all' ? allHydrated : allHydrated.filter((h) => h.visibleItems.length > 0)
  }, [allHydrated, stationFilter])

  const byStatus = useMemo<Record<KitchenStatus, HydratedTicket[]>>(() => {
    const grouped: Record<KitchenStatus, HydratedTicket[]> = {
      new: [],
      preparing: [],
      ready: [],
      completed: [],
    }
    for (const h of filteredTickets) {
      grouped[h.ticket.status].push(h)
    }
    // Active columns: FIFO (oldest/most urgent first)
    const byOldest = (a: HydratedTicket, b: HydratedTicket) =>
      new Date(a.ticket.createdAt).getTime() - new Date(b.ticket.createdAt).getTime()
    grouped.new.sort(byOldest)
    grouped.preparing.sort(byOldest)
    grouped.ready.sort(byOldest)
    // Completed: most recent first
    grouped.completed.sort(
      (a, b) =>
        new Date(b.ticket.completedAt ?? b.ticket.createdAt).getTime() -
        new Date(a.ticket.completedAt ?? a.ticket.createdAt).getTime(),
    )
    return grouped
  }, [filteredTickets])

  // A chime for each ticket that arrives while the screen is open
  const waiting = allHydrated.filter((h) => h.ticket.status === 'new').length
  const heard = useRef(waiting)
  useEffect(() => {
    if (soundEnabled && waiting > heard.current) chime()
    heard.current = waiting
  }, [waiting, soundEnabled])

  const updateStatus = async (h: HydratedTicket, next: KitchenStatus) => {
    if (!(await attempt(() => till.ticketStatus(h.order.id, h.ticket.id, next), 'Ticket not changed'))) return
    const dest = h.tableLabel ?? h.order.customerName ?? ORDER_TYPE_LABELS[h.order.type]
    if (next === 'preparing') {
      toast(`Ticket #${h.ticket.number} started`, `${dest} · Order #${h.order.number} moved to Preparing.`, 'info')
    } else if (next === 'ready') {
      toast(`Ticket #${h.ticket.number} ready for service`, `Alerting floor staff for ${dest} (#${h.order.number}).`, 'success')
    } else if (next === 'completed') {
      toast(`Ticket #${h.ticket.number} served`, `${dest} · Order #${h.order.number} marked completed.`)
    }
  }

  return (
    <div className="flex h-full flex-col overflow-hidden bg-canvas">
      {/* ------------------------------------------------------------------ */}
      {/* KDS TOP CONTROL BAR                                                */}
      {/* ------------------------------------------------------------------ */}
      <header className="shrink-0 border-b border-line bg-surface px-4 py-2.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Prep Station Filter */}
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar" role="tablist" aria-label="Prep stations">
            {STATIONS.map((st) => {
              const Icon = st.icon
              const active = stationFilter === st.key
              const count = stationActiveCounts[st.key]
              return (
                <button
                  key={st.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setStationFilter(st.key)}
                  className={cn(
                    'inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-xs font-semibold whitespace-nowrap transition-colors',
                    active ? 'bg-ink-900 text-white shadow-xs' : 'bg-ink-50 text-ink-700 hover:bg-ink-100',
                  )}
                >
                  <Icon className={cn('h-3.5 w-3.5', active ? 'text-brand-400' : 'text-ink-500')} aria-hidden="true" />
                  <span>{st.label}</span>
                  {count > 0 && (
                    <span
                      className={cn(
                        'rounded-full px-1.5 text-[10px] font-bold tabular',
                        active ? 'bg-white/20 text-white' : 'bg-white text-ink-700',
                      )}
                    >
                      {count}
                    </span>
                  )}
                </button>
              )
            })}
          </div>

          {/* Ticket Status Counts */}
          <div className="hidden items-center gap-1.5 lg:flex" aria-label="Ticket counts by stage">
            <Badge tone="info" dot className="tabular">
              New <strong>{byStatus.new.length}</strong>
            </Badge>
            <Badge tone="warning" dot className="tabular">
              Preparing <strong>{byStatus.preparing.length}</strong>
            </Badge>
            <Badge tone="success" dot className="tabular">
              Ready <strong>{byStatus.ready.length}</strong>
            </Badge>
            <Badge tone="neutral" className="tabular">
              Completed <strong>{byStatus.completed.length}</strong>
            </Badge>
          </div>

          {/* Sound & Live Auto-Refresh Indicators */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-pressed={soundEnabled}
              onClick={() => {
                setSoundEnabled((v) => !v)
                toast(soundEnabled ? 'Kitchen chimes muted' : 'Kitchen chimes enabled', undefined, 'info')
              }}
              className={cn(
                'inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors',
                soundEnabled
                  ? 'border-brand-200 bg-brand-50 text-brand-800 hover:bg-brand-100/70'
                  : 'border-line bg-ink-50 text-ink-500 hover:bg-ink-100',
              )}
            >
              {soundEnabled ? (
                <Bell className="h-3.5 w-3.5 text-brand-600" aria-hidden="true" />
              ) : (
                <BellOff className="h-3.5 w-3.5 text-ink-400" aria-hidden="true" />
              )}
              <span className="hidden sm:inline">{soundEnabled ? 'Chime on' : 'Muted'}</span>
            </button>

            {net.lanActive ? (
              <Badge tone={!conn.online ? 'info' : 'brand'} className="hidden h-8 px-2.5 sm:inline-flex" title={net.detail}>
                <Network className="h-3 w-3" aria-hidden="true" />
                <span>
                  {!conn.online ? 'LAN KDS live (internet offline)' : `LAN · ${ctx.location?.gateway?.name ?? 'Gateway'}`}
                </span>
              </Badge>
            ) : gatewayDown ? (
              <Badge tone="warning" className="hidden h-8 px-2.5 sm:inline-flex" title={net.detail}>
                <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                <span>Local gateway offline</span>
              </Badge>
            ) : (
              <Badge tone="neutral" className="hidden h-8 px-2.5 sm:inline-flex" title={net.detail}>
                <span>Standalone KDS</span>
              </Badge>
            )}

            <Badge tone={gatewayDown ? 'warning' : 'success'} dot pulse={!gatewayDown} className="h-8 px-2.5 tabular">
              <Radio className="h-3 w-3" aria-hidden="true" />
              <span>Live · {time(new Date(now))}</span>
            </Badge>
          </div>
        </div>
      </header>

      {gatewayDown && (
        <div
          role="status"
          className="flex shrink-0 items-center justify-between gap-2 border-b border-warning-500/30 bg-warning-50 px-4 py-1.5 text-xs text-warning-800"
        >
          <span className="inline-flex items-center gap-1.5 font-medium">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            Local branch gateway ({ctx.location?.gateway?.name ?? 'LAN'}) is unreachable — tickets from peer POS tills will sync once LAN reconnects.
          </span>
        </div>
      )}

      {/* ------------------------------------------------------------------ */}
      {/* 4-COLUMN KDS BOARD                                                 */}
      {/* ------------------------------------------------------------------ */}
      <div className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-4 xl:overflow-hidden">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:h-full xl:grid-cols-4">
          {COLUMNS.map((col) => {
            const tickets = byStatus[col.status]
            return (
              <section
                key={col.status}
                aria-label={col.title}
                className={cn(
                  'flex flex-col overflow-hidden rounded-xl border border-line border-t-4 bg-ink-50/60 xl:min-h-0',
                  col.headerAccent,
                )}
              >
                {/* Column Header */}
                <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line bg-surface px-3.5 py-2.5">
                  <div className="flex items-center gap-2">
                    <span className={cn('h-2.5 w-2.5 rounded-full', col.dotColor)} aria-hidden="true" />
                    <h2 className="text-sm font-bold tracking-tight text-ink-900">{col.title}</h2>
                  </div>
                  <Badge tone={col.badgeTone} className="font-bold tabular">
                    {tickets.length}
                  </Badge>
                </div>

                {/* Column Ticket List */}
                <div className="flex-1 space-y-3 overflow-y-auto p-3 scrollbar-thin">
                  {tickets.length === 0 ? (
                    <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-line-strong bg-surface/60 px-4 py-10 text-center">
                      <p className="text-xs font-medium text-ink-500">{col.emptyText}</p>
                    </div>
                  ) : (
                    tickets.map((h) => (
                      <TicketCard
                        key={h.ticket.id}
                        data={h}
                        now={now}
                        showStationTags={stationFilter === 'all'}
                        onChangeStatus={(next) => updateStatus(h, next)}
                      />
                    ))
                  )}
                </div>
              </section>
            )
          })}
        </div>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* KDS Ticket Card                                                     */
/* ------------------------------------------------------------------ */

function TicketCard({
  data,
  now,
  showStationTags,
  onChangeStatus,
}: {
  data: HydratedTicket
  now: number
  showStationTags: boolean
  onChangeStatus: (next: KitchenStatus) => void
}) {
  const { ticket, order, tableLabel, waiterName, visibleItems, otherStationCount } = data
  const isCompleted = ticket.status === 'completed'
  const mins = minutesSince(ticket.createdAt, isCompleted && ticket.completedAt ? new Date(ticket.completedAt).getTime() : now)
  const timeBadgeTone: Tone = isCompleted ? 'neutral' : elapsedTone(mins)
  const isOverdue = !isCompleted && mins > 20
  const TypeIcon = ORDER_TYPE_ICON[order.type]

  const destinationLabel =
    order.type === 'dine_in'
      ? tableLabel
        ? `${tableLabel}${order.guests ? ` · ${order.guests}p` : ''}`
        : 'Dine-in'
      : order.customerName
        ? `${ORDER_TYPE_LABELS[order.type]} · ${order.customerName}`
        : ORDER_TYPE_LABELS[order.type]

  return (
    <article
      className={cn(
        'flex flex-col overflow-hidden rounded-xl border bg-surface shadow-xs transition-shadow hover:shadow-sm',
        isOverdue
          ? 'border-danger-500 ring-1 ring-danger-500/40'
          : ticket.status === 'ready'
            ? 'border-brand-300'
            : 'border-line',
        isCompleted && 'opacity-85',
      )}
    >
      {/* Card Header */}
      <div
        className={cn(
          'border-b border-line px-3.5 py-2.5',
          isOverdue
            ? 'bg-danger-50/70'
            : ticket.status === 'ready'
              ? 'bg-brand-50/60'
              : ticket.status === 'preparing'
                ? 'bg-warning-50/45'
                : 'bg-ink-50/60',
        )}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-mono text-sm font-bold text-ink-900 tabular">#{ticket.number}</span>
              <span className="font-mono text-xs text-ink-500 tabular">Order #{order.number}</span>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 rounded-md bg-ink-900 px-2 py-0.5 text-xs font-bold text-white">
                <TypeIcon className="h-3 w-3 text-brand-400" aria-hidden="true" />
                {destinationLabel}
              </span>
              <span className="text-[11px] text-ink-500">{waiterName}</span>
            </div>
          </div>

          <div className="flex shrink-0 flex-col items-end gap-1">
            <Badge tone={timeBadgeTone} dot={!isCompleted} pulse={isOverdue} className="font-bold tabular">
              <Clock className="h-3 w-3" aria-hidden="true" />
              {isCompleted ? `${mins}m prep` : `${mins}m`}
            </Badge>
            <span className="text-[10px] text-ink-400 tabular">Sent {time(ticket.createdAt)}</span>
          </div>
        </div>

        {/* Order-level note (e.g. Collect at 12:45) */}
        {order.note && (
          <div className="mt-2 flex items-start gap-1.5 rounded-md border border-warning-500/40 bg-warning-50 px-2 py-1 text-xs font-semibold text-warning-700">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{order.note}</span>
          </div>
        )}
      </div>

      {/* Items List */}
      <ul className="divide-y divide-line px-3.5 py-1">
        {visibleItems.map(({ item, station }) => (
          <li key={item.id} className="py-2.5">
            <div className="flex items-start justify-between gap-2">
              <p className="text-sm leading-snug text-ink-900">
                <span className="mr-1.5 inline-flex min-w-[1.6rem] items-center justify-center rounded bg-ink-900 px-1.5 py-0.5 font-mono text-xs font-bold text-white tabular">
                  {item.qty}×
                </span>
                <span className="font-bold">{item.name}</span>
              </p>
              <div className="flex shrink-0 items-center gap-1">
                {item.course && (
                  <span className="rounded bg-ink-100 px-1.5 py-0.5 text-[10px] font-medium text-ink-600">
                    {COURSE_LABELS[item.course]}
                  </span>
                )}
                {showStationTags && <StationTag station={station} />}
              </div>
            </div>

            {/* Modifiers */}
            {item.modifiers && item.modifiers.length > 0 && (
              <ul className="mt-1.5 space-y-0.5 pl-8">
                {item.modifiers.map((m) => (
                  <li key={`${m.groupId}-${m.optionId}`} className="text-xs font-medium text-ink-700">
                    <span className="mr-1 text-brand-600">+</span>
                    {m.name}
                  </li>
                ))}
              </ul>
            )}

            {/* Special instruction callout box */}
            {item.note && (
              <div
                role="note"
                className="mt-2 ml-7 flex items-start gap-1.5 rounded-md border border-warning-500/60 bg-warning-50 px-2.5 py-1.5 text-xs font-semibold text-warning-700"
              >
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning-700" aria-hidden="true" />
                <span>{item.note}</span>
              </div>
            )}
          </li>
        ))}
      </ul>

      {otherStationCount > 0 && (
        <div className="border-t border-line/70 bg-ink-50/50 px-3.5 py-1.5 text-[11px] text-ink-500">
          +{otherStationCount} other {otherStationCount === 1 ? 'item' : 'items'} on another prep station
        </div>
      )}

      {/* Touch-Friendly Action Footer */}
      <div className="mt-auto border-t border-line bg-ink-50/40 p-2.5">
        {ticket.status === 'new' && (
          <Button
            variant="dark"
            size="lg"
            className="w-full"
            onClick={() => onChangeStatus('preparing')}
          >
            <Play className="h-4 w-4 text-brand-400" aria-hidden="true" />
            Start preparing
          </Button>
        )}

        {ticket.status === 'preparing' && (
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="lg"
              aria-label={`Move Ticket #${ticket.number} back to New`}
              title="Move back to New"
              onClick={() => onChangeStatus('new')}
              className="px-3 text-ink-600"
            >
              <Undo2 className="h-4 w-4" aria-hidden="true" />
            </Button>
            <Button
              variant="primary"
              size="lg"
              className="flex-1"
              onClick={() => onChangeStatus('ready')}
            >
              <CheckCheck className="h-4 w-4" aria-hidden="true" />
              Mark ready
            </Button>
          </div>
        )}

        {ticket.status === 'ready' && (
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="lg"
              aria-label={`Move Ticket #${ticket.number} back to Preparing`}
              title="Move back to Preparing"
              onClick={() => onChangeStatus('preparing')}
              className="px-3 text-ink-600"
            >
              <Undo2 className="h-4 w-4" aria-hidden="true" />
            </Button>
            <Button
              variant="dark"
              size="lg"
              className="flex-1"
              onClick={() => onChangeStatus('completed')}
            >
              <Utensils className="h-4 w-4 text-brand-400" aria-hidden="true" />
              Serve / Complete
            </Button>
          </div>
        )}

        {ticket.status === 'completed' && (
          <div className="flex items-center justify-between gap-2 px-1">
            <span className="text-xs text-ink-500 tabular">
              Completed {ticket.completedAt ? `at ${time(ticket.completedAt)}` : ''}
            </span>
            <Button
              variant="ghost"
              size="xs"
              onClick={() => onChangeStatus('ready')}
              className="text-ink-600 hover:text-ink-900"
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              Recall
            </Button>
          </div>
        )}
      </div>
    </article>
  )
}
