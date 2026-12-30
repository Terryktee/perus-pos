'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  Barcode,
  Building2,
  Check,
  CreditCard,
  Minus,
  PauseCircle,
  Percent,
  Plus,
  ShoppingBag,
  Trash2,
  User,
  X,
} from 'lucide-react'
import type { CartLine, Discount, Payment, Product, ProductVariant, Transaction } from '@/lib/types'
import { useApp, useBiz, useConnectivity, usePendingStockCount, usePos } from '@/lib/store'
import { getShopLocation } from '@/lib/hierarchy'
import { COLOR_SWATCHES } from '@/lib/mock/boutique'
import { money, zig } from '@/lib/format'
import { cartTotals, lineDiscount, lineGross, lineNet } from '@/lib/pos'
import { cn, round2, uid } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ConfirmDialog, Modal } from '@/components/ui/dialog'
import { EmptyState, toast } from '@/components/ui/feedback'
import { Field, Input, SearchInput, Select } from '@/components/ui/input'
import { ProductThumb } from '@/components/ui/product-thumb'
import { CustomerPickerModal } from '@/components/pos/shared/customer-picker'
import { DiscountDialog } from '@/components/pos/shared/discount-dialog'
import { PaymentDialog } from '@/components/pos/shared/payment-dialog'
import { ReceiptDialog } from '@/components/pos/shared/receipt-preview'

const LIGHT_COLORS = new Set(['White', 'Cream', 'Sand', 'Natural'])

function playScanTone(kind: 'ok' | 'err' = 'ok') {
  try {
    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AudioCtx) return
    const ctx = new AudioCtx()
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = kind === 'ok' ? 'sine' : 'sawtooth'
    osc.frequency.value = kind === 'ok' ? 1240 : 280
    gain.gain.value = 0.055
    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.start()
    osc.stop(ctx.currentTime + (kind === 'ok' ? 0.065 : 0.14))
    osc.onended = () => {
      ctx.close().catch(() => {})
    }
  } catch {
    // Ignore audio context restrictions
  }
}

function getSwatchHex(color: string) {
  return COLOR_SWATCHES[color] ?? '#565a85'
}

