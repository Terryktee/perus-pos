'use client'

import Link from 'next/link'
import { useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  ArrowLeftRight,
  ArrowRight,
  Boxes,
  CheckCircle2,
  ClipboardPlus,
  Layers,
  PackageCheck,
  Plus,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react'
import { useApp, useBiz, useIndustry } from '@/lib/store'
import { confirmedCloudStockForScope, resolveScopeShopIds, shopsInLocation } from '@/lib/hierarchy'
import { inventoryValue, lowStockItems, stockLevel, stockOf, type StockLevel } from '@/lib/analytics'
import { dateTime, money, qty, unitLabel } from '@/lib/format'
import { COLOR_SWATCHES } from '@/lib/mock/boutique'
import { cn, round2, uid } from '@/lib/utils'
import type { Product, PurchaseOrderLine, StockMovement, StockMovementType, StockTransfer } from '@/lib/types'
import { AlertBanner, EmptyState, PageHeader, Tabs, toast } from '@/components/ui/feedback'
import { Card, StatCard } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge, type Tone } from '@/components/ui/badge'
import { DataTable, type Column } from '@/components/ui/table'
import { Drawer, Modal } from '@/components/ui/dialog'
import { Field, Input, SearchInput, Select } from '@/components/ui/input'
import { ProductThumb } from '@/components/ui/product-thumb'

const MOVEMENT_META: Record<StockMovementType, { label: string; tone: Tone }> = {
  sale: { label: 'Sale', tone: 'neutral' },
  refund: { label: 'Refund', tone: 'info' },
  adjustment: { label: 'Adjustment', tone: 'brand' },
  purchase_received: { label: 'PO received', tone: 'success' },
  transfer_in: { label: 'Transfer in', tone: 'success' },
  transfer_out: { label: 'Transfer out', tone: 'warning' },
  wastage: { label: 'Wastage', tone: 'danger' },
  stock_take: { label: 'Stock take', tone: 'info' },
}

const TRANSFER_STATUS: Record<StockTransfer['status'], { label: string; tone: Tone }> = {
  draft: { label: 'Draft', tone: 'neutral' },
  in_transit: { label: 'In transit', tone: 'warning' },
  received: { label: 'Received', tone: 'success' },
  cancelled: { label: 'Cancelled', tone: 'danger' },
}

