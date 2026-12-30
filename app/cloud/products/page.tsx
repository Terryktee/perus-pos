'use client'

import { useEffect, useMemo, useState } from 'react'
import {
  Barcode,
  Download,
  Flame,
  Layers,
  Plus,
  RefreshCw,
  Sliders,
  Trash2,
  UtensilsCrossed,
  Wine,
  X,
} from 'lucide-react'
import { useApp, useBiz, useIndustry } from '@/lib/store'
import { stockLevel, stockOf } from '@/lib/analytics'
import { resolveScopeShopIds } from '@/lib/hierarchy'
import { money, percent, qty, unitLabel } from '@/lib/format'
import { ean13 } from '@/lib/mock/common'
import { COLOR_SWATCHES } from '@/lib/mock/boutique'
import { cn, downloadCsv, round2, uid } from '@/lib/utils'
import type { IngredientRef, ModifierGroup, ModifierOption, Product, ProductVariant, Unit } from '@/lib/types'
import { PageHeader, Tabs, EmptyState, toast } from '@/components/ui/feedback'
import { Button } from '@/components/ui/button'
import { Badge, type Tone } from '@/components/ui/badge'
import { DataTable, type Column } from '@/components/ui/table'
import { Drawer } from '@/components/ui/dialog'
import { Field, Input, SearchInput, Select, Switch, Textarea } from '@/components/ui/input'
import { ProductThumb } from '@/components/ui/product-thumb'
import { ProductCatalogue } from '@/components/cloud/product-catalogue'

const UNITS: Unit[] = ['each', 'kg', 'g', 'litre', 'ml', 'pack', 'dozen', 'portion', 'bottle']
const SIZE_PRESETS = ['XS', 'S', 'M', 'L', 'XL', 'XXL', 'One size', '26', '28', '30', '32', '34', '36', '38', '39', '40', '41', '42']

function generateRandomEan13() {
  const stem = '6009' + String(Math.floor(10000000 + Math.random() * 89999999))
  return ean13(stem)
}

function abbrToken(s: string) {
  return s.replace(/[^A-Za-z0-9]/g, '').slice(0, 3).toUpperCase() || 'VAR'
}

function marginOf(price: number, cost: number) {
  if (price <= 0) return 0
  return (price - cost) / price
}

const STATION_META: Record<NonNullable<Product['prepStation']>, { label: string; tone: Tone }> = {
  kitchen: { label: 'Kitchen', tone: 'info' },
  grill: { label: 'Grill', tone: 'warning' },
  bar: { label: 'Bar', tone: 'brand' },
}

