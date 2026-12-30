'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import Link from 'next/link'
import {
  ArrowRightLeft,
  ChefHat,
  Clock,
  Coffee,
  CreditCard,
  Flame,
  LayoutGrid,
  Lock,
  MapPin,
  Minus,
  Pencil,
  Percent,
  Phone,
  Plus,
  Send,
  ShoppingBag,
  SlidersHorizontal,
  StickyNote,
  Trash2,
  Truck,
  User,
  UserPlus,
  Users,
  Utensils,
  XCircle,
} from 'lucide-react'
import type {
  CartLine,
  KitchenStatus,
  OrderItem,
  OrderType,
  Payment,
  Product,
  RestaurantOrder,
  RestaurantTable,
  Transaction,
} from '@/lib/types'
import { useApp, useBiz, useConnectivity, usePos } from '@/lib/store'
import { getDeviceContext, resolveNetworkStatus } from '@/lib/hierarchy'
import { minutesSince, money, ORDER_TYPE_LABELS, time, zig } from '@/lib/format'
import { cartTotals, lineNet } from '@/lib/pos'
import { cn, uid } from '@/lib/utils'
import { Badge, type Tone } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ConfirmDialog, Modal } from '@/components/ui/dialog'
import { EmptyState, toast } from '@/components/ui/feedback'
import { Field, Input, SearchInput } from '@/components/ui/input'
import { CustomerPickerModal } from '@/components/pos/shared/customer-picker'
import { DiscountDialog } from '@/components/pos/shared/discount-dialog'
import { PaymentDialog } from '@/components/pos/shared/payment-dialog'
import { ReceiptDialog } from '@/components/pos/shared/receipt-preview'
import { ProductThumb } from '@/components/ui/product-thumb'
import { ModifierDialog, type ModifierSelectionResult } from './modifier-dialog'

type OrderFilter = 'all' | OrderType

interface OrderKitchenBadgeInfo {
  label: string
  tone: Tone
  pulse?: boolean
}

function getOrderKitchenStatus(order: RestaurantOrder): OrderKitchenBadgeInfo {
  if (order.items.length === 0) return { label: 'Empty', tone: 'neutral' }
  const hasReady = order.tickets.some((t) => t.status === 'ready')
  if (hasReady) return { label: 'Ready', tone: 'success', pulse: true }
  const inKitchen = order.tickets.some((t) => t.status === 'new' || t.status === 'preparing')
  if (inKitchen) return { label: 'In Kitchen', tone: 'warning' }
  const hasDraft = order.items.some((i) => i.status === 'draft')
  if (hasDraft) return { label: 'Draft', tone: 'brand' }
  if (order.tickets.length > 0 && order.tickets.every((t) => t.status === 'completed')) {
    return { label: 'Served', tone: 'success' }
  }
  return { label: 'Draft', tone: 'neutral' }
}

const TICKET_STATUS_META: Record<KitchenStatus, { label: string; tone: Tone; dot?: boolean }> = {
  new: { label: 'New', tone: 'info', dot: true },
  preparing: { label: 'Preparing', tone: 'warning', dot: true },
  ready: { label: 'Ready', tone: 'success', dot: true },
  completed: { label: 'Completed', tone: 'neutral' },
}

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

function StationPill({ station }: { station?: Product['prepStation'] }) {
  if (!station) return null
  if (station === 'grill') {
    return (
      <span className="inline-flex items-center gap-1 rounded bg-danger-50 px-1.5 py-0.5 text-[10px] font-medium text-danger-700">
        <Flame className="h-2.5 w-2.5" aria-hidden="true" />
        Grill
      </span>
    )
  }
  if (station === 'bar') {
    return (
      <span className="inline-flex items-center gap-1 rounded bg-info-50 px-1.5 py-0.5 text-[10px] font-medium text-info-700">
        <Coffee className="h-2.5 w-2.5" aria-hidden="true" />
        Bar
      </span>
    )
  }
  return (
    <span className="inline-flex items-center gap-1 rounded bg-ink-100 px-1.5 py-0.5 text-[10px] font-medium text-ink-600">
      <ChefHat className="h-2.5 w-2.5" aria-hidden="true" />
      Kitchen
    </span>
  )
}

