'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  Barcode,
  Check,
  CreditCard,
  LayoutGrid,
  List,
  Minus,
  PauseCircle,
  Percent,
  Plus,
  Scale,
  ShoppingCart,
  Trash2,
  User,
  X,
} from 'lucide-react'
import type { CartLine, Discount, Payment, Product, Transaction } from '@/lib/types'
import { useApp, useBiz, useConnectivity, usePendingStockCount, usePos } from '@/lib/store'
import { money, qty as fmtQty, unitLabel, zig } from '@/lib/format'
import { cartTotals, lineDiscount, lineGross, lineNet } from '@/lib/pos'
import { cn, round2, uid } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ConfirmDialog, Modal } from '@/components/ui/dialog'
import { EmptyState, toast } from '@/components/ui/feedback'
import { Field, Input, SearchInput } from '@/components/ui/input'
import { CustomerPickerModal } from '@/components/pos/shared/customer-picker'
import { DiscountDialog } from '@/components/pos/shared/discount-dialog'
import { PaymentDialog } from '@/components/pos/shared/payment-dialog'
import { ReceiptDialog } from '@/components/pos/shared/receipt-preview'
import { ProductThumb } from '@/components/ui/product-thumb'

const WEIGHT_PRESETS = [0.25, 0.5, 1, 1.5, 2]
const QUICK_SCAN_IDS = ['p_bread_white', 'p_oil', 'p_mazoe', 'p_eggs']