export default function CloudProductsPage() {
  const biz = useBiz()
  const ind = useIndustry()
  const locationId = useApp((s) => s.cloud.locationId)
  const shopId = useApp((s) => s.cloud.shopId)
  const mutate = useApp((s) => s.mutate)
  const scopeShopIds = useMemo(() => resolveScopeShopIds(biz, locationId, shopId), [biz, locationId, shopId])
  const scopeArg = locationId === 'all' && shopId === 'all' ? 'all' : shopId !== 'all' ? shopId : scopeShopIds
  const stockScopeLabel = shopId !== 'all' ? 'Shop stock' : locationId !== 'all' ? 'Location stock' : 'Stock (All)'

  const isRetail = biz.business.industry === 'retail'
  const isRestaurant = biz.business.industry === 'restaurant'
  const isBoutique = biz.business.industry === 'boutique'

  // Filters
  const [search, setSearch] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all')
  const [stationFilter, setStationFilter] = useState<'all' | 'kitchen' | 'grill' | 'bar'>('all')
  const [brandFilter, setBrandFilter] = useState('all')
  const [restTab, setRestTab] = useState<'menu' | 'modifiers'>('menu')

  // Drawers
  const [editingProduct, setEditingProduct] = useState<Product | null>(null)
  const [catalogueOpen, setCatalogueOpen] = useState(false)
  const [editingModifier, setEditingModifier] = useState<ModifierGroup | null>(null)
  const [creatingModifier, setCreatingModifier] = useState(false)

  // Reset filters when switching demo industry
  useEffect(() => {
    setSearch('')
    setCategoryFilter('all')
    setStatusFilter('all')
    setStationFilter('all')
    setBrandFilter('all')
    setRestTab('menu')
    setEditingProduct(null)
    setCatalogueOpen(false)
    setEditingModifier(null)
    setCreatingModifier(false)
  }, [biz.business.id])

  const catMap = useMemo(() => new Map(biz.categories.map((c) => [c.id, c])), [biz.categories])
  const modMap = useMemo(() => new Map(biz.modifierGroups.map((m) => [m.id, m])), [biz.modifierGroups])
  const ingMap = useMemo(() => new Map(biz.products.filter((p) => p.isIngredient).map((p) => [p.id, p])), [biz.products])

  const brands = useMemo(() => {
    const set = new Set<string>()
    for (const p of biz.products) if (p.brand) set.add(p.brand)
    return [...set].sort()
  }, [biz.products])

  const visibleCategories = useMemo(
    () => (isRestaurant ? biz.categories.filter((c) => c.id !== 'mc_ingredients') : biz.categories),
    [biz.categories, isRestaurant],
  )

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase()
    return biz.products.filter((p) => {
      if (isRestaurant && p.isIngredient) return false
      if (categoryFilter !== 'all' && p.categoryId !== categoryFilter) return false
      if (statusFilter === 'active' && !p.active) return false
      if (statusFilter === 'inactive' && p.active) return false
      if (isRestaurant && stationFilter !== 'all' && p.prepStation !== stationFilter) return false
      if (isBoutique && brandFilter !== 'all' && p.brand !== brandFilter) return false
      if (!q) return true
      if (p.name.toLowerCase().includes(q)) return true
      if (p.sku.toLowerCase().includes(q)) return true
      if (p.barcode?.toLowerCase().includes(q)) return true
      if (p.brand?.toLowerCase().includes(q)) return true
      if (p.variants?.some((v) => v.sku.toLowerCase().includes(q) || v.barcode.toLowerCase().includes(q))) return true
      return false
    })
  }, [biz.products, isRestaurant, isBoutique, categoryFilter, statusFilter, stationFilter, brandFilter, search])

  const filteredModifiers = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return biz.modifierGroups
    return biz.modifierGroups.filter(
      (g) => g.name.toLowerCase().includes(q) || g.options.some((o) => o.name.toLowerCase().includes(q)),
    )
  }, [biz.modifierGroups, search])

  const toggleActive = (p: Product) => {
    mutate((draft) => {
      const target = draft.products.find((x) => x.id === p.id)
      if (target) target.active = !target.active
    })
    toast(p.active ? 'Item hidden from POS' : 'Item activated on POS', p.name, 'info')
  }

  const exportCsv = () => {
    const rows: (string | number)[][] = [
      ['Name', 'SKU', 'Barcode', 'Category', 'Cost (USD)', 'Price (USD)', 'Margin %', 'Stock', 'Active'],
      ...filteredProducts.map((p) => [
        p.name,
        p.sku,
        p.barcode ?? (p.variants?.length ? `${p.variants.length} variants` : ''),
        catMap.get(p.categoryId)?.name ?? '',
        p.cost,
        p.price,
        (marginOf(p.price, p.cost) * 100).toFixed(1),
        p.trackStock ? stockOf(p, scopeArg) : 'Untracked',
        p.active ? 'Yes' : 'No',
      ]),
    ]
    downloadCsv(`${biz.business.code.toLowerCase()}-products.csv`, rows)
    toast('Catalogue exported', `${filteredProducts.length} rows downloaded as CSV.`)
  }

  /* ---------------- Retail columns ---------------- */
  const retailColumns: Column<Product>[] = [
    {
      key: 'name',
      header: 'Product',
      sortBy: (p) => p.name,
      render: (p) => {
        const cat = catMap.get(p.categoryId)
        return (
          <div className="flex items-center gap-2.5 min-w-[200px]">
            <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: cat?.color ?? '#00a99d' }} />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="truncate font-medium text-ink-900">{p.name}</span>
                {p.soldByWeight && <Badge tone="info">Weighted</Badge>}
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
      sortBy: (p) => p.sku,
      render: (p) => (
        <div className="font-mono text-xs">
          <div className="font-medium text-ink-800">{p.sku}</div>
          <div className="text-ink-400">{p.barcode ?? (p.soldByWeight ? 'Weighed at till' : 'No barcode')}</div>
        </div>
      ),
    },
    {
      key: 'unit',
      header: 'Unit',
      sortBy: (p) => p.unit,
      render: (p) => <span className="text-xs text-ink-600">{unitLabel(p.unit)}</span>,
    },
    {
      key: 'cost',
      header: 'Cost',
      align: 'right',
      sortBy: (p) => p.cost,
      render: (p) => <span className="tabular text-ink-600">{money(p.cost)}</span>,
    },
    {
      key: 'price',
      header: 'Price',
      align: 'right',
      sortBy: (p) => p.price,
      render: (p) => <span className="font-medium tabular text-ink-900">{money(p.price)}</span>,
    },
    {
      key: 'margin',
      header: 'Margin',
      align: 'right',
      sortBy: (p) => marginOf(p.price, p.cost),
      render: (p) => {
        const m = marginOf(p.price, p.cost)
        return <span className={cn('tabular text-xs font-medium', m < 0.15 ? 'text-warning-700' : 'text-success-700')}>{percent(m)}</span>
      },
    },
    {
      key: 'stock',
      header: stockScopeLabel,
      align: 'right',
      sortBy: (p) => stockOf(p, scopeArg),
      render: (p) => {
        const q = stockOf(p, scopeArg)
        const lvl = stockLevel(p, scopeArg, Math.max(1, scopeShopIds.size))
        const tone: Tone = lvl === 'out' ? 'danger' : lvl === 'low' ? 'warning' : 'neutral'
        return (
          <Badge tone={tone} className="tabular">
            {qty(q, p.unit)}
          </Badge>
        )
      },
    },
    {
      key: 'reorder',
      header: 'Reorder at',
      align: 'right',
      sortBy: (p) => p.reorderLevel,
      render: (p) => <span className="tabular text-xs text-ink-500">{qty(p.reorderLevel, p.unit)}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      align: 'center',
      sortBy: (p) => (p.active ? 1 : 0),
      render: (p) => (
        <Badge tone={p.active ? 'success' : 'neutral'} dot>
          {p.active ? 'Active' : 'Hidden'}
        </Badge>
      ),
    },
  ]

  /* ---------------- Restaurant menu columns ---------------- */
  const restaurantColumns: Column<Product>[] = [
    {
      key: 'name',
      header: 'Menu item',
      sortBy: (p) => p.name,
      render: (p) => {
        const cat = catMap.get(p.categoryId)
        return (
          <div className="flex items-center gap-2.5 min-w-[220px]">
            <ProductThumb product={p} categoryColor={cat?.color} size="sm" />
            <div className="min-w-0">
              <div className="truncate font-medium text-ink-900">{p.name}</div>
              <p className="truncate max-w-[280px] text-xs text-ink-500">{p.description || cat?.name}</p>
            </div>
          </div>
        )
      },
    },
    {
      key: 'category',
      header: 'Category',
      sortBy: (p) => catMap.get(p.categoryId)?.name ?? '',
      render: (p) => <span className="text-xs font-medium text-ink-700">{catMap.get(p.categoryId)?.name ?? '—'}</span>,
    },
    {
      key: 'station',
      header: 'Prep station',
      sortBy: (p) => p.prepStation ?? 'kitchen',
      render: (p) => {
        const st = p.prepStation ?? 'kitchen'
        const meta = STATION_META[st]
        return (
          <Badge tone={meta.tone}>
            {st === 'grill' ? <Flame className="h-3 w-3" /> : st === 'bar' ? <Wine className="h-3 w-3" /> : <UtensilsCrossed className="h-3 w-3" />}
            {meta.label}
          </Badge>
        )
      },
    },
    {
      key: 'modifiers',
      header: 'Modifier groups',
      render: (p) => {
        const ids = p.modifierGroupIds ?? []
        if (!ids.length) return <span className="text-xs text-ink-400">None</span>
        return (
          <div className="flex flex-wrap gap-1 max-w-[220px]">
            {ids.map((id) => (
              <Badge key={id} tone="neutral">
                {modMap.get(id)?.name ?? id}
              </Badge>
            ))}
          </div>
        )
      },
    },
    {
      key: 'ingredients',
      header: 'Ingredients / Stock',
      render: (p) => {
        if (p.trackStock) {
          return (
            <Badge tone="brand" className="tabular">
              Bottled · {stockOf(p, scopeArg)} in stock
            </Badge>
          )
        }
        const refs = p.ingredients ?? []
        if (!refs.length) return <span className="text-xs text-ink-400">Not linked</span>
        return (
          <div className="text-xs text-ink-600">
            {refs
              .slice(0, 2)
              .map((r) => `${ingMap.get(r.productId)?.name ?? r.productId} (${qty(r.qty, r.unit)})`)
              .join(', ')}
            {refs.length > 2 && <span className="text-ink-400"> +{refs.length - 2}</span>}
          </div>
        )
      },
    },
    {
      key: 'price',
      header: 'Price',
      align: 'right',
      sortBy: (p) => p.price,
      render: (p) => (
        <div className="text-right tabular">
          <div className="font-medium text-ink-900">{money(p.price)}</div>
          <div className="text-[11px] text-ink-400">Cost {money(p.cost)}</div>
        </div>
      ),
    },
    {
      key: 'active',
      header: 'Available',
      align: 'center',
      sortBy: (p) => (p.active ? 1 : 0),
      render: (p) => (
        <div onClick={(e) => e.stopPropagation()} className="inline-flex items-center">
          <button
            type="button"
            role="switch"
            aria-checked={p.active}
            aria-label={`Toggle ${p.name} availability`}
            onClick={() => toggleActive(p)}
            className={cn(
              'relative inline-flex h-5 w-9 items-center rounded-full transition-colors',
              p.active ? 'bg-brand-500' : 'bg-ink-200',
            )}
          >
            <span
              className={cn(
                'inline-block h-3.5 w-3.5 rounded-full bg-white shadow-xs transition-transform',
                p.active ? 'translate-x-[18px]' : 'translate-x-[3px]',
              )}
            />
          </button>
        </div>
      ),
    },
  ]

  /* ---------------- Boutique style columns ---------------- */
  const boutiqueColumns: Column<Product>[] = [
    {
      key: 'name',
      header: 'Style',
      sortBy: (p) => p.name,
      render: (p) => (
        <div className="flex items-center gap-3 min-w-[230px]">
          <ProductThumb product={p} size="sm" />
          <div className="min-w-0">
            <div className="truncate font-medium text-ink-900">{p.name}</div>
            <div className="mt-0.5 flex items-center gap-1.5">
              <span className="font-mono text-[11px] text-ink-400">{p.sku}</span>
              <span className="flex items-center gap-1">
                {(p.colors ?? []).slice(0, 5).map((c) => (
                  <span
                    key={c}
                    title={c}
                    className="h-2.5 w-2.5 rounded-full border border-ink-300/80"
                    style={{ backgroundColor: COLOR_SWATCHES[c] ?? '#6b7280' }}
                  />
                ))}
              </span>
            </div>
          </div>
        </div>
      ),
    },
    {
      key: 'brand',
      header: 'Brand',
      sortBy: (p) => p.brand ?? '',
      render: (p) => <span className="text-xs font-medium text-ink-700">{p.brand || '—'}</span>,
    },
    {
      key: 'category',
      header: 'Category',
      sortBy: (p) => catMap.get(p.categoryId)?.name ?? '',
      render: (p) => <Badge tone="neutral">{catMap.get(p.categoryId)?.name ?? '—'}</Badge>,
    },
    {
      key: 'variants',
      header: 'Variants',
      sortBy: (p) => p.variants?.length ?? 0,
      render: (p) => {
        const count = p.variants?.length ?? 0
        const sCount = p.sizes?.length ?? 0
        const cCount = p.colors?.length ?? 0
        return (
          <div className="text-xs">
            <span className="font-medium text-ink-900 tabular">{count} variants</span>
            <p className="text-ink-500 tabular">
              {sCount} {sCount === 1 ? 'size' : 'sizes'} × {cCount} {cCount === 1 ? 'colour' : 'colours'}
            </p>
          </div>
        )
      },
    },
    {
      key: 'stock',
      header: stockScopeLabel,
      align: 'right',
      sortBy: (p) => stockOf(p, scopeArg),
      render: (p) => {
        const total = stockOf(p, scopeArg)
        const lvl = stockLevel(p, scopeArg, Math.max(1, scopeShopIds.size))
        const outVariants = (p.variants ?? []).filter((v) =>
          [...scopeShopIds].reduce((a, sid) => a + (v.stock[sid] ?? 0), 0) <= 0,
        ).length
        return (
          <div className="text-right tabular">
            <Badge tone={lvl === 'out' ? 'danger' : lvl === 'low' ? 'warning' : 'success'}>{total} units</Badge>
            {outVariants > 0 && <p className="mt-0.5 text-[11px] text-ink-400">{outVariants} variants out</p>}
          </div>
        )
      },
    },
    {
      key: 'price',
      header: 'Price',
      align: 'right',
      sortBy: (p) => p.price,
      render: (p) => (
        <div className="text-right tabular">
          <div className="font-medium text-ink-900">{money(p.price)}</div>
          <div className="text-[11px] text-ink-400">Margin {percent(marginOf(p.price, p.cost), 0)}</div>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      align: 'center',
      sortBy: (p) => (p.active ? 1 : 0),
      render: (p) => (
        <Badge tone={p.active ? 'success' : 'neutral'} dot>
          {p.active ? 'Active' : 'Archived'}
        </Badge>
      ),
    },
  ]

  /* ---------------- Restaurant Modifier Groups columns ---------------- */
  const modifierColumns: Column<ModifierGroup>[] = [
    {
      key: 'name',
      header: 'Modifier group',
      sortBy: (g) => g.name,
      render: (g) => (
        <div>
          <div className="font-medium text-ink-900">{g.name}</div>
          <p className="text-xs text-ink-500">{g.options.length} options</p>
        </div>
      ),
    },
    {
      key: 'rules',
      header: 'Selection rules',
      render: (g) => (
        <div className="flex items-center gap-1.5">
          <Badge tone={g.selection === 'single' ? 'neutral' : 'info'}>
            {g.selection === 'single' ? 'Single choice' : 'Multiple choice'}
          </Badge>
          {g.required && <Badge tone="warning">Required</Badge>}
        </div>
      ),
    },
    {
      key: 'options',
      header: 'Options',
      render: (g) => (
        <div className="flex flex-wrap gap-1 max-w-[420px]">
          {g.options.map((o) => (
            <span key={o.id} className="inline-flex items-center gap-1 rounded border border-line bg-ink-50/70 px-2 py-0.5 text-xs text-ink-700">
              {o.name}
              {o.price > 0 && <span className="font-medium text-brand-700 tabular">+{money(o.price)}</span>}
            </span>
          ))}
        </div>
      ),
    },
    {
      key: 'usedBy',
      header: 'Attached items',
      align: 'right',
      sortBy: (g) => biz.products.filter((p) => p.modifierGroupIds?.includes(g.id)).length,
      render: (g) => {
        const c = biz.products.filter((p) => p.modifierGroupIds?.includes(g.id)).length
        return <span className="tabular text-xs font-medium text-ink-600">{c} menu items</span>
      },
    },
  ]

  return (
    <div className="space-y-5">
      <PageHeader
        breadcrumbs={[{ label: 'Perus Cloud', href: '/cloud' }, { label: ind.terms.catalogue }]}
        title={ind.terms.catalogue}
        description={
          isRetail
            ? 'Manage barcodes, SKUs, pricing margins, units of measure and shop reorder levels.'
            : isRestaurant
              ? 'Manage menu items, kitchen prep stations, modifier groups and ingredient recipes.'
              : 'Manage fashion styles and their size × colour variant matrices with per-shop stock.'
        }
        badge={<Badge tone="brand">{filteredProducts.length} {isBoutique ? 'styles' : isRestaurant ? 'menu items' : 'products'}</Badge>}
        actions={
          <>
            {!(isRestaurant && restTab === 'modifiers') && (
              <Button variant="outline" size="sm" onClick={exportCsv}>
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                Export CSV
              </Button>
            )}
            {isRestaurant && restTab === 'modifiers' ? (
              <Button variant="primary" size="sm" onClick={() => setCreatingModifier(true)}>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Add modifier group
              </Button>
            ) : (
              <Button variant="primary" size="sm" onClick={() => setCatalogueOpen(true)}>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Add {ind.terms.product.toLowerCase()}
              </Button>
            )}
          </>
        }
      />

      {isRestaurant && (
        <Tabs
          value={restTab}
          onChange={setRestTab}
          items={[
            { key: 'menu', label: 'Menu items', count: biz.products.filter((p) => !p.isIngredient).length },
            { key: 'modifiers', label: 'Modifiers & Add-ons', count: biz.modifierGroups.length },
          ]}
        />
      )}

      {/* Filter toolbar */}
      <div className="flex flex-wrap items-center gap-2.5">
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder={
            isRestaurant && restTab === 'modifiers'
              ? 'Search modifier groups or options…'
              : isBoutique
                ? 'Search style, brand, SKU or variant barcode…'
                : isRetail
                  ? 'Search product name, SKU or EAN-13 barcode…'
                  : 'Search menu items…'
          }
          className="min-w-[220px] max-w-sm"
        />

        {!(isRestaurant && restTab === 'modifiers') && (
          <>
            <Select
              aria-label={`Filter by ${ind.terms.category}`}
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="w-auto min-w-[160px]"
            >
              <option value="all">All {ind.terms.category.toLowerCase()}s</option>
              {visibleCategories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>

            {isRestaurant && (
              <Select
                aria-label="Filter by prep station"
                value={stationFilter}
                onChange={(e) => setStationFilter(e.target.value as typeof stationFilter)}
                className="w-auto min-w-[140px]"
              >
                <option value="all">All stations</option>
                <option value="kitchen">Kitchen</option>
                <option value="grill">Grill</option>
                <option value="bar">Bar</option>
              </Select>
            )}

            {isBoutique && (
              <Select
                aria-label="Filter by brand"
                value={brandFilter}
                onChange={(e) => setBrandFilter(e.target.value)}
                className="w-auto min-w-[150px]"
              >
                <option value="all">All brands</option>
                {brands.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </Select>
            )}

            <Select
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
              className="w-auto min-w-[125px]"
            >
              <option value="all">All statuses</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </Select>
          </>
        )}
      </div>

      {/* Main DataTable */}
      {isRestaurant && restTab === 'modifiers' ? (
        <DataTable
          rows={filteredModifiers}
          columns={modifierColumns}
          rowKey={(g) => g.id}
          onRowClick={(g) => setEditingModifier(g)}
          caption="Restaurant modifier groups"
          empty={
            <EmptyState
              icon={<Sliders className="h-5 w-5" />}
              title="No modifier groups found"
              description="Create modifier groups like Doneness, Choice of side, or Extra toppings to attach to menu items."
              action={
                <Button variant="primary" size="sm" onClick={() => setCreatingModifier(true)}>
                  <Plus className="h-3.5 w-3.5" />
                  Add modifier group
                </Button>
              }
            />
          }
        />
      ) : (
        <DataTable
          rows={filteredProducts}
          columns={isBoutique ? boutiqueColumns : isRestaurant ? restaurantColumns : retailColumns}
          rowKey={(p) => p.id}
          onRowClick={(p) => setEditingProduct(p)}
          caption={`${ind.terms.catalogue} table`}
          empty={
            <EmptyState
              icon={<Layers className="h-5 w-5" />}
              title={`No ${ind.terms.products.toLowerCase()} match your filters`}
              description="Try clearing your search or category filter, or add a new item."
              action={
                <Button variant="outline" size="sm" onClick={() => { setSearch(''); setCategoryFilter('all'); setStatusFilter('all'); setBrandFilter('all'); setStationFilter('all') }}>
                  Reset filters
                </Button>
              }
            />
          }
        />
      )}

      {catalogueOpen && <ProductCatalogue onClose={() => setCatalogueOpen(false)} />}

      {/* Retail Drawer */}
      {isRetail && editingProduct && <RetailProductDrawer product={editingProduct} onClose={() => setEditingProduct(null)} />}

      {/* Restaurant Menu Item Drawer */}
      {isRestaurant && editingProduct && <RestaurantItemDrawer product={editingProduct} onClose={() => setEditingProduct(null)} />}

      {/* Restaurant Modifier Group Drawer */}
      {isRestaurant && (creatingModifier || editingModifier) && (
        <ModifierGroupDrawer
          group={editingModifier}
          onClose={() => { setCreatingModifier(false); setEditingModifier(null) }}
        />
      )}

      {/* Boutique Style & Variant Manager Drawer */}
      {isBoutique && editingProduct && <BoutiqueStyleDrawer product={editingProduct} onClose={() => setEditingProduct(null)} />}
    </div>
  )
}

/* ================================================================== */
/* Retail Product Drawer                                               */
/* ================================================================== */

function RetailProductDrawer({ product, onClose }: { product: Product | null; onClose: () => void }) {
  const biz = useBiz()
  const mutate = useApp((s) => s.mutate)
  const isEdit = !!product

  const [name, setName] = useState(product?.name ?? '')
  const [categoryId, setCategoryId] = useState(product?.categoryId ?? biz.categories[0]?.id ?? '')
  const [supplierId, setSupplierId] = useState(product?.supplierId ?? '')
  const [sku, setSku] = useState(product?.sku ?? `${biz.business.code}-${String(1001 + biz.products.length)}`)
  const [barcode, setBarcode] = useState(product?.barcode ?? '')
  const [unit, setUnit] = useState<Unit>(product?.unit ?? 'each')
  const [cost, setCost] = useState(String(product?.cost ?? ''))
  const [price, setPrice] = useState(String(product?.price ?? ''))
  const [reorderLevel, setReorderLevel] = useState(String(product?.reorderLevel ?? 15))
  const [reorderQty, setReorderQty] = useState(String(product?.reorderQty ?? 45))
  const [soldByWeight, setSoldByWeight] = useState(product?.soldByWeight ?? false)
  const [trackStock, setTrackStock] = useState(product?.trackStock ?? true)
  const [active, setActive] = useState(product?.active ?? true)
  const [description, setDescription] = useState(product?.description ?? '')
  const [shopStock, setShopStock] = useState<Record<string, string>>(() => {
    const out: Record<string, string> = {}
    for (const b of biz.shops) out[b.id] = String(product?.stock[b.id] ?? 0)
    return out
  })

  const numCost = parseFloat(cost) || 0
  const numPrice = parseFloat(price) || 0
  const margin = marginOf(numPrice, numCost)

  const handleSave = () => {
    if (!name.trim()) {
      toast('Product name is required', undefined, 'error')
      return
    }
    const parsedStock: Record<string, number> = {}
    for (const b of biz.shops) parsedStock[b.id] = Math.max(0, round2(parseFloat(shopStock[b.id] ?? '0') || 0))

    mutate((draft) => {
      if (isEdit && product) {
        const t = draft.products.find((x) => x.id === product.id)
        if (!t) return
        t.name = name.trim()
        t.categoryId = categoryId
        t.supplierId = supplierId || undefined
        t.sku = sku.trim()
        t.barcode = barcode.trim() || undefined
        t.unit = unit
        t.cost = round2(numCost)
        t.price = round2(numPrice)
        t.reorderLevel = Math.max(0, Number(reorderLevel) || 0)
        t.reorderQty = Math.max(0, Number(reorderQty) || 0)
        t.soldByWeight = soldByWeight
        t.trackStock = trackStock
        t.active = active
        t.description = description.trim() || undefined
        t.stock = parsedStock
      } else {
        draft.products.unshift({
          id: uid('prod'),
          name: name.trim(),
          categoryId,
          supplierId: supplierId || undefined,
          sku: sku.trim() || `${draft.business.code}-${draft.products.length + 1001}`,
          barcode: barcode.trim() || undefined,
          unit,
          cost: round2(numCost),
          price: round2(numPrice),
          stock: parsedStock,
          reorderLevel: Math.max(0, Number(reorderLevel) || 0),
          reorderQty: Math.max(0, Number(reorderQty) || 0),
          soldByWeight,
          trackStock,
          active,
          description: description.trim() || undefined,
        })
      }
    })
    toast(isEdit ? 'Product updated' : 'Product added', name.trim())
    onClose()
  }

  return (
    <Drawer
      open
      onClose={onClose}
      title={isEdit ? `Edit ${product.name}` : 'Add product'}
      description="Configure pricing, barcode, units of measure and per-shop stock."
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={handleSave}>
            {isEdit ? 'Save changes' : 'Create product'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Product name" htmlFor="rp-name" required>
          <Input id="rp-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Gold Star Roller Meal 10kg" />
        </Field>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Department" htmlFor="rp-cat">
            <Select id="rp-cat" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              {biz.categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Unit of measure" htmlFor="rp-unit">
            <Select id="rp-unit" value={unit} onChange={(e) => setUnit(e.target.value as Unit)}>
              {UNITS.map((u) => (
                <option key={u} value={u}>
                  {unitLabel(u)}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Field label="SKU" htmlFor="rp-sku">
            <Input id="rp-sku" value={sku} onChange={(e) => setSku(e.target.value)} className="font-mono" />
          </Field>
          <Field label="EAN-13 Barcode" htmlFor="rp-barcode">
            <div className="flex gap-1.5">
              <Input
                id="rp-barcode"
                value={barcode}
                onChange={(e) => setBarcode(e.target.value)}
                placeholder="6009..."
                className="font-mono"
              />
              <Button
                variant="outline"
                size="icon"
                title="Auto-generate EAN-13 barcode"
                aria-label="Auto-generate EAN-13 barcode"
                onClick={() => setBarcode(generateRandomEan13())}
              >
                <Barcode className="h-4 w-4" />
              </Button>
            </div>
          </Field>
        </div>

        <div className="grid grid-cols-3 gap-3 rounded-lg border border-line bg-ink-50/40 p-3">
          <Field label="Cost (USD)" htmlFor="rp-cost">
            <Input id="rp-cost" type="number" step="0.01" min="0" value={cost} onChange={(e) => setCost(e.target.value)} className="tabular" />
          </Field>
          <Field label="Selling price" htmlFor="rp-price" required>
            <Input id="rp-price" type="number" step="0.01" min="0" value={price} onChange={(e) => setPrice(e.target.value)} className="tabular" />
          </Field>
          <div className="flex flex-col justify-between">
            <span className="text-xs font-medium text-ink-700">Gross margin</span>
            <div className="flex h-9 items-center">
              <span className={cn('text-sm font-semibold tabular', margin < 0.15 ? 'text-warning-700' : 'text-success-700')}>
                {percent(margin)}
              </span>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Preferred supplier" htmlFor="rp-sup">
            <Select id="rp-sup" value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
              <option value="">None</option>
              {biz.suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Reorder level" htmlFor="rp-rlevel">
              <Input id="rp-rlevel" type="number" min="0" value={reorderLevel} onChange={(e) => setReorderLevel(e.target.value)} className="tabular" />
            </Field>
            <Field label="Reorder qty" htmlFor="rp-rqty">
              <Input id="rp-rqty" type="number" min="0" value={reorderQty} onChange={(e) => setReorderQty(e.target.value)} className="tabular" />
            </Field>
          </div>
        </div>

        {trackStock && (
          <div className="space-y-2 rounded-lg border border-line p-3">
            <p className="text-xs font-semibold text-ink-800">Stock on hand by shop ({unitLabel(unit, true)})</p>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
              {biz.shops.map((b) => (
                <Field key={b.id} label={b.name} htmlFor={`rp-st-${b.id}`}>
                  <Input
                    id={`rp-st-${b.id}`}
                    type="number"
                    step={unit === 'kg' || unit === 'litre' ? '0.1' : '1'}
                    value={shopStock[b.id] ?? '0'}
                    onChange={(e) => setShopStock((cur) => ({ ...cur, [b.id]: e.target.value }))}
                    className="tabular"
                  />
                </Field>
              ))}
            </div>
          </div>
        )}

        <Field label="Description" htmlFor="rp-desc">
          <Textarea id="rp-desc" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Optional shelf notes or pack details…" />
        </Field>

        <div className="space-y-3 border-t border-line pt-3">
          <Switch label="Sold by weight at the till" description="Prompts cashier to enter weight in kg on POS checkout." checked={soldByWeight} onChange={setSoldByWeight} />
          <Switch label="Track inventory levels" description="Deducts stock on sales and triggers low-stock alerts." checked={trackStock} onChange={setTrackStock} />
          <Switch label="Active on POS" description="Visible to cashiers on all authorised terminals." checked={active} onChange={setActive} />
        </div>
      </div>
    </Drawer>
  )
}

/* ================================================================== */
/* Restaurant Menu Item Drawer                                         */
/* ================================================================== */

function RestaurantItemDrawer({ product, onClose }: { product: Product | null; onClose: () => void }) {
  const biz = useBiz()
  const mutate = useApp((s) => s.mutate)
  const isEdit = !!product

  const menuCategories = biz.categories.filter((c) => c.id !== 'mc_ingredients')
  const stockIngredients = biz.products.filter((p) => p.isIngredient)

  const [name, setName] = useState(product?.name ?? '')
  const [categoryId, setCategoryId] = useState(product?.categoryId ?? menuCategories[0]?.id ?? '')
  const [sku, setSku] = useState(product?.sku ?? `${biz.business.code}-${201 + biz.products.length}`)
  const [prepStation, setPrepStation] = useState<NonNullable<Product['prepStation']>>(product?.prepStation ?? 'kitchen')
  const [price, setPrice] = useState(String(product?.price ?? ''))
  const [cost, setCost] = useState(String(product?.cost ?? ''))
  const [description, setDescription] = useState(product?.description ?? '')
  const [modifierGroupIds, setModifierGroupIds] = useState<string[]>(product?.modifierGroupIds ?? [])
  const [ingredients, setIngredients] = useState<IngredientRef[]>(product?.ingredients ?? [])
  const [trackStock, setTrackStock] = useState(product?.trackStock ?? false)
  const [active, setActive] = useState(product?.active ?? true)

  const toggleModGroup = (id: string) => {
    setModifierGroupIds((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]))
  }

  const addIngredientRef = () => {
    const firstUnused = stockIngredients.find((ing) => !ingredients.some((r) => r.productId === ing.id)) ?? stockIngredients[0]
    if (!firstUnused) return
    setIngredients((cur) => [...cur, { productId: firstUnused.id, qty: 1, unit: firstUnused.unit }])
  }

  const handleSave = () => {
    if (!name.trim()) {
      toast('Menu item name is required', undefined, 'error')
      return
    }
    const numPrice = round2(parseFloat(price) || 0)
    const numCost = round2(parseFloat(cost) || 0)
    mutate((draft) => {
      if (isEdit && product) {
        const t = draft.products.find((x) => x.id === product.id)
        if (!t) return
        t.name = name.trim()
        t.categoryId = categoryId
        t.sku = sku.trim()
        t.prepStation = prepStation
        t.price = numPrice
        t.cost = numCost
        t.description = description.trim()
        t.modifierGroupIds = modifierGroupIds
        t.ingredients = ingredients.length ? ingredients : undefined
        t.trackStock = trackStock
        t.active = active
      } else {
        const stock: Record<string, number> = {}
        if (trackStock) for (const b of draft.shops) stock[b.id] = 24
        draft.products.unshift({
          id: uid('menu'),
          name: name.trim(),
          categoryId,
          sku: sku.trim() || `${draft.business.code}-${201 + draft.products.length}`,
          description: description.trim(),
          price: numPrice,
          cost: numCost,
          unit: 'portion',
          stock,
          reorderLevel: trackStock ? 12 : 0,
          reorderQty: trackStock ? 48 : 0,
          trackStock,
          active,
          modifierGroupIds,
          prepStation,
          ingredients: ingredients.length ? ingredients : undefined,
        })
      }
    })
    toast(isEdit ? 'Menu item updated' : 'Menu item added', name.trim())
    onClose()
  }

  return (
    <Drawer
      open
      onClose={onClose}
      title={isEdit ? `Edit ${product.name}` : 'Add menu item'}
      description="Configure prep station routing, attached modifier groups and recipe ingredients."
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={handleSave}>
            {isEdit ? 'Save changes' : 'Add to menu'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Dish or drink name" htmlFor="rm-name" required>
          <Input id="rm-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Peri-Peri Half Chicken" />
        </Field>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Menu category" htmlFor="rm-cat">
            <Select id="rm-cat" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              {menuCategories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Prep station" htmlFor="rm-station">
            <Select id="rm-station" value={prepStation} onChange={(e) => setPrepStation(e.target.value as NonNullable<Product['prepStation']>)}>
              <option value="kitchen">Kitchen</option>
              <option value="grill">Grill</option>
              <option value="bar">Bar</option>
            </Select>
          </Field>
        </div>

        <div className="grid grid-cols-3 gap-3">
          <Field label="SKU" htmlFor="rm-sku">
            <Input id="rm-sku" value={sku} onChange={(e) => setSku(e.target.value)} className="font-mono" />
          </Field>
          <Field label="Menu price (USD)" htmlFor="rm-price" required>
            <Input id="rm-price" type="number" step="0.05" min="0" value={price} onChange={(e) => setPrice(e.target.value)} className="tabular" />
          </Field>
          <Field label="Recipe cost" htmlFor="rm-cost">
            <Input id="rm-cost" type="number" step="0.05" min="0" value={cost} onChange={(e) => setCost(e.target.value)} className="tabular" />
          </Field>
        </div>

        <Field label="Menu description" htmlFor="rm-desc">
          <Textarea id="rm-desc" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Short description shown on order screens…" />
        </Field>

        {/* Modifier groups */}
        <div className="space-y-2 rounded-lg border border-line p-3">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-ink-800">Modifier groups</p>
            <span className="text-xs text-ink-400">{modifierGroupIds.length} selected</span>
          </div>
          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
            {biz.modifierGroups.map((g) => {
              const checked = modifierGroupIds.includes(g.id)
              return (
                <label
                  key={g.id}
                  className={cn(
                    'flex cursor-pointer items-start gap-2 rounded-md border px-2.5 py-2 text-xs transition-colors',
                    checked ? 'border-brand-500 bg-brand-50/50' : 'border-line hover:bg-ink-50',
                  )}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleModGroup(g.id)}
                    className="mt-0.5 accent-brand-500"
                  />
                  <div className="min-w-0">
                    <div className="font-medium text-ink-900">{g.name}</div>
                    <div className="text-[11px] text-ink-500">
                      {g.selection === 'single' ? 'Single' : 'Multi'} · {g.required ? 'Required' : 'Optional'} · {g.options.length} opts
                    </div>
                  </div>
                </label>
              )
            })}
          </div>
        </div>

        {/* Ingredient depletion */}
        {!trackStock && (
          <div className="space-y-2 rounded-lg border border-line p-3">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs font-semibold text-ink-800">Recipe ingredient depletion</p>
                <p className="text-[11px] text-ink-500">Stock ingredients deducted automatically when this dish is sold.</p>
              </div>
              <Button variant="outline" size="xs" onClick={addIngredientRef} disabled={!stockIngredients.length}>
                <Plus className="h-3 w-3" />
                Add
              </Button>
            </div>
            {ingredients.length === 0 ? (
              <p className="text-xs text-ink-400">No ingredients linked.</p>
            ) : (
              <div className="space-y-2">
                {ingredients.map((ref, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <Select
                      aria-label="Ingredient"
                      value={ref.productId}
                      onChange={(e) => {
                        const ing = stockIngredients.find((x) => x.id === e.target.value)
                        setIngredients((cur) =>
                          cur.map((r, i) => (i === idx ? { ...r, productId: e.target.value, unit: ing?.unit ?? r.unit } : r)),
                        )
                      }}
                      className="flex-1"
                    >
                      {stockIngredients.map((ing) => (
                        <option key={ing.id} value={ing.id}>
                          {ing.name} ({unitLabel(ing.unit, true)})
                        </option>
                      ))}
                    </Select>
                    <Input
                      aria-label="Quantity"
                      type="number"
                      step="0.01"
                      min="0"
                      value={ref.qty}
                      onChange={(e) =>
                        setIngredients((cur) => cur.map((r, i) => (i === idx ? { ...r, qty: parseFloat(e.target.value) || 0 } : r)))
                      }
                      className="w-20 tabular"
                    />
                    <span className="w-10 text-xs text-ink-500">{unitLabel(ref.unit, true)}</span>
                    <button
                      type="button"
                      aria-label="Remove ingredient"
                      onClick={() => setIngredients((cur) => cur.filter((_, i) => i !== idx))}
                      className="rounded p-1.5 text-ink-400 hover:bg-danger-50 hover:text-danger-600"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="space-y-3 border-t border-line pt-3">
          <Switch
            label="Track directly as bottled / packaged stock"
            description="Enable for cans, bottled beer or water tracked per unit instead of ingredients."
            checked={trackStock}
            onChange={setTrackStock}
          />
          <Switch label="Available on menu" description="Uncheck to 86 / temporarily hide this item from waiters." checked={active} onChange={setActive} />
        </div>
      </div>
    </Drawer>
  )
}

/* ================================================================== */
/* Restaurant Modifier Group Drawer                                    */
/* ================================================================== */

function ModifierGroupDrawer({ group, onClose }: { group: ModifierGroup | null; onClose: () => void }) {
  const mutate = useApp((s) => s.mutate)
  const isEdit = !!group

  const [name, setName] = useState(group?.name ?? '')
  const [selection, setSelection] = useState<'single' | 'multiple'>(group?.selection ?? 'single')
  const [required, setRequired] = useState(group?.required ?? false)
  const [options, setOptions] = useState<ModifierOption[]>(
    group?.options.length ? group.options.map((o) => ({ ...o })) : [{ id: uid('mo'), name: '', price: 0 }],
  )

  const handleSave = () => {
    const cleanOptions = options.filter((o) => o.name.trim()).map((o) => ({ ...o, name: o.name.trim(), price: round2(Math.max(0, o.price)) }))
    if (!name.trim()) {
      toast('Modifier group name is required', undefined, 'error')
      return
    }
    if (!cleanOptions.length) {
      toast('Add at least one option', undefined, 'error')
      return
    }
    mutate((draft) => {
      if (isEdit && group) {
        const target = draft.modifierGroups.find((g) => g.id === group.id)
        if (!target) return
        target.name = name.trim()
        target.selection = selection
        target.required = required
        target.options = cleanOptions
      } else {
        draft.modifierGroups.push({
          id: uid('mg'),
          name: name.trim(),
          selection,
          required,
          options: cleanOptions,
        })
      }
    })
    toast(isEdit ? 'Modifier group updated' : 'Modifier group created', name.trim())
    onClose()
  }

  const handleDelete = () => {
    if (!group) return
    mutate((draft) => {
      draft.modifierGroups = draft.modifierGroups.filter((g) => g.id !== group.id)
      for (const p of draft.products) {
        if (p.modifierGroupIds) p.modifierGroupIds = p.modifierGroupIds.filter((id) => id !== group.id)
      }
    })
    toast('Modifier group deleted', group.name, 'info')
    onClose()
  }

  return (
    <Drawer
      open
      onClose={onClose}
      title={isEdit ? `Edit ${group.name}` : 'New modifier group'}
      description="Define options waiters choose when adding items to an order."
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          {isEdit ? (
            <Button variant="ghost" size="sm" className="text-danger-600 hover:bg-danger-50" onClick={handleDelete}>
              <Trash2 className="h-3.5 w-3.5" />
              Delete
            </Button>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="primary" onClick={handleSave}>
              {isEdit ? 'Save group' : 'Create group'}
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        <Field label="Group name" htmlFor="mg-name" required>
          <Input id="mg-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Steak doneness, Pizza toppings" />
        </Field>

        <Field label="Selection type" htmlFor="mg-sel">
          <Select id="mg-sel" value={selection} onChange={(e) => setSelection(e.target.value as 'single' | 'multiple')}>
            <option value="single">Single choice (radio)</option>
            <option value="multiple">Multiple choice (checkboxes)</option>
          </Select>
        </Field>

        <Switch
          label="Required selection"
          description="Waiters must pick an option before sending the item to the kitchen."
          checked={required}
          onChange={setRequired}
        />

        <div className="space-y-2 rounded-lg border border-line p-3">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-ink-800">Options & surcharges</p>
            <Button
              variant="outline"
              size="xs"
              onClick={() => setOptions((cur) => [...cur, { id: uid('mo'), name: '', price: 0 }])}
            >
              <Plus className="h-3 w-3" />
              Add option
            </Button>
          </div>
          <div className="space-y-2">
            {options.map((opt, idx) => (
              <div key={opt.id} className="flex items-center gap-2">
                <Input
                  aria-label="Option name"
                  value={opt.name}
                  onChange={(e) => setOptions((cur) => cur.map((o, i) => (i === idx ? { ...o, name: e.target.value } : o)))}
                  placeholder="Option label"
                  className="flex-1"
                />
                <div className="relative w-24">
                  <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-ink-400">+$</span>
                  <Input
                    aria-label="Extra price"
                    type="number"
                    step="0.1"
                    min="0"
                    value={opt.price}
                    onChange={(e) =>
                      setOptions((cur) => cur.map((o, i) => (i === idx ? { ...o, price: parseFloat(e.target.value) || 0 } : o)))
                    }
                    className="pl-7 tabular"
                  />
                </div>
                <button
                  type="button"
                  aria-label="Remove option"
                  disabled={options.length <= 1}
                  onClick={() => setOptions((cur) => cur.filter((_, i) => i !== idx))}
                  className="rounded p-1.5 text-ink-400 hover:bg-danger-50 hover:text-danger-600 disabled:opacity-30"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>
    </Drawer>
  )
}

/* ================================================================== */
/* Boutique Style & Variant Matrix Drawer                              */
/* ================================================================== */

function BoutiqueStyleDrawer({ product, onClose }: { product: Product | null; onClose: () => void }) {
  const biz = useBiz()
  const mutate = useApp((s) => s.mutate)
  const isEdit = !!product

  const [name, setName] = useState(product?.name ?? '')
  const [brand, setBrand] = useState(product?.brand ?? 'Ndoro Studio')
  const [categoryId, setCategoryId] = useState(product?.categoryId ?? biz.categories[0]?.id ?? 'bc_dresses')
  const [supplierId, setSupplierId] = useState(product?.supplierId ?? biz.suppliers[0]?.id ?? '')
  const [sku, setSku] = useState(product?.sku ?? `NT-${String.fromCharCode(65 + (biz.products.length % 26))}ST`)
  const [price, setPrice] = useState(String(product?.price ?? '45'))
  const [cost, setCost] = useState(String(product?.cost ?? '18'))
  const [reorderLevel, setReorderLevel] = useState(String(product?.reorderLevel ?? 2))
  const [active, setActive] = useState(product?.active ?? true)
  const [description, setDescription] = useState(product?.description ?? '')

  const [sizes, setSizes] = useState<string[]>(product?.sizes ?? ['S', 'M', 'L'])
  const [sizeInput, setSizeInput] = useState((product?.sizes ?? ['S', 'M', 'L']).join(', '))
  const [colors, setColors] = useState<string[]>(product?.colors ?? ['Terracotta', 'Black'])
  const [customColor, setCustomColor] = useState('')
  const [variants, setVariants] = useState<ProductVariant[]>(() => product?.variants?.map((v) => ({ ...v, stock: { ...v.stock } })) ?? [])

  const syncVariants = (nextSizes: string[], nextColors: string[], baseSku: string) => {
    setVariants((prev) => {
      const byKey = new Map(prev.map((v) => [`${v.color}__${v.size}`, v]))
      const rebuilt: ProductVariant[] = []
      let seq = 1
      for (const color of nextColors) {
        for (const size of nextSizes) {
          const existing = byKey.get(`${color}__${size}`)
          if (existing) {
            rebuilt.push(existing)
          } else {
            const stock: Record<string, number> = {}
            for (const b of biz.shops) stock[b.id] = 0
            const cAbbr = abbrToken(color)
            const sClean = size.replace(/\s+/g, '').toUpperCase()
            rebuilt.push({
              id: `${product?.id ?? 'new'}__${cAbbr}_${sClean}_${seq}`,
              size,
              color,
              sku: `${baseSku.trim() || 'NT-STY'}-${cAbbr}-${sClean}`,
              barcode: generateRandomEan13(),
              stock,
            })
          }
          seq++
        }
      }
      return rebuilt
    })
  }

  // Ensure new styles start with an initialized matrix
  useEffect(() => {
    if (!isEdit && variants.length === 0) {
      syncVariants(sizes, colors, sku)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const applySizeList = (next: string[]) => {
    const unique = [...new Set(next.map((s) => s.trim()).filter(Boolean))]
    setSizes(unique)
    setSizeInput(unique.join(', '))
    syncVariants(unique, colors, sku)
  }

  const toggleSizeChip = (sz: string) => {
    const next = sizes.includes(sz) ? sizes.filter((s) => s !== sz) : [...sizes, sz]
    applySizeList(next)
  }

  const handleSizeTextChange = (val: string) => {
    setSizeInput(val)
    const parsed = [...new Set(val.split(',').map((s) => s.trim()).filter(Boolean))]
    setSizes(parsed)
    syncVariants(parsed, colors, sku)
  }

  const toggleColor = (c: string) => {
    const next = colors.includes(c) ? colors.filter((x) => x !== c) : [...colors, c]
    setColors(next)
    syncVariants(sizes, next, sku)
  }

  const addCustomColor = () => {
    const c = customColor.trim()
    if (!c) return
    if (!colors.includes(c)) {
      const next = [...colors, c]
      setColors(next)
      syncVariants(sizes, next, sku)
    }
    setCustomColor('')
  }

  const updateVariantStock = (variantId: string, brId: string, val: string) => {
    const q = Math.max(0, parseInt(val, 10) || 0)
    setVariants((cur) => cur.map((v) => (v.id === variantId ? { ...v, stock: { ...v.stock, [brId]: q } } : v)))
  }

  const updateVariantField = (variantId: string, field: 'sku' | 'barcode', val: string) => {
    setVariants((cur) => cur.map((v) => (v.id === variantId ? { ...v, [field]: val } : v)))
  }

  const handleSave = () => {
    if (!name.trim()) {
      toast('Style name is required', undefined, 'error')
      return
    }
    if (!sizes.length || !colors.length || !variants.length) {
      toast('Select at least one size and one colour', 'Boutique styles must define a size × colour variant matrix.', 'error')
      return
    }
    const numPrice = round2(parseFloat(price) || 0)
    const numCost = round2(parseFloat(cost) || 0)
    mutate((draft) => {
      if (isEdit && product) {
        const t = draft.products.find((x) => x.id === product.id)
        if (!t) return
        t.name = name.trim()
        t.brand = brand.trim() || undefined
        t.categoryId = categoryId
        t.supplierId = supplierId || undefined
        t.sku = sku.trim()
        t.price = numPrice
        t.cost = numCost
        t.reorderLevel = Math.max(0, Number(reorderLevel) || 0)
        t.active = active
        t.description = description.trim() || undefined
        t.sizes = sizes
        t.colors = colors
        t.variants = variants
      } else {
        const id = uid('style')
        draft.products.unshift({
          id,
          name: name.trim(),
          brand: brand.trim() || undefined,
          categoryId,
          supplierId: supplierId || undefined,
          sku: sku.trim() || `NT-${draft.products.length + 10}`,
          description: description.trim() || undefined,
          price: numPrice,
          cost: numCost,
          unit: 'each',
          stock: {},
          reorderLevel: Math.max(0, Number(reorderLevel) || 0),
          reorderQty: Math.max(2, (Number(reorderLevel) || 2) * 3),
          trackStock: true,
          active,
          sizes,
          colors,
          variants: variants.map((v, i) => ({ ...v, id: `${id}__${abbrToken(v.color)}_${v.size.replace(/\s+/g, '')}_${i}` })),
        })
      }
    })
    toast(isEdit ? 'Style & variants updated' : 'Style created', `${name.trim()} (${variants.length} variants)`)
    onClose()
  }

  const totalUnits = variants.reduce((s, v) => s + Object.values(v.stock).reduce((a, b) => a + b, 0), 0)

  return (
    <Drawer
      open
      onClose={onClose}
      title={isEdit ? `${product.name} · Variants` : 'Add boutique style'}
      description="One style generates a size × colour variant matrix with individual SKUs, EAN-13 barcodes and shop stock."
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <span className="text-xs text-ink-500 tabular">
            {variants.length} variants · {totalUnits} total units
          </span>
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="primary" onClick={handleSave}>
              {isEdit ? 'Save style' : 'Create style'}
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        {/* Preview header */}
        <div className="flex items-center gap-3 rounded-lg border border-line bg-ink-50/50 p-3">
          <ProductThumb product={{ name: name || 'New Style', categoryId, colors }} size="md" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-semibold text-ink-900">{name || 'Untitled style'}</div>
            <div className="text-xs text-ink-500">
              {brand || 'House brand'} · {sizes.length} sizes × {colors.length} colours = {variants.length} variants
            </div>
          </div>
          <Badge tone="brand" className="tabular">
            {money(parseFloat(price) || 0)}
          </Badge>
        </div>

        {/* Core style fields */}
        <Field label="Style name" htmlFor="bs-name" required>
          <Input id="bs-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Chiedza Wrap Dress" />
        </Field>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Brand" htmlFor="bs-brand">
            <Input id="bs-brand" value={brand} onChange={(e) => setBrand(e.target.value)} placeholder="Ndoro Studio" />
          </Field>
          <Field label="Category" htmlFor="bs-cat">
            <Select id="bs-cat" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              {biz.categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        <div className="grid grid-cols-3 gap-3">
          <Field label="Style SKU prefix" htmlFor="bs-sku">
            <Input id="bs-sku" value={sku} onChange={(e) => setSku(e.target.value)} className="font-mono" />
          </Field>
          <Field label="Cost (USD)" htmlFor="bs-cost">
            <Input id="bs-cost" type="number" step="0.5" min="0" value={cost} onChange={(e) => setCost(e.target.value)} className="tabular" />
          </Field>
          <Field label="Retail price" htmlFor="bs-price" required>
            <Input id="bs-price" type="number" step="0.5" min="0" value={price} onChange={(e) => setPrice(e.target.value)} className="tabular" />
          </Field>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Supplier" htmlFor="bs-sup">
            <Select id="bs-sup" value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
              <option value="">None</option>
              {biz.suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Reorder level (per variant)" htmlFor="bs-reorder">
            <Input id="bs-reorder" type="number" min="0" value={reorderLevel} onChange={(e) => setReorderLevel(e.target.value)} className="tabular" />
          </Field>
        </div>

        {/* Sizes selector */}
        <div className="space-y-2 rounded-lg border border-line p-3">
          <Field
            label={`Sizes (${sizes.length})`}
            htmlFor="bs-sizes"
            hint="Toggle quick chips below or type comma-separated sizes."
          >
            <Input
              id="bs-sizes"
              value={sizeInput}
              onChange={(e) => handleSizeTextChange(e.target.value)}
              placeholder="XS, S, M, L, XL"
            />
          </Field>
          <div className="flex flex-wrap gap-1.5 pt-1">
            {SIZE_PRESETS.map((sz) => {
              const activeChip = sizes.includes(sz)
              return (
                <button
                  key={sz}
                  type="button"
                  onClick={() => toggleSizeChip(sz)}
                  className={cn(
                    'rounded-md border px-2 py-0.5 text-xs font-medium transition-colors',
                    activeChip
                      ? 'border-brand-500 bg-brand-50 text-brand-700'
                      : 'border-line bg-surface text-ink-600 hover:bg-ink-50',
                  )}
                >
                  {sz}
                </button>
              )
            })}
          </div>
        </div>

        {/* Colours selector */}
        <div className="space-y-2 rounded-lg border border-line p-3">
          <p className="text-xs font-semibold text-ink-800">Colours ({colors.length})</p>
          <div className="flex flex-wrap gap-1.5">
            {Object.entries(COLOR_SWATCHES).map(([colorName, hex]) => {
              const selected = colors.includes(colorName)
              return (
                <button
                  key={colorName}
                  type="button"
                  onClick={() => toggleColor(colorName)}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-medium transition-colors',
                    selected
                      ? 'border-brand-500 bg-brand-50 text-brand-800'
                      : 'border-line bg-surface text-ink-600 hover:bg-ink-50',
                  )}
                >
                  <span
                    className="h-3 w-3 shrink-0 rounded-full border border-ink-300/70"
                    style={{ backgroundColor: hex }}
                  />
                  {colorName}
                </button>
              )
            })}
          </div>
          <div className="flex gap-1.5 pt-1">
            <Input
              aria-label="Custom colour name"
              value={customColor}
              onChange={(e) => setCustomColor(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addCustomColor() } }}
              placeholder="Add custom colour…"
              className="h-8 text-xs"
            />
            <Button variant="outline" size="xs" onClick={addCustomColor}>
              Add colour
            </Button>
          </div>
        </div>

        {/* Auto-generated Variant Matrix */}
        <div className="space-y-2 rounded-lg border border-line p-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-ink-800">Variant matrix ({variants.length})</p>
              <p className="text-[11px] text-ink-500">Auto-generated size × colour SKUs, barcodes & shop stock.</p>
            </div>
            <Button
              variant="ghost"
              size="xs"
              onClick={() =>
                setVariants((cur) =>
                  cur.map((v) => ({
                    ...v,
                    sku: `${sku.trim() || 'NT-STY'}-${abbrToken(v.color)}-${v.size.replace(/\s+/g, '').toUpperCase()}`,
                  })),
                )
              }
            >
              <RefreshCw className="h-3 w-3" />
              Sync SKUs
            </Button>
          </div>

          {variants.length === 0 ? (
            <p className="py-4 text-center text-xs text-ink-400">Pick at least one size and one colour to generate variants.</p>
          ) : (
            <div className="max-h-72 overflow-auto rounded-md border border-line scrollbar-thin">
              <table className="w-full border-collapse text-left text-xs">
                <thead className="sticky top-0 bg-ink-50 text-[11px] font-medium text-ink-600">
                  <tr className="border-b border-line">
                    <th className="px-2.5 py-2">Variant</th>
                    <th className="px-2 py-2">SKU &amp; EAN-13</th>
                    {biz.shops.map((b) => (
                      <th key={b.id} className="px-2 py-2 text-right whitespace-nowrap">
                        {b.code}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {variants.map((v) => (
                    <tr key={v.id} className="bg-surface">
                      <td className="px-2.5 py-2 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span
                            className="h-2.5 w-2.5 shrink-0 rounded-full border border-ink-300/70"
                            style={{ backgroundColor: COLOR_SWATCHES[v.color] ?? '#6b7280' }}
                          />
                          <span className="font-medium text-ink-900">{v.size}</span>
                          <span className="text-ink-500">· {v.color}</span>
                        </div>
                      </td>
                      <td className="px-2 py-1.5">
                        <input
                          aria-label={`SKU for ${v.size} ${v.color}`}
                          value={v.sku}
                          onChange={(e) => updateVariantField(v.id, 'sku', e.target.value)}
                          className="w-full min-w-[115px] rounded border border-transparent bg-transparent px-1 py-0.5 font-mono text-[11px] text-ink-800 hover:border-line focus:border-brand-500 focus:bg-surface focus:outline-none"
                        />
                        <input
                          aria-label={`Barcode for ${v.size} ${v.color}`}
                          value={v.barcode}
                          onChange={(e) => updateVariantField(v.id, 'barcode', e.target.value)}
                          className="w-full min-w-[115px] rounded border border-transparent bg-transparent px-1 py-0.5 font-mono text-[10px] text-ink-400 hover:border-line focus:border-brand-500 focus:bg-surface focus:outline-none"
                        />
                      </td>
                      {biz.shops.map((b) => (
                        <td key={b.id} className="px-1.5 py-1.5 text-right">
                          <input
                            aria-label={`${b.name} stock for ${v.size} ${v.color}`}
                            type="number"
                            min="0"
                            value={v.stock[b.id] ?? 0}
                            onChange={(e) => updateVariantStock(v.id, b.id, e.target.value)}
                            className="h-7 w-14 rounded border border-line-strong bg-surface px-1.5 text-right text-xs tabular text-ink-900 focus:border-brand-500 focus:outline-none"
                          />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <Field label="Style notes" htmlFor="bs-desc">
          <Textarea id="bs-desc" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Fabric, fit and care notes…" />
        </Field>

        <div className="border-t border-line pt-3">
          <Switch label="Active in collection" description="Visible on Boutique POS terminals." checked={active} onChange={setActive} />
        </div>
      </div>
    </Drawer>
  )
}