export function RestaurantOrderLine() {
  const searchParams = useSearchParams()
  const orderParam = searchParams.get('order')

  const biz = useBiz()
  const pos = usePos()
  const conn = useConnectivity()
  const createOrder = useApp((s) => s.createOrder)
  const addOrderItems = useApp((s) => s.addOrderItems)
  const updateOrderItem = useApp((s) => s.updateOrderItem)
  const removeOrderItem = useApp((s) => s.removeOrderItem)
  const updateOrder = useApp((s) => s.updateOrder)
  const sendToKitchen = useApp((s) => s.sendToKitchen)
  const moveOrderToTable = useApp((s) => s.moveOrderToTable)
  const payOrder = useApp((s) => s.payOrder)
  const cancelOrder = useApp((s) => s.cancelOrder)

  const openOrders = useMemo(() => biz.orders.filter((o) => o.status === 'open'), [biz.orders])

  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30000)
    return () => clearInterval(t)
  }, [])

  const [orderFilter, setOrderFilter] = useState<OrderFilter>('all')
  const [activeOrderId, setActiveOrderId] = useState<string | null>(() => {
    if (orderParam && openOrders.some((o) => o.id === orderParam)) return orderParam
    return openOrders[0]?.id ?? null
  })

  // Sync once per ?order=... param when navigating from /pos/tables
  const lastAppliedParam = useRef<string | null>(null)
  useEffect(() => {
    if (orderParam && orderParam !== lastAppliedParam.current && openOrders.some((o) => o.id === orderParam)) {
      lastAppliedParam.current = orderParam
      setActiveOrderId(orderParam)
      setOrderFilter('all')
    }
  }, [orderParam, openOrders])

  // Ensure activeOrderId points to an open order (or null if none)
  const activeOrder = useMemo(() => {
    if (activeOrderId) {
      const found = openOrders.find((o) => o.id === activeOrderId)
      if (found) return found
    }
    return openOrders[0] ?? null
  }, [activeOrderId, openOrders])

  // Menu search & category filter (exclude ingredients!)
  const [search, setSearch] = useState('')
  const [categoryId, setCategoryId] = useState<string>('all')

  const menuCategories = useMemo(() => {
    return biz.categories.filter((c) => {
      if (c.id === 'mc_ingredients') return false
      return biz.products.some((p) => p.active && !p.isIngredient && p.categoryId === c.id)
    })
  }, [biz.categories, biz.products])

  const categoryMap = useMemo(() => new Map(biz.categories.map((c) => [c.id, c])), [biz.categories])

  const menuProducts = useMemo(() => {
    const q = search.trim().toLowerCase()
    return biz.products.filter((p) => {
      if (!p.active || p.isIngredient || p.categoryId === 'mc_ingredients') return false
      if (categoryId !== 'all' && p.categoryId !== categoryId) return false
      if (!q) return true
      return (
        p.name.toLowerCase().includes(q) ||
        (p.description ?? '').toLowerCase().includes(q) ||
        (p.prepStation ?? '').toLowerCase().includes(q)
      )
    })
  }, [biz.products, categoryId, search])

  // Dialog states
  const [newOrderOpen, setNewOrderOpen] = useState(false)
  const [pendingProduct, setPendingProduct] = useState<Product | null>(null)
  const [modifierProduct, setModifierProduct] = useState<Product | null>(null)
  const [editingDraftItem, setEditingDraftItem] = useState<OrderItem | null>(null)
  const [moveTableOpen, setMoveTableOpen] = useState(false)
  const [customerPickerOpen, setCustomerPickerOpen] = useState(false)
  const [discountOpen, setDiscountOpen] = useState(false)
  const [paymentOpen, setPaymentOpen] = useState(false)
  const [cancelOpen, setCancelOpen] = useState(false)
  const [cancelReason, setCancelReason] = useState('Guest left before ordering')
  const [receiptTx, setReceiptTx] = useState<Transaction | null>(null)

  // Filtered open orders for the top Order Line strip
  const deliveryEnabled = biz.business.settings.deliveryEnabled
  const filterOptions = useMemo<{ key: OrderFilter; label: string; count: number }[]>(() => {
    const types: OrderType[] = deliveryEnabled ? ['dine_in', 'takeaway', 'collection', 'delivery'] : ['dine_in', 'takeaway', 'collection']
    return [
      { key: 'all', label: 'All open', count: openOrders.length },
      ...types.map((t) => ({
        key: t,
        label: ORDER_TYPE_LABELS[t],
        count: openOrders.filter((o) => o.type === t).length,
      })),
    ]
  }, [deliveryEnabled, openOrders])

  const visibleOrders = useMemo(() => {
    if (orderFilter === 'all') return openOrders
    return openOrders.filter((o) => o.type === orderFilter)
  }, [openOrders, orderFilter])

  // Helper to add a simple product or open modifier dialog for a given order
  const addProductToOrder = (targetOrder: RestaurantOrder, product: Product, forceCustomize = false) => {
    if (forceCustomize || (product.modifierGroupIds && product.modifierGroupIds.length > 0)) {
      setEditingDraftItem(null)
      setModifierProduct(product)
      return
    }
    // If an identical simple draft item already exists, bump qty for speed
    const existingSimpleDraft = targetOrder.items.find(
      (it) =>
        it.status === 'draft' &&
        it.productId === product.id &&
        (!it.modifiers || it.modifiers.length === 0) &&
        !it.note &&
        !it.discount,
    )
    if (existingSimpleDraft) {
      updateOrderItem(targetOrder.id, existingSimpleDraft.id, { qty: existingSimpleDraft.qty + 1 })
      return
    }
    const line: CartLine = {
      id: uid('oi'),
      productId: product.id,
      name: product.name,
      sku: product.sku,
      unit: product.unit,
      unitPrice: product.price,
      qty: 1,
    }
    addOrderItems(targetOrder.id, [line])
  }

  const handleMenuProductClick = (product: Product, forceCustomize = false) => {
    if (!activeOrder) {
      setPendingProduct(product)
      setNewOrderOpen(true)
      return
    }
    addProductToOrder(activeOrder, product, forceCustomize)
  }

  const handleModifierConfirm = ({ line, course }: ModifierSelectionResult) => {
    if (!activeOrder) return
    if (editingDraftItem) {
      updateOrderItem(activeOrder.id, editingDraftItem.id, {
        qty: line.qty,
        modifiers: line.modifiers,
        note: line.note,
        course,
      })
      toast('Item updated', `${line.qty}× ${line.name}`)
      setEditingDraftItem(null)
      return
    }
    addOrderItems(activeOrder.id, [line])
    if (course) {
      updateOrderItem(activeOrder.id, line.id, { course })
    }
  }

  const handleOrderCreatedOrSelected = (orderId: string) => {
    setActiveOrderId(orderId)
    setOrderFilter('all')
    setNewOrderOpen(false)
    if (pendingProduct) {
      const prod = pendingProduct
      setPendingProduct(null)
      if (prod.modifierGroupIds && prod.modifierGroupIds.length > 0) {
        setEditingDraftItem(null)
        setModifierProduct(prod)
      } else {
        const line: CartLine = {
          id: uid('oi'),
          productId: prod.id,
          name: prod.name,
          sku: prod.sku,
          unit: prod.unit,
          unitPrice: prod.price,
          qty: 1,
        }
        addOrderItems(orderId, [line])
      }
    }
  }

  const handleSendToKitchen = () => {
    if (!activeOrder) return
    const draftCount = activeOrder.items.filter((i) => i.status === 'draft').length
    if (draftCount === 0) return
    const ticketNum = sendToKitchen(activeOrder.id)
    if (ticketNum > 0) {
      const tableLabel = activeOrder.tableId ? biz.tables.find((t) => t.id === activeOrder.tableId)?.label : undefined
      const ctx = getDeviceContext(biz, pos.deviceId)
      const net = resolveNetworkStatus({
        conn,
        location: ctx.location,
        setupComplete: pos.setupComplete,
        pendingTx: 0,
        pendingMovements: 0,
      })
      const gatewayDown = net.mode === 'cloud_gateway_down' || net.mode === 'independent_gateway_down'
      const routeNote = net.lanActive
        ? ` · Dispatched over LAN (${ctx.location?.gateway?.name ?? 'local gateway'})`
        : gatewayDown
          ? ' · Queued locally (local gateway offline)'
          : ' · Recorded on standalone terminal'
      toast(
        `Ticket #${ticketNum} sent to kitchen`,
        `${draftCount} item${draftCount === 1 ? '' : 's'} for Order #${activeOrder.number}${tableLabel ? ` (${tableLabel})` : ''}${routeNote}.`,
      )
    }
  }

  const handleCompletePayment = (payments: Payment[]) => {
    if (!activeOrder) return
    const orderNum = activeOrder.number
    const tableLabel = activeOrder.tableId ? biz.tables.find((t) => t.id === activeOrder.tableId)?.label : undefined
    const tx = payOrder(activeOrder.id, payments, activeOrder.cartDiscount)
    toast(
      `Order #${orderNum} paid`,
      tableLabel
        ? `${tableLabel} settled (${money(tx.total)})${biz.business.settings.cleaningStatusEnabled ? ' · Marked for cleaning' : ' · Now available'}.`
        : `${money(tx.total)} collected · Receipt ${tx.number}.`,
    )
    setReceiptTx(tx)
  }

  const handleCancelConfirm = () => {
    if (!activeOrder) return
    const num = activeOrder.number
    cancelOrder(activeOrder.id, cancelReason.trim() || 'Cancelled by staff')
    toast(`Order #${num} cancelled`, 'Table released if applicable.', 'warning')
    setCancelReason('Guest left before ordering')
  }

  // Active order derived values
  const activeTable = activeOrder?.tableId ? biz.tables.find((t) => t.id === activeOrder.tableId) : undefined
  const activeWaiter = activeOrder ? biz.employees.find((e) => e.id === activeOrder.waiterId) : undefined
  const activeCustomer = activeOrder?.customerId ? biz.customers.find((c) => c.id === activeOrder.customerId) : undefined
  const draftItems = useMemo(() => (activeOrder ? activeOrder.items.filter((i) => i.status === 'draft') : []), [activeOrder])
  const activeTotals = useMemo(
    () =>
      activeOrder
        ? cartTotals(activeOrder.items, activeOrder.cartDiscount, biz.business.taxRate, biz.business.pricesIncludeTax)
        : null,
    [activeOrder, biz.business.taxRate, biz.business.pricesIncludeTax],
  )

  return (
    <div className="flex h-full flex-col overflow-hidden bg-canvas">
      {/* ------------------------------------------------------------------ */}
      {/* TOP OPEN ORDERS STRIP (ORDER LINE)                                 */}
      {/* ------------------------------------------------------------------ */}
      <section aria-label="Open orders" className="shrink-0 border-b border-line bg-surface px-3 py-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar" role="tablist" aria-label="Filter open orders by type">
            {filterOptions.map((f) => {
              const active = orderFilter === f.key
              return (
                <button
                  key={f.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setOrderFilter(f.key)}
                  className={cn(
                    'inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium whitespace-nowrap transition-colors',
                    active ? 'bg-ink-900 text-white' : 'bg-ink-50 text-ink-600 hover:bg-ink-100 hover:text-ink-900',
                  )}
                >
                  <span>{f.label}</span>
                  <span
                    className={cn(
                      'rounded-full px-1.5 text-[10px] font-semibold tabular',
                      active ? 'bg-white/20 text-white' : 'bg-white text-ink-600',
                    )}
                  >
                    {f.count}
                  </span>
                </button>
              )
            })}
          </div>

          <div className="flex items-center gap-2">
            <Link
              href="/pos/tables"
              className="hidden h-8 items-center gap-1.5 rounded-md border border-line bg-surface px-2.5 text-xs font-medium text-ink-700 hover:bg-ink-50 sm:inline-flex"
            >
              <LayoutGrid className="h-3.5 w-3.5 text-ink-500" aria-hidden="true" />
              Floor plan
            </Link>
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                setPendingProduct(null)
                setNewOrderOpen(true)
              }}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              New Order
            </Button>
          </div>
        </div>

        {/* Scrollable open order cards */}
        <div className="mt-2 flex items-stretch gap-2 overflow-x-auto pb-0.5 scrollbar-thin">
          {visibleOrders.length === 0 ? (
            <div className="flex w-full items-center justify-between rounded-lg border border-dashed border-line-strong bg-ink-50/50 px-3.5 py-2.5 text-xs text-ink-500">
              <span>No open {orderFilter === 'all' ? '' : `${ORDER_TYPE_LABELS[orderFilter].toLowerCase()} `}orders right now.</span>
              <Button
                size="xs"
                variant="outline"
                onClick={() => {
                  setPendingProduct(null)
                  setNewOrderOpen(true)
                }}
              >
                <Plus className="h-3 w-3" aria-hidden="true" />
                Start order
              </Button>
            </div>
          ) : (
            visibleOrders.map((o) => {
              const selected = activeOrder?.id === o.id
              const table = o.tableId ? biz.tables.find((t) => t.id === o.tableId) : undefined
              const totals = cartTotals(o.items, o.cartDiscount, biz.business.taxRate, biz.business.pricesIncludeTax)
              const kitchenStatus = getOrderKitchenStatus(o)
              const mins = minutesSince(o.createdAt, now)
              const unsentCount = o.items.filter((i) => i.status === 'draft').length
              const TypeIcon = ORDER_TYPE_ICON[o.type]

              return (
                <button
                  key={o.id}
                  type="button"
                  onClick={() => setActiveOrderId(o.id)}
                  aria-pressed={selected}
                  className={cn(
                    'group relative flex min-w-[204px] max-w-[232px] shrink-0 flex-col justify-between rounded-lg border p-2.5 text-left transition-all',
                    selected
                      ? 'border-ink-900 bg-ink-900 text-white shadow-sm ring-1 ring-ink-900'
                      : 'border-line bg-surface text-ink-900 hover:border-brand-400 hover:bg-ink-50/40',
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className={cn('font-mono text-xs font-bold tabular', selected ? 'text-brand-300' : 'text-ink-900')}>
                        #{o.number}
                      </span>
                      <span
                        className={cn(
                          'inline-flex items-center gap-1 truncate rounded px-1.5 py-0.5 text-[11px] font-semibold',
                          selected ? 'bg-ink-800 text-white' : 'bg-ink-100 text-ink-700',
                        )}
                      >
                        <TypeIcon className="h-3 w-3 shrink-0" aria-hidden="true" />
                        <span className="truncate">
                          {table ? table.label : o.customerName ? o.customerName : ORDER_TYPE_LABELS[o.type]}
                        </span>
                      </span>
                    </div>
                    <span className={cn('shrink-0 text-[11px] tabular', selected ? 'text-ink-300' : 'text-ink-400')}>
                      {mins}m
                    </span>
                  </div>

                  <div className="mt-2 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <Badge
                        tone={selected && kitchenStatus.tone === 'neutral' ? 'ink' : kitchenStatus.tone}
                        dot
                        pulse={kitchenStatus.pulse}
                        className={cn('px-1.5 py-0 text-[10px]', selected && 'border-white/15')}
                      >
                        {kitchenStatus.label}
                      </Badge>
                      {unsentCount > 0 && o.tickets.length > 0 && (
                        <span
                          className={cn(
                            'rounded px-1 text-[10px] font-semibold tabular',
                            selected ? 'bg-brand-500/25 text-brand-200' : 'bg-warning-50 text-warning-700',
                          )}
                        >
                          +{unsentCount}
                        </span>
                      )}
                    </div>
                    <div className="flex items-baseline gap-1.5 tabular">
                      <span className={cn('text-[11px]', selected ? 'text-ink-300' : 'text-ink-500')}>
                        {totals.itemCount} {totals.itemCount === 1 ? 'item' : 'items'}
                      </span>
                      <span className={cn('text-xs font-bold', selected ? 'text-white' : 'text-ink-900')}>
                        {money(totals.total)}
                      </span>
                    </div>
                  </div>
                </button>
              )
            })
          )}
        </div>
      </section>

      {/* ------------------------------------------------------------------ */}
      {/* MAIN SPLIT WORKSPACE                                               */}
      {/* ------------------------------------------------------------------ */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* LEFT / CENTER MENU PANEL */}
        <section aria-label="Menu catalogue" className="flex min-w-0 flex-1 flex-col overflow-hidden">
          {/* Search + Category Pills */}
          <div className="shrink-0 space-y-2.5 border-b border-line bg-surface/80 px-3.5 py-2.5">
            <div className="flex items-center gap-2.5">
              <SearchInput
                value={search}
                onChange={setSearch}
                placeholder="Search menu items, ingredients or prep station…"
                ariaLabel="Search menu"
              />
              {!activeOrder && (
                <Badge tone="warning" dot className="hidden sm:inline-flex">
                  Select or start an order to add items
                </Badge>
              )}
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar" role="tablist" aria-label="Menu categories">
              <button
                type="button"
                role="tab"
                aria-selected={categoryId === 'all'}
                onClick={() => setCategoryId('all')}
                className={cn(
                  'inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium whitespace-nowrap transition-colors',
                  categoryId === 'all'
                    ? 'border-brand-500 bg-brand-500 text-white shadow-xs'
                    : 'border-line bg-surface text-ink-700 hover:bg-ink-50',
                )}
              >
                All menu
              </button>
              {menuCategories.map((cat) => {
                const active = categoryId === cat.id
                return (
                  <button
                    key={cat.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setCategoryId(cat.id)}
                    className={cn(
                      'inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium whitespace-nowrap transition-colors',
                      active
                        ? 'border-ink-900 bg-ink-900 text-white shadow-xs'
                        : 'border-line bg-surface text-ink-700 hover:bg-ink-50',
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: cat.color }}
                    />
                    {cat.name}
                  </button>
                )
              })}
            </div>
          </div>

          {/* Menu Grid */}
          <div className="flex-1 overflow-y-auto p-3.5 scrollbar-thin">
            {menuProducts.length === 0 ? (
              <EmptyState
                icon={<Utensils className="h-5 w-5" aria-hidden="true" />}
                title="No matching menu items"
                description={search ? `Nothing matched “${search}”. Try another term or clear filters.` : 'No active items in this category.'}
                action={
                  (search || categoryId !== 'all') && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setSearch('')
                        setCategoryId('all')
                      }}
                    >
                      Show all menu items
                    </Button>
                  )
                }
              />
            ) : (
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-3 xl:grid-cols-4">
                {menuProducts.map((p) => {
                  const cat = categoryMap.get(p.categoryId)
                  const modCount = p.modifierGroupIds?.length ?? 0
                  const shopStock = p.trackStock ? (p.stock[pos.shopId] ?? 0) : null
                  const lowStock = shopStock !== null && shopStock <= p.reorderLevel

                  return (
                    <div
                      key={p.id}
                      className="group relative flex flex-col overflow-hidden rounded-lg border border-line bg-surface shadow-xs transition-all hover:border-brand-500 hover:shadow-sm"
                    >
                      {/* Category colour accent bar */}
                      <div
                        aria-hidden="true"
                        className="h-1.5 w-full shrink-0"
                        style={{ backgroundColor: cat?.color ?? '#00a99d' }}
                      />
                      <div className="flex h-20 items-center justify-center bg-ink-50/50">
                        <ProductThumb product={p} categoryColor={cat?.color} size="lg" className="h-16 w-16 border-0 bg-transparent" />
                      </div>
                      <button
                        type="button"
                        onClick={() => handleMenuProductClick(p, false)}
                        className="flex flex-1 flex-col justify-between p-3 text-left focus-visible:outline-offset-[-2px]"
                      >
                        <div>
                          <div className="flex items-start justify-between gap-2">
                            <h3 className="text-[13px] font-semibold leading-snug text-ink-900 group-hover:text-brand-700">
                              {p.name}
                            </h3>
                            <span className="shrink-0 text-sm font-bold text-ink-900 tabular">{money(p.price)}</span>
                          </div>
                          {p.description && (
                            <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-ink-500">{p.description}</p>
                          )}
                        </div>

                        <div className="mt-3 flex flex-wrap items-center justify-between gap-1.5">
                          <div className="flex flex-wrap items-center gap-1">
                            <StationPill station={p.prepStation} />
                            {modCount > 0 && (
                              <span className="inline-flex items-center gap-1 rounded bg-brand-50 px-1.5 py-0.5 text-[10px] font-medium text-brand-700">
                                <SlidersHorizontal className="h-2.5 w-2.5" aria-hidden="true" />
                                Customizable
                              </span>
                            )}
                            {lowStock && shopStock !== null && (
                              <span className="rounded bg-warning-50 px-1.5 py-0.5 text-[10px] font-medium text-warning-700 tabular">
                                {shopStock} left
                              </span>
                            )}
                          </div>
                        </div>
                      </button>

                      {/* Optional quick-note trigger for non-modifier items */}
                      {modCount === 0 && activeOrder && (
                        <button
                          type="button"
                          title={`Add ${p.name} with note or course`}
                          aria-label={`Customize ${p.name}`}
                          onClick={(e) => {
                            e.stopPropagation()
                            handleMenuProductClick(p, true)
                          }}
                          className="absolute bottom-2 right-2 flex h-6 w-6 items-center justify-center rounded-md border border-transparent text-ink-400 opacity-0 transition-opacity hover:border-line hover:bg-ink-50 hover:text-ink-700 group-hover:opacity-100 focus-visible:opacity-100"
                        >
                          <StickyNote className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </section>

        {/* RIGHT ACTIVE ORDER TICKET PANEL */}
        <aside
          aria-label="Active order ticket"
          className="flex w-[370px] shrink-0 flex-col border-l border-line bg-surface xl:w-[410px]"
        >
          {!activeOrder || !activeTotals ? (
            <div className="flex flex-1 flex-col items-center justify-center p-6">
              <EmptyState
                icon={<Utensils className="h-5 w-5" aria-hidden="true" />}
                title="No active order selected"
                description="Start a dine-in table, takeaway, collection, or delivery order to ring up menu items."
                action={
                  <div className="flex flex-wrap justify-center gap-2">
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => {
                        setPendingProduct(null)
                        setNewOrderOpen(true)
                      }}
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      New Order
                    </Button>
                    <Link
                      href="/pos/tables"
                      className="inline-flex h-8 items-center gap-1.5 rounded-md border border-line-strong bg-surface px-3 text-[13px] font-medium text-ink-800 hover:bg-ink-50"
                    >
                      <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
                      Floor Plan
                    </Link>
                  </div>
                }
              />
            </div>
          ) : (
            <>
              {/* Ticket Header */}
              <div className="shrink-0 border-b border-line p-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <h2 className="font-mono text-base font-bold text-ink-900 tabular">Order #{activeOrder.number}</h2>
                      <Badge tone={activeOrder.type === 'dine_in' ? 'ink' : 'brand'}>
                        {ORDER_TYPE_LABELS[activeOrder.type]}
                      </Badge>
                      {activeTable && (
                        <Badge tone="brand">
                          {activeTable.label}
                          {activeOrder.guests ? ` · ${activeOrder.guests} guests` : ''}
                        </Badge>
                      )}
                    </div>
                    <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-ink-500">
                      <span>Server: <strong className="font-medium text-ink-700">{activeWaiter?.name ?? 'Staff'}</strong></span>
                      <span>·</span>
                      <span className="tabular">{minutesSince(activeOrder.createdAt, now)}m open</span>
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => setCancelOpen(true)}
                    title="Cancel order"
                    aria-label={`Cancel order #${activeOrder.number}`}
                    className="rounded-md p-1.5 text-ink-400 transition-colors hover:bg-danger-50 hover:text-danger-600"
                  >
                    <XCircle className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>

                {/* Guest / Delivery details */}
                {(activeOrder.customerName || activeOrder.customerPhone || activeOrder.deliveryAddress || activeOrder.note) && (
                  <div className="mt-2.5 space-y-1 rounded-md border border-line bg-ink-50/60 px-2.5 py-2 text-xs text-ink-700">
                    {(activeOrder.customerName || activeOrder.customerPhone) && (
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                        {activeOrder.customerName && (
                          <span className="inline-flex items-center gap-1 font-medium text-ink-900">
                            <User className="h-3 w-3 text-ink-400" aria-hidden="true" />
                            {activeOrder.customerName}
                          </span>
                        )}
                        {activeOrder.customerPhone && (
                          <span className="inline-flex items-center gap-1 text-ink-500 tabular">
                            <Phone className="h-3 w-3 text-ink-400" aria-hidden="true" />
                            {activeOrder.customerPhone}
                          </span>
                        )}
                      </div>
                    )}
                    {activeOrder.deliveryAddress && (
                      <p className="flex items-start gap-1 text-[11px] text-ink-600">
                        <MapPin className="mt-0.5 h-3 w-3 shrink-0 text-ink-400" aria-hidden="true" />
                        <span>{activeOrder.deliveryAddress}</span>
                      </p>
                    )}
                    {activeOrder.note && (
                      <p className="flex items-start gap-1 text-[11px] font-medium text-warning-700">
                        <StickyNote className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
                        <span>{activeOrder.note}</span>
                      </p>
                    )}
                  </div>
                )}

                {/* Quick header actions: Move table & Loyalty Customer */}
                <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                  {activeOrder.type === 'dine_in' && (
                    <Button size="xs" variant="secondary" onClick={() => setMoveTableOpen(true)}>
                      <ArrowRightLeft className="h-3 w-3" aria-hidden="true" />
                      {activeTable ? `Move ${activeTable.label}` : 'Assign table'}
                    </Button>
                  )}
                  <Button
                    size="xs"
                    variant={activeCustomer ? 'outline' : 'secondary'}
                    className={activeCustomer ? 'border-brand-300 bg-brand-50/50 text-brand-800' : undefined}
                    onClick={() => setCustomerPickerOpen(true)}
                  >
                    <UserPlus className="h-3 w-3" aria-hidden="true" />
                    {activeCustomer ? `${activeCustomer.name} · ${activeCustomer.loyaltyPoints} pts` : 'Loyalty guest'}
                  </Button>
                </div>
              </div>

              {/* Ticket Items List (Draft vs Sent to Kitchen) */}
              <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-3.5 py-3 scrollbar-thin">
                {activeOrder.items.length === 0 ? (
                  <div className="flex h-full flex-col items-center justify-center rounded-lg border border-dashed border-line-strong px-4 py-10 text-center">
                    <Utensils className="h-6 w-6 text-ink-300" aria-hidden="true" />
                    <p className="mt-2 text-sm font-medium text-ink-700">Ticket is empty</p>
                    <p className="mt-0.5 text-xs text-ink-500">Tap menu items on the left to build this order.</p>
                  </div>
                ) : (
                  <>
                    {/* 1. UNSENT (DRAFT) ITEMS */}
                    {draftItems.length > 0 && (
                      <div className="rounded-lg border border-brand-300 bg-brand-50/30 p-2.5">
                        <div className="mb-2 flex items-center justify-between">
                          <div className="flex items-center gap-1.5">
                            <span className="h-2 w-2 rounded-full bg-brand-500" aria-hidden="true" />
                            <h3 className="text-xs font-semibold uppercase tracking-wider text-brand-800">
                              Unsent (Draft)
                            </h3>
                          </div>
                          <Badge tone="brand" className="tabular">
                            {draftItems.reduce((s, i) => s + i.qty, 0)} to send
                          </Badge>
                        </div>

                        <ul className="space-y-2">
                          {draftItems.map((it) => {
                            const prod = biz.products.find((p) => p.id === it.productId)
                            return (
                              <li
                                key={it.id}
                                className="rounded-md border border-brand-200/80 bg-surface p-2.5 shadow-2xs"
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0 flex-1">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span className="text-[13px] font-semibold text-ink-900">{it.name}</span>
                                      {it.course && (
                                        <span className="rounded bg-ink-100 px-1.5 py-0.5 text-[10px] font-medium text-ink-600">
                                          {COURSE_LABELS[it.course]}
                                        </span>
                                      )}
                                    </div>
                                    {it.modifiers && it.modifiers.length > 0 && (
                                      <p className="mt-0.5 text-[11px] leading-snug text-ink-500">
                                        {it.modifiers
                                          .map((m) => (m.price > 0 ? `${m.name} (+${money(m.price)})` : m.name))
                                          .join(' · ')}
                                      </p>
                                    )}
                                    {it.note && (
                                      <p className="mt-1 inline-flex items-center gap-1 rounded bg-warning-50 px-1.5 py-0.5 text-[11px] font-medium text-warning-700">
                                        <StickyNote className="h-3 w-3 shrink-0" aria-hidden="true" />
                                        {it.note}
                                      </p>
                                    )}
                                  </div>
                                  <span className="shrink-0 text-xs font-bold text-ink-900 tabular">
                                    {money(lineNet(it))}
                                  </span>
                                </div>

                                <div className="mt-2 flex items-center justify-between gap-2 border-t border-line/70 pt-2">
                                  <div className="flex items-center gap-1">
                                    <button
                                      type="button"
                                      aria-label={`Decrease quantity of ${it.name}`}
                                      onClick={() => {
                                        if (it.qty <= 1) removeOrderItem(activeOrder.id, it.id)
                                        else updateOrderItem(activeOrder.id, it.id, { qty: it.qty - 1 })
                                      }}
                                      className="flex h-7 w-7 items-center justify-center rounded border border-line bg-ink-50 text-ink-700 hover:bg-ink-100"
                                    >
                                      <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                                    </button>
                                    <span className="min-w-[1.75rem] text-center text-xs font-bold text-ink-900 tabular">
                                      {it.qty}
                                    </span>
                                    <button
                                      type="button"
                                      aria-label={`Increase quantity of ${it.name}`}
                                      onClick={() => updateOrderItem(activeOrder.id, it.id, { qty: it.qty + 1 })}
                                      className="flex h-7 w-7 items-center justify-center rounded border border-line bg-ink-50 text-ink-700 hover:bg-ink-100"
                                    >
                                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                                    </button>
                                  </div>

                                  <div className="flex items-center gap-1">
                                    {prod && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setEditingDraftItem(it)
                                          setModifierProduct(prod)
                                        }}
                                        className="inline-flex h-7 items-center gap-1 rounded px-2 text-[11px] font-medium text-ink-600 hover:bg-ink-100 hover:text-ink-900"
                                      >
                                        <Pencil className="h-3 w-3" aria-hidden="true" />
                                        Edit
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      aria-label={`Remove ${it.name}`}
                                      onClick={() => removeOrderItem(activeOrder.id, it.id)}
                                      className="flex h-7 w-7 items-center justify-center rounded text-ink-400 hover:bg-danger-50 hover:text-danger-600"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                    </button>
                                  </div>
                                </div>
                              </li>
                            )
                          })}
                        </ul>
                      </div>
                    )}

                    {/* 2. SENT TO KITCHEN ITEMS (GROUPED BY TICKET) */}
                    {activeOrder.tickets.length > 0 && (
                      <div className="space-y-2.5">
                        <div className="flex items-center justify-between">
                          <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-ink-500">
                            <Lock className="h-3 w-3 text-ink-400" aria-hidden="true" />
                            Sent to Kitchen
                          </h3>
                          <span className="text-[11px] text-ink-400">Locked for KDS sync</span>
                        </div>

                        {[...activeOrder.tickets].reverse().map((ticket) => {
                          const ticketItems = ticket.itemIds
                            .map((id) => activeOrder.items.find((i) => i.id === id))
                            .filter((i): i is OrderItem => Boolean(i))
                          const meta = TICKET_STATUS_META[ticket.status]

                          return (
                            <div key={ticket.id} className="overflow-hidden rounded-lg border border-line bg-ink-50/40">
                              <div className="flex items-center justify-between gap-2 border-b border-line bg-ink-50/90 px-2.5 py-1.5">
                                <div className="flex items-center gap-1.5">
                                  <span className="font-mono text-xs font-bold text-ink-800 tabular">
                                    Ticket #{ticket.number}
                                  </span>
                                  <Badge tone={meta.tone} dot={meta.dot} className="px-1.5 py-0 text-[10px]">
                                    {meta.label}
                                  </Badge>
                                </div>
                                <span className="text-[11px] text-ink-500 tabular">
                                  {time(ticket.createdAt)} · {minutesSince(ticket.createdAt, now)}m
                                </span>
                              </div>

                              <ul className="divide-y divide-line/70 px-2.5">
                                {ticketItems.map((it) => (
                                  <li key={it.id} className="py-2">
                                    <div className="flex items-start justify-between gap-2">
                                      <div className="min-w-0 flex-1">
                                        <p className="text-xs font-medium text-ink-800">
                                          <span className="mr-1.5 font-bold text-ink-900 tabular">{it.qty}×</span>
                                          {it.name}
                                        </p>
                                        {it.modifiers && it.modifiers.length > 0 && (
                                          <p className="mt-0.5 pl-5 text-[11px] text-ink-500">
                                            {it.modifiers
                                              .map((m) => (m.price > 0 ? `${m.name} (+${money(m.price)})` : m.name))
                                              .join(' · ')}
                                          </p>
                                        )}
                                        {it.note && (
                                          <p className="mt-1 ml-5 inline-flex items-center gap-1 rounded bg-warning-50 px-1.5 py-0.5 text-[10px] font-medium text-warning-700">
                                            <StickyNote className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                                            {it.note}
                                          </p>
                                        )}
                                      </div>
                                      <span className="shrink-0 text-xs font-semibold text-ink-700 tabular">
                                        {money(lineNet(it))}
                                      </span>
                                    </div>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* Ticket Action Footer */}
              <div className="shrink-0 space-y-3 border-t border-line bg-ink-50/50 p-3.5">
                {/* Discount trigger */}
                <div className="flex items-center justify-between gap-2">
                  <Button
                    size="xs"
                    variant={activeOrder.cartDiscount ? 'outline' : 'secondary'}
                    className={activeOrder.cartDiscount ? 'border-brand-300 bg-brand-50 text-brand-800' : undefined}
                    disabled={activeOrder.items.length === 0}
                    onClick={() => setDiscountOpen(true)}
                  >
                    <Percent className="h-3 w-3" aria-hidden="true" />
                    {activeOrder.cartDiscount
                      ? `Discount (${
                          activeOrder.cartDiscount.type === 'percent'
                            ? `${activeOrder.cartDiscount.value}%`
                            : money(activeOrder.cartDiscount.value)
                        })`
                      : 'Add discount'}
                  </Button>
                  <span className="text-[11px] text-ink-500 tabular">
                    {activeTotals.itemCount} {activeTotals.itemCount === 1 ? 'item' : 'items'}
                  </span>
                </div>

                {/* Totals */}
                <div className="space-y-1 text-xs">
                  <div className="flex justify-between text-ink-600">
                    <span>Subtotal</span>
                    <span className="font-medium tabular">{money(activeTotals.subtotal)}</span>
                  </div>
                  {activeTotals.discountTotal > 0 && (
                    <div className="flex justify-between text-brand-700">
                      <span>Discounts</span>
                      <span className="font-medium tabular">-{money(activeTotals.discountTotal)}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-ink-500">
                    <span>
                      VAT ({Math.round(biz.business.taxRate * 100)}% {biz.business.pricesIncludeTax ? 'incl.' : 'excl.'})
                    </span>
                    <span className="tabular">{money(activeTotals.tax)}</span>
                  </div>
                  <div className="flex items-baseline justify-between border-t border-line pt-2">
                    <span className="text-sm font-semibold text-ink-900">Total</span>
                    <div className="text-right">
                      <p className="text-lg font-bold leading-none text-ink-900 tabular">{money(activeTotals.total)}</p>
                      <p className="mt-0.5 text-[11px] text-ink-500 tabular">
                        {zig(activeTotals.total * biz.business.zigRate)}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Primary Actions */}
                <div className="grid grid-cols-1 gap-2">
                  <Button
                    variant="dark"
                    size="lg"
                    disabled={draftItems.length === 0}
                    onClick={handleSendToKitchen}
                    className="w-full"
                  >
                    <Send className="h-4 w-4" aria-hidden="true" />
                    {draftItems.length > 0
                      ? `Send to Kitchen (${draftItems.reduce((s, i) => s + i.qty, 0)})`
                      : 'All items sent to kitchen'}
                  </Button>

                  <Button
                    variant="primary"
                    size="lg"
                    disabled={activeOrder.items.length === 0}
                    onClick={() => setPaymentOpen(true)}
                    className="w-full tabular"
                  >
                    <CreditCard className="h-4 w-4" aria-hidden="true" />
                    Pay / Split Bill · {money(activeTotals.total)}
                  </Button>
                </div>
              </div>
            </>
          )}
        </aside>
      </div>

      {/* ------------------------------------------------------------------ */}
      {/* MODALS                                                             */}
      {/* ------------------------------------------------------------------ */}

      {/* New Order Modal (Duplicate-Table Proof) */}
      <NewOrderModal
        open={newOrderOpen}
        pendingProductName={pendingProduct?.name}
        onClose={() => {
          setNewOrderOpen(false)
          setPendingProduct(null)
        }}
        onCreate={(input) => {
          // Guard against duplicate dine-in orders on occupied tables
          if (input.type === 'dine_in' && input.tableId) {
            const existing = biz.orders.find((o) => o.status === 'open' && o.tableId === input.tableId)
            if (existing) {
              toast(`Switched to existing order #${existing.number}`, 'This table already has an open order.', 'info')
              handleOrderCreatedOrSelected(existing.id)
              return
            }
          }
          const id = createOrder(input)
          toast('New order opened', `${ORDER_TYPE_LABELS[input.type]} order ready for items.`)
          handleOrderCreatedOrSelected(id)
        }}
        onOpenExisting={(orderId, tableLabel) => {
          const existing = biz.orders.find((o) => o.id === orderId)
          toast(
            `Opened ${tableLabel}${existing ? ` · #${existing.number}` : ''}`,
            'Switched to existing table order — no duplicate created.',
            'info',
          )
          handleOrderCreatedOrSelected(orderId)
        }}
      />

      {/* Modifier / Customize Item Modal */}
      <ModifierDialog
        open={!!modifierProduct}
        product={modifierProduct}
        initialItem={editingDraftItem}
        onClose={() => {
          setModifierProduct(null)
          setEditingDraftItem(null)
        }}
        onConfirm={handleModifierConfirm}
      />

      {/* Move Table Modal */}
      {activeOrder && (
        <MoveTableModal
          open={moveTableOpen}
          currentTableId={activeOrder.tableId}
          orderNumber={activeOrder.number}
          onClose={() => setMoveTableOpen(false)}
          onMove={(targetTableId) => {
            const target = biz.tables.find((t) => t.id === targetTableId)
            moveOrderToTable(activeOrder.id, targetTableId)
            toast('Table moved', `Order #${activeOrder.number} moved to ${target?.label ?? 'new table'}.`)
            setMoveTableOpen(false)
          }}
        />
      )}

      {/* Loyalty Customer Picker */}
      {activeOrder && (
        <CustomerPickerModal
          open={customerPickerOpen}
          onClose={() => setCustomerPickerOpen(false)}
          selectedId={activeOrder.customerId}
          onSelect={(customerId) => {
            const cust = customerId ? biz.customers.find((c) => c.id === customerId) : undefined
            updateOrder(activeOrder.id, {
              customerId,
              ...(cust && !activeOrder.customerName ? { customerName: cust.name, customerPhone: cust.phone } : {}),
            })
            if (cust) toast('Guest attached', `${cust.name} linked to Order #${activeOrder.number}.`)
          }}
        />
      )}

      {/* Order Discount Modal */}
      {activeOrder && activeTotals && (
        <DiscountDialog
          open={discountOpen}
          onClose={() => setDiscountOpen(false)}
          title={`Discount · Order #${activeOrder.number}`}
          baseAmount={activeTotals.subtotal - activeTotals.lineDiscounts}
          initial={activeOrder.cartDiscount}
          onApply={(cartDiscount) => {
            updateOrder(activeOrder.id, { cartDiscount })
            toast(cartDiscount ? 'Discount applied' : 'Discount removed', `Order #${activeOrder.number} updated.`)
          }}
        />
      )}

      {/* Payment / Split Bill Modal */}
      {activeOrder && activeTotals && (
        <PaymentDialog
          open={paymentOpen}
          onClose={() => setPaymentOpen(false)}
          total={activeTotals.total}
          title={`Pay Order #${activeOrder.number}${activeTable ? ` · ${activeTable.label}` : ''}`}
          confirmLabel={`Settle order · ${money(activeTotals.total)}`}
          onComplete={handleCompletePayment}
        />
      )}

      {/* Receipt Preview Modal */}
      <ReceiptDialog tx={receiptTx} onClose={() => setReceiptTx(null)} />

      {/* Cancel Order Confirm Dialog */}
      {activeOrder && (
        <ConfirmDialog
          open={cancelOpen}
          onClose={() => setCancelOpen(false)}
          onConfirm={handleCancelConfirm}
          title={`Cancel Order #${activeOrder.number}?`}
          message={
            activeOrder.tickets.length > 0
              ? 'This order already has tickets sent to the kitchen. Cancelling will close the order and free the table.'
              : 'Cancel this order and release the table?'
          }
          confirmLabel="Cancel order"
          variant="danger"
        >
          <Field label="Reason" htmlFor="cancel-order-reason">
            <Input
              id="cancel-order-reason"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="e.g. Guest changed mind, duplicate entry…"
            />
          </Field>
        </ConfirmDialog>
      )}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* New Order Modal                                                     */
/* ------------------------------------------------------------------ */

function NewOrderModal({
  open,
  pendingProductName,
  onClose,
  onCreate,
  onOpenExisting,
}: {
  open: boolean
  pendingProductName?: string
  onClose: () => void
  onCreate: (input: {
    type: OrderType
    tableId?: string
    guests?: number
    customerName?: string
    customerPhone?: string
    deliveryAddress?: string
    note?: string
  }) => void
  onOpenExisting: (orderId: string, tableLabel: string) => void
}) {
  const biz = useBiz()
  const deliveryEnabled = biz.business.settings.deliveryEnabled
  const cleaningEnabled = biz.business.settings.cleaningStatusEnabled

  const [type, setType] = useState<OrderType>('dine_in')
  const [tableId, setTableId] = useState<string>('')
  const [guests, setGuests] = useState(2)
  const [customerName, setCustomerName] = useState('')
  const [customerPhone, setCustomerPhone] = useState('')
  const [deliveryAddress, setDeliveryAddress] = useState('')
  const [note, setNote] = useState('')

  // Map tableId -> open order so occupied detection is 100% bulletproof
  const openOrderByTable = useMemo(() => {
    const map = new Map<string, RestaurantOrder>()
    for (const o of biz.orders) {
      if (o.status === 'open' && o.tableId) map.set(o.tableId, o)
    }
    return map
  }, [biz.orders])

  useEffect(() => {
    if (!open) return
    setType('dine_in')
    const firstAvailable = biz.tables.find((t) => t.status === 'available' && !t.orderId && !openOrderByTable.has(t.id))
    setTableId(firstAvailable?.id ?? '')
    setGuests(firstAvailable ? Math.min(2, firstAvailable.seats) : 2)
    setCustomerName('')
    setCustomerPhone('')
    setDeliveryAddress('')
    setNote('')
  }, [open, biz.tables, openOrderByTable])

  const orderTypes: OrderType[] = deliveryEnabled
    ? ['dine_in', 'takeaway', 'collection', 'delivery']
    : ['dine_in', 'takeaway', 'collection']

  const areas: RestaurantTable['area'][] = ['Main Floor', 'Patio', 'Bar']

  const selectedTable = biz.tables.find((t) => t.id === tableId)
  const canSubmit =
    type === 'dine_in'
      ? Boolean(tableId) && !openOrderByTable.has(tableId) && selectedTable?.status !== 'occupied'
      : type === 'delivery'
        ? Boolean(customerName.trim() && deliveryAddress.trim())
        : true

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!canSubmit) return
    onCreate({
      type,
      tableId: type === 'dine_in' ? tableId : undefined,
      guests: type === 'dine_in' ? guests : undefined,
      customerName: customerName.trim() || undefined,
      customerPhone: customerPhone.trim() || undefined,
      deliveryAddress: type === 'delivery' ? deliveryAddress.trim() : undefined,
      note: note.trim() || undefined,
    })
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="New order"
      description={
        pendingProductName
          ? `Choose a table or order type to add “${pendingProductName}”.`
          : 'Pick an available table for dine-in, or open a takeaway, collection or delivery order.'
      }
      size="lg"
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          {pendingProductName ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => onCreate({ type: 'takeaway', customerName: 'Walk-in' })}
            >
              <ShoppingBag className="h-3.5 w-3.5" aria-hidden="true" />
              Quick Takeaway
            </Button>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" form="new-order-form" variant="primary" disabled={!canSubmit}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              Open {ORDER_TYPE_LABELS[type]} order
            </Button>
          </div>
        </div>
      }
    >
      <form id="new-order-form" onSubmit={submit} className="space-y-4">
        {/* Order type selector */}
        <div className={cn('grid gap-2', deliveryEnabled ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3')}>
          {orderTypes.map((ot) => {
            const Icon = ORDER_TYPE_ICON[ot]
            const active = type === ot
            return (
              <button
                key={ot}
                type="button"
                onClick={() => setType(ot)}
                className={cn(
                  'flex items-center justify-center gap-2 rounded-lg border px-3 py-2.5 text-xs font-semibold transition-colors',
                  active
                    ? 'border-brand-500 bg-brand-50 text-brand-800 ring-1 ring-brand-500'
                    : 'border-line bg-surface text-ink-700 hover:bg-ink-50',
                )}
              >
                <Icon className={cn('h-4 w-4', active ? 'text-brand-600' : 'text-ink-400')} aria-hidden="true" />
                {ORDER_TYPE_LABELS[ot]}
              </button>
            )
          })}
        </div>

        {/* Dine-in table selector */}
        {type === 'dine_in' ? (
          <div className="space-y-4">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold uppercase tracking-wider text-ink-500">Select a table</p>
                <p className="text-[11px] text-ink-500">Occupied tables open their existing order automatically</p>
              </div>

              {areas.map((area) => {
                const areaTables = biz.tables.filter((t) => t.area === area)
                if (areaTables.length === 0) return null
                return (
                  <div key={area} className="space-y-1.5">
                    <p className="text-xs font-medium text-ink-600">{area}</p>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                      {areaTables.map((t) => {
                        const existingOrder = openOrderByTable.get(t.id) ?? (t.orderId ? biz.orders.find((o) => o.id === t.orderId && o.status === 'open') : undefined)
                        const isOccupied = t.status === 'occupied' || Boolean(existingOrder)
                        const isReserved = !isOccupied && t.status === 'reserved'
                        const isCleaning = !isOccupied && cleaningEnabled && t.status === 'cleaning'
                        const isSelected = !isOccupied && tableId === t.id

                        return (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => {
                              if (isOccupied && existingOrder) {
                                onOpenExisting(existingOrder.id, t.label)
                                return
                              }
                              if (isOccupied) return
                              setTableId(t.id)
                              if (t.reservation) {
                                setGuests(t.reservation.guests)
                                setCustomerName(t.reservation.name)
                              } else {
                                setGuests((g) => Math.min(Math.max(1, g), t.seats))
                              }
                            }}
                            className={cn(
                              'flex flex-col justify-between rounded-lg border p-2.5 text-left transition-all',
                              isOccupied
                                ? 'border-ink-200 bg-ink-50/90 text-ink-600 hover:border-ink-900 hover:bg-ink-100/80'
                                : isSelected
                                  ? 'border-brand-500 bg-brand-50 ring-1 ring-brand-500'
                                  : isReserved
                                    ? 'border-warning-500/50 bg-warning-50/40 hover:border-warning-500'
                                    : isCleaning
                                      ? 'border-danger-200 bg-danger-50/30 hover:border-danger-400'
                                      : 'border-line bg-surface hover:border-brand-400',
                            )}
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-sm font-bold text-ink-900">{t.label}</span>
                              <span className="text-[11px] text-ink-500 tabular">{t.seats}p</span>
                            </div>

                            {isOccupied ? (
                              <div className="mt-1.5 space-y-0.5">
                                <span className="inline-block rounded bg-ink-900 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                                  Occupied{existingOrder ? ` · #${existingOrder.number}` : ''}
                                </span>
                                <p className="text-[10px] leading-tight text-ink-500">
                                  Click to open existing order
                                </p>
                              </div>
                            ) : isReserved ? (
                              <div className="mt-1.5">
                                <span className="inline-block rounded bg-warning-100 px-1.5 py-0.5 text-[10px] font-semibold text-warning-700">
                                  Reserved · {t.reservation?.time}
                                </span>
                                {t.reservation?.name && (
                                  <p className="mt-0.5 truncate text-[10px] text-ink-600">{t.reservation.name}</p>
                                )}
                              </div>
                            ) : isCleaning ? (
                              <p className="mt-1.5 text-[10px] font-medium text-danger-600">Needs cleaning</p>
                            ) : (
                              <p className="mt-1.5 text-[10px] font-medium text-success-700">Available</p>
                            )}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )
              })}
            </div>

            <div className="grid gap-3 border-t border-line pt-3 sm:grid-cols-2">
              <div className="space-y-1">
                <span className="block text-xs font-medium text-ink-700">Guests at table</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    aria-label="Fewer guests"
                    onClick={() => setGuests((g) => Math.max(1, g - 1))}
                    className="flex h-9 w-9 items-center justify-center rounded-md border border-line-strong bg-surface text-ink-700 hover:bg-ink-50"
                  >
                    <Minus className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <span className="inline-flex h-9 min-w-[3.5rem] items-center justify-center gap-1 rounded-md border border-line bg-ink-50 px-2 text-sm font-bold text-ink-900 tabular">
                    <Users className="h-3.5 w-3.5 text-ink-400" aria-hidden="true" />
                    {guests}
                  </span>
                  <button
                    type="button"
                    aria-label="More guests"
                    onClick={() => setGuests((g) => Math.min(24, g + 1))}
                    className="flex h-9 w-9 items-center justify-center rounded-md border border-line-strong bg-surface text-ink-700 hover:bg-ink-50"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </div>

              <Field label="Guest / table note (optional)" htmlFor="no-dine-note">
                <Input
                  id="no-dine-note"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="e.g. Birthday table, high chair"
                />
              </Field>
            </div>
          </div>
        ) : (
          /* Takeaway / Collection / Delivery fields */
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Customer name" htmlFor="no-cust-name" required={type === 'delivery'}>
              <Input
                id="no-cust-name"
                autoFocus
                required={type === 'delivery'}
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder={type === 'takeaway' ? 'e.g. Farai (or leave blank for walk-in)' : 'e.g. Nyasha M.'}
              />
            </Field>
            <Field label="Phone number" htmlFor="no-cust-phone">
              <Input
                id="no-cust-phone"
                type="tel"
                value={customerPhone}
                onChange={(e) => setCustomerPhone(e.target.value)}
                placeholder="+263 77 ..."
              />
            </Field>
            {type === 'delivery' && (
              <Field label="Delivery address" htmlFor="no-delivery-addr" required className="sm:col-span-2">
                <Input
                  id="no-delivery-addr"
                  required
                  value={deliveryAddress}
                  onChange={(e) => setDeliveryAddress(e.target.value)}
                  placeholder="Street address, suburb, gate / apartment instructions"
                />
              </Field>
            )}
            <Field label="Order note (optional)" htmlFor="no-other-note" className="sm:col-span-2">
              <Input
                id="no-other-note"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={type === 'collection' ? 'e.g. Collect at 13:15' : 'e.g. Extra serviettes, ring bell'}
              />
            </Field>
          </div>
        )}
      </form>
    </Modal>
  )
}

/* ------------------------------------------------------------------ */
/* Move Table Modal                                                    */
/* ------------------------------------------------------------------ */

function MoveTableModal({
  open,
  currentTableId,
  orderNumber,
  onClose,
  onMove,
}: {
  open: boolean
  currentTableId?: string
  orderNumber: number
  onClose: () => void
  onMove: (tableId: string) => void
}) {
  const biz = useBiz()

  const availableTables = useMemo(() => {
    const occupiedIds = new Set(biz.orders.filter((o) => o.status === 'open' && o.tableId).map((o) => o.tableId!))
    return biz.tables.filter(
      (t) => t.id !== currentTableId && t.status !== 'occupied' && !t.orderId && !occupiedIds.has(t.id),
    )
  }, [biz.tables, biz.orders, currentTableId])

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Move Order #${orderNumber}`}
      description="Select an available table. Occupied tables cannot be overwritten."
      size="md"
    >
      {availableTables.length === 0 ? (
        <EmptyState
          title="No available tables"
          description="Every other table currently has an active order."
        />
      ) : (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {availableTables.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => onMove(t.id)}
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
                  t.status === 'available'
                    ? 'text-success-700'
                    : t.status === 'reserved'
                      ? 'text-warning-700'
                      : 'text-danger-600',
                )}
              >
                {t.status === 'available'
                  ? 'Available'
                  : t.status === 'reserved'
                    ? `Reserved (${t.reservation?.time ?? ''})`
                    : 'Needs cleaning'}
              </span>
            </button>
          ))}
        </div>
      )}
    </Modal>
  )
}
