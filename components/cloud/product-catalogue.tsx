'use client'

import { useMemo, useState, type ChangeEvent } from 'react'
import { Barcode, Grid2X2, ImagePlus, List, PackagePlus, Search, Tag } from 'lucide-react'
import { useApp, useBiz } from '@/lib/store'
import { unitLabel } from '@/lib/format'
import { uid, round2 } from '@/lib/utils'
import type { GlobalCatalogueProduct, Product, Unit } from '@/lib/types'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Drawer } from '@/components/ui/dialog'
import { Field, Input, Select, Textarea } from '@/components/ui/input'
import { ProductThumb } from '@/components/ui/product-thumb'
import { toast } from '@/components/ui/feedback'

const units: Unit[] = ['each', 'kg', 'g', 'litre', 'ml', 'pack', 'dozen', 'portion', 'bottle']

type CatalogueSource = { reference: GlobalCatalogueProduct; source: Product }

export function ProductCatalogue({ onClose }: { onClose: () => void }) {
  const biz = useBiz()
  const mutate = useApp((s) => s.mutate)
  const [mode, setMode] = useState<'catalogue' | 'custom'>('catalogue')
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('all')
  const [brandFilter, setBrandFilter] = useState('all')
  const [sizeFilter, setSizeFilter] = useState('all')
  const [sortBy, setSortBy] = useState<'name' | 'category' | 'size'>('name')
  const [view, setView] = useState<'grid' | 'list'>('grid')
  const [selected, setSelected] = useState<CatalogueSource | null>(null)
  const [selectedVariantId, setSelectedVariantId] = useState('')
  const [selectedModifierIds, setSelectedModifierIds] = useState<string[]>([])
  const [shopId, setShopId] = useState(biz.shops[0]?.id ?? '')
  const [cost, setCost] = useState('')
  const [price, setPrice] = useState('')
  const [openingQty, setOpeningQty] = useState('')
  const [reorderLevel, setReorderLevel] = useState('5')
  const [customName, setCustomName] = useState('')
  const [customCategory, setCustomCategory] = useState(biz.categories[0]?.id ?? '')
  const [customBrand, setCustomBrand] = useState('')
  const [customSku, setCustomSku] = useState('')
  const [customBarcode, setCustomBarcode] = useState('')
  const [customUnit, setCustomUnit] = useState<Unit>('each')
  const [customPrice, setCustomPrice] = useState('')
  const [customCost, setCustomCost] = useState('')
  const [customQty, setCustomQty] = useState('')
  const [customImage, setCustomImage] = useState('')
  const [customImageName, setCustomImageName] = useState('')
  const [description, setDescription] = useState('')

  const catalogue = useMemo<CatalogueSource[]>(() => biz.products
    .filter((p) => !p.isIngredient && !p.productOrigin)
    .map((product) => {
      const source = {
        ...product,
        image: product.image?.startsWith('/products/') ? undefined : product.image,
        brand: product.brand ?? (product.name.startsWith('Coca-Cola ') ? 'Coca-Cola' : undefined),
      }
      return {
        source,
        reference: {
          id: `perus-${source.id}`,
          name: source.name,
          brand: source.brand,
          description: source.description,
          categoryId: source.categoryId,
          image: source.image,
          barcode: source.barcode,
          unit: source.unit,
          size: source.name.match(/\b\d+(?:\.\d+)?\s?(?:ml|l|kg|g|oz|s)\b/i)?.[0],
          attributes: source.colors?.length ? { colours: source.colors.join(', ') } : undefined,
          variants: source.variants?.map((variant) => ({ id: variant.id, size: variant.size, color: variant.color, sku: variant.sku, barcode: variant.barcode || undefined })),
          status: 'active' as const,
        },
      }
    }), [biz.products, biz.business.industry])

  const brands = useMemo(() => [...new Set(catalogue.map(({ reference }) => reference.brand).filter((value): value is string => Boolean(value)))].sort(), [catalogue])
  const sizes = useMemo(() => [...new Set(catalogue.flatMap(({ reference, source }) => [reference.size, ...(source.sizes ?? []), ...(source.variants?.map((variant) => variant.size) ?? [])]).filter((value): value is string => Boolean(value)))].sort(), [catalogue])
  const filtered = useMemo(() => {
    const term = query.trim().toLocaleLowerCase()
    return catalogue.filter(({ reference, source }) => {
      if (category !== 'all' && reference.categoryId !== category) return false
      if (brandFilter !== 'all' && reference.brand !== brandFilter) return false
      if (sizeFilter !== 'all' && reference.size !== sizeFilter && !source.sizes?.includes(sizeFilter) && !source.variants?.some((variant) => variant.size === sizeFilter)) return false
      if (!term) return true
      const catName = biz.categories.find((item) => item.id === reference.categoryId)?.name ?? ''
      return [reference.name, reference.brand, reference.barcode, source.sku, catName, reference.size, ...(reference.variants?.map((variant) => `${variant.size} ${variant.color} ${variant.sku} ${variant.barcode ?? ''}`) ?? [])]
        .some((value) => value?.toLocaleLowerCase().includes(term))
    }).sort((a, b) => {
      if (sortBy === 'category') return (biz.categories.find((item) => item.id === a.reference.categoryId)?.name ?? '').localeCompare(biz.categories.find((item) => item.id === b.reference.categoryId)?.name ?? '')
      if (sortBy === 'size') return (a.reference.size ?? '').localeCompare(b.reference.size ?? '')
      return a.reference.name.localeCompare(b.reference.name)
    })
  }, [catalogue, query, category, brandFilter, sizeFilter, sortBy, biz.categories])

  const chooseProduct = (item: CatalogueSource) => {
    setSelected(item)
    setSelectedVariantId('')
    setSelectedModifierIds(item.source.modifierGroupIds ?? [])
    setCost(String(round2(item.source.cost)))
    setPrice(String(round2(item.source.price)))
    setOpeningQty('1')
    setReorderLevel(String(item.source.reorderLevel))
  }

  const saveCatalogueItem = () => {
    if (!selected || !shopId) return
    if (selected.source.variants?.length && !selectedVariantId) {
      toast('Choose a variant', 'Select the exact size and colour before adding it to stock.', 'error')
      return
    }
    const qty = isRestaurant ? 0 : Math.max(0, round2(Number(openingQty) || 0))
    const newProduct: Product = {
      ...selected.source,
      id: uid('prod'),
      name: selected.reference.name,
      categoryId: selected.reference.categoryId,
      catalogueProductId: selected.reference.id,
      productOrigin: 'catalogue',
      modifierGroupIds: isRestaurant ? selectedModifierIds : selected.source.modifierGroupIds,
      sku: `${biz.business.code}-${String(Date.now()).slice(-6)}`,
      barcode: selected.reference.barcode,
      cost: Math.max(0, round2(Number(cost) || 0)),
      price: Math.max(0, round2(Number(price) || 0)),
      stock: Object.fromEntries(biz.shops.map((shop) => [shop.id, shop.id === shopId ? qty : 0])),
      variants: selected.source.variants?.map((variant) => ({
        ...variant,
        stock: Object.fromEntries(biz.shops.map((shop) => [shop.id, shop.id === shopId && variant.id === selectedVariantId ? qty : 0])),
      })),
      reorderLevel: Math.max(0, Number(reorderLevel) || 0),
      reorderQty: Math.max(0, (Number(reorderLevel) || 0) * 3),
      supplierId: undefined,
      active: true,
      trackStock: isRestaurant ? false : selected.source.trackStock,
    }
    mutate((draft) => {
      draft.products.unshift(newProduct)
      if (qty > 0) draft.stockMovements.unshift({
        id: uid('mv'), productId: newProduct.id, shopId, type: 'adjustment', qty,
        balanceAfter: qty, reason: 'Opening stock from Perus catalogue', userId: draft.employees[0]?.id ?? 'unknown',
        createdAt: new Date().toISOString(), sync: 'synced',
      })
    })
      toast(isRestaurant ? 'Menu item added' : 'Added to shop inventory', `${newProduct.name} · ${biz.shops.find((shop) => shop.id === shopId)?.name ?? 'Selected shop'}`)

    onClose()
  }

  const setUploadedImage = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0]
    if (!file) return
    if (!file.type.startsWith('image/')) {
      toast('Choose an image file', 'Please select a PNG, JPEG, or WebP image.', 'error')
      return
    }
    if (file.size > 5 * 1024 * 1024) {
      toast('Image is too large', 'Choose an image under 5 MB for this prototype.', 'error')
      return
    }
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setCustomImage(reader.result)
        setCustomImageName(file.name)
      }
    }
    reader.readAsDataURL(file)
  }

  const saveCustomProduct = () => {
    if (!customName.trim() || !shopId) {
      toast('Product name is required', undefined, 'error')
      return
    }
    const qty = isRestaurant ? 0 : Math.max(0, round2(Number(customQty) || 0))
    const item: Product = {
      id: uid('prod'), name: customName.trim(), categoryId: customCategory,
      sku: customSku.trim() || `${biz.business.code}-${String(Date.now()).slice(-6)}`,
      barcode: customBarcode.trim() || undefined, brand: customBrand.trim() || undefined,
      description: description.trim() || undefined, image: customImage || undefined,
      price: Math.max(0, round2(Number(customPrice) || 0)), cost: Math.max(0, round2(Number(customCost) || 0)),
      unit: customUnit, stock: Object.fromEntries(biz.shops.map((shop) => [shop.id, shop.id === shopId ? (isRestaurant ? 0 : qty) : 0])),
      reorderLevel: 5, reorderQty: 15, trackStock: !isRestaurant, active: true, productOrigin: 'custom',
    }
    mutate((draft) => {
      draft.products.unshift(item)
      if (qty > 0) draft.stockMovements.unshift({
        id: uid('mv'), productId: item.id, shopId, type: 'adjustment', qty, balanceAfter: qty,
        reason: 'Opening stock for custom product', userId: draft.employees[0]?.id ?? 'unknown',
        createdAt: new Date().toISOString(), sync: 'synced',
      })
    })
    toast(isRestaurant ? 'Menu item created' : 'Custom product created', `${item.name} added to ${biz.shops.find((shop) => shop.id === shopId)?.name ?? 'shop'}.`)
    onClose()
  }

  const isRestaurant = biz.business.industry === 'restaurant'
  const isBoutique = biz.business.industry === 'boutique'

  return (
    <Drawer
      open
      onClose={onClose}
      title={selected ? isRestaurant ? 'Review menu item' : 'Review product & add to stock' : mode === 'custom' ? 'Create custom product' : 'Perus product catalogue'}
      description={selected ? isRestaurant ? 'Reuse menu details and set this shop’s price and modifiers. Ingredients stay separate.' : 'Catalogue details are reused. Configure this shop’s own prices and opening stock.' : 'Find a shared reference or create a business-only item.'}
      footer={selected ? <><Button variant="outline" onClick={() => setSelected(null)}>Back to results</Button><Button variant="primary" onClick={saveCatalogueItem}><PackagePlus className="h-4 w-4" />{isRestaurant ? 'Add menu item' : 'Add to stock'}</Button></> : mode === 'custom' ? <><Button variant="outline" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={saveCustomProduct}><PackagePlus className="h-4 w-4" />{isRestaurant ? 'Create menu item' : 'Create product'}</Button></> : <Button variant="outline" onClick={onClose}>Close catalogue</Button>}
    >
      {selected ? (
        <div className="space-y-5">
          <div className="flex gap-4 rounded-lg border border-line bg-ink-50/40 p-4">
            <div className="flex h-32 w-32 shrink-0 items-center justify-center rounded-md bg-surface">
              <ProductThumb product={selected.source} size="lg" className="h-24 w-24 border-0 bg-transparent" />
            </div>
            <div className="min-w-0 py-1">
              <Badge tone="brand">Perus catalogue</Badge>
              <h2 className="mt-2 text-lg font-semibold leading-snug text-ink-900">{selected.reference.name}</h2>
              <p className="mt-1 text-sm text-ink-600">{selected.reference.brand || 'Unbranded'} · {biz.categories.find((item) => item.id === selected.reference.categoryId)?.name}</p>
              <p className="mt-1 text-xs text-ink-500">{selected.reference.size || unitLabel(selected.reference.unit)}{selected.reference.barcode ? ` · ${selected.reference.barcode}` : ' · No catalogue barcode'}</p>
              <p className="mt-2 text-xs text-ink-500">This reference does not set your shop’s selling price or stock quantity.</p>
            </div>
          </div>
          <section className="space-y-3">
            <h3 className="text-sm font-semibold text-ink-900">Shop-specific inventory</h3>
            <Field label="Shop" htmlFor="catalog-shop" required>
              <Select id="catalog-shop" value={shopId} onChange={(event) => setShopId(event.target.value)}>
                {biz.shops.map((shop) => <option key={shop.id} value={shop.id}>{shop.name}</option>)}
              </Select>
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Buying price" htmlFor="catalog-cost"><Input id="catalog-cost" type="number" min="0" step="0.01" value={cost} onChange={(event) => setCost(event.target.value)} /></Field>
              <Field label="Selling price" htmlFor="catalog-price"><Input id="catalog-price" type="number" min="0" step="0.01" value={price} onChange={(event) => setPrice(event.target.value)} /></Field>
              {!isRestaurant && <Field label="Opening quantity" htmlFor="catalog-qty"><Input id="catalog-qty" type="number" min="0" step={selected.reference.unit === 'kg' ? '0.1' : '1'} value={openingQty} onChange={(event) => setOpeningQty(event.target.value)} /></Field>}
              {!isRestaurant && <Field label="Reorder level" htmlFor="catalog-reorder"><Input id="catalog-reorder" type="number" min="0" value={reorderLevel} onChange={(event) => setReorderLevel(event.target.value)} /></Field>}
            </div>
            {selected.source.variants?.length ? (
              <fieldset className="rounded-md border border-line p-3">
                <legend className="px-1 text-xs font-semibold text-ink-700">Choose exact size and colour</legend>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {selected.source.variants.map((variant) => (
                    <label key={variant.id} className={`flex cursor-pointer items-start gap-2 rounded-md border p-2.5 ${selectedVariantId === variant.id ? 'border-brand-500 bg-brand-50' : 'border-line bg-surface'}`}>
                      <input type="radio" name="catalogue-variant" value={variant.id} checked={selectedVariantId === variant.id} onChange={() => setSelectedVariantId(variant.id)} className="mt-0.5 accent-brand-600" />
                      <span className="min-w-0 flex-1"><span className="block text-xs font-medium text-ink-900">{variant.size} · {variant.color}</span><span className="mt-0.5 block truncate font-mono text-[10px] text-ink-500">SKU {variant.sku} · {variant.barcode || 'No barcode'}</span></span>
                      {selectedVariantId === variant.id && <Badge tone="brand">Selected</Badge>}
                    </label>
                  ))}
                </div>
              </fieldset>
            ) : null}
            {isRestaurant && biz.modifierGroups.length > 0 && (
              <fieldset className="rounded-md border border-line p-3">
                <legend className="px-1 text-xs font-semibold text-ink-700">Menu modifiers</legend>
                <div className="flex flex-col gap-2">
                  {biz.modifierGroups.map((group) => <label key={group.id} className="flex items-center gap-2 text-xs text-ink-700"><input type="checkbox" checked={selectedModifierIds.includes(group.id)} onChange={(event) => setSelectedModifierIds((current) => event.target.checked ? [...current, group.id] : current.filter((id) => id !== group.id))} className="accent-brand-600" />{group.name}<span className="text-ink-400">{group.options.length} options</span></label>)}
                </div>
              </fieldset>
            )}
            {isRestaurant && <p className="rounded-md bg-info-50 p-3 text-xs leading-relaxed text-info-700">Menu items remain distinct from ingredients. This adds the menu item and selected modifier groups; it does not receive ingredient stock.</p>}
            {isBoutique && <p className="text-xs leading-relaxed text-ink-500">Select the product reference first. Per-size and colour stock can be configured in the style editor.</p>}
          </section>
        </div>
      ) : mode === 'catalogue' ? (
        <div className="space-y-4">
          <div className="flex gap-2 rounded-lg border border-line bg-ink-50/40 p-1">
            <button type="button" onClick={() => setMode('catalogue')} className="flex-1 rounded-md bg-surface px-3 py-2 text-sm font-semibold text-ink-900 shadow-xs" aria-current="page">Perus catalogue</button>
            <button type="button" onClick={() => setMode('custom')} className="flex-1 rounded-md px-3 py-2 text-sm font-medium text-ink-600 hover:bg-surface" >Create custom product</button>
          </div>
          <div className="flex flex-wrap gap-2">
            <label className="relative min-w-[220px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-400" aria-hidden="true" />
              <input aria-label="Search catalogue by name, brand, barcode, SKU, category or variant" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Name, brand, barcode, SKU or variant…" className="h-10 w-full rounded-md border border-line-strong bg-surface pl-9 pr-3 text-sm text-ink-900 placeholder:text-ink-400" />
            </label>
            <Select aria-label="Filter catalogue by category" value={category} onChange={(event) => setCategory(event.target.value)} className="w-auto min-w-36">
              <option value="all">All categories</option>{biz.categories.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </Select>
            <Select aria-label="Filter catalogue by brand" value={brandFilter} onChange={(event) => setBrandFilter(event.target.value)} className="w-auto min-w-32">
              <option value="all">All brands</option>{brands.map((brand) => <option key={brand} value={brand}>{brand}</option>)}
            </Select>
            <Select aria-label="Filter catalogue by product size" value={sizeFilter} onChange={(event) => setSizeFilter(event.target.value)} className="w-auto min-w-28">
              <option value="all">All sizes</option>{sizes.map((size) => <option key={size} value={size}>{size}</option>)}
            </Select>
            <Select aria-label="Sort catalogue" value={sortBy} onChange={(event) => setSortBy(event.target.value as typeof sortBy)} className="w-auto min-w-28">
              <option value="name">Name A–Z</option><option value="category">Category</option><option value="size">Size</option>
            </Select>
            <div className="flex rounded-md border border-line bg-surface p-1" role="group" aria-label="Catalogue layout">
              <button type="button" onClick={() => setView('grid')} aria-label="Grid view" aria-pressed={view === 'grid'} className={`rounded p-1.5 ${view === 'grid' ? 'bg-ink-100 text-ink-900' : 'text-ink-500'}`}><Grid2X2 className="size-4" /></button>
              <button type="button" onClick={() => setView('list')} aria-label="List view" aria-pressed={view === 'list'} className={`rounded p-1.5 ${view === 'list' ? 'bg-ink-100 text-ink-900' : 'text-ink-500'}`}><List className="size-4" /></button>
            </div>
          </div>
          <div className="flex items-center justify-between text-xs text-ink-500"><span>{filtered.length} reference products</span><span className="inline-flex items-center gap-1"><span className="size-1.5 rounded-full bg-success-600" />Demo catalogue · images are category artwork</span></div>
          {filtered.length ? (
            <div className={view === 'grid' ? 'grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3' : 'flex flex-col gap-2'}>
              {filtered.map(({ reference, source }) => {
                const categoryName = biz.categories.find((item) => item.id === reference.categoryId)?.name ?? 'Uncategorised'
                return view === 'grid' ? (
                  <button key={reference.id} type="button" onClick={() => chooseProduct({ reference, source })} className="group overflow-hidden rounded-lg border border-line bg-surface text-left transition hover:border-brand-300 hover:shadow-md focus-visible:outline-2 focus-visible:outline-brand-500">
                    <div className="relative flex h-40 items-center justify-center bg-ink-50/70">
                      <ProductThumb product={source} size="lg" className="h-28 w-28 rounded-xl" />
                      <span className="absolute left-3 top-3"><Badge tone="neutral">{categoryName}</Badge></span>
                      <span className="absolute bottom-3 right-3 rounded-full bg-surface/90 px-2 py-1 text-[11px] font-medium text-ink-500">{reference.image ? 'Product image' : 'Category artwork'}</span>
                    </div>
                    <div className="p-3.5">
                      <div className="flex items-start justify-between gap-3"><div className="min-w-0"><h3 className="truncate text-sm font-semibold text-ink-900">{reference.name}</h3><p className="mt-1 truncate text-xs text-ink-500">{reference.brand || 'Unbranded'}{reference.size ? ` · ${reference.size}` : ` · ${unitLabel(reference.unit)}`}</p></div><span className="rounded-md bg-brand-50 p-2 text-brand-700 transition group-hover:bg-brand-500 group-hover:text-white"><PackagePlus className="size-4" /></span></div>
                      <div className="mt-3 flex items-center justify-between gap-2 border-t border-line pt-2.5 text-[11px] text-ink-500"><span className="inline-flex min-w-0 items-center gap-1 truncate font-mono">{reference.barcode ? <><Barcode className="size-3.5 shrink-0" />{reference.barcode}</> : 'Barcode not provided'}</span><span>{source.variants?.length ? `${source.variants.length} variants` : 'Select to add'}</span></div>
                    </div>
                  </button>
                ) : (
                  <button key={reference.id} type="button" onClick={() => chooseProduct({ reference, source })} className="flex items-center gap-3 rounded-lg border border-line bg-surface p-2.5 text-left transition hover:border-brand-300 hover:bg-ink-50/30">
                    <div className="flex size-16 shrink-0 items-center justify-center rounded-md bg-ink-50"><ProductThumb product={source} size="md" className="border-0 bg-transparent" /></div>
                    <div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold text-ink-900">{reference.name}</p><p className="mt-0.5 text-xs text-ink-500">{reference.brand || 'Unbranded'} · {categoryName} · {reference.size || unitLabel(reference.unit)}</p><p className="mt-1 truncate font-mono text-[11px] text-ink-400">{reference.barcode || 'No barcode provided'} · SKU {source.sku}</p></div>
                    <PackagePlus className="mr-2 size-4 shrink-0 text-brand-600" />
                  </button>
                )
              })}
            </div>
          ) : <div className="rounded-lg border border-dashed border-line-strong p-10 text-center"><Search className="mx-auto size-6 text-ink-300" /><p className="mt-2 text-sm font-medium text-ink-800">No matching products</p><p className="mt-1 text-xs text-ink-500">Try a different term or create a custom product.</p><Button variant="outline" size="sm" className="mt-4" onClick={() => setMode('custom')}>Create custom product</Button></div>}
        </div>
      ) : (
        <div className="space-y-5">
          <div className="flex gap-2 rounded-lg border border-line bg-ink-50/40 p-1"><button type="button" onClick={() => setMode('catalogue')} className="flex-1 rounded-md px-3 py-2 text-sm font-medium text-ink-600 hover:bg-surface">Perus catalogue</button><button type="button" onClick={() => setMode('custom')} className="flex-1 rounded-md bg-surface px-3 py-2 text-sm font-semibold text-ink-900 shadow-xs" aria-current="page">Create custom product</button></div>
          <div className="rounded-md border border-warning-100 bg-warning-50 p-3 text-xs leading-relaxed text-warning-700"><Tag className="mr-1 inline size-3.5" />This item belongs to this business only and will not be published to the shared Perus catalogue.</div>
          <div className="grid grid-cols-2 gap-3"><Field label="Product name" htmlFor="custom-name" required><Input id="custom-name" value={customName} onChange={(event) => setCustomName(event.target.value)} placeholder="e.g. House blend coffee" /></Field><Field label="Category" htmlFor="custom-cat"><Select id="custom-cat" value={customCategory} onChange={(event) => setCustomCategory(event.target.value)}>{biz.categories.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</Select></Field></div>
          <div className="grid grid-cols-2 gap-3"><Field label="Brand" htmlFor="custom-brand"><Input id="custom-brand" value={customBrand} onChange={(event) => setCustomBrand(event.target.value)} placeholder="Optional" /></Field><Field label="Unit" htmlFor="custom-unit"><Select id="custom-unit" value={customUnit} onChange={(event) => setCustomUnit(event.target.value as Unit)}>{units.map((item) => <option key={item} value={item}>{unitLabel(item)}</option>)}</Select></Field></div>
          <div className="grid grid-cols-2 gap-3"><Field label="Business SKU" htmlFor="custom-sku"><Input id="custom-sku" value={customSku} onChange={(event) => setCustomSku(event.target.value)} placeholder="Optional" /></Field><Field label="Barcode" htmlFor="custom-barcode"><Input id="custom-barcode" value={customBarcode} onChange={(event) => setCustomBarcode(event.target.value)} placeholder="Optional" /></Field></div>
          <label className="flex min-h-24 cursor-pointer items-center gap-4 rounded-lg border border-dashed border-line-strong bg-ink-50/30 p-4 hover:bg-ink-50"><span className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-md bg-surface">{customImage ? <img src={customImage} alt="Custom product preview" className="size-full object-contain" /> : <ImagePlus className="size-6 text-ink-400" />}</span><span className="min-w-0 flex-1"><span className="block text-sm font-medium text-ink-800">{customImageName || 'Upload product image'}</span><span className="mt-1 block text-xs text-ink-500">PNG, JPEG or WebP · up to 5 MB. Stored locally for this demo.</span></span><input type="file" accept="image/png,image/jpeg,image/webp" onChange={setUploadedImage} className="sr-only" /></label>
          <Field label="Product details" htmlFor="custom-description"><Textarea id="custom-description" value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Optional product description or attributes" /></Field>
          <div className="grid grid-cols-2 gap-3"><Field label="Shop" htmlFor="custom-shop"><Select id="custom-shop" value={shopId} onChange={(event) => setShopId(event.target.value)}>{biz.shops.map((shop) => <option key={shop.id} value={shop.id}>{shop.name}</option>)}</Select></Field>{!isRestaurant && <Field label="Opening quantity" htmlFor="custom-qty"><Input id="custom-qty" type="number" min="0" step="1" value={customQty} onChange={(event) => setCustomQty(event.target.value)} /></Field>}</div>
          <div className="grid grid-cols-2 gap-3"><Field label="Buying price" htmlFor="custom-cost"><Input id="custom-cost" type="number" min="0" step="0.01" value={customCost} onChange={(event) => setCustomCost(event.target.value)} /></Field><Field label="Selling price" htmlFor="custom-price"><Input id="custom-price" type="number" min="0" step="0.01" value={customPrice} onChange={(event) => setCustomPrice(event.target.value)} /></Field></div>
          {isRestaurant && <p className="text-xs leading-relaxed text-ink-500">Add menu modifiers and ingredient links from the menu editor after creation. Menu items are not automatically treated as stock ingredients.</p>}
          {isBoutique && <p className="text-xs leading-relaxed text-ink-500">Create the base style here; add size and colour variants from the style editor after creation.</p>}
        </div>
      )}
    </Drawer>
  )
}