function playScanTone(kind: 'ok' | 'err' = 'ok') {
  try {
    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AudioCtx) return
    const ctx = new AudioCtx()
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = kind === 'ok' ? 'sine' : 'sawtooth'
    osc.frequency.value = kind === 'ok' ? 1180 : 280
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

export function RetailPos({ resumeHeldId }: { resumeHeldId?: string }) {
  const router = useRouter()
  const biz = useBiz()
  const pos = usePos()
  const conn = useConnectivity()
  const pendingStock = usePendingStockCount()
  const recordSale = useApp((s) => s.recordSale)
  const holdSale = useApp((s) => s.holdSale)
  const removeHeld = useApp((s) => s.removeHeld)

  const shop = biz.shops.find((b) => b.id === pos.shopId)
  const shopId = pos.shopId

  // Catalogue state
  const [scanCode, setScanCode] = useState('')
  const [scanFlash, setScanFlash] = useState<'ok' | 'err' | null>(null)
  const [lastAddedProductId, setLastAddedProductId] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [categoryId, setCategoryId] = useState<string>('all')
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid')

  // Cart state
  const [lines, setLines] = useState<CartLine[]>([])
  const [cartDiscount, setCartDiscount] = useState<Discount | undefined>(undefined)
  const [customerId, setCustomerId] = useState<string | undefined>(undefined)
  const [editingQtyId, setEditingQtyId] = useState<string | null>(null)
  const [editingQtyVal, setEditingQtyVal] = useState('')
  const [mobileCartOpen, setMobileCartOpen] = useState(false)

  // Modals
  const [weightProduct, setWeightProduct] = useState<Product | null>(null)
  const [weightEditingLineId, setWeightEditingLineId] = useState<string | null>(null)
  const [weightInput, setWeightInput] = useState('0.5')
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

  const categoryMap = useMemo(() => {
    const map = new Map<string, { name: string; color: string }>()
    for (const c of biz.categories) map.set(c.id, { name: c.name, color: c.color })
    return map
  }, [biz.categories])

  const quickScanProducts = useMemo(() => {
    const preferred = QUICK_SCAN_IDS.map((id) => activeProducts.find((p) => p.id === id)).filter(
      (p): p is Product => Boolean(p && (p.barcode || p.sku)),
    )
    if (preferred.length >= 3) return preferred.slice(0, 4)
    return activeProducts.filter((p) => p.barcode && !p.soldByWeight).slice(0, 4)
  }, [activeProducts])

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase()
    return activeProducts.filter((p) => {
      if (categoryId !== 'all' && p.categoryId !== categoryId) return false
      if (!q) return true
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.barcode ?? '').toLowerCase().includes(q)
      )
    })
  }, [activeProducts, categoryId, search])

  const cartQtyByProduct = useMemo(() => {
    const map = new Map<string, number>()
    for (const l of lines) map.set(l.productId, round2((map.get(l.productId) ?? 0) + l.qty))
    return map
  }, [lines])

  const totals = useMemo(
    () => cartTotals(lines, cartDiscount, biz.business.taxRate, biz.business.pricesIncludeTax),
    [lines, cartDiscount, biz.business.taxRate, biz.business.pricesIncludeTax],
  )

  const customer = customerId ? biz.customers.find((c) => c.id === customerId) : undefined

  // Auto-focus barcode scanner on mount
  useEffect(() => {
    scanRef.current?.focus()
  }, [])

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

  const triggerFlash = useCallback((kind: 'ok' | 'err', productId?: string) => {
    setScanFlash(kind)
    if (productId) setLastAddedProductId(productId)
    setTimeout(() => setScanFlash(null), 450)
    if (productId) setTimeout(() => setLastAddedProductId((cur) => (cur === productId ? null : cur)), 700)
  }, [])

  const getStock = useCallback((p: Product) => p.stock[shopId] ?? 0, [shopId])

  const openWeightModal = useCallback((p: Product, existingLine?: CartLine) => {
    setWeightProduct(p)
    setWeightEditingLineId(existingLine?.id ?? null)
    setWeightInput(existingLine ? String(existingLine.qty) : '0.5')
  }, [])

  const addProductToCart = useCallback(
    (p: Product, addQty = 1, viaScan = false) => {
      const stock = getStock(p)
      const currentInCart = lines.filter((l) => l.productId === p.id).reduce((s, l) => s + l.qty, 0)
      if (p.trackStock && !biz.business.settings.allowNegativeStock && round2(currentInCart + addQty) > stock) {
        playScanTone('err')
        triggerFlash('err')
        toast(
          stock <= 0 ? 'Out of stock' : 'Stock limit reached',
          stock <= 0
            ? `${p.name} has 0 stock at ${shop?.name ?? 'this shop'}.`
            : `Only ${fmtQty(stock, p.unit)} available at ${shop?.name ?? 'this shop'}.`,
          'warning',
        )
        return false
      }

      setLines((prev) => {
        const idx = prev.findIndex((l) => l.productId === p.id && !l.discount)
        if (idx >= 0) {
          return prev.map((l, i) => (i === idx ? { ...l, qty: round2(l.qty + addQty) } : l))
        }
        return [
          ...prev,
          {
            id: uid('ln'),
            productId: p.id,
            name: p.name,
            sku: p.sku,
            unit: p.unit,
            unitPrice: p.price,
            qty: round2(addQty),
          },
        ]
      })

      if (viaScan) {
        playScanTone('ok')
        toast('Scanned & added', `${p.name} · ${money(p.price)}`)
      }
      triggerFlash('ok', p.id)
      return true
    },
    [biz.business.settings.allowNegativeStock, shop?.name, getStock, lines, triggerFlash],
  )

  const handleProductClick = (p: Product) => {
    if (p.soldByWeight) {
      openWeightModal(p)
    } else {
      addProductToCart(p, 1, false)
    }
  }

  const handleBarcodeLookup = useCallback(
    (raw: string) => {
      const code = raw.trim()
      if (!code) return
      const needle = code.toLowerCase()
      const found = activeProducts.find(
        (p) => (p.barcode && p.barcode.toLowerCase() === needle) || p.sku.toLowerCase() === needle,
      )
      if (!found) {
        playScanTone('err')
        triggerFlash('err')
        toast('Barcode / SKU not found', `No active product matches "${code}".`, 'error')
        scanRef.current?.select()
        return
      }
      setScanCode('')
      if (found.soldByWeight) {
        playScanTone('ok')
        triggerFlash('ok', found.id)
        openWeightModal(found)
      } else {
        addProductToCart(found, 1, true)
      }
    },
    [activeProducts, addProductToCart, openWeightModal, triggerFlash],
  )

  const confirmWeight = (e: React.FormEvent) => {
    e.preventDefault()
    if (!weightProduct) return
    const w = round2(Number(weightInput) || 0)
    if (w <= 0) return

    const stock = getStock(weightProduct)
    const otherQty = lines
      .filter((l) => l.productId === weightProduct.id && l.id !== weightEditingLineId)
      .reduce((s, l) => s + l.qty, 0)

    if (weightProduct.trackStock && !biz.business.settings.allowNegativeStock && round2(otherQty + w) > stock) {
      toast(
        'Insufficient stock',
        `Only ${fmtQty(stock, weightProduct.unit)} available at ${shop?.name ?? 'this shop'}.`,
        'warning',
      )
      return
    }

    if (weightEditingLineId) {
      setLines((prev) => prev.map((l) => (l.id === weightEditingLineId ? { ...l, qty: w } : l)))
    } else {
      addProductToCart(weightProduct, w, false)
    }
    setWeightProduct(null)
    setWeightEditingLineId(null)
    setTimeout(() => scanRef.current?.focus(), 60)
  }

  const updateLineQty = (line: CartLine, nextQty: number) => {
    const rounded = round2(nextQty)
    if (rounded <= 0) {
      setLines((prev) => prev.filter((l) => l.id !== line.id))
      return
    }
    const prod = activeProducts.find((p) => p.id === line.productId)
    if (prod && prod.trackStock && !biz.business.settings.allowNegativeStock) {
      const stock = getStock(prod)
      const otherQty = lines.filter((l) => l.productId === prod.id && l.id !== line.id).reduce((s, l) => s + l.qty, 0)
      if (round2(otherQty + rounded) > stock) {
        toast('Stock limit reached', `Only ${fmtQty(stock, prod.unit)} available at ${shop?.name ?? 'this shop'}.`, 'warning')
        return
      }
    }
    setLines((prev) => prev.map((l) => (l.id === line.id ? { ...l, qty: rounded } : l)))
  }

  const commitInlineQty = (line: CartLine) => {
    const parsed = Number(editingQtyVal)
    setEditingQtyId(null)
    if (Number.isNaN(parsed)) return
    updateLineQty(line, parsed)
  }

  const openHoldSalePrompt = useCallback(() => {
    if (!lines.length) return
    const defaultName = customer
      ? customer.name
      : `Held cart · ${new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(new Date())}`
    setHoldLabel(defaultName)
    setHoldModalOpen(true)
  }, [customer, lines.length])

  const confirmHoldSale = (e: React.FormEvent) => {
    e.preventDefault()
    if (!lines.length) return
    const label =
      holdLabel.trim() ||
      `Held cart · ${new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(new Date())}`
    holdSale({ label, lines, cartDiscount, customerId })
    setLines([])
    setCartDiscount(undefined)
    setCustomerId(undefined)
    setHoldModalOpen(false)
    setMobileCartOpen(false)
    toast('Sale placed on hold', `${label} saved to Held Sales.`)
    setTimeout(() => scanRef.current?.focus(), 60)
  }

  const handleCompletePayment = (payments: Payment[]) => {
    const tx = recordSale({ lines, cartDiscount, payments, customerId })
    setLines([])
    setCartDiscount(undefined)
    setCustomerId(undefined)
    setMobileCartOpen(false)
    setReceiptTx(tx)
    toast(
      conn.online ? 'Sale completed' : 'Sale saved locally',
      `${tx.number} · ${money(tx.total)}${tx.change > 0 ? ` · Change ${money(tx.change)}` : ''}`,
    )
  }

  // Global keyboard shortcuts: F2 scanner, / search, F8 hold, F12 pay
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const dialogOpen = Boolean(document.querySelector('dialog[open]'))
      if (e.key === 'F2') {
        if (dialogOpen) return
        e.preventDefault()
        scanRef.current?.focus()
        scanRef.current?.select()
        return
      }
      if (e.key === 'F8') {
        if (dialogOpen || lines.length === 0) return
        e.preventDefault()
        openHoldSalePrompt()
        return
      }
      if (e.key === 'F12') {
        if (dialogOpen || lines.length === 0) return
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

  // Discount dialog target metadata
  const discountLine = discountTarget && discountTarget !== 'cart' ? lines.find((l) => l.id === discountTarget) : undefined
  const discountBase =
    discountTarget === 'cart'
      ? round2(totals.subtotal - totals.lineDiscounts)
      : discountLine
        ? lineGross(discountLine)
        : 0

  const weightPreviewNum = Math.max(0, Number(weightInput) || 0)
  const weightPreviewTotal = weightProduct ? round2(weightPreviewNum * weightProduct.price) : 0

  const cartPanel = (
    <aside
      aria-label="Active sale cart"
      className="flex h-full w-full flex-col bg-surface md:w-[360px] lg:w-[390px] xl:w-[400px] md:shrink-0 md:border-l md:border-line"
    >
      {/* Cart Header */}
      <div className="shrink-0 space-y-2.5 border-b border-line px-4 py-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShoppingCart className="h-4 w-4 text-brand-600" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-ink-900">Current Sale</h2>
            <Badge tone={totals.itemCount > 0 ? 'brand' : 'neutral'} className="tabular">
              {totals.itemCount} {totals.itemCount === 1 ? 'item' : 'items'}
            </Badge>
          </div>
          <div className="flex items-center gap-1">
            <Button
              size="xs"
              variant="outline"
              disabled={lines.length === 0}
              onClick={openHoldSalePrompt}
              title="Hold current sale (F8)"
            >
              <PauseCircle className="h-3.5 w-3.5" aria-hidden="true" />
              Hold
              <kbd className="hidden rounded bg-ink-100 px-1 font-mono text-[10px] text-ink-500 sm:inline">F8</kbd>
            </Button>
            <Button
              size="xs"
              variant="ghost"
              disabled={lines.length === 0}
              onClick={() => setClearConfirmOpen(true)}
              title="Clear cart"
              className="text-ink-500 hover:bg-danger-50 hover:text-danger-600"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="sr-only">Clear cart</span>
            </Button>
            {mobileCartOpen && (
              <Button size="xs" variant="ghost" onClick={() => setMobileCartOpen(false)} className="md:hidden">
                <X className="h-4 w-4" aria-hidden="true" />
              </Button>
            )}
          </div>
        </div>

        {/* Attached Customer Pill */}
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
                {customer.name} <span className="font-normal text-ink-500">· {customer.phone}</span>
              </span>
            ) : (
              <span>Attach customer (walk-in)</span>
            )}
          </span>
          {customer ? (
            <Badge tone="brand" className="shrink-0">
              {customer.loyaltyPoints} pts
            </Badge>
          ) : (
            <span className="shrink-0 text-[11px] font-medium text-brand-700">+ Add</span>
          )}
        </button>
      </div>

      {/* Scrollable Cart Lines */}
      <div className="min-h-0 flex-1 overflow-y-auto scrollbar-thin">
        {lines.length === 0 ? (
          <EmptyState
            icon={<Barcode className="h-5 w-5" />}
            title="Cart is empty"
            description="Scan a barcode (F2), tap a quick-scan sample, or pick items from the catalogue."
            className="h-full py-10"
          />
        ) : (
          <ul className="divide-y divide-line">
            {lines.map((l) => {
              const disc = lineDiscount(l)
              const net = lineNet(l)
              const gross = lineGross(l)
              const prod = activeProducts.find((p) => p.id === l.productId)
              const isWeighted = Boolean(prod?.soldByWeight || l.unit === 'kg')
              const isJustAdded = lastAddedProductId === l.productId

              return (
                <li
                  key={l.id}
                  className={cn(
                    'px-4 py-2.5 transition-colors',
                    isJustAdded ? 'bg-brand-50/80' : 'hover:bg-ink-50/40',
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-medium text-ink-900">{l.name}</p>
                      <p className="mt-0.5 text-[11px] text-ink-500 tabular">
                        {money(l.unitPrice)} / {unitLabel(l.unit, true)} · <span className="font-mono text-ink-400">{l.sku}</span>
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="text-[13px] font-semibold text-ink-900 tabular">{money(net)}</p>
                      {disc > 0 && (
                        <p className="text-[11px] text-ink-400 line-through tabular">{money(gross)}</p>
                      )}
                    </div>
                  </div>

                  <div className="mt-2 flex items-center justify-between gap-2">
                    {/* Qty stepper or weight edit */}
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        aria-label={`Decrease quantity of ${l.name}`}
                        onClick={() => updateLineQty(l, isWeighted ? l.qty - 0.25 : l.qty - 1)}
                        className="flex h-7 w-7 items-center justify-center rounded-md border border-line bg-surface text-ink-700 hover:bg-ink-50 active:bg-ink-100"
                      >
                        <Minus className="h-3 w-3" aria-hidden="true" />
                      </button>

                      {isWeighted ? (
                        <button
                          type="button"
                          onClick={() => prod && openWeightModal(prod, l)}
                          title="Edit weight"
                          className="inline-flex h-7 min-w-[64px] items-center justify-center gap-1 rounded-md border border-line bg-ink-50/70 px-2 text-xs font-semibold text-ink-900 tabular hover:border-brand-400"
                        >
                          <Scale className="h-3 w-3 text-ink-400" aria-hidden="true" />
                          {fmtQty(l.qty, l.unit)}
                        </button>
                      ) : editingQtyId === l.id ? (
                        <input
                          type="number"
                          min="0"
                          step="1"
                          autoFocus
                          aria-label={`Quantity for ${l.name}`}
                          value={editingQtyVal}
                          onChange={(e) => setEditingQtyVal(e.target.value)}
                          onBlur={() => commitInlineQty(l)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault()
                              if (e.nativeEvent.isComposing || e.keyCode === 229) return
                              commitInlineQty(l)
                            } else if (e.key === 'Escape') {
                              setEditingQtyId(null)
                            }
                          }}
                          className="h-7 w-12 rounded-md border border-brand-500 bg-surface px-1.5 text-center text-xs font-semibold text-ink-900 tabular focus:outline-none"
                        />
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingQtyId(l.id)
                            setEditingQtyVal(String(l.qty))
                          }}
                          title="Click to edit quantity"
                          className="h-7 min-w-[36px] rounded-md border border-line bg-ink-50/70 px-2 text-center text-xs font-semibold text-ink-900 tabular hover:border-brand-400"
                        >
                          {l.qty}
                        </button>
                      )}

                      <button
                        type="button"
                        aria-label={`Increase quantity of ${l.name}`}
                        onClick={() => updateLineQty(l, isWeighted ? l.qty + 0.25 : l.qty + 1)}
                        className="flex h-7 w-7 items-center justify-center rounded-md border border-line bg-surface text-ink-700 hover:bg-ink-50 active:bg-ink-100"
                      >
                        <Plus className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </div>

                    {/* Line discount pill & remove */}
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
                </li>
              )
            })}
          </ul>
        )}
      </div>

      {/* Summary Footer */}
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
              ? `Cart disc: ${cartDiscount.type === 'percent' ? `${cartDiscount.value}%` : money(cartDiscount.value)}`
              : 'Add cart discount'}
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
            Pay
            <kbd className="rounded bg-white/20 px-1.5 py-0.5 font-mono text-[10px] font-medium">F12</kbd>
          </span>
          <span className="text-base font-bold tabular">{money(totals.total)}</span>
        </Button>
      </div>
    </aside>
  )

  return (
    <div className="relative flex h-full flex-col overflow-hidden md:flex-row">
      {/* Left / Center Catalogue Workspace */}
      <section aria-label="Product catalogue" className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {/* Top Bar: Barcode Scanner + Quick Scan + Search + View Toggle */}
        <div className="shrink-0 space-y-2.5 border-b border-line bg-surface px-3 py-3 sm:px-4">
          {/* Row 1: Scanner + Quick-scan samples */}
          <div className="flex flex-col gap-2 xl:flex-row xl:items-center">
            <form
              onSubmit={(e) => {
                e.preventDefault()
                handleBarcodeLookup(scanCode)
              }}
              className="flex min-w-0 flex-1 items-center gap-2"
            >
              <label htmlFor="retail-barcode-scan" className="sr-only">
                Scan barcode or enter SKU
              </label>
              <div className="relative flex-1">
                <Barcode
                  className={cn(
                    'pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 transition-colors',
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
                  id="retail-barcode-scan"
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  value={scanCode}
                  onChange={(e) => setScanCode(e.target.value)}
                  placeholder="Scan barcode or type SKU + Enter…"
                  className={cn(
                    'h-10 w-full rounded-md border bg-surface pl-9 pr-14 font-mono text-sm text-ink-900 placeholder:font-sans placeholder:text-ink-400 transition-all focus:outline-none',
                    scanFlash === 'ok'
                      ? 'border-brand-500 bg-brand-50/40 ring-2 ring-brand-500/25'
                      : scanFlash === 'err'
                        ? 'border-danger-500 bg-danger-50/40 ring-2 ring-danger-500/25'
                        : 'border-line-strong focus:border-brand-500',
                  )}
                />
                <kbd className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 rounded border border-line bg-ink-50 px-1.5 py-0.5 font-mono text-[10px] font-medium text-ink-500">
                  F2
                </kbd>
              </div>
              <Button type="submit" variant="dark" size="md" className="h-10 shrink-0 px-3.5">
                Scan
              </Button>
            </form>

            {/* Quick scan sample bar for mouse-only demo testing */}
            {quickScanProducts.length > 0 && (
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                <span className="shrink-0 text-[11px] font-medium text-ink-400">Quick scan:</span>
                {quickScanProducts.map((p) => {
                  const shortLabel = p.name
                    .replace(/Lobels |Zimgold |Mazoe |Irvine's /g, '')
                    .split(/\s+/)
                    .slice(0, 2)
                    .join(' ')
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => handleBarcodeLookup(p.barcode ?? p.sku)}
                      title={`Test scan ${p.name} (${p.barcode ?? p.sku})`}
                      className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-line bg-ink-50/70 px-2 text-[11px] font-medium text-ink-700 transition-colors hover:border-brand-400 hover:bg-brand-50 hover:text-brand-800"
                    >
                      <Barcode className="h-3 w-3 text-ink-400" aria-hidden="true" />
                      <span>{shortLabel}</span>
                    </button>
                  )
                })}
              </div>
            )}
          </div>

          {/* Row 2: Product Search + Local Stock Projection Cue + Grid/List toggle */}
          <div className="flex items-center gap-2">
            <SearchInput
              inputRef={searchRef}
              value={search}
              onChange={setSearch}
              placeholder="Search products by name, SKU, or barcode (press /)"
              ariaLabel="Search products"
            />
            {(pendingStock > 0 || !conn.online) && (
              <Badge
                tone="warning"
                dot
                className="hidden shrink-0 lg:inline-flex"
                title="Stock counts reflect this terminal's local projected balance; movements upload as deltas when synced."
              >
                Local stock projection{pendingStock > 0 ? ` (${pendingStock} pending)` : ''}
              </Badge>
            )}
            <div role="group" aria-label="Catalogue layout" className="flex shrink-0 rounded-md border border-line bg-ink-50/60 p-0.5">
              <button
                type="button"
                aria-pressed={viewMode === 'grid'}
                onClick={() => setViewMode('grid')}
                title="Grid view"
                className={cn(
                  'flex h-8 w-8 items-center justify-center rounded text-ink-600 transition-colors',
                  viewMode === 'grid' ? 'bg-surface text-ink-900 shadow-xs' : 'hover:text-ink-900',
                )}
              >
                <LayoutGrid className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-pressed={viewMode === 'list'}
                onClick={() => setViewMode('list')}
                title="Compact list view"
                className={cn(
                  'flex h-8 w-8 items-center justify-center rounded text-ink-600 transition-colors',
                  viewMode === 'list' ? 'bg-surface text-ink-900 shadow-xs' : 'hover:text-ink-900',
                )}
              >
                <List className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Row 3: Category Filter Pills */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar" role="tablist" aria-label="Departments">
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
              All
              <span className={cn('text-[10px] tabular', categoryId === 'all' ? 'text-ink-300' : 'text-ink-400')}>
                {activeProducts.length}
              </span>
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
        </div>

        {/* Scrollable Product Grid / Compact List */}
        <div className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-4 scrollbar-thin">
          {filteredProducts.length === 0 ? (
            <EmptyState
              title="No matching products"
              description="Try another product name, SKU, barcode, or switch to All departments."
              action={
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setSearch('')
                    setCategoryId('all')
                  }}
                >
                  Reset filters
                </Button>
              }
            />
          ) : viewMode === 'grid' ? (
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
              {filteredProducts.map((p) => {
                const stock = getStock(p)
                const outOfStock = p.trackStock && stock <= 0
                const lowStock = p.trackStock && stock > 0 && stock <= p.reorderLevel
                const inCart = cartQtyByProduct.get(p.id) ?? 0
                const cat = categoryMap.get(p.categoryId)
                const isFlashed = lastAddedProductId === p.id

                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => handleProductClick(p)}
                    className={cn(
                      'group relative flex flex-col justify-between rounded-lg border bg-surface p-3 text-left transition-all active:scale-[0.99]',
                      isFlashed
                        ? 'border-brand-500 ring-2 ring-brand-500/30'
                        : outOfStock
                          ? 'border-line bg-ink-50/40 opacity-75 hover:border-danger-200'
                          : 'border-line hover:border-brand-400 hover:shadow-sm',
                    )}
                  >
                    <div>
                      <div className="flex items-start justify-between gap-1.5">
                        <span className="inline-flex items-center gap-1.5 text-[10px] font-medium text-ink-500">
                          <span
                            className="h-2 w-2 shrink-0 rounded-full"
                            style={{ backgroundColor: cat?.color ?? '#00a99d' }}
                            aria-hidden="true"
                          />
                          <span className="font-mono">{p.sku}</span>
                        </span>
                        {inCart > 0 && (
                          <span className="rounded-full bg-brand-500 px-1.5 py-0.5 text-[10px] font-semibold text-white tabular">
                            {p.soldByWeight ? `${inCart}kg` : inCart}
                          </span>
                        )}
                      </div>

                      <div className="mt-2 flex h-16 items-center justify-center overflow-hidden rounded-md bg-ink-50/70">
                        <ProductThumb product={p} categoryColor={cat?.color} size="md" className="h-14 w-14 border-0 bg-transparent" />
                      </div>
                      <p className="mt-1.5 line-clamp-2 min-h-[2.25rem] text-[13px] font-semibold leading-snug text-ink-900 group-hover:text-brand-800">
                        {p.name}
                      </p>
                    </div>

                    <div className="mt-3 space-y-1.5">
                      <div className="flex items-baseline justify-between gap-1">
                        <span className="text-base font-bold text-ink-900 tabular">{money(p.price)}</span>
                        <span className="inline-flex items-center gap-0.5 text-[11px] text-ink-500">
                          {p.soldByWeight && <Scale className="h-3 w-3 text-brand-600" aria-hidden="true" />}
                          /{unitLabel(p.unit, true)}
                        </span>
                      </div>

                      {/* Colour-coded stock indicator */}
                      <div className="flex items-center justify-between gap-1 pt-0.5">
                        <span
                          className={cn(
                            'inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium tabular',
                            outOfStock
                              ? 'bg-danger-50 text-danger-700'
                              : lowStock
                                ? 'bg-warning-50 text-warning-700'
                                : 'bg-success-50 text-success-700',
                          )}
                        >
                          <span
                            className={cn(
                              'h-1.5 w-1.5 rounded-full',
                              outOfStock ? 'bg-danger-500' : lowStock ? 'bg-warning-500' : 'bg-success-600',
                            )}
                            aria-hidden="true"
                          />
                          {outOfStock ? 'Out of stock' : `${fmtQty(stock, p.unit)}${lowStock ? ' · Low' : ''}`}
                        </span>
                      </div>
                    </div>
                  </button>
                )
              })}
            </div>
          ) : (
            <div className="overflow-hidden rounded-lg border border-line bg-surface">
              <div className="divide-y divide-line">
                {filteredProducts.map((p) => {
                  const stock = getStock(p)
                  const outOfStock = p.trackStock && stock <= 0
                  const lowStock = p.trackStock && stock > 0 && stock <= p.reorderLevel
                  const inCart = cartQtyByProduct.get(p.id) ?? 0
                  const cat = categoryMap.get(p.categoryId)
                  const isFlashed = lastAddedProductId === p.id

                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => handleProductClick(p)}
                      className={cn(
                        'flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors',
                        isFlashed
                          ? 'bg-brand-50'
                          : outOfStock
                            ? 'bg-ink-50/40 opacity-75 hover:bg-danger-50/30'
                            : 'hover:bg-ink-50/70',
                      )}
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-2.5">
                        <ProductThumb product={p} categoryColor={cat?.color} size="sm" />
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: cat?.color ?? '#00a99d' }}
                          aria-hidden="true"
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-sm font-medium text-ink-900">{p.name}</span>
                            {p.soldByWeight && (
                              <Badge tone="brand" className="text-[10px]">
                                <Scale className="h-2.5 w-2.5" aria-hidden="true" />
                                Weigh
                              </Badge>
                            )}
                            {inCart > 0 && (
                              <Badge tone="ink" className="text-[10px] tabular">
                                {p.soldByWeight ? `${inCart} kg` : `${inCart} in cart`}
                              </Badge>
                            )}
                          </div>
                          <p className="text-[11px] text-ink-500">
                            <span className="font-mono">{p.sku}</span>
                            {p.barcode && <span className="ml-2 font-mono text-ink-400">{p.barcode}</span>}
                            <span className="ml-2">· {unitLabel(p.unit)}</span>
                          </p>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-3">
                        <span
                          className={cn(
                            'inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs font-medium tabular',
                            outOfStock
                              ? 'bg-danger-50 text-danger-700'
                              : lowStock
                                ? 'bg-warning-50 text-warning-700'
                                : 'bg-success-50 text-success-700',
                          )}
                        >
                          <span
                            className={cn(
                              'h-1.5 w-1.5 rounded-full',
                              outOfStock ? 'bg-danger-500' : lowStock ? 'bg-warning-500' : 'bg-success-600',
                            )}
                            aria-hidden="true"
                          />
                          {outOfStock ? 'Out' : fmtQty(stock, p.unit)}
                        </span>
                        <div className="w-20 text-right">
                          <p className="text-sm font-bold text-ink-900 tabular">{money(p.price)}</p>
                          <p className="text-[10px] text-ink-400">per {unitLabel(p.unit, true)}</p>
                        </div>
                      </div>
                    </button>
                  )
                })}
              </div>
            </div>
          )}
        </div>

        {/* Mobile bottom cart launcher (< md) */}
        <div className="shrink-0 border-t border-line bg-surface p-2.5 md:hidden">
          <Button
            variant="primary"
            size="lg"
            className="w-full justify-between"
            onClick={() => setMobileCartOpen(true)}
          >
            <span className="flex items-center gap-2">
              <ShoppingCart className="h-4 w-4" aria-hidden="true" />
              View cart ({totals.itemCount})
            </span>
            <span className="font-bold tabular">{money(totals.total)}</span>
          </Button>
        </div>
      </section>

      {/* Desktop persistent Cart */}
      <div className="hidden h-full md:flex">{cartPanel}</div>

      {/* Mobile slide-over Cart */}
      {mobileCartOpen && (
        <div className="fixed inset-0 z-40 flex bg-ink-950/50 md:hidden">
          <div className="ml-auto flex h-full w-full max-w-md bg-surface shadow-lg">{cartPanel}</div>
        </div>
      )}

      {/* Enter Weight (kg) Modal */}
      <Modal
        open={Boolean(weightProduct)}
        onClose={() => {
          setWeightProduct(null)
          setWeightEditingLineId(null)
        }}
        title={weightProduct ? `Enter weight · ${weightProduct.name}` : 'Enter weight'}
        description={
          weightProduct
            ? `${money(weightProduct.price)} / kg · Available at ${shop?.name ?? 'shop'}: ${fmtQty(getStock(weightProduct), weightProduct.unit)}`
            : undefined
        }
        size="sm"
        footer={
          <>
            <Button
              variant="outline"
              onClick={() => {
                setWeightProduct(null)
                setWeightEditingLineId(null)
              }}
            >
              Cancel
            </Button>
            <Button type="submit" form="weight-entry-form" variant="primary" disabled={weightPreviewNum <= 0}>
              <Check className="h-4 w-4" aria-hidden="true" />
              {weightEditingLineId ? 'Update' : 'Add to cart'} · {money(weightPreviewTotal)}
            </Button>
          </>
        }
      >
        {weightProduct && (
          <form id="weight-entry-form" onSubmit={confirmWeight} className="space-y-4">
            <Field label="Weight (kg)" htmlFor="weight-kg-input">
              <Input
                id="weight-kg-input"
                type="number"
                inputMode="decimal"
                step="0.01"
                min="0.01"
                autoFocus
                value={weightInput}
                onChange={(e) => setWeightInput(e.target.value)}
                className="h-11 text-lg font-semibold tabular"
              />
            </Field>

            <div>
              <p className="mb-1.5 text-xs font-medium text-ink-600">Quick presets</p>
              <div className="grid grid-cols-5 gap-1.5">
                {WEIGHT_PRESETS.map((preset) => {
                  const active = Math.abs(weightPreviewNum - preset) < 0.001
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setWeightInput(String(preset))}
                      className={cn(
                        'h-9 rounded-md border text-xs font-semibold tabular transition-colors',
                        active
                          ? 'border-brand-500 bg-brand-50 text-brand-800'
                          : 'border-line bg-surface text-ink-700 hover:bg-ink-50',
                      )}
                    >
                      {preset} kg
                    </button>
                  )
                })}
              </div>
            </div>

            <div className="flex items-center justify-between rounded-lg bg-ink-900 px-4 py-3 text-white">
              <div>
                <p className="text-[11px] text-ink-300">Calculated line price</p>
                <p className="text-xs text-ink-400 tabular">
                  {weightPreviewNum.toFixed(2)} kg × {money(weightProduct.price)}
                </p>
              </div>
              <div className="text-right">
                <p className="text-lg font-bold text-brand-400 tabular">{money(weightPreviewTotal)}</p>
                <p className="text-[11px] text-ink-400 tabular">{zig(round2(weightPreviewTotal * biz.business.zigRate))}</p>
              </div>
            </div>
          </form>
        )}
      </Modal>

      {/* Hold Sale Modal */}
      <Modal
        open={holdModalOpen}
        onClose={() => setHoldModalOpen(false)}
        title="Hold current sale"
        description="Save this cart so you can serve the next customer and resume later."
        size="sm"
        footer={
          <>
            <Button variant="outline" onClick={() => setHoldModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="hold-sale-form" variant="primary">
              <PauseCircle className="h-4 w-4" aria-hidden="true" />
              Hold sale
            </Button>
          </>
        }
      >
        <form id="hold-sale-form" onSubmit={confirmHoldSale} className="space-y-3">
          <Field label="Hold label (optional)" htmlFor="hold-sale-label" hint="e.g. customer name or trolley note">
            <Input
              id="hold-sale-label"
              autoFocus
              value={holdLabel}
              onChange={(e) => setHoldLabel(e.target.value)}
              placeholder="e.g. Lady in blue jacket"
            />
          </Field>
          <div className="rounded-md border border-line bg-ink-50/60 px-3 py-2 text-xs text-ink-600">
            {totals.itemCount} {totals.itemCount === 1 ? 'item' : 'items'} · Total{' '}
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
        title={discountTarget === 'cart' ? 'Cart discount' : `Line discount · ${discountLine?.name ?? ''}`}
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
          toast('Cart cleared', undefined, 'info')
        }}
        title="Clear active cart?"
        message={`This removes all ${totals.itemCount} item${totals.itemCount === 1 ? '' : 's'} (${money(totals.total)}) from the current sale.`}
        confirmLabel="Clear cart"
      />

      <PaymentDialog
        open={payOpen}
        onClose={() => setPayOpen(false)}
        total={totals.total}
        onComplete={handleCompletePayment}
      />

      <ReceiptDialog
        tx={receiptTx}
        onClose={() => {
          setReceiptTx(null)
          setTimeout(() => scanRef.current?.focus(), 60)
        }}
      />
    </div>
  )
}
