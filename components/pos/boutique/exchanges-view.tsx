'use client'

import { useMemo, useState } from 'react'
import {
  ArrowLeftRight,
  Building2,
  Check,
  Minus,
  Plus,
  Receipt,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Trash2,
} from 'lucide-react'
import type { CartLine, Payment, PaymentMethod, Product, ProductVariant, Transaction } from '@/lib/types'
import { useApp, useBiz, usePos } from '@/lib/store'
import { COLOR_SWATCHES } from '@/lib/mock/boutique'
import { getHistory } from '@/lib/mock/history'
import { dateTime, money, PAYMENT_LABELS, zig } from '@/lib/format'
import { lineNet } from '@/lib/pos'
import { cn, round2, uid } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Modal } from '@/components/ui/dialog'
import { EmptyState, toast } from '@/components/ui/feedback'
import { SearchInput } from '@/components/ui/input'
import { ProductThumb } from '@/components/ui/product-thumb'
import { PaymentDialog } from '@/components/pos/shared/payment-dialog'
import { ReceiptDialog } from '@/components/pos/shared/receipt-preview'

const RETURN_REASONS = [
  'Wrong size',
  'Different colour preferred',
  'Faulty / damaged',
  'Gift exchange',
  'Customer changed mind',
] as const

const LIGHT_COLORS = new Set(['White', 'Cream', 'Sand', 'Natural'])

function getSwatchHex(color: string) {
  return COLOR_SWATCHES[color] ?? '#565a85'
}