export function BoutiquePos({ resumeHeldId }: { resumeHeldId?: string }) {
  const router = useRouter()
  const biz = useBiz()
  const pos = usePos()
  const conn = useConnectivity()
  const pendingStock = usePendingStockCount()
  const recordSale = useApp((s) => s.recordSale)
  const holdSale = useApp((s) => s.holdSale)
  const removeHeld = useApp((s) => s.removeHeld)

  const shopId = pos.shopId
  const shop = biz.shops.find((b) => b.id === shopId)
  const currentLocation = getShopLocation(biz, shopId)
  const otherShops = useMemo(() => biz.shops.filter((b) => b.id !== shopId), [biz.shops, shopId])

  // Catalogue filters & scan
  const [search, setSearch] = useState('')
  const [scanCode, setScanCode] = useState('')
  const [scanFlash, setScanFlash] = useState<'ok' | 'err' | null>(null)
  const [categoryId, setCategoryId] = useState<string>('all')
  const [sizeFilter, setSizeFilter] = useState<string>('all')
  const [colorFilter, setColorFilter] = useState<string>('all')
  const [cardPreviewColor, setCardPreviewColor] = useState<Record<string, string>>({})
  const [cardHoverColor, setCardHoverColor] = useState<Record<string, string | undefined>>({})
  const [lastAddedKey, setLastAddedKey] = useState<string | null>(null)

  // Variant selector modal state
  const [modalProduct, setModalProduct] = useState<Product | null>(null)
  const [selColor, setSelColor] = useState<string>('')
  const [selSize, setSelSize] = useState<string>('')
  const [selQty, setSelQty] = useState<number>(1)

  // Bag state
  const [lines, setLines] = useState<CartLine[]>([])
  const [cartDiscount, setCartDiscount] = useState<Discount | undefined>(undefined)
  const [customerId, setCustomerId] = useState<string | undefined>(undefined)
  const [mobileBagOpen, setMobileBagOpen] = useState(false)

  // Modals
  const [customerModalOpen, setCustomerModalOpen] = useState(false)
  const [discountTarget, setDiscountTarget] = useState<'cart' | string | null>(null)
  const [holdModalOpen, setHoldModalOpen] = useState(false)
  const [holdLabel, setHoldLabel] = useState('')
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false)
  const [payOpen, setPayOpen] = useState(false)
  const [receiptTx, setReceiptTx] = useState<Transaction | null>(null)

  const scanRef = useRef<HTMLInputElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const resumedIdRef = useRef<string | null>(null)

  const activeProducts = useMemo(() => biz.products.filter((p) => p.active && !p.isIngredient), [biz.products])

  // Unique sizes & colours across catalogue for quick filter dropdowns
  const allSizes = useMemo(() => {
    const order = ['XS', 'S', 'M', 'L', 'XL', 'XXL', 'One size']
    const set = new Set<string>()
    for (const p of activeProducts) {
      for (const s of p.sizes ?? []) set.add(s)
    }
    return [...set].sort((a, b) => {
      const ia = order.indexOf(a)
      const ib = order.indexOf(b)
      if (ia !== -1 && ib !== -1) return ia - ib
      if (ia !== -1) return -1
      if (ib !== -1) return 1
      return a.localeCompare(b, undefined, { numeric: true })
    })
  }, [activeProducts])

  const allColors = useMemo(() => {
    const set = new Set<string>()
    for (const p of activeProducts) {
      for (const c of p.colors ?? []) set.add(c)
    }
    return [...set].sort((a, b) => a.localeCompare(b))
  }, [activeProducts])

  // 3 demo quick-scan variants that are in stock at this shop
  const quickScanVariants = useMemo(() => {
    const picks: { product: Product; variant: ProductVariant }[] = []
    const preferredIds = ['b_wrap_dress', 'b_linen_shirt', 'b_boots']
    for (const pid of preferredIds) {
      const prod = activeProducts.find((p) => p.id === pid)
      const v = prod?.variants?.find((x) => (x.stock[shopId] ?? 0) > 0) ?? prod?.variants?.[0]
      if (prod && v) picks.push({ product: prod, variant: v })
    }
    if (picks.length < 3) {
      for (const prod of activeProducts) {
        if (picks.length >= 3) break
        if (picks.some((x) => x.product.id === prod.id)) continue
        const v = prod.variants?.find((x) => (x.stock[shopId] ?? 0) > 0)
        if (v) picks.push({ product: prod, variant: v })
      }
    }
    return picks.slice(0, 3)
  }, [activeProducts, shopId])

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase()
    return activeProducts.filter((p) => {
      if (categoryId !== 'all' && p.categoryId !== categoryId) return false
      if (sizeFilter !== 'all' && !(p.sizes ?? []).includes(sizeFilter)) return false
      if (colorFilter !== 'all' && !(p.colors ?? []).includes(colorFilter)) return false
      if (!q) return true
      if (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.brand ?? '').toLowerCase().includes(q) ||
        (p.colors ?? []).some((c) => c.toLowerCase().includes(q))
      ) {
        return true
      }
      return Boolean(
        p.variants?.some((v) => v.sku.toLowerCase().includes(q) || v.barcode.toLowerCase().includes(q)),
      )
    })
  }, [activeProducts, categoryId, sizeFilter, colorFilter, search])

  const bagQtyByVariant = useMemo(() => {
    const map = new Map<string, number>()
    for (const l of lines) {
      const k = l.variantId ?? l.productId
      map.set(k, (map.get(k) ?? 0) + l.qty)
    }
    return map
  }, [lines])

  const bagQtyByProduct = useMemo(() => {
    const map = new Map<string, number>()
    for (const l of lines) {
      map.set(l.productId, (map.get(l.productId) ?? 0) + l.qty)
    }
    return map
  }, [lines])

  const totals = useMemo(
    () => cartTotals(lines, cartDiscount, biz.business.taxRate, biz.business.pricesIncludeTax),
    [lines, cartDiscount, biz.business.taxRate, biz.business.pricesIncludeTax],
  )

  const customer = customerId ? biz.customers.find((c) => c.id === customerId) : undefined

  // Resume held sale when navigated with ?resume=<id>
  useEffect(() => {
    if (!resumeHeldId || resumedIdRef.current === resumeHeldId) return
    const state = useApp.getState()
    const held = state.data[state.industry].heldSales.find((h) => h.id === resumeHeldId)
    if (!held) return
    resumedIdRef.current = resumeHeldId
    setLines(held.lines)
    setCartDiscount(held.cartDiscount)
    setCustomerId(held.customerId)
    removeHeld(resumeHeldId)
    toast('Held sale resumed', held.label, 'info')
    router.replace('/pos/sale')
  }, [resumeHeldId, removeHeld, router])

  const triggerFlash = useCallback((kind: 'ok' | 'err', key?: string) => {
    setScanFlash(kind)
    if (key) setLastAddedKey(key)
    setTimeout(() => setScanFlash(null), 450)
    if (key) setTimeout(() => setLastAddedKey((cur) => (cur === key ? null : cur)), 750)
  }, [])

  const addVariantToBag = useCallback(
    (product: Product, variant: ProductVariant, addQty = 1, viaScan = false) => {
      const shopStock = variant.stock[shopId] ?? 0
      const inBag = lines.filter((l) => l.variantId === variant.id).reduce((s, l) => s + l.qty, 0)
      if (product.trackStock && !biz.business.settings.allowNegativeStock && inBag + addQty > shopStock) {
        playScanTone('err')
        triggerFlash('err')
        const altShop = otherShops.find((b) => (variant.stock[b.id] ?? 0) > 0)
        toast(
          shopStock <= 0 ? 'Out of stock at this shop' : 'Variant stock limit reached',
          shopStock <= 0
            ? `${product.name} (${variant.size} · ${variant.color}) is 0 at ${shop?.name ?? 'this shop'}${altShop ? ` — ${variant.stock[altShop.id]} available at ${altShop.name}` : ''}.`
            : `Only ${shopStock} in stock at ${shop?.name ?? 'this shop'}.`,
          'warning',
        )
        return false
      }

      const unitPrice = variant.price ?? product.price
      const variantLabel = `${variant.size} · ${variant.color}`

      setLines((prev) => {
        const idx = prev.findIndex((l) => l.productId === product.id && l.variantId === variant.id && !l.discount)
        if (idx >= 0) {
          return prev.map((l, i) => (i === idx ? { ...l, qty: l.qty + addQty } : l))
        }
        return [
          ...prev,
          {
            id: uid('ln'),
            productId: product.id,
            variantId: variant.id,
            name: product.name,
            variantLabel,
            sku: variant.sku,
            unit: product.unit,
            unitPrice,
            qty: addQty,
          },
        ]
      })

      if (viaScan) {
        playScanTone('ok')
        toast('Variant scanned', `${product.name} · ${variantLabel} (${money(unitPrice)})`)
      }
      triggerFlash('ok', variant.id)
      return true
    },
    [biz.business.settings.allowNegativeStock, shop?.name, shopId, lines, otherShops, triggerFlash],
  )

  const handleVariantScan = useCallback(
    (raw: string) => {
      const code = raw.trim()
      if (!code) return
      const needle = code.toLowerCase()
      for (const prod of activeProducts) {
        const foundVar = prod.variants?.find(
          (v) => v.barcode.toLowerCase() === needle || v.sku.toLowerCase() === needle,
        )
        if (foundVar) {
          setScanCode('')
          addVariantToBag(prod, foundVar, 1, true)
          return
        }
      }
      // Fallback: match style SKU and open variant selector
      const foundStyle = activeProducts.find((p) => p.sku.toLowerCase() === needle)
      if (foundStyle) {
        setScanCode('')
        playScanTone('ok')
        openVariantModal(foundStyle)
        return
      }
      playScanTone('err')
      triggerFlash('err')
      toast('Variant barcode not found', `No garment variant matches "${code}".`, 'error')
      scanRef.current?.select()
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeProducts, addVariantToBag, triggerFlash],
  )

  const openVariantModal = (p: Product, preferredColor?: string) => {
    const colors = p.colors ?? []
    const sizes = p.sizes ?? []
    const initColor =
      preferredColor && colors.includes(preferredColor)
        ? preferredColor
        : colorFilter !== 'all' && colors.includes(colorFilter)
          ? colorFilter
          : colors.find((c) => (p.variants ?? []).some((v) => v.color === c && (v.stock[shopId] ?? 0) > 0)) ??
            colors[0] ??
            ''
    const initSize =
      sizeFilter !== 'all' && sizes.includes(sizeFilter)
        ? sizeFilter
        : sizes.find((s) => {
            const v = p.variants?.find((x) => x.color === initColor && x.size === s)
            return (v?.stock[shopId] ?? 0) > 0
          }) ??
          sizes[0] ??
          ''

    setModalProduct(p)
    setSelColor(initColor)
    setSelSize(initSize)
    setSelQty(1)
  }

  const selectedVariant = useMemo(() => {
    if (!modalProduct) return undefined
    return modalProduct.variants?.find((v) => v.color === selColor && v.size === selSize)
  }, [modalProduct, selColor, selSize])

  const selectedVariantShopStock = selectedVariant ? selectedVariant.stock[shopId] ?? 0 : 0
  const selectedVariantInBag = selectedVariant ? bagQtyByVariant.get(selectedVariant.id) ?? 0 : 0
  const selectedVariantAvailableToAdd = Math.max(0, selectedVariantShopStock - selectedVariantInBag)
  const canAddSelectedVariant = Boolean(
    modalProduct &&
      selectedVariant &&
      (biz.business.settings.allowNegativeStock || selectedVariantAvailableToAdd >= selQty),
  )

  const updateLineQty = (line: CartLine, nextQty: number) => {
    if (nextQty <= 0) {
      setLines((prev) => prev.filter((l) => l.id !== line.id))
      return
    }
    const prod = activeProducts.find((p) => p.id === line.productId)
    const variant = prod?.variants?.find((v) => v.id === line.variantId)
    if (prod && variant && prod.trackStock && !biz.business.settings.allowNegativeStock) {
      const stock = variant.stock[shopId] ?? 0
      const otherQty = lines
        .filter((l) => l.variantId === variant.id && l.id !== line.id)
        .reduce((s, l) => s + l.qty, 0)
      if (otherQty + nextQty > stock) {
        toast('Stock limit reached', `Only ${stock} in stock for ${line.variantLabel}.`, 'warning')
        return
      }
    }
    setLines((prev) => prev.map((l) => (l.id === line.id ? { ...l, qty: nextQty } : l)))
  }

  const openHoldSalePrompt = useCallback(() => {
    if (!lines.length) return
    const defaultName = customer
      ? customer.name
      : `Held bag · ${new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(new Date())}`
    setHoldLabel(defaultName)
    setHoldModalOpen(true)
  }, [customer, lines.length])

  const confirmHoldSale = (e: React.FormEvent) => {
    e.preventDefault()
    if (!lines.length) return
    const label =
      holdLabel.trim() ||
      `Held bag · ${new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(new Date())}`
    holdSale({ label, lines, cartDiscount, customerId })
    setLines([])
    setCartDiscount(undefined)
    setCustomerId(undefined)
    setHoldModalOpen(false)
    setMobileBagOpen(false)
    toast('Bag placed on hold', `${label} saved to Held Sales.`)
  }

  const handleCompletePayment = (payments: Payment[]) => {
    const tx = recordSale({ lines, cartDiscount, payments, customerId })
    setLines([])
    setCartDiscount(undefined)
    setCustomerId(undefined)
    setMobileBagOpen(false)
    setReceiptTx(tx)
    toast(
      conn.online ? 'Sale completed' : 'Sale saved locally',
      `${tx.number} · ${money(tx.total)}${tx.change > 0 ? ` · Change ${money(tx.change)}` : ''}`,
    )
  }

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const dialogOpen = Boolean(document.querySelector('dialog[open]'))
      if (e.key === 'F2' && !dialogOpen) {
        e.preventDefault()
        scanRef.current?.focus()
        scanRef.current?.select()
        return
      }
      if (e.key === 'F8' && !dialogOpen && lines.length > 0) {
        e.preventDefault()
        openHoldSalePrompt()
        return
      }
      if (e.key === 'F12' && !dialogOpen && lines.length > 0) {
        e.preventDefault()
        setPayOpen(true)
        return
      }
      if (e.key === '/' && !dialogOpen) {
        const tag = (document.activeElement?.tagName ?? '').toUpperCase()
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
        e.preventDefault()
        searchRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [lines.length, openHoldSalePrompt])

  const discountLine = discountTarget && discountTarget !== 'cart' ? lines.find((l) => l.id === discountTarget) : undefined
  const discountBase =
    discountTarget === 'cart'
      ? round2(totals.subtotal - totals.lineDiscounts)
      : discountLine
        ? lineGross(discountLine)
        : 0

  const resolveLineMeta = (l: CartLine) => {
    const prod = biz.products.find((p) => p.id === l.productId)
    const variant = prod?.variants?.find((v) => v.id === l.variantId)
    const colorName = variant?.color ?? l.variantLabel?.split('·')[1]?.trim()
    return { prod, variant, colorName }
  }

  const bagPanel = (
    <aside
      aria-label="Shopping bag"
      className="flex h-full w-full flex-col bg-surface md:w-[360px] lg:w-[390px] xl:w-[400px] md:shrink-0 md:border-l md:border-line"
    >
      {/* Bag Header */}
      <div className="shrink-0 space-y-2.5 border-b border-line px-4 py-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShoppingBag className="h-4 w-4 text-brand-600" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-ink-900">Shopping Bag</h2>
            <Badge tone={totals.itemCount > 0 ? 'brand' : 'neutral'} className="tabular">
              {totals.itemCount} {totals.itemCount === 1 ? 'piece' : 'pieces'}
            </Badge>
          </div>
          <div className="flex items-center gap-1">
            <Button
              size="xs"
              variant="outline"
              disabled={lines.length === 0}
              onClick={openHoldSalePrompt}
              title="Hold bag (F8)"
            >
              <PauseCircle className="h-3.5 w-3.5" aria-hidden="true" />
              Hold
            </Button>
            <Button
              size="xs"
              variant="ghost"
              disabled={lines.length === 0}
              onClick={() => setClearConfirmOpen(true)}
              title="Clear shopping bag"
              className="text-ink-500 hover:bg-danger-50 hover:text-danger-600"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="sr-only">Clear bag</span>
            </Button>
            {mobileBagOpen && (
              <Button size="xs" variant="ghost" onClick={() => setMobileBagOpen(false)} className="md:hidden">
                <X className="h-4 w-4" aria-hidden="true" />
              </Button>
            )}
          </div>
        </div>

        {/* Loyalty Customer Attach */}
        <button
          type="button"
          onClick={() => setCustomerModalOpen(true)}
          className={cn(
            'flex w-full items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-left text-xs transition-colors',
            customer
              ? 'border-brand-200 bg-brand-50/70 text-brand-900 hover:bg-brand-50'
              : 'border-dashed border-line-strong bg-ink-50/40 text-ink-600 hover:border-brand-400 hover:bg-ink-50',
          )}
        >
          <span className="flex min-w-0 items-center gap-2">
            <User className={cn('h-3.5 w-3.5 shrink-0', customer ? 'text-brand-600' : 'text-ink-400')} aria-hidden="true" />
            {customer ? (
              <span className="truncate font-medium">
                {customer.name} <span className="font-normal text-ink-500">· {customer.visits} visits</span>
              </span>
            ) : (
              <span>Attach loyalty customer</span>
            )}
          </span>
          {customer ? (
            <Badge tone="brand" className="shrink-0">
              {customer.loyaltyPoints} pts
            </Badge>
          ) : (
            <span className="shrink-0 text-[11px] font-medium text-brand-700">+ Loyalty</span>
          )}
        </button>
      </div>

      {/* Bag Lines */}
      <div className="min-h-0 flex-1 overflow-y-auto scrollbar-thin">
        {lines.length === 0 ? (
          <EmptyState
            icon={<ShoppingBag className="h-5 w-5" />}
            title="Bag is empty"
            description="Select a style to choose size & colour, or scan a hang-tag barcode (F2)."
            className="h-full py-10"
          />
        ) : (
          <ul className="divide-y divide-line">
            {lines.map((l) => {
              const { prod, colorName } = resolveLineMeta(l)
              const disc = lineDiscount(l)
              const net = lineNet(l)
              const gross = lineGross(l)
              const isJustAdded = lastAddedKey === (l.variantId ?? l.productId)

              return (
                <li
                  key={l.id}
                  className={cn(
                    'flex items-start gap-3 px-4 py-3 transition-colors',
                    isJustAdded ? 'bg-brand-50/80' : 'hover:bg-ink-50/40',
                  )}
                >
                  {prod && <ProductThumb product={prod} colorName={colorName} size="sm" />}

                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-[13px] font-semibold text-ink-900">{l.name}</p>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          {l.variantLabel && (
                            <span className="inline-flex items-center gap-1 rounded border border-line bg-ink-50 px-1.5 py-0.5 text-[11px] font-medium text-ink-700">
                              {colorName && (
                                <span
                                  className={cn(
                                    'h-2.5 w-2.5 rounded-full border',
                                    LIGHT_COLORS.has(colorName) ? 'border-ink-300' : 'border-black/15',
                                  )}
                                  style={{ backgroundColor: getSwatchHex(colorName) }}
                                  aria-hidden="true"
                                />
                              )}
                              {l.variantLabel}
                            </span>
                          )}
                          <span className="font-mono text-[10px] text-ink-400">{l.sku}</span>
                        </div>
                      </div>

                      <div className="shrink-0 text-right">
                        <p className="text-[13px] font-semibold text-ink-900 tabular">{money(net)}</p>
                        {disc > 0 && <p className="text-[11px] text-ink-400 line-through tabular">{money(gross)}</p>}
                      </div>
                    </div>

                    <div className="mt-2 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          aria-label={`Decrease quantity of ${l.name}`}
                          onClick={() => updateLineQty(l, l.qty - 1)}
                          className="flex h-7 w-7 items-center justify-center rounded-md border border-line bg-surface text-ink-700 hover:bg-ink-50"
                        >
                          <Minus className="h-3 w-3" aria-hidden="true" />
                        </button>
                        <span className="flex h-7 min-w-[30px] items-center justify-center rounded-md border border-line bg-ink-50/70 px-1.5 text-xs font-semibold text-ink-900 tabular">
                          {l.qty}
                        </span>
                        <button
                          type="button"
                          aria-label={`Increase quantity of ${l.name}`}
                          onClick={() => updateLineQty(l, l.qty + 1)}
                          className="flex h-7 w-7 items-center justify-center rounded-md border border-line bg-surface text-ink-700 hover:bg-ink-50"
                        >
                          <Plus className="h-3 w-3" aria-hidden="true" />
                        </button>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setDiscountTarget(l.id)}
                          className={cn(
                            'inline-flex h-6 items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition-colors',
                            l.discount
                              ? 'border-brand-200 bg-brand-50 text-brand-700 hover:bg-brand-100'
                              : 'border-line text-ink-500 hover:border-line-strong hover:bg-ink-50 hover:text-ink-800',
                          )}
                        >
                          <Percent className="h-2.5 w-2.5" aria-hidden="true" />
                          {l.discount
                            ? l.discount.type === 'percent'
                              ? `-${l.discount.value}%`
                              : `-${money(l.discount.value)}`
                            : 'Disc'}
                        </button>
                        <button
                          type="button"
                          aria-label={`Remove ${l.name}`}
                          onClick={() => setLines((prev) => prev.filter((x) => x.id !== l.id))}
                          className="flex h-6 w-6 items-center justify-center rounded-md text-ink-400 hover:bg-danger-50 hover:text-danger-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </div>

      {/* Bag Footer */}
      <div className="shrink-0 space-y-3 border-t border-line bg-ink-50/40 px-4 py-3">
        <div className="flex items-center justify-between">
          <button
            type="button"
            disabled={lines.length === 0}
            onClick={() => setDiscountTarget('cart')}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors disabled:pointer-events-none disabled:opacity-45',
              cartDiscount
                ? 'border-brand-300 bg-brand-50 text-brand-800 hover:bg-brand-100'
                : 'border-line-strong bg-surface text-ink-700 hover:bg-ink-50',
            )}
          >
            <Percent className="h-3 w-3 text-brand-600" aria-hidden="true" />
            {cartDiscount
              ? `Bag disc: ${cartDiscount.type === 'percent' ? `${cartDiscount.value}%` : money(cartDiscount.value)}`
              : 'Add bag discount'}
          </button>
          <span className="text-[11px] text-ink-500 tabular">1 USD = {zig(biz.business.zigRate)}</span>
        </div>

        <div className="space-y-1 text-xs">
          <div className="flex justify-between text-ink-600">
            <span>Subtotal</span>
            <span className="tabular">{money(totals.subtotal)}</span>
          </div>
          {totals.discountTotal > 0 && (
            <div className="flex justify-between text-brand-700">
              <span>Discounts</span>
              <span className="font-medium tabular">-{money(totals.discountTotal)}</span>
            </div>
          )}
          <div className="flex justify-between text-ink-500">
            <span>
              VAT ({Math.round(biz.business.taxRate * 100)}% {biz.business.pricesIncludeTax ? 'incl.' : 'excl.'})
            </span>
            <span className="tabular">{money(totals.tax)}</span>
          </div>
          <div className="flex items-baseline justify-between border-t border-line pt-2">
            <span className="text-sm font-semibold text-ink-900">Total</span>
            <div className="text-right">
              <p className="text-lg font-bold tracking-tight text-ink-900 tabular">{money(totals.total)}</p>
              <p className="text-[11px] font-medium text-ink-500 tabular">
                {zig(round2(totals.total * biz.business.zigRate))}
              </p>
            </div>
          </div>
        </div>

        <Button
          variant="primary"
          size="lg"
          disabled={lines.length === 0}
          onClick={() => setPayOpen(true)}
          className="h-12 w-full justify-between px-4 text-sm font-semibold"
        >
          <span className="flex items-center gap-2">
            <CreditCard className="h-4 w-4" aria-hidden="true" />
            Checkout
            <kbd className="rounded bg-white/20 px-1.5 py-0.5 font-mono text-[10px] font-medium">F12</kbd>
          </span>
          <span className="text-base font-bold tabular">{money(totals.total)}</span>
        </Button>
      </div>
    </aside>
  )

  return (
    <div className="relative flex h-full flex-col overflow-hidden md:flex-row">
      {/* Left / Center Collection Workspace */}
      <section aria-label="Boutique collection" className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {/* Top Bar: Search Styles + Variant Barcode Scanner */}
        <div className="shrink-0 space-y-2.5 border-b border-line bg-surface px-3 py-3 sm:px-4">
          <div className="grid gap-2 lg:grid-cols-12">
            <div className="lg:col-span-5">
              <SearchInput
                inputRef={searchRef}
                value={search}
                onChange={setSearch}
                placeholder="Search styles, brands, SKU (press /)"
                ariaLabel="Search boutique styles"
              />
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault()
                handleVariantScan(scanCode)
              }}
              className="flex items-center gap-2 lg:col-span-7"
            >
              <label htmlFor="boutique-variant-scan" className="sr-only">
                Scan variant hang-tag barcode or SKU
              </label>
              <div className="relative flex-1">
                <Barcode
                  className={cn(
                    'pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 transition-colors',
                    scanFlash === 'ok'
                      ? 'text-brand-600'
                      : scanFlash === 'err'
                        ? 'text-danger-600'
                        : 'text-ink-400',
                  )}
                  aria-hidden="true"
                />
                <input
                  ref={scanRef}
                  id="boutique-variant-scan"
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  value={scanCode}
                  onChange={(e) => setScanCode(e.target.value)}
                  placeholder="Scan variant barcode or SKU (e.g. NT-WRD-TER-M)…"
                  className={cn(
                    'h-9 w-full rounded-md border bg-surface pl-8 pr-11 font-mono text-xs text-ink-900 placeholder:font-sans placeholder:text-ink-400 transition-all focus:outline-none',
                    scanFlash === 'ok'
                      ? 'border-brand-500 bg-brand-50/40 ring-2 ring-brand-500/25'
                      : scanFlash === 'err'
                        ? 'border-danger-500 bg-danger-50/40 ring-2 ring-danger-500/25'
                        : 'border-line-strong focus:border-brand-500',
                  )}
                />
                <kbd className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 rounded border border-line bg-ink-50 px-1.5 py-0.5 font-mono text-[10px] text-ink-500">
                  F2
                </kbd>
              </div>
              <Button type="submit" variant="dark" size="sm" className="h-9 shrink-0">
                Scan
              </Button>
            </form>
          </div>

          {/* Quick-scan demo variant pills */}
          {quickScanVariants.length > 0 && (
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              <span className="shrink-0 text-[11px] font-medium text-ink-400">Quick scan tag:</span>
              {quickScanVariants.map(({ product, variant }) => (
                <button
                  key={variant.id}
                  type="button"
                  onClick={() => handleVariantScan(variant.barcode)}
                  title={`Scan ${product.name} (${variant.size} · ${variant.color}) · ${variant.barcode}`}
                  className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-line bg-ink-50/70 px-2 text-[11px] font-medium text-ink-700 transition-colors hover:border-brand-400 hover:bg-brand-50 hover:text-brand-800"
                >
                  <span
                    className={cn(
                      'h-2.5 w-2.5 rounded-full border',
                      LIGHT_COLORS.has(variant.color) ? 'border-ink-300' : 'border-black/15',
                    )}
                    style={{ backgroundColor: getSwatchHex(variant.color) }}
                    aria-hidden="true"
                  />
                  <span>
                    {product.name.split(' ').slice(0, 2).join(' ')} · {variant.size}
                  </span>
                </button>
              ))}
            </div>
          )}

          {/* Filter Row: Category pills + Size dropdown + Colour dropdown */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar" role="tablist" aria-label="Categories">
              <button
                type="button"
                role="tab"
                aria-selected={categoryId === 'all'}
                onClick={() => setCategoryId('all')}
                className={cn(
                  'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors',
                  categoryId === 'all'
                    ? 'border-ink-900 bg-ink-900 text-white'
                    : 'border-line bg-surface text-ink-700 hover:bg-ink-50',
                )}
              >
                All styles
              </button>
              {biz.categories.map((cat) => {
                const active = categoryId === cat.id
                return (
                  <button
                    key={cat.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setCategoryId(cat.id)}
                    className={cn(
                      'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors',
                      active
                        ? 'border-brand-500 bg-brand-50 text-brand-800'
                        : 'border-line bg-surface text-ink-700 hover:bg-ink-50',
                    )}
                  >
                    <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: cat.color }} aria-hidden="true" />
                    <span>{cat.name}</span>
                  </button>
                )
              })}
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <Select
                aria-label="Filter by size"
                value={sizeFilter}
                onChange={(e) => setSizeFilter(e.target.value)}
                className="h-8 w-28 text-xs"
              >
                <option value="all">All sizes</option>
                {allSizes.map((s) => (
                  <option key={s} value={s}>
                    Size {s}
                  </option>
                ))}
              </Select>

              <div className="relative flex items-center">
                <span
                  aria-hidden="true"
                  className={cn(
                    'pointer-events-none absolute left-2.5 h-3 w-3 rounded-full border',
                    colorFilter === 'all'
                      ? 'border-line-strong bg-gradient-to-tr from-brand-500 via-warning-500 to-danger-500'
                      : LIGHT_COLORS.has(colorFilter)
                        ? 'border-ink-300'
                        : 'border-black/15',
                  )}
                  style={colorFilter !== 'all' ? { backgroundColor: getSwatchHex(colorFilter) } : undefined}
                />
                <Select
                  aria-label="Filter by colour"
                  value={colorFilter}
                  onChange={(e) => setColorFilter(e.target.value)}
                  className="h-8 w-36 pl-7 text-xs"
                >
                  <option value="all">All colours</option>
                  {allColors.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
          </div>
        </div>

        {/* Scrollable Style Cards Grid */}
        <div className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-4 scrollbar-thin">
          {filteredProducts.length === 0 ? (
            <EmptyState
              title="No matching styles"
              description="Try adjusting your search, size, colour, or category filter."
              action={
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setSearch('')
                    setCategoryId('all')
                    setSizeFilter('all')
                    setColorFilter('all')
                  }}
                >
                  Reset filters
                </Button>
              }
            />
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
              {filteredProducts.map((p) => {
                const colors = p.colors ?? []
                const sizes = p.sizes ?? []
                const variants = p.variants ?? []
                const defaultColor =
                  colorFilter !== 'all' && colors.includes(colorFilter) ? colorFilter : colors[0] ?? 'Navy'
                const activeColor = cardHoverColor[p.id] ?? cardPreviewColor[p.id] ?? defaultColor

                const totalShopStock = variants.reduce((s, v) => s + (v.stock[shopId] ?? 0), 0)
                const colorVariants = variants.filter((v) => v.color === activeColor)
                const inBagCount = bagQtyByProduct.get(p.id) ?? 0

                return (
                  <div
                    key={p.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => openVariantModal(p, activeColor)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        openVariantModal(p, activeColor)
                      }
                    }}
                    className="group flex flex-col overflow-hidden rounded-lg border border-line bg-surface text-left transition-all hover:border-brand-400 hover:shadow-sm focus-visible:outline-2 focus-visible:outline-brand-500"
                  >
                    {/* Visual Garment Preview Area */}
                    <div className="relative flex items-center justify-center border-b border-line bg-ink-50/45 py-4">
                      <ProductThumb product={p} colorName={activeColor} size="lg" />

                      {/* Shop Stock Badge */}
                      <span
                        className={cn(
                          'absolute left-2.5 top-2.5 inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold tabular',
                          totalShopStock <= 0
                            ? 'border-danger-100 bg-danger-50 text-danger-700'
                            : totalShopStock <= 6
                              ? 'border-warning-100 bg-warning-50 text-warning-700'
                              : 'border-brand-200/80 bg-surface/90 text-success-700',
                        )}
                      >
                        <span
                          className={cn(
                            'h-1.5 w-1.5 rounded-full',
                            totalShopStock <= 0
                              ? 'bg-danger-500'
                              : totalShopStock <= 6
                                ? 'bg-warning-500'
                                : 'bg-success-600',
                          )}
                          aria-hidden="true"
                        />
                        {totalShopStock > 0 ? `${totalShopStock} in stock` : 'Out of stock'}
                      </span>

                      {inBagCount > 0 && (
                        <span className="absolute right-2.5 top-2.5 rounded-full bg-brand-500 px-2 py-0.5 text-[10px] font-semibold text-white tabular">
                          {inBagCount} in bag
                        </span>
                      )}

                      <span className="absolute bottom-2 right-2.5 rounded bg-surface/90 px-1.5 py-0.5 text-[10px] font-medium text-ink-600 shadow-xs">
                        {activeColor}
                      </span>
                    </div>

                    {/* Card Details */}
                    <div className="flex flex-1 flex-col justify-between p-3">
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-[11px] font-medium text-ink-400">{p.brand ?? 'Boutique'}</p>
                            <h3 className="truncate text-sm font-semibold text-ink-900 group-hover:text-brand-800">
                              {p.name}
                            </h3>
                          </div>
                          <span className="shrink-0 text-sm font-bold text-ink-900 tabular">{money(p.price)}</span>
                        </div>

                        {/* Interactive Colour Swatch Dots */}
                        {colors.length > 0 && (
                          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                            {colors.map((c) => {
                              const selected = c === activeColor
                              return (
                                <button
                                  key={c}
                                  type="button"
                                  title={`Preview ${c}`}
                                  aria-label={`Preview ${p.name} in ${c}`}
                                  onMouseEnter={() => setCardHoverColor((m) => ({ ...m, [p.id]: c }))}
                                  onMouseLeave={() => setCardHoverColor((m) => ({ ...m, [p.id]: undefined }))}
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    setCardPreviewColor((m) => ({ ...m, [p.id]: c }))
                                  }}
                                  className={cn(
                                    'flex h-5 w-5 items-center justify-center rounded-full border transition-transform',
                                    selected
                                      ? 'scale-110 ring-2 ring-brand-500 ring-offset-1'
                                      : 'hover:scale-105',
                                    LIGHT_COLORS.has(c) ? 'border-ink-300' : 'border-black/15',
                                  )}
                                  style={{ backgroundColor: getSwatchHex(c) }}
                                />
                              )
                            })}
                          </div>
                        )}
                      </div>

                      {/* Size Availability Summary for Active Preview Colour */}
                      {sizes.length > 0 && (
                        <div className="mt-3 flex flex-wrap items-center gap-1 border-t border-line pt-2.5">
                          {sizes.map((s) => {
                            const v = colorVariants.find((x) => x.size === s)
                            const qty = v?.stock[shopId] ?? 0
                            return (
                              <span
                                key={s}
                                className={cn(
                                  'rounded px-1.5 py-0.5 text-[10px] font-medium tabular',
                                  qty > 0
                                    ? 'bg-ink-100/80 text-ink-800'
                                    : 'bg-ink-50 text-ink-300 line-through',
                                )}
                              >
                                {s}
                              </span>
                            )
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        {/* Mobile bottom bag launcher (< md) */}
        <div className="shrink-0 border-t border-line bg-surface p-2.5 md:hidden">
          <Button
            variant="primary"
            size="lg"
            className="w-full justify-between"
            onClick={() => setMobileBagOpen(true)}
          >
            <span className="flex items-center gap-2">
              <ShoppingBag className="h-4 w-4" aria-hidden="true" />
              View bag ({totals.itemCount})
            </span>
            <span className="font-bold tabular">{money(totals.total)}</span>
          </Button>
        </div>
      </section>

      {/* Desktop persistent Shopping Bag */}
      <div className="hidden h-full md:flex">{bagPanel}</div>

      {/* Mobile slide-over Shopping Bag */}
      {mobileBagOpen && (
        <div className="fixed inset-0 z-40 flex bg-ink-950/50 md:hidden">
          <div className="ml-auto flex h-full w-full max-w-md bg-surface shadow-lg">{bagPanel}</div>
        </div>
      )}

      {/* Product Variant Selector Modal */}
      <Modal
        open={Boolean(modalProduct)}
        onClose={() => setModalProduct(null)}
        title={modalProduct?.name ?? 'Select variant'}
        description={
          modalProduct
            ? `${modalProduct.brand ?? 'Boutique'} · Style ${modalProduct.sku}${modalProduct.description ? ` — ${modalProduct.description}` : ''}`
            : undefined
        }
        size="lg"
        footer={
          modalProduct && (
            <div className="flex w-full flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium text-ink-600">Qty</span>
                <div className="flex items-center gap-1">
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={selQty <= 1}
                    onClick={() => setSelQty((q) => Math.max(1, q - 1))}
                  >
                    <Minus className="h-3 w-3" aria-hidden="true" />
                  </Button>
                  <span className="w-7 text-center text-xs font-semibold text-ink-900 tabular">{selQty}</span>
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={
                      !biz.business.settings.allowNegativeStock && selQty >= Math.max(1, selectedVariantAvailableToAdd)
                    }
                    onClick={() => setSelQty((q) => q + 1)}
                  >
                    <Plus className="h-3 w-3" aria-hidden="true" />
                  </Button>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <Button variant="outline" onClick={() => setModalProduct(null)}>
                  Cancel
                </Button>
                <Button
                  variant="primary"
                  size="lg"
                  disabled={!canAddSelectedVariant}
                  onClick={() => {
                    if (!modalProduct || !selectedVariant) return
                    const ok = addVariantToBag(modalProduct, selectedVariant, selQty, false)
                    if (ok) {
                      toast(
                        'Added to bag',
                        `${modalProduct.name} · ${selectedVariant.size} · ${selectedVariant.color} × ${selQty}`,
                      )
                      setModalProduct(null)
                    }
                  }}
                >
                  <ShoppingBag className="h-4 w-4" aria-hidden="true" />
                  {canAddSelectedVariant
                    ? `Add to bag · ${money(round2((selectedVariant?.price ?? modalProduct.price) * selQty))}`
                    : selectedVariantShopStock <= 0
                      ? `Out of stock at ${shop?.name ?? 'shop'}`
                      : 'Stock limit in bag'}
                </Button>
              </div>
            </div>
          )
        }
      >
        {modalProduct && (
          <div className="space-y-5">
            {/* Top preview strip */}
            <div className="flex flex-col items-start gap-4 rounded-lg border border-line bg-ink-50/45 p-4 sm:flex-row sm:items-center">
              <ProductThumb product={modalProduct} colorName={selColor} size="lg" className="bg-surface" />
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-medium text-ink-500">{modalProduct.brand}</p>
                    <p className="text-base font-semibold text-ink-900">
                      {selColor} · Size {selSize}
                    </p>
                  </div>
                  <p className="text-xl font-bold text-ink-900 tabular">
                    {money(selectedVariant?.price ?? modalProduct.price)}
                  </p>
                </div>

                {selectedVariant && (
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink-600">
                    <span>
                      SKU: <strong className="font-mono text-ink-900">{selectedVariant.sku}</strong>
                    </span>
                    <span>
                      EAN-13: <strong className="font-mono text-ink-900">{selectedVariant.barcode}</strong>
                    </span>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  <Badge
                    tone={
                      selectedVariantShopStock <= 0
                        ? 'danger'
                        : selectedVariantShopStock <= modalProduct.reorderLevel
                          ? 'warning'
                          : 'success'
                    }
                    dot
                  >
                    {shop?.name ?? 'Current shop'}: {selectedVariantShopStock} in stock
                    {(pendingStock > 0 || !conn.online) ? ' (local projected)' : ''}
                  </Badge>
                  {selectedVariantInBag > 0 && <Badge tone="brand">{selectedVariantInBag} already in bag</Badge>}
                </div>
              </div>
            </div>

            {/* Colour Swatch Picker */}
            <div>
              <p className="mb-2 text-xs font-semibold text-ink-700">
                Colour: <span className="font-normal text-ink-500">{selColor}</span>
              </p>
              <div className="flex flex-wrap gap-2">
                {(modalProduct.colors ?? []).map((color) => {
                  const active = color === selColor
                  const colorStock = (modalProduct.variants ?? [])
                    .filter((v) => v.color === color)
                    .reduce((s, v) => s + (v.stock[shopId] ?? 0), 0)
                  return (
                    <button
                      key={color}
                      type="button"
                      onClick={() => {
                        setSelColor(color)
                        setSelQty(1)
                        // If current size has 0 stock in new colour, switch to first in-stock size if available
                        const curMatch = modalProduct.variants?.find((v) => v.color === color && v.size === selSize)
                        if ((curMatch?.stock[shopId] ?? 0) <= 0) {
                          const firstAvailable = (modalProduct.sizes ?? []).find(
                            (s) => (modalProduct.variants?.find((v) => v.color === color && v.size === s)?.stock[shopId] ?? 0) > 0,
                          )
                          if (firstAvailable) setSelSize(firstAvailable)
                        }
                      }}
                      className={cn(
                        'inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium transition-colors',
                        active
                          ? 'border-brand-500 bg-brand-50 text-brand-900 ring-1 ring-brand-500'
                          : 'border-line bg-surface text-ink-700 hover:bg-ink-50',
                      )}
                    >
                      <span
                        className={cn(
                          'flex h-4 w-4 shrink-0 items-center justify-center rounded-full border',
                          LIGHT_COLORS.has(color) ? 'border-ink-300' : 'border-black/15',
                        )}
                        style={{ backgroundColor: getSwatchHex(color) }}
                      >
                        {active && (
                          <Check
                            className={cn('h-2.5 w-2.5', LIGHT_COLORS.has(color) ? 'text-ink-900' : 'text-white')}
                            aria-hidden="true"
                          />
                        )}
                      </span>
                      <span>{color}</span>
                      <span className="text-[10px] text-ink-400 tabular">({colorStock})</span>
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Size Grid with Live Shop Stock */}
            <div>
              <p className="mb-2 text-xs font-semibold text-ink-700">
                Size <span className="font-normal text-ink-500">· stock at {shop?.name ?? 'this shop'}</span>
              </p>
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                {(modalProduct.sizes ?? []).map((size) => {
                  const v = modalProduct.variants?.find((x) => x.color === selColor && x.size === size)
                  const st = v?.stock[shopId] ?? 0
                  const active = size === selSize
                  const isZero = st <= 0
                  const isLow = st > 0 && st <= modalProduct.reorderLevel
                  const otherTotal = otherShops.reduce((sum, b) => sum + (v?.stock[b.id] ?? 0), 0)

                  return (
                    <button
                      key={size}
                      type="button"
                      onClick={() => {
                        setSelSize(size)
                        setSelQty(1)
                      }}
                      className={cn(
                        'flex flex-col items-center justify-center rounded-lg border px-2 py-2.5 text-center transition-all',
                        active
                          ? isZero
                            ? 'border-danger-500 bg-danger-50/70 text-danger-800 ring-1 ring-danger-500'
                            : 'border-brand-500 bg-brand-50 text-brand-900 ring-1 ring-brand-500'
                          : isZero
                            ? 'border-dashed border-line-strong bg-ink-50/60 text-ink-400 hover:border-ink-400'
                            : 'border-line bg-surface text-ink-800 hover:border-brand-400 hover:bg-ink-50/50',
                      )}
                    >
                      <span className={cn('text-sm font-semibold', isZero && 'line-through')}>{size}</span>
                      <span
                        className={cn(
                          'mt-0.5 text-[11px] font-medium tabular',
                          isZero ? 'text-danger-600' : isLow ? 'text-warning-700' : 'text-success-700',
                        )}
                      >
                        {isZero ? 'Out' : `${st} left`}
                      </span>
                      {isZero && otherTotal > 0 && (
                        <span className="mt-0.5 text-[9px] font-medium text-brand-700">+{otherTotal} other</span>
                      )}
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Other Shops Stock Availability */}
            {selectedVariant && otherShops.length > 0 && (
              <div className="rounded-lg border border-line bg-ink-50/50 px-3.5 py-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-700">
                    <Building2 className="h-3.5 w-3.5 text-ink-400" aria-hidden="true" />
                    Other shop availability ({selSize} · {selColor})
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    {otherShops.map((ob) => {
                      const q = selectedVariant.stock[ob.id] ?? 0
                      const obLoc = getShopLocation(biz, ob.id)
                      const sameLoc = obLoc && currentLocation && obLoc.id === currentLocation.id
                      return (
                        <Badge key={ob.id} tone={q > 0 ? 'brand' : 'neutral'} dot>
                          {sameLoc ? 'Same location · ' : obLoc ? `${obLoc.name} · ` : ''}
                          {ob.name}: {q} {q === 1 ? 'unit' : 'units'}
                        </Badge>
                      )
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Hold Bag Modal */}
      <Modal
        open={holdModalOpen}
        onClose={() => setHoldModalOpen(false)}
        title="Hold shopping bag"
        description="Reserve this bag while the customer browses or tries on another size."
        size="sm"
        footer={
          <>
            <Button variant="outline" onClick={() => setHoldModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="boutique-hold-form" variant="primary">
              <PauseCircle className="h-4 w-4" aria-hidden="true" />
              Hold bag
            </Button>
          </>
        }
      >
        <form id="boutique-hold-form" onSubmit={confirmHoldSale} className="space-y-3">
          <Field label="Hold label (optional)" htmlFor="boutique-hold-label" hint="e.g. fitting room #2 or customer name">
            <Input
              id="boutique-hold-label"
              autoFocus
              value={holdLabel}
              onChange={(e) => setHoldLabel(e.target.value)}
              placeholder="e.g. Fitting room 2 · Tariro"
            />
          </Field>
          <div className="rounded-md border border-line bg-ink-50/60 px-3 py-2 text-xs text-ink-600">
            {totals.itemCount} {totals.itemCount === 1 ? 'piece' : 'pieces'} · Total{' '}
            <strong className="text-ink-900 tabular">{money(totals.total)}</strong>
          </div>
        </form>
      </Modal>

      {/* Shared Modals */}
      <CustomerPickerModal
        open={customerModalOpen}
        onClose={() => setCustomerModalOpen(false)}
        selectedId={customerId}
        onSelect={setCustomerId}
      />

      <DiscountDialog
        open={Boolean(discountTarget)}
        onClose={() => setDiscountTarget(null)}
        title={discountTarget === 'cart' ? 'Bag discount' : `Item discount · ${discountLine?.name ?? ''}`}
        baseAmount={discountBase}
        initial={discountTarget === 'cart' ? cartDiscount : discountLine?.discount}
        onApply={(d) => {
          if (discountTarget === 'cart') {
            setCartDiscount(d)
          } else if (discountTarget) {
            setLines((prev) => prev.map((l) => (l.id === discountTarget ? { ...l, discount: d } : l)))
          }
        }}
      />

      <ConfirmDialog
        open={clearConfirmOpen}
        onClose={() => setClearConfirmOpen(false)}
        onConfirm={() => {
          setLines([])
          setCartDiscount(undefined)
          setCustomerId(undefined)
          toast('Shopping bag cleared', undefined, 'info')
        }}
        title="Clear shopping bag?"
        message={`Remove all ${totals.itemCount} piece${totals.itemCount === 1 ? '' : 's'} (${money(totals.total)}) from the active bag?`}
        confirmLabel="Clear bag"
      />

      <PaymentDialog
        open={payOpen}
        onClose={() => setPayOpen(false)}
        total={totals.total}
        onComplete={handleCompletePayment}
      />

      <ReceiptDialog tx={receiptTx} onClose={() => setReceiptTx(null)} />
    </div>
  )
}
