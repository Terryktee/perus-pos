'use client'

import Link from 'next/link'
import { useMemo, useRef, useState, type KeyboardEvent } from 'react'
import {
  AlertTriangle,
  BarChart3,
  Clock,
  Download,
  Package,
  RefreshCw,
  TrendingDown,
  TrendingUp,
} from 'lucide-react'
import {
  byLocation,
  byShop,
  byCategory,
  byColor,
  byEmployee,
  byOrderType,
  byPayment,
  byProduct,
  bySize,
  byTable,
  byVariant,
  cloudDataset,
  delta,
  filterTx,
  inventoryValue,
  lowStockItems,
  refundsOf,
  salesSeries,
  stockLevel,
  stockOf,
  summarize,
  type Breakdown,
} from '@/lib/analytics'
import { getShopLocation } from '@/lib/hierarchy'
import {
  date,
  dateTime,
  inRange,
  money,
  number,
  PAYMENT_LABELS,
  percent,
  previousRange,
  qty,
  rangeFromPreset,
  rangeLabel,
} from '@/lib/format'
import { COLOR_SWATCHES } from '@/lib/mock/boutique'
import { expectedCash, useApp, useBiz, useConnectivity, useIndustry } from '@/lib/store'
import type { DatePreset, PaymentMethod, PurchaseOrder, TillSession, Transaction } from '@/lib/types'
import { cn, downloadCsv, round2 } from '@/lib/utils'
import { AreaLineChart, DonutChart, HorizontalBarList } from '@/components/charts/charts'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardHeader, StatCard } from '@/components/ui/card'
import { EmptyState, PageHeader, toast } from '@/components/ui/feedback'
import { DataTable, type Column } from '@/components/ui/table'

const DATE_PRESETS: [Exclude<DatePreset, 'custom'>, string][] = [
  ['today', 'Today'],
  ['yesterday', 'Yesterday'],
  ['7d', '7d'],
  ['30d', '30d'],
]

type ReportKey =
  | 'summary'
  | 'shop'
  | 'employee'
  | 'product'
  | 'category'
  | 'payment'
  | 'refunds'
  | 'inventory'
  | 'purchases'
  | 'cashup'
  // Industry-specific
  | 'barcode'
  | 'movers'
  | 'order_type'
  | 'table'
  | 'size'
  | 'colour'
  | 'variant'

interface ReportDef {
  key: ReportKey
  label: string
  industrySpecific?: boolean
}