export default function CloudInventoryPage() {
  const biz = useBiz()
  const ind = useIndustry()
  const locationId = useApp((s) => s.cloud.locationId)
  const shopId = useApp((s) => s.cloud.shopId)
  const mutate = useApp((s) => s.mutate)

  const isBoutique = biz.business.industry === 'boutique'
  const isRestaurant = biz.business.industry === 'restaurant'

  const [tab, setTab] = useState<'stock' | 'locations' | 'alerts' | 'movements' | 'transfers'>('stock')
  const [search, setSearch] = useState('')
  const [catFilter, setCatFilter] = useState('all')
  const [levelFilter, setLevelFilter] = useState<'all' | 'low' | 'out'>('all')
  const [restKindFilter, setRestKindFilter] = useState<'all' | 'ingredients' | 'drinks'>('all')
  const [moveTypeFilter, setMoveTypeFilter] = useState<'all' | StockMovementType>('all')

  // Modals / Drawers
  const [adjustTarget, setAdjustTarget] = useState<{ productId: string; variantId?: string } | null>(null)
  const [adjustOpen, setAdjustOpen] = useState(false)
  const [transferOpen, setTransferOpen] = useState(false)
  const [variantModalProduct, setVariantModalProduct] = useState<Product | null>(null)
  const [recentDraftPo, setRecentDraftPo] = useState<string | null>(null)

  useEffect(() => {
    setSearch('')
    setCatFilter('all')
    setLevelFilter('all')
    setRestKindFilter('all')
    setMoveTypeFilter('all')
    setAdjustOpen(false)
    setAdjustTarget(null)
    setTransferOpen(false)
    setVariantModalProduct(null)
    setRecentDraftPo(null)
  }, [biz.business.id])

  const catMap = useMemo(() => new Map(biz.categories.map((c) => [c.id, c])), [biz.categories])
  const locMap = useMemo(() => new Map(biz.locations.map((l) => [l.id, l])), [biz.locations])
  const shopMap = useMemo(() => new Map(biz.shops.map((b) => [b.id, b])), [biz.shops])
  const devMap = useMemo(() => new Map(biz.devices.map((d) => [d.id, d])), [biz.devices])
  const empMap = useMemo(() => new Map(biz.employees.map((e) => [e.id, e])), [biz.employees])
  const supMap = useMemo(() => new Map(biz.suppliers.map((s) => [s.id, s])), [biz.suppliers])
  const prodMap = useMemo(() => new Map(biz.products.map((p) => [p.id, p])), [biz.products])

  const scopeShopIds = useMemo(() => resolveScopeShopIds(biz, locationId, shopId), [biz, locationId, shopId])
  const scopeArg = locationId === 'all' && shopId === 'all' ? 'all' : shopId !== 'all' ? shopId : scopeShopIds

  const trackedProducts = useMemo(() => biz.products.filter((p) => p.trackStock), [biz.products])
  const valuation = useMemo(() => inventoryValue(biz, scopeArg), [biz, scopeArg])
  const alerts = useMemo(() => lowStockItems(biz, scopeArg), [biz, scopeArg])
  const lowCount = useMemo(() => alerts.filter((a) => a.level === 'low').length, [alerts])
  const outCount = useMemo(() => alerts.filter((a) => a.level === 'out').length, [alerts])

  const pendingMovementsInScope = useMemo(
    () => biz.stockMovements.filter((m) => m.sync && m.sync !== 'synced' && scopeShopIds.has(m.shopId)),
    [biz.stockMovements, scopeShopIds],
  )

  const stockRows = useMemo(() => {
    const q = search.trim().toLowerCase()
    return trackedProducts
      .map((p) => {
        const ledger = confirmedCloudStockForScope(biz, p, scopeShopIds)
        return {
          product: p,
          qty: ledger.projected,
          confirmed: ledger.confirmed,
          pendingDelta: ledger.pendingDelta,
          level: stockLevel(p, scopeArg, biz.shops.length) as StockLevel,
        }
      })
      .filter(({ product: p, level }) => {
        if (catFilter !== 'all' && p.categoryId !== catFilter) return false
        if (levelFilter !== 'all' && level !== levelFilter) return false
        if (isRestaurant) {
          if (restKindFilter === 'ingredients' && !p.isIngredient) return false
          if (restKindFilter === 'drinks' && p.isIngredient) return false
        }
        if (!q) return true
        return (
          p.name.toLowerCase().includes(q) ||
          p.sku.toLowerCase().includes(q) ||
          (p.barcode?.toLowerCase().includes(q) ?? false) ||
          (p.variants?.some((v) => v.sku.toLowerCase().includes(q) || v.barcode.toLowerCase().includes(q)) ?? false)
        )
      })
  }, [biz, trackedProducts, scopeShopIds, scopeArg, catFilter, levelFilter, isRestaurant, restKindFilter, search])

  const filteredMovements = useMemo(() => {
    const q = search.trim().toLowerCase()
    return biz.stockMovements.filter((m) => {
      if (!scopeShopIds.has(m.shopId)) return false
      if (moveTypeFilter !== 'all' && m.type !== moveTypeFilter) return false
      if (!q) return true
      const p = prodMap.get(m.productId)
      return (
        (p?.name.toLowerCase().includes(q) ?? false) ||
        (m.reference?.toLowerCase().includes(q) ?? false) ||
        (m.reason?.toLowerCase().includes(q) ?? false)
      )
    })
  }, [biz.stockMovements, scopeShopIds, moveTypeFilter, search, prodMap])

  const filteredTransfers = useMemo(() => {
    if (locationId === 'all' && shopId === 'all') return biz.transfers
    return biz.transfers.filter((t) => scopeShopIds.has(t.fromShopId) || scopeShopIds.has(t.toShopId))
  }, [biz.transfers, locationId, shopId, scopeShopIds])

  const openAdjust = (productId?: string, variantId?: string) => {
    const fallbackId = productId ?? trackedProducts[0]?.id ?? ''
    setAdjustTarget(fallbackId ? { productId: fallbackId, variantId } : null)
    setAdjustOpen(true)
  }

  const createDraftPoForItem = (p: Product) => {
    const targetShop = shopId === 'all' ? biz.shops[0]?.id : shopId
    const supplierId = p.supplierId ?? biz.suppliers[0]?.id
    if (!targetShop || !supplierId) {
      toast('Missing shop or supplier', 'Add a supplier before creating a purchase order.', 'error')
      return
    }
    let createdNum = ''
    mutate((draft) => {
      draft.counters.po += 1
      createdNum = `PO-${draft.business.code}-${String(draft.counters.po).padStart(4, '0')}`
      const lines: PurchaseOrderLine[] = []
      if (p.variants?.length) {
        const lowVariants = p.variants.filter((v) => (v.stock[targetShop] ?? 0) <= p.reorderLevel)
        const chosen = lowVariants.length ? lowVariants.slice(0, 6) : [p.variants[0]!]
        for (const v of chosen) {
          lines.push({
            productId: p.id,
            variantId: v.id,
            qtyOrdered: Math.max(2, p.reorderQty || 6),
            qtyReceived: 0,
            unitCost: p.cost,
          })
        }
      } else {
        lines.push({
          productId: p.id,
          qtyOrdered: Math.max(1, p.reorderQty || p.reorderLevel * 2 || 10),
          qtyReceived: 0,
          unitCost: p.cost,
        })
      }
      draft.purchaseOrders.unshift({
        id: uid('po'),
        number: createdNum,
        supplierId,
        shopId: targetShop,
        status: 'draft',
        lines,
        createdAt: new Date().toISOString(),
        expectedAt: new Date(Date.now() + 3 * 86400000).toISOString(),
        createdBy: draft.employees[0]?.id ?? 'unknown',
        notes: `Generated from low-stock alert for ${p.name}`,
      })
    })
    setRecentDraftPo(createdNum)
    toast('Draft PO created', `${createdNum} saved for ${p.name}.`)
  }

  const markTransferReceived = (t: StockTransfer) => {
    mutate((draft) => {
      const tr = draft.transfers.find((x) => x.id === t.id)
      if (!tr || tr.status !== 'in_transit') return
      const now = new Date().toISOString()
      tr.status = 'received'
      tr.receivedAt = now
      const userId = draft.employees[0]?.id ?? 'unknown'
      for (const line of tr.lines) {
        const p = draft.products.find((x) => x.id === line.productId)
        if (!p) continue
        let bal = 0
        if (line.variantId && p.variants) {
          const v = p.variants.find((x) => x.id === line.variantId)
          if (!v) continue
          v.stock[tr.toShopId] = round2((v.stock[tr.toShopId] ?? 0) + line.qty)
          bal = v.stock[tr.toShopId]!
        } else {
          p.stock[tr.toShopId] = round2((p.stock[tr.toShopId] ?? 0) + line.qty)
          bal = p.stock[tr.toShopId]!
        }
        draft.stockMovements.unshift({
          id: uid('mv'),
          productId: p.id,
          variantId: line.variantId,
          shopId: tr.toShopId,
          type: 'transfer_in',
          qty: round2(line.qty),
          balanceAfter: bal,
          reference: tr.number,
          reason: `Received from ${shopMap.get(tr.fromShopId)?.name ?? tr.fromShopId}`,
          userId,
          createdAt: now,
        })
      }
    })
    toast('Transfer received', `${t.number} added to ${shopMap.get(t.toShopId)?.name ?? 'destination'} stock.`)
  }

  const dispatchDraftTransfer = (t: StockTransfer) => {
    mutate((draft) => {
      const tr = draft.transfers.find((x) => x.id === t.id)
      if (!tr || tr.status !== 'draft') return
      const now = new Date().toISOString()
      tr.status = 'in_transit'
      const userId = draft.employees[0]?.id ?? 'unknown'
      for (const line of tr.lines) {
        const p = draft.products.find((x) => x.id === line.productId)
        if (!p) continue
        let bal = 0
        if (line.variantId && p.variants) {
          const v = p.variants.find((x) => x.id === line.variantId)
          if (!v) continue
          v.stock[tr.fromShopId] = round2((v.stock[tr.fromShopId] ?? 0) - line.qty)
          bal = v.stock[tr.fromShopId]!
        } else {
          p.stock[tr.fromShopId] = round2((p.stock[tr.fromShopId] ?? 0) - line.qty)
          bal = p.stock[tr.fromShopId]!
        }
        draft.stockMovements.unshift({
          id: uid('mv'),
          productId: p.id,
          variantId: line.variantId,
          shopId: tr.fromShopId,
          type: 'transfer_out',
          qty: -round2(line.qty),
          balanceAfter: bal,
          reference: tr.number,
          reason: `Dispatched to ${shopMap.get(tr.toShopId)?.name ?? tr.toShopId}`,
          userId,
          createdAt: now,
        })
      }
    })
    toast('Transfer dispatched', `${t.number} deducted from ${shopMap.get(t.fromShopId)?.name ?? 'source'}.`)
  }

  /* ---------------- Table columns ---------------- */
  type StockRow = { product: Product; qty: number; confirmed: number; pendingDelta: number; level: StockLevel }

  const stockColumns: Column<StockRow>[] = [
    {
      key: 'name',
      header: isRestaurant ? 'Stock item' : ind.terms.product,
      sortBy: (r) => r.product.name,
      render: ({ product: p }) => {
        const cat = catMap.get(p.categoryId)
        return (
          <div className="flex items-center gap-2.5 min-w-[210px]">
            {isBoutique && <ProductThumb product={p} size="sm" />}
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="truncate font-medium text-ink-900">{p.name}</span>
                {isRestaurant && (
                  <Badge tone={p.isIngredient ? 'info' : 'brand'}>
                    {p.isIngredient ? 'Ingredient' : 'Bottled drink'}
                  </Badge>
                )}
              </div>
              <p className="text-xs text-ink-500">{cat?.name ?? 'Uncategorised'}</p>
            </div>
          </div>
        )
      },
    },
    {
      key: 'sku',
      header: 'SKU / Barcode',
      sortBy: (r) => r.product.sku,
      render: ({ product: p }) => (
        <div className="font-mono text-xs">
          <div className="text-ink-800">{p.sku}</div>
          <div className="text-ink-400">
            {p.variants?.length ? `${p.variants.length} variant barcodes` : p.barcode ?? '—'}
          </div>
        </div>
      ),
    },
    {
      key: 'stock',
      header: 'Confirmed Cloud / Projected',
      align: 'right',
      sortBy: (r) => r.qty,
      render: ({ product: p, qty: projected, confirmed, pendingDelta, level }) => {
        const tone: Tone = level === 'out' ? 'danger' : level === 'low' ? 'warning' : 'success'
        return (
          <div className="flex flex-col items-end gap-1">
            <Badge tone={tone} dot className="tabular">
              {qty(confirmed, p.unit)}
            </Badge>
            {pendingDelta !== 0 ? (
              <span className="text-[11px] font-medium text-warning-700 tabular">
                {pendingDelta > 0 ? `+${pendingDelta}` : pendingDelta} pending → proj. {qty(projected, p.unit)}
              </span>
            ) : (
              <span className="text-[10px] text-ink-400">Synced with devices</span>
            )}
            {isBoutique && p.variants?.length ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  setVariantModalProduct(p)
                }}
                className="text-[11px] font-medium text-brand-700 hover:underline"
              >
                Breakdown ({p.variants.length})
              </button>
            ) : null}
          </div>
        )
      },
    },
    {
      key: 'unit',
      header: 'Unit',
      sortBy: (r) => r.product.unit,
      render: ({ product: p }) => <span className="text-xs text-ink-600">{unitLabel(p.unit)}</span>,
    },
    {
      key: 'reorder',
      header: 'Reorder level',
      align: 'right',
      sortBy: (r) => r.product.reorderLevel,
      render: ({ product: p }) => (
        <span className="tabular text-xs text-ink-600">
          {qty(p.reorderLevel, p.unit)}
          {p.variants?.length ? ' / var' : ''}
        </span>
      ),
    },
    {
      key: 'value',
      header: 'Valuation (Cost)',
      align: 'right',
      sortBy: (r) => Math.max(0, r.qty) * r.product.cost,
      render: ({ product: p, qty: q }) => (
        <div className="text-right tabular">
          <div className="font-medium text-ink-900">{money(Math.max(0, q) * p.cost)}</div>
          {p.price > 0 && <div className="text-[11px] text-ink-400">Retail {money(Math.max(0, q) * p.price)}</div>}
        </div>
      ),
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: ({ product: p }) => (
        <Button
          variant="outline"
          size="xs"
          onClick={(e) => {
            e.stopPropagation()
            openAdjust(p.id, p.variants?.[0]?.id)
          }}
        >
          Adjust
        </Button>
      ),
    },
  ]

  type AlertRow = { product: Product; qty: number; level: StockLevel }

  const alertColumns: Column<AlertRow>[] = [
    {
      key: 'name',
      header: 'Item needing restock',
      sortBy: (r) => r.product.name,
      render: ({ product: p, level }) => (
        <div className="flex items-center gap-2.5">
          {isBoutique && <ProductThumb product={p} size="sm" />}
          <div>
            <div className="flex items-center gap-2">
              <span className="font-medium text-ink-900">{p.name}</span>
              <Badge tone={level === 'out' ? 'danger' : 'warning'}>{level === 'out' ? 'Out of stock' : 'Low stock'}</Badge>
            </div>
            <p className="text-xs text-ink-500">
              {p.sku} · Supplier: {supMap.get(p.supplierId ?? '')?.name ?? 'Unassigned'}
            </p>
          </div>
        </div>
      ),
    },
    {
      key: 'current',
      header: 'Current stock',
      align: 'right',
      sortBy: (r) => r.qty,
      render: ({ product: p, qty: q }) => (
        <span className={cn('font-semibold tabular', q <= 0 ? 'text-danger-600' : 'text-warning-700')}>
          {qty(q, p.unit)}
        </span>
      ),
    },
    {
      key: 'reorder',
      header: 'Reorder level',
      align: 'right',
      sortBy: (r) => r.product.reorderLevel,
      render: ({ product: p }) => <span className="tabular text-ink-600">{qty(p.reorderLevel, p.unit)}</span>,
    },
    {
      key: 'suggested',
      header: 'Suggested order',
      align: 'right',
      sortBy: (r) => r.product.reorderQty || r.product.reorderLevel * 2,
      render: ({ product: p }) => {
        const sug = p.reorderQty || Math.max(10, p.reorderLevel * 2)
        return (
          <div className="text-right tabular">
            <div className="font-medium text-ink-900">{qty(sug, p.unit)}</div>
            <div className="text-[11px] text-ink-400">Est. {money(sug * p.cost)}</div>
          </div>
        )
      },
    },
    {
      key: 'po',
      header: 'Action',
      align: 'right',
      render: ({ product: p }) => (
        <Button variant="primary" size="xs" onClick={() => createDraftPoForItem(p)}>
          <ClipboardPlus className="h-3.5 w-3.5" />
          Create Draft PO
        </Button>
      ),
    },
  ]

  const movementColumns: Column<StockMovement>[] = [
    {
      key: 'type',
      header: 'Type',
      sortBy: (m) => m.type,
      render: (m) => {
        const meta = MOVEMENT_META[m.type]
        return <Badge tone={meta.tone}>{meta.label}</Badge>
      },
    },
    {
      key: 'product',
      header: 'Product / Variant',
      sortBy: (m) => prodMap.get(m.productId)?.name ?? m.productId,
      render: (m) => {
        const p = prodMap.get(m.productId)
        const v = m.variantId ? p?.variants?.find((x) => x.id === m.variantId) : undefined
        return (
          <div>
            <div className="font-medium text-ink-900">{p?.name ?? m.productId}</div>
            {v && <p className="text-xs text-ink-500">{v.size} · {v.color} ({v.sku})</p>}
          </div>
        )
      },
    },
    {
      key: 'shop',
      header: 'Location & Shop',
      sortBy: (m) => shopMap.get(m.shopId)?.name ?? '',
      render: (m) => {
        const sh = shopMap.get(m.shopId)
        const loc = sh ? locMap.get(sh.locationId) : undefined
        return (
          <div className="text-xs">
            <div className="font-medium text-ink-800">{sh?.name ?? m.shopId}</div>
            <div className="text-[11px] text-ink-400">
              {loc?.name ?? '—'} · {m.deviceId ? devMap.get(m.deviceId)?.name ?? m.deviceId : 'Perus Cloud'}
            </div>
          </div>
        )
      },
    },
    {
      key: 'qty',
      header: 'Change',
      align: 'right',
      sortBy: (m) => m.qty,
      render: (m) => (
        <span className={cn('font-semibold tabular', m.qty >= 0 ? 'text-success-700' : 'text-danger-600')}>
          {m.qty > 0 ? `+${m.qty}` : m.qty}
        </span>
      ),
    },
    {
      key: 'balance',
      header: 'Balance after',
      align: 'right',
      sortBy: (m) => m.balanceAfter,
      render: (m) => <span className="tabular text-ink-700">{m.balanceAfter}</span>,
    },
    {
      key: 'ref',
      header: 'Reference & reason',
      render: (m) => (
        <div className="text-xs">
          {m.reference && <span className="font-mono font-medium text-ink-800">{m.reference}</span>}
          {m.reason && <p className="text-ink-500">{m.reason}</p>}
          {!m.reference && !m.reason && <span className="text-ink-400">—</span>}
        </div>
      ),
    },
    {
      key: 'sync',
      header: 'Sync',
      sortBy: (m) => (m.sync === 'pending' ? 0 : 1),
      render: (m) => (
        <Badge tone={!m.sync || m.sync === 'synced' ? 'success' : m.sync === 'failed' ? 'danger' : 'warning'} dot>
          {!m.sync || m.sync === 'synced' ? 'Synced' : m.sync === 'failed' ? 'Failed' : 'Pending upload'}
        </Badge>
      ),
    },
    {
      key: 'staff',
      header: 'Staff',
      sortBy: (m) => empMap.get(m.userId)?.name ?? '',
      render: (m) => <span className="text-xs text-ink-600">{empMap.get(m.userId)?.name ?? 'System'}</span>,
    },
    {
      key: 'at',
      header: 'Timestamp',
      align: 'right',
      sortBy: (m) => m.createdAt,
      render: (m) => <span className="whitespace-nowrap text-xs text-ink-500 tabular">{dateTime(m.createdAt)}</span>,
    },
  ]

  const transferColumns: Column<StockTransfer>[] = [
    {
      key: 'number',
      header: 'Transfer #',
      sortBy: (t) => t.number,
      render: (t) => <span className="font-mono text-xs font-semibold text-ink-900">{t.number}</span>,
    },
    {
      key: 'route',
      header: 'Route',
      render: (t) => (
        <div className="flex items-center gap-1.5 text-xs font-medium text-ink-800">
          <span>{shopMap.get(t.fromShopId)?.name ?? t.fromShopId}</span>
          <ArrowRight className="h-3.5 w-3.5 text-ink-400" />
          <span>{shopMap.get(t.toShopId)?.name ?? t.toShopId}</span>
        </div>
      ),
    },
    {
      key: 'lines',
      header: 'Items',
      render: (t) => {
        const totalQty = t.lines.reduce((s, l) => s + l.qty, 0)
        return (
          <div className="text-xs">
            <span className="font-medium text-ink-900 tabular">{t.lines.length} lines · {totalQty} units</span>
            <p className="truncate max-w-[260px] text-ink-500">
              {t.lines
                .map((l) => {
                  const p = prodMap.get(l.productId)
                  const v = l.variantId ? p?.variants?.find((x) => x.id === l.variantId) : undefined
                  return `${p?.name ?? l.productId}${v ? ` (${v.size} ${v.color})` : ''} ×${l.qty}`
                })
                .join(', ')}
            </p>
          </div>
        )
      },
    },
    {
      key: 'status',
      header: 'Status',
      sortBy: (t) => t.status,
      render: (t) => {
        const meta = TRANSFER_STATUS[t.status]
        return (
          <Badge tone={meta.tone} dot>
            {meta.label}
          </Badge>
        )
      },
    },
    {
      key: 'created',
      header: 'Created',
      sortBy: (t) => t.createdAt,
      render: (t) => (
        <div className="text-xs text-ink-500">
          <div className="tabular">{dateTime(t.createdAt)}</div>
          <div>{empMap.get(t.createdBy)?.name ?? 'Staff'}</div>
        </div>
      ),
    },
    {
      key: 'action',
      header: '',
      align: 'right',
      render: (t) =>
        t.status === 'in_transit' ? (
          <Button variant="primary" size="xs" onClick={() => markTransferReceived(t)}>
            <PackageCheck className="h-3.5 w-3.5" />
            Mark received
          </Button>
        ) : t.status === 'draft' ? (
          <Button variant="outline" size="xs" onClick={() => dispatchDraftTransfer(t)}>
            Dispatch
          </Button>
        ) : (
          <span className="text-xs text-ink-400">{t.receivedAt ? `Rec. ${dateTime(t.receivedAt)}` : '—'}</span>
        ),
    },
  ]

  const shopLabel =
    shopId !== 'all'
      ? `${locMap.get(shopMap.get(shopId)?.locationId ?? '')?.name ?? ''} › ${shopMap.get(shopId)?.name ?? 'Shop'}`
      : locationId !== 'all'
        ? `${locMap.get(locationId)?.name ?? 'Location'} (All shops)`
        : `Business-wide (${biz.locations.length} locations · ${biz.shops.length} shops)`

  return (
    <div className="space-y-5">
      <PageHeader
        breadcrumbs={[{ label: 'Perus Cloud', href: '/cloud' }, { label: 'Inventory' }]}
        title="Inventory & Stock Ledger"
        description={`Business-level reporting, location roll-ups, shop stock and device-level local projections · ${shopLabel}.`}
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => openAdjust()}>
              <SlidersHorizontal className="h-3.5 w-3.5" />
              Adjust stock
            </Button>
            <Button variant="primary" size="sm" onClick={() => setTransferOpen(true)} disabled={biz.shops.length < 2}>
              <ArrowLeftRight className="h-3.5 w-3.5" />
              New transfer
            </Button>
          </>
        }
      />

      {pendingMovementsInScope.length > 0 && (
        <AlertBanner
          tone="warning"
          title={`${pendingMovementsInScope.length} pending device stock movement${pendingMovementsInScope.length === 1 ? '' : 's'} not yet reconciled in Perus Cloud`}
          description="Perus records traceable stock movements per computer rather than overwriting a single global quantity. Confirmed Cloud balances update as each offline POS computer uploads its ledger."
          action={
            <Link href="/cloud/sync" className="text-xs font-semibold text-warning-700 underline">
              Inspect sync queue →
            </Link>
          }
        />
      )}

      {/* Valuation Summary Strip */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Stock cost value"
          value={money(valuation.cost)}
          sublabel={`Across ${trackedProducts.length} tracked items`}
          icon={<Boxes className="h-4 w-4" />}
        />
        <StatCard
          label="Retail stock value"
          value={money(valuation.retail)}
          sublabel={valuation.retail > 0 ? `Potential margin ${money(Math.max(0, valuation.retail - valuation.cost))}` : 'Ingredients valued at cost'}
          icon={<Layers className="h-4 w-4" />}
        />
        <StatCard
          label="Low / out of stock"
          value={`${lowCount} / ${outCount}`}
          sublabel="Low threshold · Out of stock"
          icon={<AlertTriangle className={cn('h-4 w-4', outCount > 0 ? 'text-danger-500' : 'text-warning-500')} />}
        />
        <StatCard
          label="Pending device movements"
          value={String(pendingMovementsInScope.length)}
          sublabel={pendingMovementsInScope.length > 0 ? 'Awaiting POS upload' : 'All devices reconciled'}
          icon={<CheckCircle2 className={cn('h-4 w-4', pendingMovementsInScope.length > 0 ? 'text-warning-500' : 'text-brand-500')} />}
        />
      </div>

      {recentDraftPo && (
        <AlertBanner
          tone="success"
          title={`Draft purchase order ${recentDraftPo} created`}
          description="Review quantities and send it to the supplier from Purchases."
          action={
            <Link
              href="/cloud/purchases"
              className="inline-flex items-center gap-1 rounded-md bg-brand-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-700"
            >
              Open Purchases
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          }
        />
      )}

      <Tabs
        value={tab}
        onChange={setTab}
        items={[
          { key: 'stock', label: 'Stock Ledger', count: trackedProducts.length },
          { key: 'locations', label: 'By Location & Shop', count: biz.locations.length },
          { key: 'alerts', label: 'Low-Stock Alerts', count: alerts.length },
          { key: 'movements', label: 'Traceable Movements', count: filteredMovements.length },
          { key: 'transfers', label: 'Stock Transfers', count: filteredTransfers.length },
        ]}
      />

      {/* Tab: By Location & Shop hierarchy visibility */}
      {tab === 'locations' && (
        <div className="space-y-4">
          {biz.locations.map((loc) => {
            const locShops = shopsInLocation(biz, loc.id)
            const locShopSet = new Set(locShops.map((s) => s.id))
            const locVal = inventoryValue(biz, locShopSet)
            const locLow = lowStockItems(biz, locShopSet).length
            const locPending = biz.stockMovements.filter((m) => m.sync && m.sync !== 'synced' && locShopSet.has(m.shopId)).length

            return (
              <Card key={loc.id} padded={false} className="overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-ink-50/60 px-4 py-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-sm font-semibold text-ink-900">{loc.name}</h2>
                      <span className="font-mono text-[11px] text-ink-400">{loc.code}</span>
                      {locPending > 0 ? (
                        <Badge tone="warning" dot>{locPending} pending device mv</Badge>
                      ) : (
                        <Badge tone="success" dot>All synced</Badge>
                      )}
                    </div>
                    <p className="text-xs text-ink-500">
                      {locShops.length} shop{locShops.length === 1 ? '' : 's'} · {locLow} low/out alerts
                    </p>
                  </div>
                  <div className="flex items-center gap-5 text-right text-xs tabular">
                    <div>
                      <p className="text-ink-500">Location cost value</p>
                      <p className="font-semibold text-ink-900">{money(locVal.cost)}</p>
                    </div>
                    <div>
                      <p className="text-ink-500">Retail value</p>
                      <p className="font-semibold text-brand-700">{money(locVal.retail)}</p>
                    </div>
                  </div>
                </div>

                <div className="grid gap-3 p-4 md:grid-cols-2">
                  {locShops.map((sh) => {
                    const shVal = inventoryValue(biz, sh.id)
                    const shAlerts = lowStockItems(biz, sh.id)
                    const shPending = biz.stockMovements.filter((m) => m.sync && m.sync !== 'synced' && m.shopId === sh.id)
                    const shDevices = biz.devices.filter((d) => d.shopId === sh.id && d.status === 'active')
                    return (
                      <div key={sh.id} className="rounded-lg border border-line bg-surface p-3.5 text-xs space-y-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="text-sm font-semibold text-ink-900">{sh.name}</p>
                            <p className="text-ink-500">{sh.kind} · {shDevices.length} POS device{shDevices.length === 1 ? '' : 's'}</p>
                          </div>
                          {shPending.length > 0 ? (
                            <Badge tone="warning">{shPending.length} pending mv</Badge>
                          ) : (
                            <Badge tone="success">Reconciled</Badge>
                          )}
                        </div>
                        <div className="grid grid-cols-3 gap-2 border-t border-line pt-2.5 tabular">
                          <div>
                            <p className="text-ink-400">Cost value</p>
                            <p className="font-semibold text-ink-900">{money(shVal.cost)}</p>
                          </div>
                          <div>
                            <p className="text-ink-400">Retail value</p>
                            <p className="font-semibold text-ink-900">{money(shVal.retail)}</p>
                          </div>
                          <div>
                            <p className="text-ink-400">Low / Out</p>
                            <p className={cn('font-semibold', shAlerts.length > 0 ? 'text-warning-700' : 'text-brand-700')}>
                              {shAlerts.length} items
                            </p>
                          </div>
                        </div>
                        <div className="flex justify-end border-t border-line pt-2">
                          <Button
                            size="xs"
                            variant="outline"
                            onClick={() => {
                              useApp.getState().setCloudShop(sh.id)
                              setTab('stock')
                            }}
                          >
                            Inspect shop stock →
                          </Button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </Card>
            )
          })}
        </div>
      )}

      {/* Tab 1: Stock on Hand */}
      {tab === 'stock' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <SearchInput value={search} onChange={setSearch} placeholder="Search item, SKU or barcode…" className="min-w-[220px] max-w-sm" />

            {isRestaurant && (
              <div className="inline-flex rounded-md border border-line bg-ink-50 p-0.5 text-xs">
                {(
                  [
                    ['all', 'All tracked'],
                    ['ingredients', 'Stock ingredients'],
                    ['drinks', 'Bottled drinks'],
                  ] as const
                ).map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setRestKindFilter(k)}
                    className={cn(
                      'rounded px-2.5 py-1 font-medium transition-colors',
                      restKindFilter === k ? 'bg-surface text-ink-900 shadow-xs' : 'text-ink-500 hover:text-ink-900',
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}

            {!isRestaurant && (
              <Select aria-label="Filter by category" value={catFilter} onChange={(e) => setCatFilter(e.target.value)} className="w-auto min-w-[160px]">
                <option value="all">All {ind.terms.category.toLowerCase()}s</option>
                {biz.categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            )}

            <Select aria-label="Filter by stock level" value={levelFilter} onChange={(e) => setLevelFilter(e.target.value as typeof levelFilter)} className="w-auto min-w-[140px]">
              <option value="all">All levels</option>
              <option value="low">Low stock</option>
              <option value="out">Out of stock</option>
            </Select>
          </div>

          <DataTable
            rows={stockRows}
            columns={stockColumns}
            rowKey={(r) => r.product.id}
            onRowClick={isBoutique ? (r) => setVariantModalProduct(r.product) : undefined}
            caption="Stock on hand"
            empty={
              <EmptyState
                icon={<Boxes className="h-5 w-5" />}
                title="No matching stock items"
                description="Try adjusting your search or stock level filters."
              />
            }
          />
        </div>
      )}

      {/* Tab 2: Low-Stock Alerts */}
      {tab === 'alerts' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-ink-500">
              Showing tracked active items at or below reorder threshold for <strong className="text-ink-800">{shopLabel}</strong>.
            </p>
            <Link href="/cloud/purchases" className="text-xs font-medium text-brand-700 hover:underline">
              View all Purchase Orders →
            </Link>
          </div>
          <DataTable
            rows={alerts}
            columns={alertColumns}
            rowKey={(r) => r.product.id}
            caption="Low-stock alerts"
            empty={
              <EmptyState
                icon={<CheckCircle2 className="h-5 w-5 text-brand-500" />}
                title="Stock levels look healthy"
                description="No tracked products are currently below their reorder level."
              />
            }
          />
        </div>
      )}

      {/* Tab 3: Movement History */}
      {tab === 'movements' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <SearchInput value={search} onChange={setSearch} placeholder="Search product, reference or reason…" className="min-w-[220px] max-w-sm" />
            <Select
              aria-label="Filter by movement type"
              value={moveTypeFilter}
              onChange={(e) => setMoveTypeFilter(e.target.value as typeof moveTypeFilter)}
              className="w-auto min-w-[165px]"
            >
              <option value="all">All movement types</option>
              {(Object.keys(MOVEMENT_META) as StockMovementType[]).map((t) => (
                <option key={t} value={t}>
                  {MOVEMENT_META[t].label}
                </option>
              ))}
            </Select>
          </div>
          <DataTable
            rows={filteredMovements}
            columns={movementColumns}
            rowKey={(m) => m.id}
            caption="Stock movement audit history"
            empty={
              <EmptyState
                icon={<Boxes className="h-5 w-5" />}
                title="No stock movements recorded"
                description="Sales, purchase receipts, stock adjustments and transfers will appear here."
              />
            }
          />
        </div>
      )}

      {/* Tab 4: Stock Transfers */}
      {tab === 'transfers' && (
        <div className="space-y-4">
          <DataTable
            rows={filteredTransfers}
            columns={transferColumns}
            rowKey={(t) => t.id}
            caption="Inter-shop stock transfers"
            empty={
              <EmptyState
                icon={<ArrowLeftRight className="h-5 w-5" />}
                title="No stock transfers yet"
                description="Move inventory between shops with full dispatch and receipt tracking."
                action={
                  biz.shops.length >= 2 ? (
                    <Button variant="primary" size="sm" onClick={() => setTransferOpen(true)}>
                      <Plus className="h-3.5 w-3.5" />
                      New transfer
                    </Button>
                  ) : undefined
                }
              />
            }
          />
        </div>
      )}

      {/* Boutique Variant Breakdown Modal */}
      {variantModalProduct && (
        <Modal
          open
          onClose={() => setVariantModalProduct(null)}
          title={`${variantModalProduct.name} · Variant stock`}
          description={`${variantModalProduct.variants?.length ?? 0} size × colour variants across ${biz.shops.length} shops`}
          size="lg"
          footer={
            <Button variant="outline" onClick={() => setVariantModalProduct(null)}>
              Close
            </Button>
          }
        >
          <div className="overflow-auto rounded-lg border border-line">
            <table className="w-full border-collapse text-left text-xs">
              <thead className="border-b border-line bg-ink-50 text-ink-600">
                <tr>
                  <th className="px-3 py-2 font-medium">Variant</th>
                  <th className="px-3 py-2 font-medium">SKU / Barcode</th>
                  {biz.shops.map((b) => (
                    <th key={b.id} className="px-3 py-2 text-right font-medium">
                      {b.name}
                    </th>
                  ))}
                  <th className="px-3 py-2 text-right font-medium">Total</th>
                  <th className="px-3 py-2 text-right font-medium" />
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {(biz.products.find((x) => x.id === variantModalProduct.id)?.variants ?? []).map((v) => {
                  const total = Object.values(v.stock).reduce((a, b) => a + b, 0)
                  return (
                    <tr key={v.id} className="bg-surface">
                      <td className="px-3 py-2 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span
                            className="h-2.5 w-2.5 rounded-full border border-ink-300/70"
                            style={{ backgroundColor: COLOR_SWATCHES[v.color] ?? '#6b7280' }}
                          />
                          <span className="font-medium text-ink-900">{v.size}</span>
                          <span className="text-ink-500">· {v.color}</span>
                        </div>
                      </td>
                      <td className="px-3 py-2 font-mono text-[11px] text-ink-500">
                        <div className="text-ink-800">{v.sku}</div>
                        <div>{v.barcode}</div>
                      </td>
                      {biz.shops.map((b) => {
                        const q = v.stock[b.id] ?? 0
                        return (
                          <td
                            key={b.id}
                            className={cn(
                              'px-3 py-2 text-right tabular font-medium',
                              q <= 0 ? 'text-danger-600' : q <= variantModalProduct.reorderLevel ? 'text-warning-700' : 'text-ink-800',
                            )}
                          >
                            {q}
                          </td>
                        )
                      })}
                      <td className="px-3 py-2 text-right tabular font-semibold text-ink-900">{total}</td>
                      <td className="px-3 py-2 text-right">
                        <Button
                          variant="outline"
                          size="xs"
                          onClick={() => {
                            const pid = variantModalProduct.id
                            setVariantModalProduct(null)
                            openAdjust(pid, v.id)
                          }}
                        >
                          Adjust
                        </Button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </Modal>
      )}

      {/* Adjust Stock Modal */}
      {adjustOpen && (
        <AdjustStockModal
          initialProductId={adjustTarget?.productId}
          initialVariantId={adjustTarget?.variantId}
          defaultShopId={shopId === 'all' ? biz.shops[0]?.id ?? '' : shopId}
          onClose={() => { setAdjustOpen(false); setAdjustTarget(null) }}
        />
      )}

      {/* New Transfer Drawer */}
      {transferOpen && <NewTransferDrawer onClose={() => setTransferOpen(false)} />}
    </div>
  )
}

/* ================================================================== */
/* Adjust Stock Modal                                                  */
/* ================================================================== */

function AdjustStockModal({
  initialProductId,
  initialVariantId,
  defaultShopId,
  onClose,
}: {
  initialProductId?: string
  initialVariantId?: string
  defaultShopId: string
  onClose: () => void
}) {
  const biz = useBiz()
  const mutate = useApp((s) => s.mutate)
  const tracked = useMemo(() => biz.products.filter((p) => p.trackStock), [biz.products])

  const [productId, setProductId] = useState(initialProductId || tracked[0]?.id || '')
  const product = tracked.find((p) => p.id === productId)
  const [variantId, setVariantId] = useState(initialVariantId || product?.variants?.[0]?.id || '')
  const [shopId, setShopId] = useState(defaultShopId || biz.shops[0]?.id || '')
  const [type, setType] = useState<'adjustment' | 'wastage' | 'stock_take'>('adjustment')
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState('')

  useEffect(() => {
    if (product?.variants?.length) {
      if (!product.variants.some((v) => v.id === variantId)) {
        setVariantId(product.variants[0]!.id)
      }
    } else {
      setVariantId('')
    }
  }, [product, variantId])

  const currentQty = useMemo(() => {
    if (!product || !shopId) return 0
    if (product.variants?.length) {
      const v = product.variants.find((x) => x.id === variantId)
      return v?.stock[shopId] ?? 0
    }
    return product.stock[shopId] ?? 0
  }, [product, variantId, shopId])

  const parsedInput = parseFloat(amount)
  const validNum = !Number.isNaN(parsedInput)

  const computedDelta = useMemo(() => {
    if (!validNum) return 0
    if (type === 'stock_take') return round2(parsedInput - currentQty)
    if (type === 'wastage') return -Math.abs(round2(parsedInput))
    return round2(parsedInput)
  }, [type, parsedInput, validNum, currentQty])

  const resultingQty = round2(currentQty + computedDelta)

  const handleSubmit = () => {
    if (!product || !shopId) return
    if (!validNum || (type !== 'stock_take' && computedDelta === 0)) {
      toast('Enter a valid quantity', undefined, 'error')
      return
    }
    if (!reason.trim()) {
      toast('Please enter a reason', 'Audit history requires a short explanation.', 'error')
      return
    }
    mutate((draft) => {
      const p = draft.products.find((x) => x.id === product.id)
      if (!p) return
      let balance = 0
      if (variantId && p.variants) {
        const v = p.variants.find((x) => x.id === variantId)
        if (!v) return
        v.stock[shopId] = round2((v.stock[shopId] ?? 0) + computedDelta)
        balance = v.stock[shopId]!
      } else {
        p.stock[shopId] = round2((p.stock[shopId] ?? 0) + computedDelta)
        balance = p.stock[shopId]!
      }
      draft.stockMovements.unshift({
        id: uid('mv'),
        productId: p.id,
        variantId: variantId || undefined,
        shopId,
        type,
        qty: computedDelta,
        balanceAfter: balance,
        reason: reason.trim(),
        userId: draft.employees[0]?.id ?? 'unknown',
        createdAt: new Date().toISOString(),
      })
    })
    toast('Stock updated', `${product.name}: ${computedDelta >= 0 ? `+${computedDelta}` : computedDelta} → ${resultingQty}`)
    onClose()
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Adjust stock"
      description="Record a manual count correction, wastage or stock take."
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={handleSubmit}>
            Apply adjustment
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Product" htmlFor="adj-prod" required>
          <Select id="adj-prod" value={productId} onChange={(e) => setProductId(e.target.value)}>
            {tracked.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.sku})
              </option>
            ))}
          </Select>
        </Field>

        {product?.variants?.length ? (
          <Field label="Variant (Size · Colour)" htmlFor="adj-var" required>
            <Select id="adj-var" value={variantId} onChange={(e) => setVariantId(e.target.value)}>
              {product.variants.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.size} · {v.color} ({v.sku}) — {v.stock[shopId] ?? 0} in shop
                </option>
              ))}
            </Select>
          </Field>
        ) : null}

        <div className="grid grid-cols-2 gap-3">
          <Field label="Shop" htmlFor="adj-shop" required>
            <Select id="adj-shop" value={shopId} onChange={(e) => setShopId(e.target.value)}>
              {biz.shops.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Movement type" htmlFor="adj-type" required>
            <Select id="adj-type" value={type} onChange={(e) => setType(e.target.value as typeof type)}>
              <option value="adjustment">Manual adjustment (+/-)</option>
              <option value="wastage">Wastage / Damage (-)</option>
              <option value="stock_take">Stock take (set count)</option>
            </Select>
          </Field>
        </div>

        <Field
          label={
            type === 'stock_take'
              ? `New counted quantity (${product ? unitLabel(product.unit, true) : 'units'})`
              : type === 'wastage'
                ? `Wasted quantity to deduct (${product ? unitLabel(product.unit, true) : 'units'})`
                : `Signed change e.g. +10 or -3 (${product ? unitLabel(product.unit, true) : 'units'})`
          }
          htmlFor="adj-qty"
          required
        >
          <Input
            id="adj-qty"
            type="number"
            step={product?.unit === 'kg' || product?.unit === 'litre' ? '0.1' : '1'}
            min={type === 'adjustment' ? undefined : '0'}
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder={type === 'stock_take' ? String(currentQty) : type === 'wastage' ? '2' : '-2 or 5'}
            className="tabular"
          />
        </Field>

        <div className="flex items-center justify-between rounded-lg border border-line bg-ink-50/60 px-3.5 py-2.5 text-xs">
          <span className="text-ink-500">
            Current: <strong className="tabular text-ink-900">{product ? qty(currentQty, product.unit) : currentQty}</strong>
          </span>
          <ArrowRight className="h-3.5 w-3.5 text-ink-400" />
          <span className="text-ink-500">
            New balance:{' '}
            <strong className={cn('tabular', resultingQty < 0 ? 'text-danger-600' : 'text-brand-700')}>
              {product ? qty(resultingQty, product.unit) : resultingQty}
            </strong>{' '}
            {validNum && (
              <span className="text-ink-400 tabular">({computedDelta >= 0 ? `+${computedDelta}` : computedDelta})</span>
            )}
          </span>
        </div>

        <Field label="Reason" htmlFor="adj-reason" required>
          <Input
            id="adj-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={type === 'wastage' ? 'e.g. Expired / damaged packaging' : type === 'stock_take' ? 'e.g. Monthly cycle count' : 'e.g. Found in storeroom'}
          />
        </Field>
      </div>
    </Modal>
  )
}

/* ================================================================== */
/* New Transfer Drawer                                                 */
/* ================================================================== */

function NewTransferDrawer({ onClose }: { onClose: () => void }) {
  const biz = useBiz()
  const mutate = useApp((s) => s.mutate)
  const tracked = useMemo(() => biz.products.filter((p) => p.trackStock), [biz.products])

  const [fromShopId, setFromShopId] = useState(biz.shops[0]?.id ?? '')
  const [toShopId, setToShopId] = useState(biz.shops[1]?.id ?? biz.shops[0]?.id ?? '')
  const [lines, setLines] = useState<{ key: string; productId: string; variantId?: string; qty: number }[]>(() => {
    const first = tracked[0]
    return first ? [{ key: uid('tl'), productId: first.id, variantId: first.variants?.[0]?.id, qty: 2 }] : []
  })

  const availableAtSource = (productId: string, variantId?: string) => {
    const p = tracked.find((x) => x.id === productId)
    if (!p) return 0
    if (variantId && p.variants) return p.variants.find((v) => v.id === variantId)?.stock[fromShopId] ?? 0
    return p.stock[fromShopId] ?? 0
  }

  const addLine = () => {
    const p = tracked[0]
    if (!p) return
    setLines((cur) => [...cur, { key: uid('tl'), productId: p.id, variantId: p.variants?.[0]?.id, qty: 1 }])
  }

  const submit = (dispatchNow: boolean) => {
    if (!fromShopId || !toShopId || fromShopId === toShopId) {
      toast('Select two different shops', undefined, 'error')
      return
    }
    const validLines = lines.filter((l) => l.productId && l.qty > 0)
    if (!validLines.length) {
      toast('Add at least one transfer line', undefined, 'error')
      return
    }
    let trNum = ''
    mutate((draft) => {
      draft.counters.transfer += 1
      trNum = `TR-${draft.business.code}-${String(draft.counters.transfer).padStart(3, '0')}`
      const now = new Date().toISOString()
      const userId = draft.employees[0]?.id ?? 'unknown'
      draft.transfers.unshift({
        id: uid('tr'),
        number: trNum,
        fromShopId,
        toShopId,
        status: dispatchNow ? 'in_transit' : 'draft',
        lines: validLines.map(({ productId, variantId, qty: q }) => ({ productId, variantId, qty: round2(q) })),
        createdAt: now,
        createdBy: userId,
      })
      if (dispatchNow) {
        const toName = draft.shops.find((b) => b.id === toShopId)?.name ?? toShopId
        for (const l of validLines) {
          const p = draft.products.find((x) => x.id === l.productId)
          if (!p) continue
          let bal = 0
          if (l.variantId && p.variants) {
            const v = p.variants.find((x) => x.id === l.variantId)
            if (!v) continue
            v.stock[fromShopId] = round2((v.stock[fromShopId] ?? 0) - l.qty)
            bal = v.stock[fromShopId]!
          } else {
            p.stock[fromShopId] = round2((p.stock[fromShopId] ?? 0) - l.qty)
            bal = p.stock[fromShopId]!
          }
          draft.stockMovements.unshift({
            id: uid('mv'),
            productId: p.id,
            variantId: l.variantId,
            shopId: fromShopId,
            type: 'transfer_out',
            qty: -round2(l.qty),
            balanceAfter: bal,
            reference: trNum,
            reason: `Dispatched to ${toName}`,
            userId,
            createdAt: now,
          })
        }
      }
    })
    toast(dispatchNow ? 'Transfer dispatched' : 'Draft transfer saved', `${trNum} (${validLines.length} lines)`)
    onClose()
  }

  return (
    <Drawer
      open
      onClose={onClose}
      title="New stock transfer"
      description="Dispatching immediately deducts stock from the source shop and marks the transfer in transit."
      footer={
        <>
          <Button variant="outline" onClick={() => submit(false)}>
            Save draft
          </Button>
          <Button variant="primary" onClick={() => submit(true)}>
            Dispatch transfer
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="From shop (source)" htmlFor="tr-from" required>
            <Select id="tr-from" value={fromShopId} onChange={(e) => setFromShopId(e.target.value)}>
              {biz.shops.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="To shop (destination)" htmlFor="tr-to" required>
            <Select id="tr-to" value={toShopId} onChange={(e) => setToShopId(e.target.value)}>
              {biz.shops.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        <div className="space-y-2.5 rounded-lg border border-line p-3">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-ink-800">Items to transfer</p>
            <Button variant="outline" size="xs" onClick={addLine}>
              <Plus className="h-3 w-3" />
              Add line
            </Button>
          </div>
          <div className="space-y-3">
            {lines.map((line) => {
              const prod = tracked.find((p) => p.id === line.productId)
              const avail = availableAtSource(line.productId, line.variantId)
              return (
                <div key={line.key} className="space-y-2 rounded-md border border-line bg-ink-50/40 p-2.5">
                  <div className="flex items-center gap-2">
                    <Select
                      aria-label="Product"
                      value={line.productId}
                      onChange={(e) => {
                        const nextP = tracked.find((x) => x.id === e.target.value)
                        setLines((cur) =>
                          cur.map((l) =>
                            l.key === line.key ? { ...l, productId: e.target.value, variantId: nextP?.variants?.[0]?.id } : l,
                          ),
                        )
                      }}
                      className="flex-1"
                    >
                      {tracked.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </Select>
                    <Input
                      aria-label="Quantity"
                      type="number"
                      min="1"
                      step={prod?.unit === 'kg' || prod?.unit === 'litre' ? '0.5' : '1'}
                      value={line.qty}
                      onChange={(e) =>
                        setLines((cur) => cur.map((l) => (l.key === line.key ? { ...l, qty: parseFloat(e.target.value) || 0 } : l)))
                      }
                      className="w-20 tabular"
                    />
                    <button
                      type="button"
                      aria-label="Remove line"
                      disabled={lines.length <= 1}
                      onClick={() => setLines((cur) => cur.filter((l) => l.key !== line.key))}
                      className="rounded p-1.5 text-ink-400 hover:bg-danger-50 hover:text-danger-600 disabled:opacity-30"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  {prod?.variants?.length ? (
                    <Select
                      aria-label="Variant"
                      value={line.variantId ?? ''}
                      onChange={(e) =>
                        setLines((cur) => cur.map((l) => (l.key === line.key ? { ...l, variantId: e.target.value } : l)))
                      }
                      className="h-8 text-xs"
                    >
                      {prod.variants.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.size} · {v.color} ({v.sku}) — {v.stock[fromShopId] ?? 0} avail.
                        </option>
                      ))}
                    </Select>
                  ) : null}
                  <p className="text-[11px] text-ink-500">
                    Available at source: <strong className="tabular text-ink-700">{prod ? qty(avail, prod.unit) : avail}</strong>
                  </p>
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </Drawer>
  )
}