export function BoutiqueExchangesView() {
  const biz = useBiz()
  const pos = usePos()
  const recordSale = useApp((s) => s.recordSale)
  const recordRefund = useApp((s) => s.recordRefund)

  const shopId = pos.shopId
  const shop = biz.shops.find((b) => b.id === shopId)
  const otherShops = useMemo(() => biz.shops.filter((b) => b.id !== shopId), [biz.shops, shopId])

  // Step 1: Original sale lookup
  const [receiptQuery, setReceiptQuery] = useState('')
  const [selectedSaleId, setSelectedSaleId] = useState<string | null>(null)

  // Step 2: Returned items & reason
  const [returnQtys, setReturnQtys] = useState<Record<string, number>>({})
  const [reason, setReason] = useState<string>(RETURN_REASONS[0])

  // Step 3: Mode (exchange vs refund)
  const [mode, setMode] = useState<'exchange' | 'refund'>('exchange')
  const [refundMethod, setRefundMethod] = useState<PaymentMethod>(biz.business.enabledPayments[0] ?? 'cash_usd')

  // Replacement items (for Exchange mode)
  const [replacements, setReplacements] = useState<CartLine[]>([])
  const [pickerOpen, setPickerOpen] = useState(false)
  const [pickerSearch, setPickerSearch] = useState('')
  const [pickerProduct, setPickerProduct] = useState<Product | null>(null)
  const [pickerColor, setPickerColor] = useState('')
  const [pickerSize, setPickerSize] = useState('')

  // Payment & Receipt dialogs
  const [payOpen, setPayOpen] = useState(false)
  const [receiptTx, setReceiptTx] = useState<Transaction | null>(null)

  const shopSales = useMemo(() => {
    const localSales = biz.transactions.filter((t) => t.shopId === shopId && t.kind === 'sale' && t.status !== 'voided')
    const histSales = getHistory(biz).filter((t) => t.shopId === shopId && t.kind === 'sale' && t.status !== 'voided')
    return [...localSales, ...histSales]
  }, [biz, shopId])

  const visibleSales = useMemo(() => {
    const q = receiptQuery.trim().toLowerCase()
    if (!q) return shopSales.slice(0, 20)
    return shopSales
      .filter((t) => {
        const cust = t.customerId ? biz.customers.find((c) => c.id === t.customerId)?.name.toLowerCase() ?? '' : ''
        return (
          t.number.toLowerCase().includes(q) ||
          cust.includes(q) ||
          t.lines.some((l) => l.name.toLowerCase().includes(q) || l.sku.toLowerCase().includes(q))
        )
      })
      .slice(0, 25)
  }, [shopSales, biz.customers, receiptQuery])

  const selectedSale = useMemo(
    () => shopSales.find((t) => t.id === selectedSaleId) ?? null,
    [shopSales, selectedSaleId],
  )

  const activeProducts = useMemo(() => biz.products.filter((p) => p.active && !p.isIngredient), [biz.products])

  const selectOriginalSale = (tx: Transaction) => {
    setSelectedSaleId(tx.id)
    // Pre-select first line with qty 1 for snappy flow (unless already refunded)
    const init: Record<string, number> = {}
    if (tx.status !== 'refunded' && tx.lines.length > 0) {
      init[tx.lines[0]!.id] = 1
    }
    setReturnQtys(init)
    setReplacements([])
    setReason(RETURN_REASONS[0])
    setRefundMethod(tx.payments[0]?.method ?? biz.business.enabledPayments[0] ?? 'cash_usd')
  }

  // Returned lines (positive qty for refund, effective unit price accounting for any original line discount)
  const returnedPositiveLines = useMemo<CartLine[]>(() => {
    if (!selectedSale) return []
    const out: CartLine[] = []
    for (const l of selectedSale.lines) {
      const rq = returnQtys[l.id] ?? 0
      if (rq <= 0) continue
      const effectiveUnit = l.qty > 0 ? round2(lineNet(l) / l.qty) : l.unitPrice
      out.push({
        ...l,
        id: uid('ret'),
        qty: rq,
        unitPrice: effectiveUnit,
        discount: undefined,
      })
    }
    return out
  }, [selectedSale, returnQtys])

  const returnCredit = useMemo(
    () => round2(returnedPositiveLines.reduce((s, l) => s + round2(l.unitPrice * l.qty), 0)),
    [returnedPositiveLines],
  )

  const replacementTotal = useMemo(
    () => round2(replacements.reduce((s, l) => s + round2(l.unitPrice * l.qty), 0)),
    [replacements],
  )

  /** Positive = customer pays balance; 0 = even exchange; Negative = refund credit to customer */
  const netDiff = round2(replacementTotal - returnCredit)

  // Open variant picker modal (optionally pre-focused on a specific style for 1-click size/colour swap)
  const openStylePicker = (preselectProduct?: Product, preferredColor?: string) => {
    setPickerSearch('')
    if (preselectProduct) {
      const colors = preselectProduct.colors ?? []
      const sizes = preselectProduct.sizes ?? []
      const c =
        preferredColor && colors.includes(preferredColor)
          ? preferredColor
          : colors.find((col) => (preselectProduct.variants ?? []).some((v) => v.color === col && (v.stock[shopId] ?? 0) > 0)) ??
            colors[0] ??
            ''
      const s =
        sizes.find((sz) => (preselectProduct.variants?.find((v) => v.color === c && v.size === sz)?.stock[shopId] ?? 0) > 0) ??
        sizes[0] ??
        ''
      setPickerProduct(preselectProduct)
      setPickerColor(c)
      setPickerSize(s)
    } else {
      setPickerProduct(null)
      setPickerColor('')
      setPickerSize('')
    }
    setPickerOpen(true)
  }

  const selectPickerStyle = (prod: Product) => {
    const colors = prod.colors ?? []
    const sizes = prod.sizes ?? []
    const c =
      colors.find((col) => (prod.variants ?? []).some((v) => v.color === col && (v.stock[shopId] ?? 0) > 0)) ??
      colors[0] ??
      ''
    const s =
      sizes.find((sz) => (prod.variants?.find((v) => v.color === c && v.size === sz)?.stock[shopId] ?? 0) > 0) ??
      sizes[0] ??
      ''
    setPickerProduct(prod)
    setPickerColor(c)
    setPickerSize(s)
  }

  const pickerVariant: ProductVariant | undefined = useMemo(() => {
    if (!pickerProduct) return undefined
    return pickerProduct.variants?.find((v) => v.color === pickerColor && v.size === pickerSize)
  }, [pickerProduct, pickerColor, pickerSize])

  const pickerVariantStock = pickerVariant ? pickerVariant.stock[shopId] ?? 0 : pickerProduct?.stock[shopId] ?? 0

  const addReplacementVariant = () => {
    if (!pickerProduct) return
    if (pickerProduct.variants?.length) {
      if (!pickerVariant) return
      const alreadyPicked = replacements
        .filter((l) => l.variantId === pickerVariant.id)
        .reduce((s, l) => s + l.qty, 0)
      if (!biz.business.settings.allowNegativeStock && alreadyPicked + 1 > pickerVariantStock) {
        toast('Out of stock at this shop', `Only ${pickerVariantStock} available at ${shop?.name ?? 'shop'}.`, 'warning')
        return
      }
      const price = pickerVariant.price ?? pickerProduct.price
      const label = `${pickerVariant.size} · ${pickerVariant.color}`
      setReplacements((prev) => {
        const idx = prev.findIndex((l) => l.productId === pickerProduct.id && l.variantId === pickerVariant.id)
        if (idx >= 0) return prev.map((l, i) => (i === idx ? { ...l, qty: l.qty + 1 } : l))
        return [
          ...prev,
          {
            id: uid('rep'),
            productId: pickerProduct.id,
            variantId: pickerVariant.id,
            name: pickerProduct.name,
            variantLabel: label,
            sku: pickerVariant.sku,
            unit: pickerProduct.unit,
            unitPrice: price,
            qty: 1,
          },
        ]
      })
      toast('Replacement added', `${pickerProduct.name} · ${label}`)
    } else {
      setReplacements((prev) => [
        ...prev,
        {
          id: uid('rep'),
          productId: pickerProduct.id,
          name: pickerProduct.name,
          sku: pickerProduct.sku,
          unit: pickerProduct.unit,
          unitPrice: pickerProduct.price,
          qty: 1,
        },
      ])
    }
    setPickerOpen(false)
  }

  const resetWorkflow = () => {
    setSelectedSaleId(null)
    setReturnQtys({})
    setReplacements([])
    setReason(RETURN_REASONS[0])
  }

  const handleCompleteRefund = () => {
    if (!selectedSale || returnedPositiveLines.length === 0) return
    const tx = recordRefund({
      originalId: selectedSale.id,
      lines: returnedPositiveLines,
      reason,
      method: refundMethod,
    })
    toast('Refund processed', `${tx.number} · ${money(tx.total)} refunded via ${PAYMENT_LABELS[refundMethod]}.`)
    setReceiptTx(tx)
    resetWorkflow()
  }

  const finalizeExchange = (payments: Payment[]) => {
    if (!selectedSale || returnedPositiveLines.length === 0 || replacements.length === 0) return
    const returnedNegativeLines: CartLine[] = returnedPositiveLines.map((l) => ({
      ...l,
      qty: -Math.abs(l.qty),
    }))
    // For credit refunds (netDiff < 0), store negative payment amounts so till cash_refund logs cleanly with $0 change
    const normalizedPayments: Payment[] =
      netDiff < 0 ? payments.map((p) => ({ ...p, amount: -Math.abs(p.amount) })) : payments

    const tx = recordSale({
      kind: 'exchange',
      refOf: selectedSale.id,
      reason,
      customerId: selectedSale.customerId,
      lines: [...returnedNegativeLines, ...replacements],
      payments: normalizedPayments,
    })

    toast(
      'Exchange completed',
      netDiff === 0
        ? `${tx.number} · Even exchange ($0.00)`
        : netDiff > 0
          ? `${tx.number} · Balance paid ${money(netDiff)}`
          : `${tx.number} · Credit refunded ${money(Math.abs(netDiff))}`,
    )
    setReceiptTx(tx)
    resetWorkflow()
  }

  const filteredPickerProducts = useMemo(() => {
    const q = pickerSearch.trim().toLowerCase()
    if (!q) return activeProducts
    return activeProducts.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.brand ?? '').toLowerCase().includes(q) ||
        (p.colors ?? []).some((c) => c.toLowerCase().includes(q)),
    )
  }, [activeProducts, pickerSearch])

  const resolveThumbInfo = (l: CartLine) => {
    const prod = biz.products.find((p) => p.id === l.productId)
    const variant = prod?.variants?.find((v) => v.id === l.variantId)
    const colorName = variant?.color ?? l.variantLabel?.split('·')[1]?.trim()
    return { prod, colorName }
  }

  const canProcessRefund = Boolean(
    selectedSale && selectedSale.status !== 'refunded' && returnedPositiveLines.length > 0,
  )
  const canProcessExchange = Boolean(
    selectedSale && selectedSale.status !== 'refunded' && returnedPositiveLines.length > 0 && replacements.length > 0,
  )

  return (
    <div className="h-full overflow-y-auto p-4 sm:p-6 scrollbar-thin">
      <div className="mx-auto max-w-6xl space-y-5">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-semibold text-ink-900">Exchanges &amp; returns</h1>
            <p className="text-xs text-ink-500">
              Look up a receipt at <strong className="text-ink-800">{shop?.name ?? 'this shop'}</strong>, select returned garment(s), then swap size/colour or issue a refund.
            </p>
          </div>
          {selectedSale && (
            <Button size="sm" variant="outline" onClick={resetWorkflow}>
              Start new lookup
            </Button>
          )}
        </div>

        <div className="grid gap-5 lg:grid-cols-12">
          {/* STEP 1: Original Receipt Lookup */}
          <div className="lg:col-span-5">
            <Card padded={false} className="flex h-full flex-col overflow-hidden">
              <div className="space-y-3 border-b border-line p-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-ink-900 text-[11px] font-bold text-white">
                      1
                    </span>
                    <h2 className="text-sm font-semibold text-ink-900">Find original receipt</h2>
                  </div>
                  <Badge tone="neutral">{visibleSales.length} recent</Badge>
                </div>
                <SearchInput
                  value={receiptQuery}
                  onChange={setReceiptQuery}
                  placeholder="Receipt # (e.g. NDT-SLV-…), item, or customer"
                  ariaLabel="Search receipts"
                />
              </div>

              <div className="max-h-[540px] flex-1 overflow-y-auto divide-y divide-line scrollbar-thin">
                {visibleSales.length === 0 ? (
                  <EmptyState
                    icon={<Receipt className="h-5 w-5" />}
                    title="No matching sales"
                    description="Try searching by receipt number, garment name, or customer."
                  />
                ) : (
                  visibleSales.map((tx) => {
                    const active = tx.id === selectedSaleId
                    const cust = tx.customerId ? biz.customers.find((c) => c.id === tx.customerId) : undefined
                    const summary = tx.lines.map((l) => `${l.qty}× ${l.name}`).join(', ')

                    return (
                      <button
                        key={tx.id}
                        type="button"
                        onClick={() => selectOriginalSale(tx)}
                        className={cn(
                          'flex w-full items-start justify-between gap-3 px-4 py-3 text-left transition-colors',
                          active ? 'bg-brand-50/80 ring-1 ring-inset ring-brand-500/40' : 'hover:bg-ink-50/70',
                        )}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-xs font-semibold text-ink-900">{tx.number}</span>
                            {tx.status !== 'completed' && (
                              <Badge tone={tx.status === 'refunded' ? 'danger' : 'warning'}>
                                {tx.status.replace('_', ' ')}
                              </Badge>
                            )}
                          </div>
                          <p className="mt-0.5 truncate text-xs text-ink-600">{summary}</p>
                          <p className="mt-1 text-[11px] text-ink-400">
                            {dateTime(tx.createdAt)}
                            {cust ? ` · ${cust.name}` : ''}
                          </p>
                        </div>
                        <div className="shrink-0 text-right">
                          <p className="text-sm font-bold text-ink-900 tabular">{money(tx.total)}</p>
                          <p className="text-[11px] text-ink-500">
                            {tx.payments.map((p) => PAYMENT_LABELS[p.method]).join(' + ')}
                          </p>
                        </div>
                      </button>
                    )
                  })
                )}
              </div>
            </Card>
          </div>

          {/* STEPS 2 & 3: Return Selection + Exchange / Refund Action */}
          <div className="space-y-5 lg:col-span-7">
            {!selectedSale ? (
              <Card className="flex min-h-[360px] items-center justify-center">
                <EmptyState
                  icon={<ArrowLeftRight className="h-5 w-5" />}
                  title="Select a sale to begin"
                  description="Choose a recent transaction on the left or search by receipt number to process a size exchange or return."
                />
              </Card>
            ) : (
              <>
                {/* STEP 2: Returned Item(s) & Reason */}
                <Card>
                  <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-ink-900 text-[11px] font-bold text-white">
                        2
                      </span>
                      <div>
                        <h2 className="text-sm font-semibold text-ink-900">
                          Select item(s) being returned · <span className="font-mono">{selectedSale.number}</span>
                        </h2>
                        <p className="text-xs text-ink-500">{dateTime(selectedSale.createdAt)}</p>
                      </div>
                    </div>
                    {selectedSale.status === 'refunded' ? (
                      <Badge tone="danger">Already refunded</Badge>
                    ) : (
                      <Button
                        size="xs"
                        variant="ghost"
                        onClick={() => {
                          const allSelected = selectedSale.lines.every((l) => (returnQtys[l.id] ?? 0) === l.qty)
                          const next: Record<string, number> = {}
                          for (const l of selectedSale.lines) next[l.id] = allSelected ? 0 : l.qty
                          setReturnQtys(next)
                        }}
                      >
                        {selectedSale.lines.every((l) => (returnQtys[l.id] ?? 0) === l.qty)
                          ? 'Unselect all'
                          : 'Select all items'}
                      </Button>
                    )}
                  </div>

                  {selectedSale.status === 'refunded' && (
                    <div className="mb-3 flex items-center gap-2 rounded-md border border-danger-100 bg-danger-50 px-3 py-2 text-xs text-danger-700">
                      <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>All items on this receipt have already been refunded. Select another sale to proceed.</span>
                    </div>
                  )}

                  <ul className="divide-y divide-line rounded-lg border border-line">
                    {selectedSale.lines.map((l) => {
                      const rq = returnQtys[l.id] ?? 0
                      const checked = rq > 0
                      const { prod, colorName } = resolveThumbInfo(l)
                      const effectiveUnit = l.qty > 0 ? round2(lineNet(l) / l.qty) : l.unitPrice

                      return (
                        <li
                          key={l.id}
                          className={cn(
                            'flex flex-wrap items-center justify-between gap-3 px-3.5 py-3 transition-colors',
                            checked ? 'bg-brand-50/45' : 'bg-surface',
                          )}
                        >
                          <div className="flex min-w-0 flex-1 items-center gap-3">
                            <input
                              type="checkbox"
                              aria-label={`Return ${l.name}`}
                              disabled={selectedSale.status === 'refunded'}
                              checked={checked}
                              onChange={(e) =>
                                setReturnQtys((m) => ({ ...m, [l.id]: e.target.checked ? l.qty : 0 }))
                              }
                              className="h-4 w-4 rounded border-line-strong accent-brand-500"
                            />
                            {prod && <ProductThumb product={prod} colorName={colorName} size="sm" />}
                            <div className="min-w-0">
                              <p className="truncate text-sm font-medium text-ink-900">{l.name}</p>
                              <p className="text-xs text-ink-500">
                                {l.variantLabel ? `${l.variantLabel} · ` : ''}
                                <span className="font-mono">{l.sku}</span> · Sold {l.qty} × {money(effectiveUnit)}
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-3">
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                aria-label={`Decrease return qty for ${l.name}`}
                                disabled={selectedSale.status === 'refunded' || rq <= 0}
                                onClick={() => setReturnQtys((m) => ({ ...m, [l.id]: Math.max(0, rq - 1) }))}
                                className="flex h-7 w-7 items-center justify-center rounded-md border border-line bg-surface text-ink-700 hover:bg-ink-50 disabled:opacity-40"
                              >
                                <Minus className="h-3 w-3" aria-hidden="true" />
                              </button>
                              <span className="w-8 text-center text-xs font-semibold text-ink-900 tabular">
                                {rq}/{l.qty}
                              </span>
                              <button
                                type="button"
                                aria-label={`Increase return qty for ${l.name}`}
                                disabled={selectedSale.status === 'refunded' || rq >= l.qty}
                                onClick={() => setReturnQtys((m) => ({ ...m, [l.id]: Math.min(l.qty, rq + 1) }))}
                                className="flex h-7 w-7 items-center justify-center rounded-md border border-line bg-surface text-ink-700 hover:bg-ink-50 disabled:opacity-40"
                              >
                                <Plus className="h-3 w-3" aria-hidden="true" />
                              </button>
                            </div>
                            <span className="w-16 text-right text-sm font-semibold text-ink-900 tabular">
                              {rq > 0 ? `-${money(round2(effectiveUnit * rq))}` : '—'}
                            </span>
                          </div>
                        </li>
                      )
                    })}
                  </ul>

                  {/* Return Reason Pills */}
                  <div className="mt-4">
                    <p className="mb-2 text-xs font-medium text-ink-700">Reason for return / exchange</p>
                    <div className="flex flex-wrap gap-1.5">
                      {RETURN_REASONS.map((r) => {
                        const active = reason === r
                        return (
                          <button
                            key={r}
                            type="button"
                            onClick={() => setReason(r)}
                            className={cn(
                              'rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors',
                              active
                                ? 'border-brand-500 bg-brand-50 text-brand-800'
                                : 'border-line bg-surface text-ink-600 hover:bg-ink-50',
                            )}
                          >
                            {r}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                </Card>

                {/* STEP 3: Mode Toggle (Exchange vs Return & Refund) */}
                <Card>
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-ink-900 text-[11px] font-bold text-white">
                        3
                      </span>
                      <h2 className="text-sm font-semibold text-ink-900">Choose resolution</h2>
                    </div>

                    <div className="grid grid-cols-2 rounded-lg border border-line bg-ink-50/70 p-0.5">
                      <button
                        type="button"
                        onClick={() => setMode('exchange')}
                        className={cn(
                          'inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors',
                          mode === 'exchange' ? 'bg-surface text-ink-900 shadow-xs' : 'text-ink-500 hover:text-ink-800',
                        )}
                      >
                        <ArrowLeftRight className="h-3.5 w-3.5 text-brand-600" aria-hidden="true" />
                        Exchange item
                      </button>
                      <button
                        type="button"
                        onClick={() => setMode('refund')}
                        className={cn(
                          'inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors',
                          mode === 'refund' ? 'bg-surface text-ink-900 shadow-xs' : 'text-ink-500 hover:text-ink-800',
                        )}
                      >
                        <RotateCcw className="h-3.5 w-3.5 text-danger-600" aria-hidden="true" />
                        Return &amp; refund
                      </button>
                    </div>
                  </div>

                  {mode === 'exchange' ? (
                    <div className="space-y-4">
                      {/* Quick-swap shortcuts for returned style(s) + browse all button */}
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-line-strong bg-ink-50/40 p-3">
                        <div className="flex flex-wrap items-center gap-2">
                          {returnedPositiveLines.slice(0, 2).map((rl) => {
                            const prod = activeProducts.find((p) => p.id === rl.productId)
                            if (!prod) return null
                            const origColor = rl.variantLabel?.split('·')[1]?.trim()
                            return (
                              <Button
                                key={rl.id}
                                size="xs"
                                variant="outline"
                                onClick={() => openStylePicker(prod, origColor)}
                              >
                                <Sparkles className="h-3 w-3 text-brand-600" aria-hidden="true" />
                                Swap size/colour: {prod.name.split(' ').slice(0, 2).join(' ')}
                              </Button>
                            )
                          })}
                        </div>
                        <Button size="sm" variant="dark" onClick={() => openStylePicker()}>
                          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                          Pick replacement style
                        </Button>
                      </div>

                      {/* Chosen Replacement Items */}
                      {replacements.length === 0 ? (
                        <div className="rounded-lg border border-line bg-surface px-4 py-6 text-center text-xs text-ink-500">
                          No replacement garment selected yet. Click <strong>Swap size/colour</strong> or{' '}
                          <strong>Pick replacement style</strong> above.
                        </div>
                      ) : (
                        <ul className="divide-y divide-line rounded-lg border border-line">
                          {replacements.map((rep) => {
                            const { prod, colorName } = resolveThumbInfo(rep)
                            return (
                              <li key={rep.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                                <div className="flex min-w-0 items-center gap-3">
                                  {prod && <ProductThumb product={prod} colorName={colorName} size="sm" />}
                                  <div className="min-w-0">
                                    <p className="truncate text-sm font-medium text-ink-900">{rep.name}</p>
                                    <p className="text-xs text-ink-500">
                                      {rep.variantLabel} · <span className="font-mono">{rep.sku}</span>
                                    </p>
                                  </div>
                                </div>
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    aria-label="Decrease replacement qty"
                                    onClick={() =>
                                      setReplacements((prev) =>
                                        prev
                                          .map((x) => (x.id === rep.id ? { ...x, qty: x.qty - 1 } : x))
                                          .filter((x) => x.qty > 0),
                                      )
                                    }
                                    className="flex h-7 w-7 items-center justify-center rounded-md border border-line text-ink-700 hover:bg-ink-50"
                                  >
                                    <Minus className="h-3 w-3" aria-hidden="true" />
                                  </button>
                                  <span className="w-6 text-center text-xs font-semibold tabular">{rep.qty}</span>
                                  <button
                                    type="button"
                                    aria-label="Increase replacement qty"
                                    onClick={() => {
                                      const v = prod?.variants?.find((x) => x.id === rep.variantId)
                                      const avail = v ? (v.stock[shopId] ?? 0) : (prod?.stock[shopId] ?? 0)
                                      if (prod?.trackStock && !biz.business.settings.allowNegativeStock && rep.qty + 1 > avail) {
                                        toast('Stock limit reached', `Only ${avail} available at ${shop?.name ?? 'this shop'}.`, 'warning')
                                        return
                                      }
                                      setReplacements((prev) =>
                                        prev.map((x) => (x.id === rep.id ? { ...x, qty: x.qty + 1 } : x)),
                                      )
                                    }}
                                    className="flex h-7 w-7 items-center justify-center rounded-md border border-line text-ink-700 hover:bg-ink-50"
                                  >
                                    <Plus className="h-3 w-3" aria-hidden="true" />
                                  </button>
                                  <span className="w-16 text-right text-sm font-semibold text-ink-900 tabular">
                                    +{money(round2(rep.unitPrice * rep.qty))}
                                  </span>
                                  <button
                                    type="button"
                                    aria-label={`Remove ${rep.name}`}
                                    onClick={() => setReplacements((prev) => prev.filter((x) => x.id !== rep.id))}
                                    className="rounded p-1 text-ink-400 hover:bg-danger-50 hover:text-danger-600"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                  </button>
                                </div>
                              </li>
                            )
                          })}
                        </ul>
                      )}

                      {/* Net Exchange Summary */}
                      <div className="rounded-lg bg-ink-900 p-4 text-white">
                        <div className="grid gap-3 sm:grid-cols-3">
                          <div>
                            <p className="text-[11px] uppercase tracking-wider text-ink-300">Return credit</p>
                            <p className="mt-0.5 text-lg font-bold text-brand-300 tabular">-{money(returnCredit)}</p>
                          </div>
                          <div>
                            <p className="text-[11px] uppercase tracking-wider text-ink-300">Replacement total</p>
                            <p className="mt-0.5 text-lg font-bold text-white tabular">+{money(replacementTotal)}</p>
                          </div>
                          <div>
                            <p className="text-[11px] uppercase tracking-wider text-ink-300">
                              {netDiff > 0 ? 'Balance to pay' : netDiff < 0 ? 'Refund to customer' : 'Net difference'}
                            </p>
                            <p
                              className={cn(
                                'mt-0.5 text-lg font-bold tabular',
                                netDiff > 0
                                  ? 'text-warning-500'
                                  : netDiff < 0
                                    ? 'text-brand-400'
                                    : 'text-brand-300',
                              )}
                            >
                              {netDiff > 0
                                ? `+${money(netDiff)}`
                                : netDiff < 0
                                  ? `-${money(Math.abs(netDiff))}`
                                  : '$0.00 (Even)'}
                            </p>
                            {netDiff !== 0 && (
                              <p className="text-[11px] text-ink-400 tabular">
                                {zig(round2(Math.abs(netDiff) * biz.business.zigRate))}
                              </p>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex justify-end">
                        <Button
                          variant="primary"
                          size="lg"
                          disabled={!canProcessExchange}
                          onClick={() => {
                            if (Math.abs(netDiff) < 0.005) {
                              finalizeExchange([])
                            } else {
                              setPayOpen(true)
                            }
                          }}
                        >
                          <ArrowLeftRight className="h-4 w-4" aria-hidden="true" />
                          {Math.abs(netDiff) < 0.005
                            ? 'Complete even exchange ($0.00)'
                            : netDiff > 0
                              ? `Collect balance · ${money(netDiff)}`
                              : `Refund difference · ${money(Math.abs(netDiff))}`}
                        </Button>
                      </div>
                    </div>
                  ) : (
                    /* Return & Refund Mode */
                    <div className="space-y-4">
                      <div>
                        <p className="mb-2 text-xs font-medium text-ink-700">Refund payment method</p>
                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                          {biz.business.enabledPayments.map((m) => {
                            const active = refundMethod === m
                            return (
                              <button
                                key={m}
                                type="button"
                                onClick={() => setRefundMethod(m)}
                                className={cn(
                                  'flex items-center justify-center gap-2 rounded-lg border px-3 py-2.5 text-xs font-medium transition-colors',
                                  active
                                    ? 'border-brand-500 bg-brand-50 text-brand-800 ring-1 ring-brand-500'
                                    : 'border-line bg-surface text-ink-700 hover:bg-ink-50',
                                )}
                              >
                                {active && <Check className="h-3.5 w-3.5 text-brand-600" aria-hidden="true" />}
                                {PAYMENT_LABELS[m]}
                              </button>
                            )
                          })}
                        </div>
                      </div>

                      {biz.business.settings.requireManagerForRefund && (
                        <div className="flex items-start gap-2 rounded-md border border-warning-100 bg-warning-50 p-3 text-xs text-warning-700">
                          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                          <span>
                            Manager approval policy active — refund will be logged to audit trail and stock automatically restored to{' '}
                            <strong>{shop?.name}</strong>.
                          </span>
                        </div>
                      )}

                      <div className="flex items-center justify-between rounded-lg bg-ink-900 px-4 py-3 text-white">
                        <div>
                          <p className="text-[11px] uppercase tracking-wider text-ink-300">Total refund</p>
                          <p className="text-xs text-ink-400">
                            {returnedPositiveLines.reduce((s, l) => s + l.qty, 0)} item(s) · {PAYMENT_LABELS[refundMethod]}
                          </p>
                        </div>
                        <div className="text-right">
                          <p className="text-xl font-bold text-danger-500 tabular">-{money(returnCredit)}</p>
                          <p className="text-[11px] text-ink-400 tabular">
                            {zig(round2(returnCredit * biz.business.zigRate))}
                          </p>
                        </div>
                      </div>

                      <div className="flex justify-end">
                        <Button
                          variant="danger"
                          size="lg"
                          disabled={!canProcessRefund}
                          onClick={handleCompleteRefund}
                        >
                          <RotateCcw className="h-4 w-4" aria-hidden="true" />
                          Process refund · {money(returnCredit)}
                        </Button>
                      </div>
                    </div>
                  )}
                </Card>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Replacement Style & Variant Picker Modal */}
      <Modal
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        title={pickerProduct ? `Select replacement · ${pickerProduct.name}` : 'Pick replacement style'}
        description={
          pickerProduct
            ? `Choose replacement colour and size with live stock at ${shop?.name ?? 'this shop'}.`
            : 'Search and pick any boutique style to exchange into.'
        }
        size="lg"
        footer={
          pickerProduct ? (
            <>
              <Button variant="ghost" className="mr-auto" onClick={() => setPickerProduct(null)}>
                All styles
              </Button>
              <Button variant="outline" onClick={() => setPickerOpen(false)}>
                Cancel
              </Button>
              <Button
                variant="primary"
                disabled={
                  !pickerVariant || (!biz.business.settings.allowNegativeStock && pickerVariantStock <= 0)
                }
                onClick={addReplacementVariant}
              >
                <Check className="h-4 w-4" aria-hidden="true" />
                {pickerVariant && (biz.business.settings.allowNegativeStock || pickerVariantStock > 0)
                  ? `Select ${pickerVariant.size} · ${pickerVariant.color} (${money(pickerVariant.price ?? pickerProduct.price)})`
                  : 'Out of stock at shop'}
              </Button>
            </>
          ) : (
            <Button variant="outline" onClick={() => setPickerOpen(false)}>
              Close
            </Button>
          )
        }
      >
        {!pickerProduct ? (
          <div className="space-y-3">
            <SearchInput
              value={pickerSearch}
              onChange={setPickerSearch}
              placeholder="Search styles by name, brand, colour, or SKU…"
            />
            <div className="grid max-h-[380px] gap-2 overflow-y-auto pr-1 scrollbar-thin sm:grid-cols-2">
              {filteredPickerProducts.map((p) => {
                const totalSt = (p.variants ?? []).reduce((s, v) => s + (v.stock[shopId] ?? 0), 0)
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => selectPickerStyle(p)}
                    className="flex items-center gap-3 rounded-lg border border-line bg-surface p-2.5 text-left transition-colors hover:border-brand-400 hover:bg-ink-50/50"
                  >
                    <ProductThumb product={p} size="md" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-ink-900">{p.name}</p>
                      <p className="text-xs text-ink-500">{p.brand}</p>
                      <div className="mt-1 flex items-center justify-between">
                        <span className="text-xs font-bold text-ink-900 tabular">{money(p.price)}</span>
                        <Badge tone={totalSt > 0 ? 'success' : 'danger'}>{totalSt} in stock</Badge>
                      </div>
                    </div>
                  </button>
                )
              })}
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex items-center gap-4 rounded-lg border border-line bg-ink-50/50 p-3.5">
              <ProductThumb product={pickerProduct} colorName={pickerColor} size="lg" className="bg-surface" />
              <div className="min-w-0 flex-1 space-y-1">
                <p className="text-xs text-ink-500">{pickerProduct.brand}</p>
                <p className="text-base font-semibold text-ink-900">
                  {pickerColor} · Size {pickerSize}
                </p>
                <p className="text-sm font-bold text-ink-900 tabular">
                  {money(pickerVariant?.price ?? pickerProduct.price)}
                </p>
                {pickerVariant && (
                  <p className="font-mono text-[11px] text-ink-500">
                    {pickerVariant.sku} · {pickerVariant.barcode}
                  </p>
                )}
              </div>
            </div>

            {/* Colour swatches */}
            <div>
              <p className="mb-2 text-xs font-semibold text-ink-700">Colour</p>
              <div className="flex flex-wrap gap-2">
                {(pickerProduct.colors ?? []).map((color) => {
                  const active = color === pickerColor
                  return (
                    <button
                      key={color}
                      type="button"
                      onClick={() => setPickerColor(color)}
                      className={cn(
                        'inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors',
                        active
                          ? 'border-brand-500 bg-brand-50 text-brand-900 ring-1 ring-brand-500'
                          : 'border-line bg-surface text-ink-700 hover:bg-ink-50',
                      )}
                    >
                      <span
                        className={cn(
                          'h-3.5 w-3.5 rounded-full border',
                          LIGHT_COLORS.has(color) ? 'border-ink-300' : 'border-black/15',
                        )}
                        style={{ backgroundColor: getSwatchHex(color) }}
                        aria-hidden="true"
                      />
                      {color}
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Size grid with live stock */}
            <div>
              <p className="mb-2 text-xs font-semibold text-ink-700">
                Size · live stock at {shop?.name ?? 'shop'}
              </p>
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                {(pickerProduct.sizes ?? []).map((size) => {
                  const v = pickerProduct.variants?.find((x) => x.color === pickerColor && x.size === size)
                  const st = v?.stock[shopId] ?? 0
                  const active = size === pickerSize
                  const isZero = st <= 0
                  return (
                    <button
                      key={size}
                      type="button"
                      onClick={() => setPickerSize(size)}
                      className={cn(
                        'flex flex-col items-center rounded-lg border px-2 py-2 text-center transition-colors',
                        active
                          ? isZero
                            ? 'border-danger-500 bg-danger-50 text-danger-800 ring-1 ring-danger-500'
                            : 'border-brand-500 bg-brand-50 text-brand-900 ring-1 ring-brand-500'
                          : isZero
                            ? 'border-dashed border-line-strong bg-ink-50 text-ink-400'
                            : 'border-line bg-surface text-ink-800 hover:border-brand-400',
                      )}
                    >
                      <span className={cn('text-sm font-semibold', isZero && 'line-through')}>{size}</span>
                      <span className={cn('text-[11px] tabular', isZero ? 'text-danger-600' : 'text-success-700')}>
                        {isZero ? 'Out' : `${st} left`}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Other shop stock */}
            {pickerVariant && otherShops.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-ink-50/50 px-3 py-2 text-xs">
                <span className="inline-flex items-center gap-1.5 font-medium text-ink-700">
                  <Building2 className="h-3.5 w-3.5 text-ink-400" aria-hidden="true" />
                  Other shops
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {otherShops.map((ob) => {
                    const q = pickerVariant.stock[ob.id] ?? 0
                    return (
                      <Badge key={ob.id} tone={q > 0 ? 'brand' : 'neutral'} dot>
                        {ob.name}: {q}
                      </Badge>
                    )
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Payment Dialog for Exchange balance / refund credit */}
      <PaymentDialog
        open={payOpen}
        onClose={() => setPayOpen(false)}
        total={netDiff}
        title="Complete exchange balance"
        onComplete={finalizeExchange}
      />

      {/* Receipt Preview Dialog */}
      <ReceiptDialog tx={receiptTx} onClose={() => setReceiptTx(null)} />
    </div>
  )
}