export default function CloudReportsPage() {
  const biz = useBiz()
  const ind = useIndustry()
  const conn = useConnectivity()
  const range = useApp((s) => s.cloud.range)
  const setRange = useApp((s) => s.setCloudRange)
  const locationId = useApp((s) => s.cloud.locationId)
  const setLocationId = useApp((s) => s.setCloudLocation)
  const shopId = useApp((s) => s.cloud.shopId)
  const setShopId = useApp((s) => s.setCloudShop)
  const syncNow = useApp((s) => s.syncNow)

  const [selectedTab, setSelectedTab] = useState<ReportKey>('summary')
  const [inventoryFilter, setInventoryFilter] = useState<'all' | 'low_out' | 'out'>('all')
  const [poScope, setPoScope] = useState<'all' | 'range'>('all')
  const [cashupScope, setCashupScope] = useState<'all' | 'range'>('all')
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({})

  const reports = useMemo<ReportDef[]>(() => {
    const common: ReportDef[] = [
      { key: 'summary', label: 'Sales summary' },
      { key: 'shop', label: 'By location & shop' },
      { key: 'employee', label: 'By employee' },
      { key: 'product', label: `By ${ind.terms.product.toLowerCase()}` },
      { key: 'category', label: `By ${ind.terms.category.toLowerCase()}` },
      { key: 'payment', label: 'Payments' },
      { key: 'refunds', label: 'Refunds' },
      { key: 'inventory', label: 'Inventory valuation' },
      { key: 'purchases', label: 'Purchase orders' },
      { key: 'cashup', label: 'Cash-up & variance' },
    ]
    if (biz.business.industry === 'retail') {
      return [
        ...common,
        { key: 'barcode', label: 'Barcode / SKU', industrySpecific: true },
        { key: 'movers', label: 'Fast vs slow movers', industrySpecific: true },
      ]
    }
    if (biz.business.industry === 'restaurant') {
      return [
        ...common,
        { key: 'order_type', label: 'Order types', industrySpecific: true },
        { key: 'table', label: 'Table performance', industrySpecific: true },
      ]
    }
    return [
      ...common,
      { key: 'size', label: 'By size', industrySpecific: true },
      { key: 'colour', label: 'By colour', industrySpecific: true },
      { key: 'variant', label: 'By variant', industrySpecific: true },
    ]
  }, [biz.business.industry, ind.terms.product, ind.terms.category])

  const activeReport: ReportKey = reports.some((r) => r.key === selectedTab) ? selectedTab : 'summary'

  const selectReport = (key: ReportKey) => {
    setSelectedTab(key)
    tabRefs.current[key]?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' })
  }

  const handleTabKeyDown = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIdx: number | null = null
    if (e.key === 'ArrowRight') nextIdx = (index + 1) % reports.length
    else if (e.key === 'ArrowLeft') nextIdx = (index - 1 + reports.length) % reports.length
    else if (e.key === 'Home') nextIdx = 0
    else if (e.key === 'End') nextIdx = reports.length - 1
    if (nextIdx !== null) {
      e.preventDefault()
      const target = reports[nextIdx]!
      selectReport(target.key)
      tabRefs.current[target.key]?.focus()
    }
  }

  /* ---------------- Core datasets ---------------- */

  const scopeShopIds = useMemo(() => {
    if (shopId !== 'all') return new Set([shopId])
    if (locationId !== 'all') return new Set(biz.shops.filter((s) => s.locationId === locationId).map((s) => s.id))
    return new Set(biz.shops.map((s) => s.id))
  }, [biz.shops, locationId, shopId])
  const scopeArg = locationId === 'all' && shopId === 'all' ? 'all' : shopId !== 'all' ? shopId : scopeShopIds

  const dataset = useMemo(() => cloudDataset(biz), [biz])
  const syncedInRange = useMemo(
    () => filterTx(dataset.synced, range, scopeArg),
    [dataset.synced, range, scopeArg],
  )
  const prevRange = useMemo(() => previousRange(range), [range])
  const prevInRange = useMemo(
    () => filterTx(dataset.synced, prevRange, scopeArg),
    [dataset.synced, prevRange, scopeArg],
  )

  const shopNameById = useMemo(() => new Map(biz.shops.map((b) => [b.id, b.name])), [biz.shops])
  const employeeById = useMemo(() => new Map(biz.employees.map((e) => [e.id, e])), [biz.employees])
  const categoryNameById = useMemo(() => new Map(biz.categories.map((c) => [c.id, c.name])), [biz.categories])
  const productById = useMemo(() => new Map(biz.products.map((p) => [p.id, p])), [biz.products])
  const supplierNameById = useMemo(() => new Map(biz.suppliers.map((s) => [s.id, s.name])), [biz.suppliers])
  const tableById = useMemo(() => new Map(biz.tables.map((t) => [t.id, t])), [biz.tables])

  const variantLookup = useMemo(() => {
    const map = new Map<
      string,
      { productName: string; sku: string; barcode: string; size: string; color: string; stock: number }
    >()
    for (const p of biz.products) {
      if (!p.variants) continue
      for (const v of p.variants) {
        const stock =
          locationId === 'all' && shopId === 'all'
            ? Object.values(v.stock).reduce((a, b) => a + b, 0)
            : [...scopeShopIds].reduce((a, sid) => a + (v.stock[sid] ?? 0), 0)
        map.set(v.id, {
          productName: p.name,
          sku: v.sku,
          barcode: v.barcode,
          size: v.size,
          color: v.color,
          stock,
        })
      }
    }
    return map
  }, [biz.products, locationId, shopId, scopeShopIds])

  /* ---------------- Report computations ---------------- */

  // 1. Summary
  const curSummary = useMemo(() => summarize(syncedInRange, biz), [syncedInRange, biz])
  const prevSummary = useMemo(() => summarize(prevInRange, biz), [prevInRange, biz])
  const series = useMemo(() => salesSeries(syncedInRange, range), [syncedInRange, range])
  const expensesInRange = useMemo(
    () =>
      biz.expenses
        .filter((e) => scopeShopIds.has(e.shopId) && inRange(e.date, range))
        .reduce((s, e) => s + e.amount, 0),
    [biz.expenses, scopeShopIds, range],
  )
  const seriesTotal = useMemo(() => series.reduce((s, p) => s + p.value, 0) || 1, [series])

  // 2. Location & Shop
  const locationBreakdown = useMemo(() => {
    const raw = byLocation(syncedInRange, biz)
    return locationId === 'all' ? raw : raw.filter((r) => r.key === locationId)
  }, [syncedInRange, biz, locationId])

  const locationRows = useMemo(() => {
    return locationBreakdown.map((b) => {
      const loc = biz.locations.find((l) => l.id === b.key)
      const locShopIds = new Set(biz.shops.filter((s) => s.locationId === b.key).map((s) => s.id))
      const txs = syncedInRange.filter((t) => locShopIds.has(t.shopId))
      const s = summarize(txs, biz)
      const activeDevs = biz.devices.filter((d) => locShopIds.has(d.shopId) && d.status === 'active').length
      return {
        id: b.key,
        name: b.label,
        city: loc?.city ?? '—',
        shopCount: locShopIds.size,
        activeDevs,
        transactions: s.transactions,
        grossSales: s.grossSales,
        refunds: s.refunds,
        netSales: s.netSales,
        averageValue: s.averageValue,
        share: b.share,
      }
    })
  }, [locationBreakdown, syncedInRange, biz])

  const shopBreakdown = useMemo(() => {
    const raw = byShop(syncedInRange, biz)
    return raw.filter((r) => scopeShopIds.has(r.key))
  }, [syncedInRange, biz, scopeShopIds])

  const shopRows = useMemo(() => {
    return shopBreakdown.map((b) => {
      const txs = syncedInRange.filter((t) => t.shopId === b.key)
      const s = summarize(txs, biz)
      const shop = biz.shops.find((x) => x.id === b.key)
      const loc = getShopLocation(biz, b.key)
      const activeDevs = biz.devices.filter((d) => d.shopId === b.key && d.status === 'active').length
      return {
        id: b.key,
        name: b.label,
        locationName: loc?.name ?? '—',
        city: shop?.city ?? '—',
        transactions: s.transactions,
        grossSales: s.grossSales,
        refunds: s.refunds,
        netSales: s.netSales,
        averageValue: s.averageValue,
        share: b.share,
        activeDevs,
      }
    })
  }, [shopBreakdown, syncedInRange, biz])

  // 3. Employee
  const employeeBreakdown = useMemo(() => byEmployee(syncedInRange, biz), [syncedInRange, biz])
  const employeeRows = useMemo(() => {
    return employeeBreakdown.map((r) => {
      const emp = employeeById.get(r.key)
      const txs = syncedInRange.filter((t) => t.cashierId === r.key)
      const s = summarize(txs, biz)
      return {
        id: r.key,
        name: r.label,
        role: emp?.role ?? 'staff',
        transactions: s.transactions,
        discounts: s.discounts,
        refunds: s.refunds,
        netSales: s.netSales,
        averageValue: s.averageValue,
        share: r.share,
      }
    })
  }, [employeeBreakdown, employeeById, syncedInRange, biz])

  // 4. Product
  const productBreakdown = useMemo(() => byProduct(syncedInRange), [syncedInRange])
  const productRows = useMemo(() => {
    return productBreakdown.map((r) => {
      const p = productById.get(r.key)
      const qtySold = round2(r.qty ?? r.count)
      const unitCost = p?.cost ?? 0
      const estCost = round2(unitCost * qtySold)
      const estProfit = round2(r.value - estCost)
      const margin = r.value > 0 ? estProfit / r.value : 0
      return {
        id: r.key,
        name: r.label,
        sku: p?.sku ?? '—',
        barcode: p?.barcode,
        soldByWeight: p?.soldByWeight ?? false,
        category: p ? categoryNameById.get(p.categoryId) ?? 'Other' : 'Other',
        unit: p?.unit ?? 'each',
        lineCount: r.count,
        qtySold,
        revenue: r.value,
        estCost,
        estProfit,
        margin,
        share: r.share,
      }
    })
  }, [productBreakdown, productById, categoryNameById])

  // 5. Category
  const categoryBreakdown = useMemo(() => byCategory(syncedInRange, biz), [syncedInRange, biz])

  // 6. Payment
  const paymentBreakdown = useMemo(() => byPayment(syncedInRange), [syncedInRange])
  const paymentRows = useMemo(() => {
    const refundByMethod = new Map<string, number>()
    for (const rf of refundsOf(syncedInRange)) {
      for (const p of rf.payments) {
        refundByMethod.set(p.method, round2((refundByMethod.get(p.method) ?? 0) + p.amount))
      }
    }
    return paymentBreakdown.map((r) => {
      const refunded = refundByMethod.get(r.key) ?? 0
      return {
        key: r.key,
        label: r.label,
        count: r.count,
        gross: r.value,
        refunded,
        net: round2(r.value - refunded),
        share: r.share,
      }
    })
  }, [paymentBreakdown, syncedInRange])

  // 7. Refunds
  const refundTxs = useMemo(() => refundsOf(syncedInRange), [syncedInRange])
  const refundsByReason = useMemo<Breakdown[]>(() => {
    const map = new Map<string, { key: string; label: string; value: number; count: number }>()
    for (const rf of refundTxs) {
      const reason = rf.reason?.trim() || 'Unspecified'
      const cur = map.get(reason) ?? { key: reason, label: reason, value: 0, count: 0 }
      cur.value = round2(cur.value + rf.total)
      cur.count += 1
      map.set(reason, cur)
    }
    const rows = [...map.values()]
    const total = rows.reduce((s, r) => s + r.value, 0) || 1
    return rows.map((r) => ({ ...r, share: r.value / total })).sort((a, b) => b.value - a.value)
  }, [refundTxs])

  const refundsByMethod = useMemo<Breakdown[]>(() => {
    const map = new Map<string, { key: string; label: string; value: number; count: number }>()
    for (const rf of refundTxs) {
      for (const p of rf.payments) {
        const cur = map.get(p.method) ?? {
          key: p.method,
          label: PAYMENT_LABELS[p.method as PaymentMethod],
          value: 0,
          count: 0,
        }
        cur.value = round2(cur.value + p.amount)
        cur.count += 1
        map.set(p.method, cur)
      }
    }
    const rows = [...map.values()]
    const total = rows.reduce((s, r) => s + r.value, 0) || 1
    return rows.map((r) => ({ ...r, share: r.value / total })).sort((a, b) => b.value - a.value)
  }, [refundTxs])

  // 8. Inventory
  const invVal = useMemo(() => inventoryValue(biz, scopeArg), [biz, scopeArg])
  const lowItems = useMemo(() => lowStockItems(biz, scopeArg), [biz, scopeArg])
  const inventoryRows = useMemo(() => {
    const scopeCount = Math.max(1, scopeShopIds.size)
    return biz.products
      .filter((p) => p.trackStock && p.active)
      .map((p) => {
        const onHand = stockOf(p, scopeArg)
        const level = stockLevel(p, scopeArg, scopeCount)
        const reorder = p.reorderLevel * scopeCount
        const safeQty = Math.max(0, onHand)
        return {
          id: p.id,
          name: p.name,
          sku: p.sku,
          category: categoryNameById.get(p.categoryId) ?? 'Other',
          unit: p.unit,
          onHand,
          reorder,
          level,
          unitCost: p.cost,
          unitPrice: p.price,
          costValue: round2(safeQty * p.cost),
          retailValue: round2(safeQty * p.price),
        }
      })
      .filter((r) => {
        if (inventoryFilter === 'out') return r.level === 'out'
        if (inventoryFilter === 'low_out') return r.level === 'out' || r.level === 'low'
        return true
      })
      .sort((a, b) => b.costValue - a.costValue)
  }, [biz, scopeArg, scopeShopIds, categoryNameById, inventoryFilter])

  const inventoryByCategory = useMemo<Breakdown[]>(() => {
    const map = new Map<string, { key: string; label: string; value: number; count: number }>()
    for (const r of inventoryRows) {
      const cur = map.get(r.category) ?? { key: r.category, label: r.category, value: 0, count: 0 }
      cur.value = round2(cur.value + r.costValue)
      cur.count += 1
      map.set(r.category, cur)
    }
    const rows = [...map.values()]
    const total = rows.reduce((s, r) => s + r.value, 0) || 1
    return rows.map((r) => ({ ...r, share: r.value / total })).sort((a, b) => b.value - a.value)
  }, [inventoryRows])

  // 9. Purchase Orders
  const shopPOs = useMemo(
    () => biz.purchaseOrders.filter((po) => scopeShopIds.has(po.shopId)),
    [biz.purchaseOrders, scopeShopIds],
  )
  const rangePOs = useMemo(
    () => shopPOs.filter((po) => inRange(po.createdAt, range)),
    [shopPOs, range],
  )
  const visiblePOs = poScope === 'range' ? rangePOs : shopPOs

  const poRows = useMemo(() => {
    return visiblePOs.map((po) => {
      const orderedQty = po.lines.reduce((s, l) => s + l.qtyOrdered, 0)
      const receivedQty = po.lines.reduce((s, l) => s + l.qtyReceived, 0)
      const orderedVal = round2(po.lines.reduce((s, l) => s + l.qtyOrdered * l.unitCost, 0))
      const receivedVal = round2(po.lines.reduce((s, l) => s + l.qtyReceived * l.unitCost, 0))
      return {
        po,
        supplier: supplierNameById.get(po.supplierId) ?? 'Supplier',
        shop: shopNameById.get(po.shopId) ?? '—',
        orderedQty,
        receivedQty,
        orderedVal,
        receivedVal,
      }
    })
  }, [visiblePOs, supplierNameById, shopNameById])

  const poBySupplier = useMemo<Breakdown[]>(() => {
    const map = new Map<string, { key: string; label: string; value: number; count: number }>()
    for (const r of poRows) {
      const cur = map.get(r.po.supplierId) ?? {
        key: r.po.supplierId,
        label: r.supplier,
        value: 0,
        count: 0,
      }
      cur.value = round2(cur.value + r.orderedVal)
      cur.count += 1
      map.set(r.po.supplierId, cur)
    }
    const rows = [...map.values()]
    const total = rows.reduce((s, r) => s + r.value, 0) || 1
    return rows.map((r) => ({ ...r, share: r.value / total })).sort((a, b) => b.value - a.value)
  }, [poRows])

  // 10. Cash-Up & Till Variance
  const shopTills = useMemo(
    () => biz.tillSessions.filter((t) => scopeShopIds.has(t.shopId)),
    [biz.tillSessions, scopeShopIds],
  )
  const rangeTills = useMemo(
    () => shopTills.filter((t) => inRange(t.openedAt, range)),
    [shopTills, range],
  )
  const visibleTills = cashupScope === 'range' ? rangeTills : shopTills

  const tillRows = useMemo(() => {
    return visibleTills.map((t) => {
      const expected = expectedCash(t)
      const variance = t.countedCash !== undefined ? round2(t.countedCash - expected) : null
      return {
        session: t,
        shop: shopNameById.get(t.shopId) ?? '—',
        cashier: employeeById.get(t.cashierId)?.name ?? 'Staff',
        expected,
        variance,
      }
    })
  }, [visibleTills, shopNameById, employeeById])

  // Industry: Retail — Barcode / SKU & Movers
  const moversRows = useMemo(() => {
    const soldMap = new Map(productBreakdown.map((r) => [r.key, r]))
    const sellable = biz.products.filter((p) => !p.isIngredient && p.active)
    const raw = sellable.map((p) => {
      const hit = soldMap.get(p.id)
      const unitsSold = round2(hit?.qty ?? 0)
      const revenue = hit?.value ?? 0
      const stock = stockOf(p, scopeArg)
      const stockCost = round2(Math.max(0, stock) * p.cost)
      return {
        id: p.id,
        name: p.name,
        sku: p.sku,
        category: categoryNameById.get(p.categoryId) ?? 'Other',
        unit: p.unit,
        unitsSold,
        revenue,
        stock,
        stockCost,
      }
    })
    const positiveUnits = raw
      .map((r) => r.unitsSold)
      .filter((u) => u > 0)
      .sort((a, b) => a - b)
    const fastCutoff = positiveUnits.length
      ? positiveUnits[Math.floor(positiveUnits.length * 0.72)]!
      : 1
    const slowCutoff = positiveUnits.length
      ? positiveUnits[Math.floor(positiveUnits.length * 0.28)]!
      : 0

    return raw
      .map((r) => {
        const tier: 'fast' | 'steady' | 'slow' | 'zero' =
          r.unitsSold <= 0
            ? 'zero'
            : r.unitsSold >= fastCutoff
              ? 'fast'
              : r.unitsSold <= slowCutoff
                ? 'slow'
                : 'steady'
        return { ...r, tier }
      })
      .sort((a, b) => b.unitsSold - a.unitsSold)
  }, [biz.products, productBreakdown, scopeArg, categoryNameById])

  const fastMoversChart = useMemo<Breakdown[]>(() => {
    const top = moversRows.filter((r) => r.unitsSold > 0).slice(0, 8)
    const total = top.reduce((s, r) => s + r.unitsSold, 0) || 1
    return top.map((r) => ({
      key: r.id,
      label: r.name,
      value: r.unitsSold,
      count: Math.round(r.unitsSold),
      qty: r.unitsSold,
      share: r.unitsSold / total,
    }))
  }, [moversRows])

  // Industry: Restaurant — Order types & Tables
  const orderTypeBreakdown = useMemo(() => byOrderType(syncedInRange), [syncedInRange])
  const tableBreakdown = useMemo(() => byTable(syncedInRange, biz), [syncedInRange, biz])
  const tableRows = useMemo(() => {
    return tableBreakdown.map((r) => {
      const tbl = tableById.get(r.key)
      const seats = tbl?.seats ?? 2
      return {
        id: r.key,
        label: tbl?.label ?? r.label,
        area: tbl?.area ?? 'Main Floor',
        seats,
        orders: r.count,
        revenue: r.value,
        avgCheck: r.count ? round2(r.value / r.count) : 0,
        revPerSeat: seats ? round2(r.value / seats) : 0,
        share: r.share,
      }
    })
  }, [tableBreakdown, tableById])

  const tableAreaBreakdown = useMemo<Breakdown[]>(() => {
    const map = new Map<string, { key: string; label: string; value: number; count: number }>()
    for (const r of tableRows) {
      const cur = map.get(r.area) ?? { key: r.area, label: r.area, value: 0, count: 0 }
      cur.value = round2(cur.value + r.revenue)
      cur.count += r.orders
      map.set(r.area, cur)
    }
    const rows = [...map.values()]
    const total = rows.reduce((s, r) => s + r.value, 0) || 1
    return rows.map((r) => ({ ...r, share: r.value / total })).sort((a, b) => b.value - a.value)
  }, [tableRows])

  // Industry: Boutique — Size, Colour, Variant
  const sizeBreakdown = useMemo(() => bySize(syncedInRange), [syncedInRange])
  const colorBreakdown = useMemo(() => byColor(syncedInRange), [syncedInRange])
  const variantBreakdown = useMemo(() => byVariant(syncedInRange), [syncedInRange])
  const variantRows = useMemo(() => {
    return variantBreakdown.map((r) => {
      const meta = variantLookup.get(r.key)
      return {
        id: r.key,
        label: r.label,
        sku: meta?.sku ?? '—',
        barcode: meta?.barcode ?? '—',
        size: meta?.size ?? '—',
        color: meta?.color ?? '—',
        stock: meta?.stock ?? 0,
        units: round2(r.qty ?? r.count),
        revenue: r.value,
        share: r.share,
      }
    })
  }, [variantBreakdown, variantLookup])

  /* ---------------- CSV Export for Active Report ---------------- */

  const handleExportCsv = () => {
    const slug = biz.business.code.toLowerCase()
    const suffix = `${slug}-${activeReport}-${range.from}-to-${range.to}.csv`
    let rows: (string | number)[][] = []

    switch (activeReport) {
      case 'summary':
        rows = [
          ['Period', 'Transactions', 'Sales (USD)', 'Avg Sale (USD)', 'Share (%)'],
          ...series.map((p) => [
            p.label,
            p.count,
            p.value.toFixed(2),
            (p.count ? p.value / p.count : 0).toFixed(2),
            ((p.value / seriesTotal) * 100).toFixed(1),
          ]),
        ]
        break
      case 'shop':
        rows = [
          ['Shop', 'City', 'Transactions', 'Gross Sales (USD)', 'Refunds (USD)', 'Net Sales (USD)', 'Avg Sale (USD)', 'Share (%)'],
          ...shopRows.map((r) => [
            r.name,
            r.city,
            r.transactions,
            r.grossSales.toFixed(2),
            r.refunds.toFixed(2),
            r.netSales.toFixed(2),
            r.averageValue.toFixed(2),
            (r.share * 100).toFixed(1),
          ]),
        ]
        break
      case 'employee':
        rows = [
          ['Employee', 'Role', 'Transactions', 'Discounts (USD)', 'Refunds (USD)', 'Net Sales (USD)', 'Avg Sale (USD)', 'Share (%)'],
          ...employeeRows.map((r) => [
            r.name,
            r.role,
            r.transactions,
            r.discounts.toFixed(2),
            r.refunds.toFixed(2),
            r.netSales.toFixed(2),
            r.averageValue.toFixed(2),
            (r.share * 100).toFixed(1),
          ]),
        ]
        break
      case 'product':
        rows = [
          [ind.terms.product, 'SKU', ind.terms.category, 'Qty Sold', 'Revenue (USD)', 'Est. Cost (USD)', 'Est. Profit (USD)', 'Margin (%)', 'Share (%)'],
          ...productRows.map((r) => [
            r.name,
            r.sku,
            r.category,
            r.qtySold,
            r.revenue.toFixed(2),
            r.estCost.toFixed(2),
            r.estProfit.toFixed(2),
            (r.margin * 100).toFixed(1),
            (r.share * 100).toFixed(1),
          ]),
        ]
        break
      case 'category':
        rows = [
          [ind.terms.category, 'Line Items', 'Qty Sold', 'Sales (USD)', 'Share (%)'],
          ...categoryBreakdown.map((r) => [
            r.label,
            r.count,
            round2(r.qty ?? r.count),
            r.value.toFixed(2),
            (r.share * 100).toFixed(1),
          ]),
        ]
        break
      case 'payment':
        rows = [
          ['Payment Method', 'Transactions', 'Gross Collected (USD)', 'Refunded (USD)', 'Net Collected (USD)', 'Share (%)'],
          ...paymentRows.map((r) => [
            r.label,
            r.count,
            r.gross.toFixed(2),
            r.refunded.toFixed(2),
            r.net.toFixed(2),
            (r.share * 100).toFixed(1),
          ]),
        ]
        break
      case 'refunds':
        rows = [
          ['Refund #', 'Date', 'Shop', 'Cashier', 'Reason', 'Payment Method', 'Items', 'Amount (USD)'],
          ...refundTxs.map((t) => [
            t.number,
            dateTime(t.createdAt),
            shopNameById.get(t.shopId) ?? t.shopId,
            employeeById.get(t.cashierId)?.name ?? 'Staff',
            t.reason ?? 'Unspecified',
            t.payments.map((p) => PAYMENT_LABELS[p.method]).join(' + '),
            t.lines.length,
            t.total.toFixed(2),
          ]),
        ]
        break
      case 'inventory':
        rows = [
          ['Item', 'SKU', ind.terms.category, 'On Hand', 'Unit', 'Reorder Level', 'Status', 'Unit Cost (USD)', 'Cost Value (USD)', 'Retail Value (USD)'],
          ...inventoryRows.map((r) => [
            r.name,
            r.sku,
            r.category,
            r.onHand,
            r.unit,
            r.reorder,
            r.level,
            r.unitCost.toFixed(2),
            r.costValue.toFixed(2),
            r.retailValue.toFixed(2),
          ]),
        ]
        break
      case 'purchases':
        rows = [
          ['PO #', 'Supplier', 'Shop', 'Status', 'Created', 'Qty Ordered', 'Qty Received', 'Ordered Value (USD)', 'Received Value (USD)'],
          ...poRows.map((r) => [
            r.po.number,
            r.supplier,
            r.shop,
            r.po.status,
            date(r.po.createdAt),
            r.orderedQty,
            r.receivedQty,
            r.orderedVal.toFixed(2),
            r.receivedVal.toFixed(2),
          ]),
        ]
        break
      case 'cashup':
        rows = [
          ['Till', 'Shop', 'Cashier', 'Opened', 'Closed', 'Opening Float (USD)', 'Expected Cash (USD)', 'Counted Cash (USD)', 'Variance (USD)', 'Status'],
          ...tillRows.map((r) => [
            r.session.tillName,
            r.shop,
            r.cashier,
            dateTime(r.session.openedAt),
            r.session.closedAt ? dateTime(r.session.closedAt) : 'Open',
            r.session.openingFloat.toFixed(2),
            r.expected.toFixed(2),
            r.session.countedCash !== undefined ? r.session.countedCash.toFixed(2) : '',
            r.variance !== null ? r.variance.toFixed(2) : '',
            r.session.status,
          ]),
        ]
        break
      case 'barcode':
        rows = [
          ['Barcode (EAN-13)', 'SKU', 'Product', 'Mode', 'Line Scans', 'Qty Sold', 'Revenue (USD)', 'Share (%)'],
          ...productRows.map((r) => [
            r.barcode ?? 'Weighted / PLU',
            r.sku,
            r.name,
            r.soldByWeight ? 'Weighted' : 'Barcode',
            r.lineCount,
            r.qtySold,
            r.revenue.toFixed(2),
            (r.share * 100).toFixed(1),
          ]),
        ]
        break
      case 'movers':
        rows = [
          ['Product', 'SKU', 'Department', 'Velocity', 'Units Sold', 'Revenue (USD)', 'Stock On Hand', 'Stock Cost Value (USD)'],
          ...moversRows.map((r) => [
            r.name,
            r.sku,
            r.category,
            r.tier,
            r.unitsSold,
            r.revenue.toFixed(2),
            r.stock,
            r.stockCost.toFixed(2),
          ]),
        ]
        break
      case 'order_type':
        rows = [
          ['Order Type', 'Orders', 'Sales (USD)', 'Avg Order (USD)', 'Share (%)'],
          ...orderTypeBreakdown.map((r) => [
            r.label,
            r.count,
            r.value.toFixed(2),
            (r.count ? r.value / r.count : 0).toFixed(2),
            (r.share * 100).toFixed(1),
          ]),
        ]
        break
      case 'table':
        rows = [
          ['Table', 'Area', 'Seats', 'Orders', 'Revenue (USD)', 'Avg Check (USD)', 'Rev / Seat (USD)', 'Share (%)'],
          ...tableRows.map((r) => [
            r.label,
            r.area,
            r.seats,
            r.orders,
            r.revenue.toFixed(2),
            r.avgCheck.toFixed(2),
            r.revPerSeat.toFixed(2),
            (r.share * 100).toFixed(1),
          ]),
        ]
        break
      case 'size':
        rows = [
          ['Size', 'Line Items', 'Units Sold', 'Sales (USD)', 'Avg Unit Price (USD)', 'Share (%)'],
          ...sizeBreakdown.map((r) => {
            const units = round2(r.qty ?? r.count)
            return [
              r.label,
              r.count,
              units,
              r.value.toFixed(2),
              (units ? r.value / units : 0).toFixed(2),
              (r.share * 100).toFixed(1),
            ]
          }),
        ]
        break
      case 'colour':
        rows = [
          ['Colour', 'Line Items', 'Units Sold', 'Sales (USD)', 'Share (%)'],
          ...colorBreakdown.map((r) => [
            r.label,
            r.count,
            round2(r.qty ?? r.count),
            r.value.toFixed(2),
            (r.share * 100).toFixed(1),
          ]),
        ]
        break
      case 'variant':
        rows = [
          ['Style & Variant', 'Variant SKU', 'Barcode', 'Size', 'Colour', 'Stock On Hand', 'Units Sold', 'Sales (USD)', 'Share (%)'],
          ...variantRows.map((r) => [
            r.label,
            r.sku,
            r.barcode,
            r.size,
            r.color,
            r.stock,
            r.units,
            r.revenue.toFixed(2),
            (r.share * 100).toFixed(1),
          ]),
        ]
        break
    }

    downloadCsv(`perus-report-${suffix}`, rows)
    const label = reports.find((r) => r.key === activeReport)?.label ?? activeReport
    toast('Report exported', `Downloaded "${label}" as CSV.`, 'info')
  }

  const activeShopName =
    shopId !== 'all'
      ? shopNameById.get(shopId) ?? 'Shop'
      : locationId !== 'all'
        ? `${biz.locations.find((l) => l.id === locationId)?.name ?? 'Location'} (${scopeShopIds.size} shops)`
        : `All locations & shops (${biz.locations.length} loc · ${biz.shops.length} shops)`

  /* ---------------- Reusable columns ---------------- */

  const refundColumns: Column<Transaction>[] = [
    { key: 'num', header: 'Refund #', sortBy: (t) => t.number, render: (t) => <span className="font-mono text-xs font-semibold text-ink-900">{t.number}</span> },
    { key: 'at', header: 'Date & time', sortBy: (t) => t.createdAt, render: (t) => <span className="text-xs text-ink-600 tabular">{dateTime(t.createdAt)}</span> },
    { key: 'br', header: 'Shop', sortBy: (t) => shopNameById.get(t.shopId) ?? '', render: (t) => <span className="text-xs text-ink-700">{shopNameById.get(t.shopId) ?? '—'}</span> },
    { key: 'cashier', header: 'Processed by', sortBy: (t) => employeeById.get(t.cashierId)?.name ?? '', render: (t) => <span className="text-xs text-ink-700">{employeeById.get(t.cashierId)?.name ?? 'Staff'}</span> },
    { key: 'reason', header: 'Reason', sortBy: (t) => t.reason ?? '', render: (t) => <span className="text-xs text-ink-700">{t.reason ?? 'Unspecified'}</span> },
    { key: 'method', header: 'Method', render: (t) => <span className="text-xs text-ink-700">{t.payments.map((p) => PAYMENT_LABELS[p.method]).join(' + ')}</span> },
    { key: 'amt', header: 'Amount', align: 'right', sortBy: (t) => t.total, render: (t) => <span className="text-xs font-semibold text-danger-600 tabular">-{money(t.total)}</span> },
  ]

  const poStatusTone = (s: PurchaseOrder['status']) =>
    s === 'received' ? 'success' : s === 'partially_received' ? 'warning' : s === 'sent' ? 'info' : s === 'cancelled' ? 'danger' : 'neutral'

  const tillStatusTone = (s: TillSession['status']) => (s === 'open' ? 'info' : 'neutral')

  return (
    <div className="space-y-5">
      <PageHeader
        title="Reports & analytics"
        description={`${rangeLabel(range)} · ${activeShopName} · Synced transactions only`}
        badge={
          <div className="flex items-center gap-1.5">
            <Badge tone="neutral">Demo data</Badge>
            <Badge tone="brand">{ind.shortLabel}</Badge>
          </div>
        }
        actions={
          <Button variant="outline" size="sm" onClick={handleExportCsv}>
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            Export active report (CSV)
          </Button>
        }
      />

      {/* Mobile date preset strip */}
      <div className="flex items-center gap-1 rounded-md border border-line bg-surface p-0.5 shadow-xs md:hidden">
        {DATE_PRESETS.map(([preset, label]) => (
          <button
            key={preset}
            type="button"
            onClick={() => setRange(rangeFromPreset(preset))}
            className={cn(
              'flex-1 rounded px-2 py-1.5 text-xs font-medium transition-colors',
              range.preset === preset
                ? 'bg-ink-900 text-white'
                : 'text-ink-600 hover:bg-ink-50 hover:text-ink-900',
            )}
          >
            {label}
          </button>
        ))}
        <button
          type="button"
          onClick={() => setRange({ preset: 'custom', from: range.from, to: range.to })}
          className={cn(
            'rounded px-2 py-1.5 text-xs font-medium transition-colors',
            range.preset === 'custom'
              ? 'bg-ink-900 text-white'
              : 'text-ink-600 hover:bg-ink-50 hover:text-ink-900',
          )}
        >
          Custom
        </button>
      </div>

      {/* Subtle pending-sync callout */}
      {dataset.pending.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-surface px-4 py-2.5 text-xs text-ink-700 shadow-xs">
          <div className="flex items-center gap-2.5">
            <Clock className="h-4 w-4 shrink-0 text-warning-500" aria-hidden="true" />
            <p>
              Online reports count <strong className="font-semibold text-ink-900">synced transactions only</strong>.{' '}
              {dataset.pending.length} local POS transaction{dataset.pending.length === 1 ? '' : 's'} remain pending upload and are excluded until synchronised.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {conn.online && (
              <Button
                size="xs"
                variant="outline"
                disabled={conn.syncStatus === 'syncing'}
                onClick={syncNow}
              >
                <RefreshCw
                  className={cn('h-3 w-3', conn.syncStatus === 'syncing' && 'animate-spin')}
                  aria-hidden="true"
                />
                {conn.syncStatus === 'syncing' ? 'Syncing…' : 'Sync now'}
              </Button>
            )}
            <Link href="/cloud/sync" className="font-medium text-brand-700 hover:underline">
              Sync status →
            </Link>
          </div>
        </div>
      )}

      {/* Single-row scrollable report selector tablist */}
      <div className="border-b border-line">
        <div
          role="tablist"
          aria-label="Analytics reports"
          className="flex items-center gap-1 overflow-x-auto no-scrollbar"
          style={{ scrollSnapType: 'x proximity' }}
        >
          {reports.map((rep, idx) => {
            const active = rep.key === activeReport
            return (
              <button
                key={rep.key}
                ref={(el) => {
                  tabRefs.current[rep.key] = el
                }}
                id={`report-tab-${rep.key}`}
                type="button"
                role="tab"
                aria-selected={active}
                tabIndex={active ? 0 : -1}
                onClick={() => selectReport(rep.key)}
                onKeyDown={(e) => handleTabKeyDown(e, idx)}
                style={{ scrollSnapAlign: 'start' }}
                className={cn(
                  'relative -mb-px flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2.5 text-[13px] font-medium transition-colors',
                  active
                    ? 'border-brand-500 text-ink-900'
                    : 'border-transparent text-ink-500 hover:border-ink-200 hover:text-ink-800',
                )}
              >
                <span>{rep.label}</span>
                {rep.industrySpecific && (
                  <span
                    className={cn(
                      'rounded px-1.5 py-0.5 text-[10px] font-semibold',
                      active ? 'bg-brand-50 text-brand-700' : 'bg-ink-100 text-ink-500',
                    )}
                  >
                    {ind.shortLabel}
                  </span>
                )}
              </button>
            )
          })}
        </div>
      </div>

      {/* Active Report Panel */}
      <div
        role="tabpanel"
        aria-labelledby={`report-tab-${activeReport}`}
        className="space-y-5"
      >
        {/* ================= 1. SALES SUMMARY ================= */}
        {activeReport === 'summary' && (
          <>
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <StatCard
                label="Net sales"
                value={money(curSummary.netSales)}
                delta={delta(curSummary.netSales, prevSummary.netSales)}
                sublabel={`Gross ${money(curSummary.grossSales)} · Refunds ${money(curSummary.refunds)}`}
              />
              <StatCard
                label="Gross profit"
                value={money(curSummary.grossProfit)}
                delta={delta(curSummary.grossProfit, prevSummary.grossProfit)}
                sublabel={`Margin ${curSummary.netSales > 0 ? percent(curSummary.grossProfit / curSummary.netSales, 1) : '0.0%'}`}
              />
              <StatCard
                label="Transactions"
                value={number(curSummary.transactions)}
                delta={delta(curSummary.transactions, prevSummary.transactions)}
                sublabel={`${number(curSummary.itemsSold)} items · Avg ${money(curSummary.averageValue)}`}
              />
              <StatCard
                label="Discounts & VAT"
                value={money(curSummary.discounts)}
                delta={delta(curSummary.discounts, prevSummary.discounts)}
                invertDelta
                sublabel={`VAT collected ${money(curSummary.tax)}`}
              />
            </div>

            <div className="grid gap-4 lg:grid-cols-3">
              <Card className="lg:col-span-2">
                <CardHeader
                  title="Sales over time"
                  description={`${range.from === range.to ? 'Hourly' : 'Daily'} synced sales · ${rangeLabel(range)}`}
                />
                <AreaLineChart data={series} height={240} />
              </Card>

              <Card>
                <CardHeader
                  title="Period statement"
                  description="Synced revenue, tax, and estimated margin"
                />
                <dl className="divide-y divide-line text-xs">
                  <div className="flex justify-between py-2">
                    <dt className="text-ink-600">Gross sales</dt>
                    <dd className="font-medium text-ink-900 tabular">{money(curSummary.grossSales)}</dd>
                  </div>
                  <div className="flex justify-between py-2">
                    <dt className="text-ink-600">Less refunds ({curSummary.refundCount})</dt>
                    <dd className="font-medium text-danger-600 tabular">-{money(curSummary.refunds)}</dd>
                  </div>
                  <div className="flex justify-between py-2 font-semibold">
                    <dt className="text-ink-900">Net sales</dt>
                    <dd className="text-ink-900 tabular">{money(curSummary.netSales)}</dd>
                  </div>
                  <div className="flex justify-between py-2">
                    <dt className="text-ink-600">Discounts granted</dt>
                    <dd className="text-ink-700 tabular">{money(curSummary.discounts)}</dd>
                  </div>
                  <div className="flex justify-between py-2">
                    <dt className="text-ink-600">
                      VAT ({Math.round(biz.business.taxRate * 100)}% {biz.business.pricesIncludeTax ? 'incl.' : 'excl.'})
                    </dt>
                    <dd className="text-ink-700 tabular">{money(curSummary.tax)}</dd>
                  </div>
                  <div className="flex justify-between py-2">
                    <dt className="text-ink-600">Est. cost of goods</dt>
                    <dd className="text-ink-700 tabular">
                      {money(round2(curSummary.netSales - curSummary.grossProfit))}
                    </dd>
                  </div>
                  <div className="flex justify-between py-2 font-semibold">
                    <dt className="text-brand-700">Est. gross profit</dt>
                    <dd className="text-brand-700 tabular">{money(curSummary.grossProfit)}</dd>
                  </div>
                  <div className="flex justify-between py-2">
                    <dt className="text-ink-600">Recorded expenses (in range)</dt>
                    <dd className="text-ink-700 tabular">{money(round2(expensesInRange))}</dd>
                  </div>
                </dl>
              </Card>
            </div>

            <DataTable
              rows={series}
              rowKey={(p) => p.key}
              pageSize={15}
              caption="Sales breakdown by time period"
              columns={[
                { key: 'label', header: range.from === range.to ? 'Hour' : 'Date', sortBy: (p) => p.key, render: (p) => <span className="font-medium text-ink-900 tabular">{p.label}</span> },
                { key: 'count', header: 'Transactions', align: 'right', sortBy: (p) => p.count, render: (p) => <span className="tabular">{number(p.count)}</span> },
                { key: 'value', header: 'Sales', align: 'right', sortBy: (p) => p.value, render: (p) => <span className="font-semibold text-ink-900 tabular">{money(p.value)}</span> },
                { key: 'avg', header: 'Avg sale', align: 'right', sortBy: (p) => (p.count ? p.value / p.count : 0), render: (p) => <span className="text-ink-600 tabular">{money(p.count ? p.value / p.count : 0)}</span> },
                { key: 'share', header: 'Share', align: 'right', sortBy: (p) => p.value / seriesTotal, render: (p) => <span className="text-ink-600 tabular">{percent(p.value / seriesTotal, 1)}</span> },
              ]}
            />
          </>
        )}

        {/* ================= 2. SALES BY LOCATION & SHOP ================= */}
        {activeReport === 'shop' && (
          <>
            {(locationId !== 'all' || shopId !== 'all') && (
              <div className="flex items-center justify-between rounded-lg border border-line bg-ink-50/70 px-4 py-2 text-xs text-ink-700">
                <span>Filtered to {activeShopName}.</span>
                <button
                  type="button"
                  onClick={() => {
                    setLocationId('all')
                    setShopId('all')
                  }}
                  className="font-medium text-brand-700 hover:underline"
                >
                  Compare all {biz.locations.length} locations &amp; {biz.shops.length} shops
                </button>
              </div>
            )}

            <div className="grid gap-4 lg:grid-cols-2">
              <Card>
                <CardHeader title="Revenue share by physical location" description={`${rangeLabel(range)} · Roll-up across shops at each site`} />
                <DonutChart data={locationBreakdown} />
              </Card>
              <Card>
                <CardHeader title="Shop ranking" description="Synced gross sales per shop / outlet" />
                <HorizontalBarList
                  data={shopBreakdown}
                  subtitle={(r) => `${number(r.count)} tx`}
                />
              </Card>
            </div>

            <DataTable
              rows={locationRows}
              rowKey={(r) => r.id}
              caption="Sales by physical location"
              columns={[
                {
                  key: 'name',
                  header: 'Physical location',
                  sortBy: (r) => r.name,
                  render: (r) => (
                    <div>
                      <p className="font-medium text-ink-900">{r.name}</p>
                      <p className="text-xs text-ink-500">{r.city}</p>
                    </div>
                  ),
                },
                { key: 'shops', header: 'Shops', align: 'right', sortBy: (r) => r.shopCount, render: (r) => <span className="tabular">{r.shopCount}</span> },
                { key: 'devs', header: 'Active POS', align: 'right', sortBy: (r) => r.activeDevs, render: (r) => <span className="tabular">{r.activeDevs}</span> },
                { key: 'tx', header: 'Transactions', align: 'right', sortBy: (r) => r.transactions, render: (r) => <span className="tabular">{number(r.transactions)}</span> },
                { key: 'gross', header: 'Gross sales', align: 'right', sortBy: (r) => r.grossSales, render: (r) => <span className="tabular">{money(r.grossSales)}</span> },
                { key: 'refunds', header: 'Refunds', align: 'right', sortBy: (r) => r.refunds, render: (r) => <span className="text-danger-600 tabular">{money(r.refunds)}</span> },
                { key: 'net', header: 'Net sales', align: 'right', sortBy: (r) => r.netSales, render: (r) => <span className="font-semibold text-ink-900 tabular">{money(r.netSales)}</span> },
                { key: 'share', header: 'Share', align: 'right', sortBy: (r) => r.share, render: (r) => <span className="text-ink-600 tabular">{percent(r.share, 1)}</span> },
              ]}
            />

            <DataTable
              rows={shopRows}
              rowKey={(r) => r.id}
              caption="Sales by shop"
              columns={[
                {
                  key: 'name',
                  header: 'Shop & location',
                  sortBy: (r) => r.name,
                  render: (r) => (
                    <div>
                      <p className="font-medium text-ink-900">{r.name}</p>
                      <p className="text-xs text-ink-500">{r.locationName} · {r.city}</p>
                    </div>
                  ),
                },
                { key: 'devs', header: 'Active POS', align: 'right', sortBy: (r) => r.activeDevs, render: (r) => <span className="tabular">{r.activeDevs}</span> },
                { key: 'tx', header: 'Transactions', align: 'right', sortBy: (r) => r.transactions, render: (r) => <span className="tabular">{number(r.transactions)}</span> },
                { key: 'gross', header: 'Gross sales', align: 'right', sortBy: (r) => r.grossSales, render: (r) => <span className="tabular">{money(r.grossSales)}</span> },
                { key: 'refunds', header: 'Refunds', align: 'right', sortBy: (r) => r.refunds, render: (r) => <span className="text-danger-600 tabular">{money(r.refunds)}</span> },
                { key: 'net', header: 'Net sales', align: 'right', sortBy: (r) => r.netSales, render: (r) => <span className="font-semibold text-ink-900 tabular">{money(r.netSales)}</span> },
                { key: 'avg', header: 'Avg sale', align: 'right', sortBy: (r) => r.averageValue, render: (r) => <span className="tabular">{money(r.averageValue)}</span> },
                { key: 'share', header: 'Share', align: 'right', sortBy: (r) => r.share, render: (r) => <span className="text-ink-600 tabular">{percent(r.share, 1)}</span> },
              ]}
            />
          </>
        )}

        {/* ================= 3. SALES BY EMPLOYEE ================= */}
        {activeReport === 'employee' && (
          <>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard label="Active selling staff" value={String(employeeRows.length)} sublabel={`Out of ${biz.employees.length} employees`} />
              <StatCard
                label="Top performer"
                value={employeeRows[0]?.name ?? '—'}
                sublabel={employeeRows[0] ? `${money(employeeRows[0].netSales)} (${percent(employeeRows[0].share, 1)})` : 'No sales'}
              />
              <StatCard label="Total net sales" value={money(curSummary.netSales)} sublabel={`${number(curSummary.transactions)} transactions`} />
              <StatCard
                label="Avg sales per cashier"
                value={money(employeeRows.length ? curSummary.netSales / employeeRows.length : 0)}
                sublabel={rangeLabel(range)}
              />
            </div>

            <Card>
              <CardHeader title="Sales by employee" description={`Synced sales attributed to cashier/server · ${rangeLabel(range)}`} />
              <HorizontalBarList
                data={employeeBreakdown}
                limit={8}
                subtitle={(r) => `${number(r.count)} tx`}
              />
            </Card>

            <DataTable
              rows={employeeRows}
              rowKey={(r) => r.id}
              caption="Sales by employee"
              empty={<EmptyState title="No employee sales in range" description="Try selecting a wider date range." />}
              columns={[
                { key: 'name', header: 'Employee', sortBy: (r) => r.name, render: (r) => <span className="font-medium text-ink-900">{r.name}</span> },
                { key: 'role', header: 'Role', sortBy: (r) => r.role, render: (r) => <Badge tone="neutral">{r.role.replace('_', ' ')}</Badge> },
                { key: 'tx', header: 'Transactions', align: 'right', sortBy: (r) => r.transactions, render: (r) => <span className="tabular">{number(r.transactions)}</span> },
                { key: 'disc', header: 'Discounts', align: 'right', sortBy: (r) => r.discounts, render: (r) => <span className="text-ink-600 tabular">{money(r.discounts)}</span> },
                { key: 'rf', header: 'Refunds', align: 'right', sortBy: (r) => r.refunds, render: (r) => <span className="text-danger-600 tabular">{money(r.refunds)}</span> },
                { key: 'net', header: 'Net sales', align: 'right', sortBy: (r) => r.netSales, render: (r) => <span className="font-semibold text-ink-900 tabular">{money(r.netSales)}</span> },
                { key: 'avg', header: 'Avg sale', align: 'right', sortBy: (r) => r.averageValue, render: (r) => <span className="tabular">{money(r.averageValue)}</span> },
                { key: 'share', header: 'Share', align: 'right', sortBy: (r) => r.share, render: (r) => <span className="text-ink-600 tabular">{percent(r.share, 1)}</span> },
              ]}
            />
          </>
        )}

        {/* ================= 4. SALES BY PRODUCT / MENU ITEM ================= */}
        {activeReport === 'product' && (
          <>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard label={`Distinct ${ind.terms.product.toLowerCase()}s sold`} value={number(productRows.length)} sublabel={rangeLabel(range)} />
              <StatCard label="Total units sold" value={number(Math.round(productRows.reduce((s, r) => s + r.qtySold, 0)))} sublabel="Across synced receipts" />
              <StatCard
                label={`Top ${ind.terms.product.toLowerCase()}`}
                value={productRows[0] ? money(productRows[0].revenue) : money(0)}
                sublabel={productRows[0]?.name ?? 'No sales'}
              />
              <StatCard
                label="Est. gross margin"
                value={curSummary.netSales > 0 ? percent(curSummary.grossProfit / curSummary.netSales, 1) : '0.0%'}
                sublabel={`Est. profit ${money(curSummary.grossProfit)}`}
              />
            </div>

            <Card>
              <CardHeader title={`Top ${ind.terms.product.toLowerCase()}s by revenue`} description={rangeLabel(range)} />
              <HorizontalBarList
                data={productBreakdown}
                limit={8}
                subtitle={(r) => `${number(Math.round(r.qty ?? r.count))} sold`}
              />
            </Card>

            <DataTable
              rows={productRows}
              rowKey={(r) => r.id}
              pageSize={15}
              caption={`Sales by ${ind.terms.product.toLowerCase()}`}
              empty={<EmptyState title="No item sales in selected range" />}
              columns={[
                { key: 'name', header: ind.terms.product, sortBy: (r) => r.name, render: (r) => <div><p className="font-medium text-ink-900">{r.name}</p><p className="font-mono text-[11px] text-ink-500">{r.sku}</p></div> },
                { key: 'cat', header: ind.terms.category, sortBy: (r) => r.category, render: (r) => <span className="text-xs text-ink-600">{r.category}</span> },
                { key: 'qty', header: 'Qty sold', align: 'right', sortBy: (r) => r.qtySold, render: (r) => <span className="tabular">{qty(r.qtySold, r.unit)}</span> },
                { key: 'rev', header: 'Revenue', align: 'right', sortBy: (r) => r.revenue, render: (r) => <span className="font-semibold text-ink-900 tabular">{money(r.revenue)}</span> },
                { key: 'cost', header: 'Est. cost', align: 'right', sortBy: (r) => r.estCost, render: (r) => <span className="text-ink-600 tabular">{money(r.estCost)}</span> },
                { key: 'profit', header: 'Est. profit', align: 'right', sortBy: (r) => r.estProfit, render: (r) => <span className="text-success-700 font-medium tabular">{money(r.estProfit)}</span> },
                { key: 'margin', header: 'Margin', align: 'right', sortBy: (r) => r.margin, render: (r) => <span className="text-ink-600 tabular">{percent(r.margin, 1)}</span> },
                { key: 'share', header: 'Share', align: 'right', sortBy: (r) => r.share, render: (r) => <span className="text-ink-600 tabular">{percent(r.share, 1)}</span> },
              ]}
            />
          </>
        )}

        {/* ================= 5. SALES BY CATEGORY ================= */}
        {activeReport === 'category' && (
          <>
            <div className="grid gap-4 lg:grid-cols-2">
              <Card>
                <CardHeader title={`Revenue by ${ind.terms.category.toLowerCase()}`} description={rangeLabel(range)} />
                <DonutChart data={categoryBreakdown} />
              </Card>
              <Card>
                <CardHeader title={`${ind.terms.category} ranking`} description="Synced sales value" />
                <HorizontalBarList
                  data={categoryBreakdown}
                  limit={8}
                  subtitle={(r) => `${number(Math.round(r.qty ?? r.count))} units`}
                />
              </Card>
            </div>

            <DataTable
              rows={categoryBreakdown}
              rowKey={(r) => r.key}
              caption={`Sales by ${ind.terms.category.toLowerCase()}`}
              columns={[
                { key: 'label', header: ind.terms.category, sortBy: (r) => r.label, render: (r) => <span className="font-medium text-ink-900">{r.label}</span> },
                { key: 'count', header: 'Line items', align: 'right', sortBy: (r) => r.count, render: (r) => <span className="tabular">{number(r.count)}</span> },
                { key: 'qty', header: 'Qty sold', align: 'right', sortBy: (r) => r.qty ?? r.count, render: (r) => <span className="tabular">{number(round2(r.qty ?? r.count))}</span> },
                { key: 'value', header: 'Sales', align: 'right', sortBy: (r) => r.value, render: (r) => <span className="font-semibold text-ink-900 tabular">{money(r.value)}</span> },
                { key: 'share', header: 'Share', align: 'right', sortBy: (r) => r.share, render: (r) => <span className="text-ink-600 tabular">{percent(r.share, 1)}</span> },
              ]}
            />
          </>
        )}

        {/* ================= 6. PAYMENT METHOD BREAKDOWN ================= */}
        {activeReport === 'payment' && (
          <>
            <div className="grid gap-4 lg:grid-cols-2">
              <Card>
                <CardHeader title="Payment method mix" description={`Synced tender share · ${rangeLabel(range)}`} />
                <DonutChart data={paymentBreakdown} />
              </Card>
              <Card>
                <CardHeader title="Tender volume" description="Gross synced receipts by payment method" />
                <HorizontalBarList
                  data={paymentBreakdown}
                  limit={6}
                  subtitle={(r) => `${number(r.count)} payments`}
                />
              </Card>
            </div>

            <DataTable
              rows={paymentRows}
              rowKey={(r) => r.key}
              caption="Payment method breakdown"
              columns={[
                { key: 'label', header: 'Payment method', sortBy: (r) => r.label, render: (r) => <span className="font-medium text-ink-900">{r.label}</span> },
                { key: 'count', header: 'Transactions', align: 'right', sortBy: (r) => r.count, render: (r) => <span className="tabular">{number(r.count)}</span> },
                { key: 'gross', header: 'Gross collected', align: 'right', sortBy: (r) => r.gross, render: (r) => <span className="tabular">{money(r.gross)}</span> },
                { key: 'refunded', header: 'Refunded', align: 'right', sortBy: (r) => r.refunded, render: (r) => <span className="text-danger-600 tabular">{money(r.refunded)}</span> },
                { key: 'net', header: 'Net collected', align: 'right', sortBy: (r) => r.net, render: (r) => <span className="font-semibold text-ink-900 tabular">{money(r.net)}</span> },
                { key: 'share', header: 'Share', align: 'right', sortBy: (r) => r.share, render: (r) => <span className="text-ink-600 tabular">{percent(r.share, 1)}</span> },
              ]}
            />
          </>
        )}

        {/* ================= 7. REFUNDS REPORT ================= */}
        {activeReport === 'refunds' && (
          <>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard label="Total refunded" value={money(curSummary.refunds)} sublabel={`${curSummary.refundCount} synced refunds`} />
              <StatCard
                label="Refund rate"
                value={curSummary.grossSales > 0 ? percent(curSummary.refunds / curSummary.grossSales, 2) : '0.00%'}
                sublabel="Of gross synced sales"
              />
              <StatCard
                label="Average refund"
                value={money(curSummary.refundCount ? curSummary.refunds / curSummary.refundCount : 0)}
                sublabel={rangeLabel(range)}
              />
              <StatCard
                label="Top refund reason"
                value={refundsByReason[0]?.label ?? 'None'}
                sublabel={refundsByReason[0] ? `${refundsByReason[0].count} occurrences` : 'No refunds in range'}
              />
            </div>

            {refundTxs.length > 0 && (
              <div className="grid gap-4 lg:grid-cols-2">
                <Card>
                  <CardHeader title="Refunds by reason" description={rangeLabel(range)} />
                  <HorizontalBarList data={refundsByReason} subtitle={(r) => `${r.count}×`} />
                </Card>
                <Card>
                  <CardHeader title="Refunds by payment method" description={rangeLabel(range)} />
                  <DonutChart data={refundsByMethod} />
                </Card>
              </div>
            )}

            <DataTable
              rows={refundTxs}
              rowKey={(t) => t.id}
              columns={refundColumns}
              pageSize={15}
              caption="Refund transactions"
              empty={
                <EmptyState
                  icon={<BarChart3 className="h-5 w-5 text-ink-400" />}
                  title="No refunds in selected period"
                  description="Switch to 7d or 30d to inspect historical returns and refund reasons."
                />
              }
            />
          </>
        )}

        {/* ================= 8. INVENTORY VALUATION & LOW-STOCK ================= */}
        {activeReport === 'inventory' && (
          <>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard label="Stock valuation (cost)" value={money(invVal.cost)} sublabel={`${activeShopName}`} />
              <StatCard label="Stock valuation (retail)" value={money(invVal.retail)} sublabel="Potential sales value" />
              <StatCard
                label="Potential gross profit"
                value={money(round2(invVal.retail - invVal.cost))}
                sublabel={invVal.retail > 0 ? `Margin ${percent((invVal.retail - invVal.cost) / invVal.retail, 1)}` : '—'}
              />
              <StatCard
                label="Low / out-of-stock"
                value={number(lowItems.length)}
                sublabel={`${lowItems.filter((x) => x.level === 'out').length} out of stock`}
                icon={<AlertTriangle className={cn('h-4 w-4', lowItems.length ? 'text-warning-500' : 'text-ink-300')} />}
              />
            </div>

            <div className="grid gap-4 lg:grid-cols-2">
              <Card>
                <CardHeader title={`Cost value by ${ind.terms.category.toLowerCase()}`} description={activeShopName} />
                <HorizontalBarList data={inventoryByCategory} limit={7} subtitle={(r) => `${r.count} SKUs`} />
              </Card>
              <Card>
                <CardHeader
                  title="Priority restock list"
                  description="Lowest on-hand stock across tracked items"
                  action={
                    <Link href="/cloud/inventory" className="text-xs font-medium text-brand-700 hover:underline">
                      Open inventory →
                    </Link>
                  }
                />
                {lowItems.length === 0 ? (
                  <EmptyState className="py-6" title="No low-stock items" description="All tracked inventory is above reorder thresholds." />
                ) : (
                  <ul className="divide-y divide-line text-xs">
                    {lowItems.slice(0, 6).map(({ product, qty: onHand, level }) => (
                      <li key={product.id} className="flex items-center justify-between gap-2 py-2">
                        <div className="min-w-0">
                          <p className="truncate font-medium text-ink-900">{product.name}</p>
                          <p className="font-mono text-[11px] text-ink-500">{product.sku}</p>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <span className="font-semibold tabular">{qty(onHand, product.unit)}</span>
                          <Badge tone={level === 'out' ? 'danger' : 'warning'}>{level === 'out' ? 'Out' : 'Low'}</Badge>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1 rounded-md border border-line bg-surface p-0.5">
                {(
                  [
                    ['all', 'All tracked'],
                    ['low_out', `Low & out (${lowItems.length})`],
                    ['out', `Out of stock (${lowItems.filter((x) => x.level === 'out').length})`],
                  ] as const
                ).map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setInventoryFilter(k)}
                    className={cn(
                      'rounded px-2.5 py-1 text-xs font-medium transition-colors',
                      inventoryFilter === k ? 'bg-ink-900 text-white' : 'text-ink-600 hover:text-ink-900',
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <span className="text-xs text-ink-500 tabular">{inventoryRows.length} tracked SKUs</span>
            </div>

            <DataTable
              rows={inventoryRows}
              rowKey={(r) => r.id}
              pageSize={15}
              caption="Inventory valuation report"
              columns={[
                { key: 'name', header: 'Item', sortBy: (r) => r.name, render: (r) => <div><p className="font-medium text-ink-900">{r.name}</p><p className="font-mono text-[11px] text-ink-500">{r.sku}</p></div> },
                { key: 'cat', header: ind.terms.category, sortBy: (r) => r.category, render: (r) => <span className="text-xs text-ink-600">{r.category}</span> },
                { key: 'qty', header: 'On hand', align: 'right', sortBy: (r) => r.onHand, render: (r) => <span className="font-semibold tabular">{qty(r.onHand, r.unit)}</span> },
                { key: 'reorder', header: 'Reorder at', align: 'right', sortBy: (r) => r.reorder, render: (r) => <span className="text-ink-600 tabular">{r.reorder}</span> },
                { key: 'level', header: 'Status', sortBy: (r) => r.level, render: (r) => <Badge tone={r.level === 'out' ? 'danger' : r.level === 'low' ? 'warning' : 'success'}>{r.level === 'out' ? 'Out' : r.level === 'low' ? 'Low' : 'Healthy'}</Badge> },
                { key: 'ucost', header: 'Unit cost', align: 'right', sortBy: (r) => r.unitCost, render: (r) => <span className="text-ink-600 tabular">{money(r.unitCost)}</span> },
                { key: 'cval', header: 'Cost value', align: 'right', sortBy: (r) => r.costValue, render: (r) => <span className="font-semibold text-ink-900 tabular">{money(r.costValue)}</span> },
                { key: 'rval', header: 'Retail value', align: 'right', sortBy: (r) => r.retailValue, render: (r) => <span className="text-ink-700 tabular">{money(r.retailValue)}</span> },
              ]}
            />
          </>
        )}

        {/* ================= 9. PURCHASE ORDERS REPORT ================= */}
        {activeReport === 'purchases' && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1 rounded-md border border-line bg-surface p-0.5">
                <button
                  type="button"
                  onClick={() => setPoScope('all')}
                  className={cn(
                    'rounded px-2.5 py-1 text-xs font-medium transition-colors',
                    poScope === 'all' ? 'bg-ink-900 text-white' : 'text-ink-600 hover:text-ink-900',
                  )}
                >
                  All shop POs ({shopPOs.length})
                </button>
                <button
                  type="button"
                  onClick={() => setPoScope('range')}
                  className={cn(
                    'rounded px-2.5 py-1 text-xs font-medium transition-colors',
                    poScope === 'range' ? 'bg-ink-900 text-white' : 'text-ink-600 hover:text-ink-900',
                  )}
                >
                  Created in {rangeLabel(range).toLowerCase()} ({rangePOs.length})
                </button>
              </div>
              <Link href="/cloud/purchases" className="text-xs font-medium text-brand-700 hover:underline">
                Manage purchase orders →
              </Link>
            </div>

            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard label="Purchase orders" value={number(poRows.length)} sublabel={activeShopName} />
              <StatCard
                label="Total ordered value"
                value={money(round2(poRows.reduce((s, r) => s + r.orderedVal, 0)))}
                sublabel={`${number(poRows.reduce((s, r) => s + r.orderedQty, 0))} units ordered`}
              />
              <StatCard
                label="Received value"
                value={money(round2(poRows.reduce((s, r) => s + r.receivedVal, 0)))}
                sublabel={`${number(poRows.reduce((s, r) => s + r.receivedQty, 0))} units received`}
              />
              <StatCard
                label="Outstanding value"
                value={money(
                  round2(
                    poRows
                      .filter((r) => r.po.status !== 'cancelled')
                      .reduce((s, r) => s + Math.max(0, r.orderedVal - r.receivedVal), 0),
                  ),
                )}
                sublabel="Awaiting delivery"
              />
            </div>

            {poBySupplier.length > 0 && (
              <Card>
                <CardHeader title="Spend by supplier" description="Total ordered value across displayed purchase orders" />
                <HorizontalBarList data={poBySupplier} subtitle={(r) => `${r.count} PO${r.count === 1 ? '' : 's'}`} />
              </Card>
            )}

            <DataTable
              rows={poRows}
              rowKey={(r) => r.po.id}
              caption="Purchase orders report"
              empty={
                <EmptyState
                  icon={<Package className="h-5 w-5 text-ink-400" />}
                  title="No purchase orders in this view"
                  description="Switch to All shop POs to review recent supplier orders."
                />
              }
              columns={[
                { key: 'num', header: 'PO #', sortBy: (r) => r.po.number, render: (r) => <span className="font-mono text-xs font-semibold text-ink-900">{r.po.number}</span> },
                { key: 'sup', header: 'Supplier', sortBy: (r) => r.supplier, render: (r) => <span className="font-medium text-ink-900">{r.supplier}</span> },
                { key: 'br', header: 'Shop', sortBy: (r) => r.shop, render: (r) => <span className="text-xs text-ink-600">{r.shop}</span> },
                { key: 'created', header: 'Created', sortBy: (r) => r.po.createdAt, render: (r) => <span className="text-xs text-ink-600 tabular">{date(r.po.createdAt)}</span> },
                { key: 'status', header: 'Status', sortBy: (r) => r.po.status, render: (r) => <Badge tone={poStatusTone(r.po.status)}>{r.po.status.replace('_', ' ')}</Badge> },
                { key: 'units', header: 'Received / Ordered', align: 'right', sortBy: (r) => r.orderedQty, render: (r) => <span className="text-xs tabular">{number(r.receivedQty)} / {number(r.orderedQty)}</span> },
                { key: 'val', header: 'Order value', align: 'right', sortBy: (r) => r.orderedVal, render: (r) => <span className="font-semibold text-ink-900 tabular">{money(r.orderedVal)}</span> },
              ]}
            />
          </>
        )}

        {/* ================= 10. CASH-UP & TILL VARIANCE ================= */}
        {activeReport === 'cashup' && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1 rounded-md border border-line bg-surface p-0.5">
                <button
                  type="button"
                  onClick={() => setCashupScope('all')}
                  className={cn(
                    'rounded px-2.5 py-1 text-xs font-medium transition-colors',
                    cashupScope === 'all' ? 'bg-ink-900 text-white' : 'text-ink-600 hover:text-ink-900',
                  )}
                >
                  All recorded sessions ({shopTills.length})
                </button>
                <button
                  type="button"
                  onClick={() => setCashupScope('range')}
                  className={cn(
                    'rounded px-2.5 py-1 text-xs font-medium transition-colors',
                    cashupScope === 'range' ? 'bg-ink-900 text-white' : 'text-ink-600 hover:text-ink-900',
                  )}
                >
                  Opened in {rangeLabel(range).toLowerCase()} ({rangeTills.length})
                </button>
              </div>
            </div>

            {(() => {
              const closedRows = tillRows.filter((r) => r.session.status === 'closed' && r.variance !== null)
              const totalExpected = round2(closedRows.reduce((s, r) => s + r.expected, 0))
              const totalCounted = round2(closedRows.reduce((s, r) => s + (r.session.countedCash ?? 0), 0))
              const netVariance = round2(totalCounted - totalExpected)
              const exactMatches = closedRows.filter((r) => r.variance === 0).length
              return (
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <StatCard
                    label="Till sessions"
                    value={number(tillRows.length)}
                    sublabel={`${closedRows.length} closed · ${tillRows.length - closedRows.length} open`}
                  />
                  <StatCard label="Expected cash (closed)" value={money(totalExpected)} sublabel="Float + sales + pay-ins − pay-outs" />
                  <StatCard label="Counted cash (closed)" value={money(totalCounted)} sublabel={`${exactMatches} balanced to the cent`} />
                  <StatCard
                    label="Net till variance"
                    value={`${netVariance > 0 ? '+' : ''}${money(netVariance)}`}
                    sublabel={netVariance === 0 ? 'Balanced' : netVariance < 0 ? 'Net cash short' : 'Net cash over'}
                  />
                </div>
              )
            })()}

            <DataTable
              rows={tillRows}
              rowKey={(r) => r.session.id}
              pageSize={15}
              caption="Cash-up and till variance report"
              empty={
                <EmptyState
                  title="No till sessions in this view"
                  description="Switch to All recorded sessions or open a till shift in Desktop POS."
                />
              }
              columns={[
                { key: 'till', header: 'Till', sortBy: (r) => r.session.tillName, render: (r) => <div><p className="font-medium text-ink-900">{r.session.tillName}</p><p className="text-xs text-ink-500">{r.shop}</p></div> },
                { key: 'cashier', header: 'Cashier', sortBy: (r) => r.cashier, render: (r) => <span className="text-xs text-ink-700">{r.cashier}</span> },
                { key: 'opened', header: 'Opened', sortBy: (r) => r.session.openedAt, render: (r) => <span className="text-xs text-ink-600 tabular">{dateTime(r.session.openedAt)}</span> },
                { key: 'float', header: 'Float', align: 'right', sortBy: (r) => r.session.openingFloat, render: (r) => <span className="text-xs tabular">{money(r.session.openingFloat)}</span> },
                { key: 'expected', header: 'Expected', align: 'right', sortBy: (r) => r.expected, render: (r) => <span className="text-xs font-medium tabular">{money(r.expected)}</span> },
                { key: 'counted', header: 'Counted', align: 'right', sortBy: (r) => r.session.countedCash ?? -1, render: (r) => <span className="text-xs font-semibold tabular">{r.session.countedCash !== undefined ? money(r.session.countedCash) : '—'}</span> },
                {
                  key: 'variance',
                  header: 'Variance',
                  align: 'right',
                  sortBy: (r) => r.variance ?? 0,
                  render: (r) =>
                    r.variance === null ? (
                      <span className="text-xs text-ink-400">Open</span>
                    ) : (
                      <Badge tone={r.variance === 0 ? 'success' : Math.abs(r.variance) <= 2 ? 'warning' : 'danger'}>
                        <span className="tabular">
                          {r.variance > 0 ? '+' : ''}
                          {money(r.variance)}
                        </span>
                      </Badge>
                    ),
                },
                { key: 'status', header: 'Status', sortBy: (r) => r.session.status, render: (r) => <Badge tone={tillStatusTone(r.session.status)}>{r.session.status}</Badge> },
              ]}
            />
          </>
        )}

        {/* ================= RETAIL: BARCODE / SKU PERFORMANCE ================= */}
        {activeReport === 'barcode' && (
          <>
            {(() => {
              const barcoded = productRows.filter((r) => !!r.barcode)
              const weighted = productRows.filter((r) => r.soldByWeight)
              const totalScans = productRows.reduce((s, r) => s + r.lineCount, 0)
              return (
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <StatCard label="Barcoded SKUs sold" value={number(barcoded.length)} sublabel="EAN-13 scanned items" />
                  <StatCard label="Weighted / PLU items" value={number(weighted.length)} sublabel="Sold by weight at till" />
                  <StatCard label="Total checkout scans" value={number(totalScans)} sublabel={rangeLabel(range)} />
                  <StatCard
                    label="Top scanned SKU"
                    value={barcoded[0]?.sku ?? '—'}
                    sublabel={barcoded[0] ? `${barcoded[0].name} · ${money(barcoded[0].revenue)}` : 'No scans'}
                  />
                </div>
              )
            })()}

            <Card>
              <CardHeader title="Top SKUs by revenue" description={`Barcode and PLU checkout performance · ${rangeLabel(range)}`} />
              <HorizontalBarList
                data={productBreakdown}
                limit={8}
                subtitle={(r) => {
                  const p = productById.get(r.key)
                  return p?.barcode ? `${p.barcode} · ${r.count} scans` : `PLU · ${r.count} lines`
                }}
              />
            </Card>

            <DataTable
              rows={productRows}
              rowKey={(r) => r.id}
              pageSize={15}
              caption="Barcode and SKU performance"
              columns={[
                {
                  key: 'barcode',
                  header: 'Barcode (EAN-13)',
                  sortBy: (r) => r.barcode ?? 'ZZZ',
                  render: (r) =>
                    r.barcode ? (
                      <span className="font-mono text-xs text-ink-900">{r.barcode}</span>
                    ) : (
                      <Badge tone="neutral">Weighted / PLU</Badge>
                    ),
                },
                { key: 'sku', header: 'SKU', sortBy: (r) => r.sku, render: (r) => <span className="font-mono text-xs text-ink-600">{r.sku}</span> },
                { key: 'name', header: 'Product', sortBy: (r) => r.name, render: (r) => <span className="font-medium text-ink-900">{r.name}</span> },
                { key: 'scans', header: 'Line scans', align: 'right', sortBy: (r) => r.lineCount, render: (r) => <span className="tabular">{number(r.lineCount)}</span> },
                { key: 'qty', header: 'Qty sold', align: 'right', sortBy: (r) => r.qtySold, render: (r) => <span className="tabular">{qty(r.qtySold, r.unit)}</span> },
                { key: 'rev', header: 'Revenue', align: 'right', sortBy: (r) => r.revenue, render: (r) => <span className="font-semibold text-ink-900 tabular">{money(r.revenue)}</span> },
                { key: 'share', header: 'Share', align: 'right', sortBy: (r) => r.share, render: (r) => <span className="text-ink-600 tabular">{percent(r.share, 1)}</span> },
              ]}
            />
          </>
        )}

        {/* ================= RETAIL: FAST VS SLOW MOVERS ================= */}
        {activeReport === 'movers' && (
          <>
            {(() => {
              const fast = moversRows.filter((r) => r.tier === 'fast')
              const slowOrZero = moversRows.filter((r) => r.tier === 'slow' || r.tier === 'zero')
              const tiedUp = round2(slowOrZero.reduce((s, r) => s + r.stockCost, 0))
              const slowestList = [...moversRows].sort((a, b) => a.unitsSold - b.unitsSold).slice(0, 8)
              return (
                <>
                  <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    <StatCard
                      label="Fast movers"
                      value={number(fast.length)}
                      sublabel="Top quartile by unit velocity"
                      icon={<TrendingUp className="h-4 w-4 text-brand-500" />}
                    />
                    <StatCard
                      label="Slow & zero-sale SKUs"
                      value={number(slowOrZero.length)}
                      sublabel={`${moversRows.filter((r) => r.tier === 'zero').length} with zero sales in range`}
                      icon={<TrendingDown className="h-4 w-4 text-warning-500" />}
                    />
                    <StatCard
                      label="Total units moved"
                      value={number(Math.round(moversRows.reduce((s, r) => s + r.unitsSold, 0)))}
                      sublabel={rangeLabel(range)}
                    />
                    <StatCard
                      label="Capital in slow stock"
                      value={money(tiedUp)}
                      sublabel="Cost value of slow & zero-sale items"
                    />
                  </div>

                  <div className="grid gap-4 lg:grid-cols-2">
                    <Card>
                      <CardHeader title="Fast-moving products" description={`Highest unit turnover · ${rangeLabel(range)}`} />
                      <HorizontalBarList
                        data={fastMoversChart}
                        limit={8}
                        valueFormat={(n) => `${number(round2(n))} units`}
                      />
                    </Card>

                    <Card>
                      <CardHeader title="Slowest movers & zero-sale items" description="Candidates for markdown or reduced reorder" />
                      <ul className="divide-y divide-line text-xs">
                        {slowestList.map((r) => (
                          <li key={r.id} className="flex items-center justify-between gap-3 py-2">
                            <div className="min-w-0">
                              <p className="truncate font-medium text-ink-900">{r.name}</p>
                              <p className="text-ink-500">
                                {r.category} · On hand <span className="tabular">{qty(r.stock, r.unit)}</span>
                              </p>
                            </div>
                            <div className="flex shrink-0 items-center gap-2.5">
                              <span className="text-ink-600 tabular">{money(r.stockCost)} cost</span>
                              <Badge tone={r.unitsSold === 0 ? 'danger' : 'warning'}>
                                {r.unitsSold === 0 ? '0 sold' : `${qty(r.unitsSold, r.unit)} sold`}
                              </Badge>
                            </div>
                          </li>
                        ))}
                      </ul>
                    </Card>
                  </div>
                </>
              )
            })()}

            <DataTable
              rows={moversRows}
              rowKey={(r) => r.id}
              pageSize={15}
              caption="Fast-moving vs slow-moving products"
              columns={[
                { key: 'name', header: 'Product', sortBy: (r) => r.name, render: (r) => <div><p className="font-medium text-ink-900">{r.name}</p><p className="font-mono text-[11px] text-ink-500">{r.sku}</p></div> },
                { key: 'cat', header: 'Department', sortBy: (r) => r.category, render: (r) => <span className="text-xs text-ink-600">{r.category}</span> },
                {
                  key: 'tier',
                  header: 'Velocity',
                  sortBy: (r) => (r.tier === 'fast' ? 3 : r.tier === 'steady' ? 2 : r.tier === 'slow' ? 1 : 0),
                  render: (r) => (
                    <Badge tone={r.tier === 'fast' ? 'success' : r.tier === 'steady' ? 'neutral' : r.tier === 'slow' ? 'warning' : 'danger'}>
                      {r.tier === 'zero' ? 'No sales' : r.tier}
                    </Badge>
                  ),
                },
                { key: 'sold', header: 'Units sold', align: 'right', sortBy: (r) => r.unitsSold, render: (r) => <span className="font-semibold tabular">{qty(r.unitsSold, r.unit)}</span> },
                { key: 'rev', header: 'Revenue', align: 'right', sortBy: (r) => r.revenue, render: (r) => <span className="tabular">{money(r.revenue)}</span> },
                { key: 'stock', header: 'Stock on hand', align: 'right', sortBy: (r) => r.stock, render: (r) => <span className="text-ink-700 tabular">{qty(r.stock, r.unit)}</span> },
                { key: 'cost', header: 'Stock cost value', align: 'right', sortBy: (r) => r.stockCost, render: (r) => <span className="text-ink-600 tabular">{money(r.stockCost)}</span> },
              ]}
            />
          </>
        )}

        {/* ================= RESTAURANT: SALES BY ORDER TYPE ================= */}
        {activeReport === 'order_type' && (
          <>
            {(() => {
              const totalOrders = orderTypeBreakdown.reduce((s, r) => s + r.count, 0)
              const dineIn = orderTypeBreakdown.find((r) => r.key === 'dine_in')
              const offPremiseShare = orderTypeBreakdown
                .filter((r) => r.key !== 'dine_in')
                .reduce((s, r) => s + r.share, 0)
              return (
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <StatCard label="Total orders" value={number(totalOrders)} sublabel={rangeLabel(range)} />
                  <StatCard
                    label="Leading channel"
                    value={orderTypeBreakdown[0]?.label ?? '—'}
                    sublabel={orderTypeBreakdown[0] ? `${percent(orderTypeBreakdown[0].share, 1)} of revenue` : 'No data'}
                  />
                  <StatCard
                    label="Avg dine-in check"
                    value={money(dineIn && dineIn.count ? dineIn.value / dineIn.count : 0)}
                    sublabel={dineIn ? `${number(dineIn.count)} dine-in orders` : 'No dine-in orders'}
                  />
                  <StatCard
                    label="Off-premise share"
                    value={percent(offPremiseShare, 1)}
                    sublabel="Takeaway, collection & delivery"
                  />
                </div>
              )
            })()}

            <div className="grid gap-4 lg:grid-cols-2">
              <Card>
                <CardHeader title="Revenue by order type" description={rangeLabel(range)} />
                <DonutChart data={orderTypeBreakdown} />
              </Card>
              <Card>
                <CardHeader title="Channel breakdown" description="Dine-in, takeaway, collection & delivery" />
                <HorizontalBarList data={orderTypeBreakdown} subtitle={(r) => `${number(r.count)} orders`} />
              </Card>
            </div>

            <DataTable
              rows={orderTypeBreakdown}
              rowKey={(r) => r.key}
              caption="Sales by order type"
              columns={[
                { key: 'label', header: 'Order type', sortBy: (r) => r.label, render: (r) => <span className="font-medium text-ink-900">{r.label}</span> },
                { key: 'orders', header: 'Orders', align: 'right', sortBy: (r) => r.count, render: (r) => <span className="tabular">{number(r.count)}</span> },
                { key: 'sales', header: 'Sales', align: 'right', sortBy: (r) => r.value, render: (r) => <span className="font-semibold text-ink-900 tabular">{money(r.value)}</span> },
                { key: 'avg', header: 'Avg order', align: 'right', sortBy: (r) => (r.count ? r.value / r.count : 0), render: (r) => <span className="tabular">{money(r.count ? r.value / r.count : 0)}</span> },
                { key: 'share', header: 'Share', align: 'right', sortBy: (r) => r.share, render: (r) => <span className="text-ink-600 tabular">{percent(r.share, 1)}</span> },
              ]}
            />
          </>
        )}

        {/* ================= RESTAURANT: TABLE PERFORMANCE ================= */}
        {activeReport === 'table' && (
          <>
            <div className="grid gap-4 lg:grid-cols-2">
              <Card>
                <CardHeader title="Revenue by dining area" description={`Dine-in tables · ${rangeLabel(range)}`} />
                <DonutChart data={tableAreaBreakdown} />
              </Card>
              <Card>
                <CardHeader title="Top-performing tables" description="Ranked by synced dine-in revenue" />
                <HorizontalBarList
                  data={tableBreakdown}
                  limit={8}
                  subtitle={(r) => `${number(r.count)} checks`}
                />
              </Card>
            </div>

            <DataTable
              rows={tableRows}
              rowKey={(r) => r.id}
              pageSize={15}
              caption="Table performance"
              empty={<EmptyState title="No dine-in table sales in selected range" />}
              columns={[
                { key: 'label', header: 'Table', sortBy: (r) => r.label, render: (r) => <span className="font-medium text-ink-900">{r.label}</span> },
                { key: 'area', header: 'Area', sortBy: (r) => r.area, render: (r) => <Badge tone="neutral">{r.area}</Badge> },
                { key: 'seats', header: 'Seats', align: 'right', sortBy: (r) => r.seats, render: (r) => <span className="tabular">{r.seats}</span> },
                { key: 'orders', header: 'Orders', align: 'right', sortBy: (r) => r.orders, render: (r) => <span className="tabular">{number(r.orders)}</span> },
                { key: 'rev', header: 'Revenue', align: 'right', sortBy: (r) => r.revenue, render: (r) => <span className="font-semibold text-ink-900 tabular">{money(r.revenue)}</span> },
                { key: 'avg', header: 'Avg check', align: 'right', sortBy: (r) => r.avgCheck, render: (r) => <span className="tabular">{money(r.avgCheck)}</span> },
                { key: 'seatRev', header: 'Rev / seat', align: 'right', sortBy: (r) => r.revPerSeat, render: (r) => <span className="text-ink-700 tabular">{money(r.revPerSeat)}</span> },
                { key: 'share', header: 'Share', align: 'right', sortBy: (r) => r.share, render: (r) => <span className="text-ink-600 tabular">{percent(r.share, 1)}</span> },
              ]}
            />
          </>
        )}

        {/* ================= BOUTIQUE: SALES BY SIZE ================= */}
        {activeReport === 'size' && (
          <>
            <div className="grid gap-4 lg:grid-cols-2">
              <Card>
                <CardHeader title="Revenue by size" description={rangeLabel(range)} />
                <DonutChart data={sizeBreakdown.slice(0, 6)} />
              </Card>
              <Card>
                <CardHeader title="Size curve" description="Synced sales by garment / shoe size" />
                <HorizontalBarList
                  data={sizeBreakdown}
                  limit={8}
                  subtitle={(r) => `${number(Math.round(r.qty ?? r.count))} units`}
                />
              </Card>
            </div>

            <DataTable
              rows={sizeBreakdown}
              rowKey={(r) => r.key}
              pageSize={15}
              caption="Sales by size"
              empty={<EmptyState title="No sized variant sales in selected range" />}
              columns={[
                { key: 'size', header: 'Size', sortBy: (r) => r.label, render: (r) => <Badge tone="neutral">{r.label}</Badge> },
                { key: 'lines', header: 'Line items', align: 'right', sortBy: (r) => r.count, render: (r) => <span className="tabular">{number(r.count)}</span> },
                { key: 'qty', header: 'Units sold', align: 'right', sortBy: (r) => r.qty ?? r.count, render: (r) => <span className="tabular">{number(round2(r.qty ?? r.count))}</span> },
                { key: 'sales', header: 'Sales', align: 'right', sortBy: (r) => r.value, render: (r) => <span className="font-semibold text-ink-900 tabular">{money(r.value)}</span> },
                { key: 'avg', header: 'Avg unit price', align: 'right', sortBy: (r) => r.value / (r.qty || r.count || 1), render: (r) => <span className="text-ink-600 tabular">{money(r.value / (r.qty || r.count || 1))}</span> },
                { key: 'share', header: 'Share', align: 'right', sortBy: (r) => r.share, render: (r) => <span className="text-ink-600 tabular">{percent(r.share, 1)}</span> },
              ]}
            />
          </>
        )}

        {/* ================= BOUTIQUE: SALES BY COLOUR ================= */}
        {activeReport === 'colour' && (
          <>
            <div className="grid gap-4 lg:grid-cols-2">
              <Card>
                <CardHeader title="Revenue by colour" description={rangeLabel(range)} />
                <DonutChart data={colorBreakdown.slice(0, 6)} />
              </Card>
              <Card>
                <CardHeader title="Top-selling colours" description="Synced sales by colourway" />
                <HorizontalBarList
                  data={colorBreakdown}
                  limit={8}
                  subtitle={(r) => `${number(Math.round(r.qty ?? r.count))} units`}
                />
              </Card>
            </div>

            <DataTable
              rows={colorBreakdown}
              rowKey={(r) => r.key}
              pageSize={15}
              caption="Sales by colour"
              empty={<EmptyState title="No colourway sales in selected range" />}
              columns={[
                {
                  key: 'colour',
                  header: 'Colour',
                  sortBy: (r) => r.label,
                  render: (r) => (
                    <span className="inline-flex items-center gap-2 font-medium text-ink-900">
                      <span
                        className="h-3 w-3 shrink-0 rounded-full border border-ink-200"
                        style={{ backgroundColor: COLOR_SWATCHES[r.label] ?? '#a5a8c8' }}
                        aria-hidden="true"
                      />
                      {r.label}
                    </span>
                  ),
                },
                { key: 'lines', header: 'Line items', align: 'right', sortBy: (r) => r.count, render: (r) => <span className="tabular">{number(r.count)}</span> },
                { key: 'qty', header: 'Units sold', align: 'right', sortBy: (r) => r.qty ?? r.count, render: (r) => <span className="tabular">{number(round2(r.qty ?? r.count))}</span> },
                { key: 'sales', header: 'Sales', align: 'right', sortBy: (r) => r.value, render: (r) => <span className="font-semibold text-ink-900 tabular">{money(r.value)}</span> },
                { key: 'share', header: 'Share', align: 'right', sortBy: (r) => r.share, render: (r) => <span className="text-ink-600 tabular">{percent(r.share, 1)}</span> },
              ]}
            />
          </>
        )}

        {/* ================= BOUTIQUE: SALES BY VARIANT ================= */}
        {activeReport === 'variant' && (
          <>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard label="Variants sold" value={number(variantRows.length)} sublabel={rangeLabel(range)} />
              <StatCard label="Variant units sold" value={number(Math.round(variantRows.reduce((s, r) => s + r.units, 0)))} sublabel="Across synced receipts" />
              <StatCard
                label="Top variant"
                value={variantRows[0] ? money(variantRows[0].revenue) : money(0)}
                sublabel={variantRows[0]?.label ?? 'No sales'}
              />
              <StatCard
                label="Low-stock sellers"
                value={number(variantRows.filter((r) => r.stock <= 2).length)}
                sublabel="Selling variants with ≤ 2 left"
              />
            </div>

            <Card>
              <CardHeader title="Top-selling product variants" description={`Size × colour combinations · ${rangeLabel(range)}`} />
              <HorizontalBarList
                data={variantBreakdown}
                limit={8}
                subtitle={(r) => `${number(Math.round(r.qty ?? r.count))} sold`}
              />
            </Card>

            <DataTable
              rows={variantRows}
              rowKey={(r) => r.id}
              pageSize={15}
              caption="Sales by product variant"
              empty={<EmptyState title="No variant sales in selected range" />}
              columns={[
                { key: 'label', header: 'Style & variant', sortBy: (r) => r.label, render: (r) => <span className="font-medium text-ink-900">{r.label}</span> },
                { key: 'sku', header: 'Variant SKU', sortBy: (r) => r.sku, render: (r) => <span className="font-mono text-xs text-ink-600">{r.sku}</span> },
                { key: 'size', header: 'Size', sortBy: (r) => r.size, render: (r) => <Badge tone="neutral">{r.size}</Badge> },
                {
                  key: 'color',
                  header: 'Colour',
                  sortBy: (r) => r.color,
                  render: (r) => (
                    <span className="inline-flex items-center gap-1.5 text-xs text-ink-700">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full border border-ink-200"
                        style={{ backgroundColor: COLOR_SWATCHES[r.color] ?? '#a5a8c8' }}
                        aria-hidden="true"
                      />
                      {r.color}
                    </span>
                  ),
                },
                {
                  key: 'stock',
                  header: 'On hand',
                  align: 'right',
                  sortBy: (r) => r.stock,
                  render: (r) => (
                    <Badge tone={r.stock <= 0 ? 'danger' : r.stock <= 2 ? 'warning' : 'success'}>
                      <span className="tabular">{r.stock}</span>
                    </Badge>
                  ),
                },
                { key: 'units', header: 'Units sold', align: 'right', sortBy: (r) => r.units, render: (r) => <span className="tabular">{number(r.units)}</span> },
                { key: 'rev', header: 'Revenue', align: 'right', sortBy: (r) => r.revenue, render: (r) => <span className="font-semibold text-ink-900 tabular">{money(r.revenue)}</span> },
                { key: 'share', header: 'Share', align: 'right', sortBy: (r) => r.share, render: (r) => <span className="text-ink-600 tabular">{percent(r.share, 1)}</span> },
              ]}
            />
          </>
        )}
      </div>
    </div>
  )
}
