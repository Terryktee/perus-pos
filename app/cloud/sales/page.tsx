'use client'

import Link from 'next/link'
import { useMemo, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  Printer,
  Receipt,
  RefreshCw,
  RotateCcw,
  X,
} from 'lucide-react'
import { resolveScopeShopIds } from '@/lib/hierarchy'
import { cloudDataset, filterTx, summarize } from '@/lib/analytics'
import {
  dateTime,
  money,
  number,
  ORDER_TYPE_LABELS,
  PAYMENT_LABELS,
  qty,
  rangeFromPreset,
  rangeLabel,
} from '@/lib/format'
import { cartTotals, lineNet } from '@/lib/pos'
import { useApp, useBiz, useConnectivity, useIndustry } from '@/lib/store'
import type { CartLine, DatePreset, PaymentMethod, Transaction } from '@/lib/types'
import { cn, downloadCsv, round2 } from '@/lib/utils'
import { ReceiptPaper } from '@/components/pos/shared/receipt-preview'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Drawer, Modal } from '@/components/ui/dialog'
import { EmptyState, PageHeader, toast } from '@/components/ui/feedback'
import { Field, Input, SearchInput, Select } from '@/components/ui/input'
import { DataTable, type Column } from '@/components/ui/table'

const DATE_PRESETS: [Exclude<DatePreset, 'custom'>, string][] = [
  ['today', 'Today'],
  ['yesterday', 'Yesterday'],
  ['7d', '7d'],
  ['30d', '30d'],
]

const REFUND_REASONS = [
  'Customer return',
  'Damaged or faulty item',
  'Wrong size or item',
  'Overcharged / pricing error',
  'Order cancelled',
]

type StatusFilter = 'all' | 'completed' | 'refunded' | 'voided'
type SyncFilter = 'all' | 'synced' | 'pending'

export default function CloudSalesPage() {
  const biz = useBiz()
  const ind = useIndustry()
  const conn = useConnectivity()
  const range = useApp((s) => s.cloud.range)
  const setRange = useApp((s) => s.setCloudRange)
  const locationId = useApp((s) => s.cloud.locationId)
  const shopId = useApp((s) => s.cloud.shopId)
  const recordRefund = useApp((s) => s.recordRefund)
  const syncNow = useApp((s) => s.syncNow)

  const [query, setQuery] = useState('')
  const [paymentFilter, setPaymentFilter] = useState<'all' | PaymentMethod>('all')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [syncFilter, setSyncFilter] = useState<SyncFilter>('all')

  const [selectedTxId, setSelectedTxId] = useState<string | null>(null)
  const [refundTx, setRefundTx] = useState<Transaction | null>(null)
  const [refundQtys, setRefundQtys] = useState<Record<string, number>>({})
  const [refundReason, setRefundReason] = useState('Customer return')
  const [refundMethod, setRefundMethod] = useState<PaymentMethod>('cash_usd')

  const dataset = useMemo(() => cloudDataset(biz), [biz])

  const shopNameById = useMemo(() => new Map(biz.shops.map((b) => [b.id, b.name])), [biz.shops])
  const employeeNameById = useMemo(() => new Map(biz.employees.map((e) => [e.id, e.name])), [biz.employees])
  const customerNameById = useMemo(() => new Map(biz.customers.map((c) => [c.id, c.name])), [biz.customers])
  const deviceById = useMemo(() => new Map(biz.devices.map((d) => [d.id, d])), [biz.devices])

  const scopeShopIds = useMemo(() => resolveScopeShopIds(biz, locationId, shopId), [biz, locationId, shopId])
  const scopeArg = locationId === 'all' && shopId === 'all' ? 'all' : shopId !== 'all' ? shopId : scopeShopIds

  const syncedInRange = useMemo(
    () => filterTx(dataset.synced, range, scopeArg),
    [dataset.synced, range, scopeArg],
  )
  const pendingInShop = useMemo(
    () => dataset.pending.filter((t) => scopeShopIds.has(t.shopId)),
    [dataset.pending, scopeShopIds],
  )

  // Pending transactions always appear first so cashiers/owners immediately spot unsynced sales
  const combinedRows = useMemo(
    () => [...pendingInShop, ...syncedInRange],
    [pendingInShop, syncedInRange],
  )

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return combinedRows.filter((t) => {
      if (syncFilter === 'synced' && t.sync !== 'synced') return false
      if (syncFilter === 'pending' && t.sync === 'synced') return false

      if (paymentFilter !== 'all' && !t.payments.some((p) => p.method === paymentFilter)) return false

      if (statusFilter === 'completed' && (t.kind === 'refund' || t.status !== 'completed')) return false
      if (
        statusFilter === 'refunded' &&
        t.kind !== 'refund' &&
        t.status !== 'refunded' &&
        t.status !== 'partially_refunded'
      ) {
        return false
      }
      if (statusFilter === 'voided' && t.status !== 'voided') return false

      if (!q) return true
      const cashier = (employeeNameById.get(t.cashierId) ?? '').toLowerCase()
      const customer = t.customerId ? (customerNameById.get(t.customerId) ?? '').toLowerCase() : ''
      const shop = (shopNameById.get(t.shopId) ?? '').toLowerCase()
      return (
        t.number.toLowerCase().includes(q) ||
        cashier.includes(q) ||
        customer.includes(q) ||
        shop.includes(q) ||
        t.lines.some(
          (l) =>
            l.name.toLowerCase().includes(q) ||
            l.sku.toLowerCase().includes(q) ||
            (l.variantLabel?.toLowerCase().includes(q) ?? false),
        )
      )
    })
  }, [
    combinedRows,
    syncFilter,
    paymentFilter,
    statusFilter,
    query,
    employeeNameById,
    customerNameById,
    shopNameById,
  ])

  // Online analytics & financial totals strictly count synced transactions only
  const syncedFiltered = useMemo(() => filtered.filter((t) => t.sync === 'synced'), [filtered])
  const pendingFilteredCount = filtered.length - syncedFiltered.length
  const summary = useMemo(() => summarize(syncedFiltered, biz), [syncedFiltered, biz])

  const hasActiveFilters =
    query.trim() !== '' || paymentFilter !== 'all' || statusFilter !== 'all' || syncFilter !== 'all'

  const clearFilters = () => {
    setQuery('')
    setPaymentFilter('all')
    setStatusFilter('all')
    setSyncFilter('all')
  }

  const allKnownTx = useMemo(
    () => [...dataset.pending, ...dataset.synced],
    [dataset.pending, dataset.synced],
  )

  const selectedTx = useMemo(() => {
    if (!selectedTxId) return null
    return allKnownTx.find((t) => t.id === selectedTxId) ?? null
  }, [selectedTxId, allKnownTx])

  const linkedRefunds = useMemo(() => {
    if (!selectedTx || selectedTx.kind !== 'sale') return []
    return allKnownTx.filter((t) => t.kind === 'refund' && t.refOf === selectedTx.id)
  }, [selectedTx, allKnownTx])

  const originalOfRefund = useMemo(() => {
    if (!selectedTx?.refOf) return null
    return allKnownTx.find((t) => t.id === selectedTx.refOf) ?? null
  }, [selectedTx, allKnownTx])

  // Remaining refundable qty per line for the refund modal
  const remainingByLineId = useMemo(() => {
    const map: Record<string, number> = {}
    if (!refundTx) return map
    const priorRefunds = allKnownTx.filter((t) => t.kind === 'refund' && t.refOf === refundTx.id)
    for (const l of refundTx.lines) {
      const refundedSoFar = priorRefunds.reduce(
        (sumQty, rf) =>
          sumQty +
          rf.lines
            .filter(
              (rl) =>
                rl.id === l.id ||
                (rl.productId === l.productId && (rl.variantId ?? '') === (l.variantId ?? '')),
            )
            .reduce((a, rl) => a + rl.qty, 0),
        0,
      )
      map[l.id] = round2(Math.max(0, l.qty - refundedSoFar))
    }
    return map
  }, [refundTx, allKnownTx])

  const openRefundModal = (tx: Transaction) => {
    const priorRefunds = allKnownTx.filter((t) => t.kind === 'refund' && t.refOf === tx.id)
    const initial: Record<string, number> = {}
    for (const l of tx.lines) {
      const refundedSoFar = priorRefunds.reduce(
        (sumQty, rf) =>
          sumQty +
          rf.lines
            .filter(
              (rl) =>
                rl.id === l.id ||
                (rl.productId === l.productId && (rl.variantId ?? '') === (l.variantId ?? '')),
            )
            .reduce((a, rl) => a + rl.qty, 0),
        0,
      )
      initial[l.id] = round2(Math.max(0, l.qty - refundedSoFar))
    }
    setRefundQtys(initial)
    setRefundReason('Customer return')
    const defaultMethod = tx.payments[0]?.method
    setRefundMethod(
      defaultMethod && biz.business.enabledPayments.includes(defaultMethod)
        ? defaultMethod
        : biz.business.enabledPayments[0] ?? 'cash_usd',
    )
    setRefundTx(tx)
  }

  const refundPreviewLines = useMemo<CartLine[]>(() => {
    if (!refundTx) return []
    return refundTx.lines
      .map((l) => ({ ...l, qty: refundQtys[l.id] ?? 0 }))
      .filter((l) => l.qty > 0)
  }, [refundTx, refundQtys])

  const refundTotals = useMemo(
    () =>
      cartTotals(
        refundPreviewLines,
        undefined,
        biz.business.taxRate,
        biz.business.pricesIncludeTax,
      ),
    [refundPreviewLines, biz.business.taxRate, biz.business.pricesIncludeTax],
  )

  const handleRefundSubmit = () => {
    if (!refundTx || refundPreviewLines.length === 0 || !refundReason.trim()) return
    const rf = recordRefund({
      originalId: refundTx.id,
      lines: refundPreviewLines,
      reason: refundReason.trim(),
      method: refundMethod,
    })
    toast(
      'Refund recorded',
      `${rf.number} · ${money(rf.total)} via ${PAYMENT_LABELS[refundMethod]}. Queued for sync.`,
    )
    setRefundTx(null)
    setSelectedTxId(rf.id)
  }

  const handleExportCsv = () => {
    const header = [
      'Receipt #',
      'Date',
      'Type',
      'Shop',
      'Cashier',
      ind.terms.customer,
      'Line Items',
      'Payment Method',
      'Subtotal (USD)',
      'Discounts (USD)',
      'Tax (USD)',
      'Total (USD)',
      'Status',
      'Sync State',
    ]
    const body = filtered.map((t) => [
      t.number,
      dateTime(t.createdAt),
      t.kind,
      shopNameById.get(t.shopId) ?? t.shopId,
      employeeNameById.get(t.cashierId) ?? 'Staff',
      t.customerId ? customerNameById.get(t.customerId) ?? '' : 'Walk-in',
      t.lines.length,
      t.payments.map((p) => PAYMENT_LABELS[p.method]).join(' + '),
      t.subtotal.toFixed(2),
      t.discountTotal.toFixed(2),
      t.tax.toFixed(2),
      (t.kind === 'refund' ? -t.total : t.total).toFixed(2),
      t.status,
      t.sync,
    ])
    const filename = `perus-sales-${biz.business.code.toLowerCase()}-${range.from}-to-${range.to}.csv`
    downloadCsv(filename, [header, ...body])
    toast('Sales exported', `Downloaded ${filtered.length} rows to ${filename}.`, 'info')
  }

  const canRefundSelected = useMemo(() => {
    if (!selectedTx || selectedTx.kind !== 'sale') return false
    if (selectedTx.status === 'voided' || selectedTx.status === 'refunded') return false
    const totalSold = selectedTx.lines.reduce((s, l) => s + l.qty, 0)
    const totalRefunded = linkedRefunds.reduce(
      (s, rf) => s + rf.lines.reduce((a, l) => a + l.qty, 0),
      0,
    )
    return totalRefunded < totalSold
  }, [selectedTx, linkedRefunds])

  const columns = useMemo<Column<Transaction>[]>(
    () => [
      {
        key: 'number',
        header: 'Receipt #',
        sortBy: (t) => t.number,
        render: (t) => (
          <div>
            <span className="font-mono text-xs font-semibold text-ink-900">{t.number}</span>
            {t.orderType && (
              <span className="ml-2 text-[11px] text-ink-500">{ORDER_TYPE_LABELS[t.orderType]}</span>
            )}
            {t.kind === 'refund' && t.reason && (
              <p className="mt-0.5 max-w-[14rem] truncate text-[11px] text-ink-500">{t.reason}</p>
            )}
          </div>
        ),
      },
      {
        key: 'createdAt',
        header: 'Date & time',
        sortBy: (t) => t.createdAt,
        render: (t) => <span className="whitespace-nowrap text-xs text-ink-600 tabular">{dateTime(t.createdAt)}</span>,
      },
      {
        key: 'shop',
        header: 'Shop',
        sortBy: (t) => shopNameById.get(t.shopId) ?? '',
        render: (t) => <span className="whitespace-nowrap text-xs text-ink-700">{shopNameById.get(t.shopId) ?? '—'}</span>,
      },
      {
        key: 'cashier',
        header: 'Cashier',
        sortBy: (t) => employeeNameById.get(t.cashierId) ?? '',
        render: (t) => <span className="whitespace-nowrap text-xs text-ink-700">{employeeNameById.get(t.cashierId) ?? 'Staff'}</span>,
      },
      {
        key: 'customer',
        header: ind.terms.customer,
        sortBy: (t) => (t.customerId ? customerNameById.get(t.customerId) ?? '' : 'Walk-in'),
        render: (t) =>
          t.customerId && customerNameById.has(t.customerId) ? (
            <span className="whitespace-nowrap text-xs font-medium text-ink-800">
              {customerNameById.get(t.customerId)}
            </span>
          ) : (
            <span className="text-xs text-ink-400">Walk-in</span>
          ),
      },
      {
        key: 'items',
        header: 'Items',
        align: 'right',
        sortBy: (t) => t.lines.reduce((s, l) => s + (l.unit === 'kg' ? 1 : l.qty), 0),
        render: (t) => <span className="text-xs text-ink-700 tabular">{t.lines.length}</span>,
      },
      {
        key: 'payment',
        header: 'Payment',
        sortBy: (t) => t.payments.map((p) => PAYMENT_LABELS[p.method]).join(' + '),
        render: (t) => (
          <span className="whitespace-nowrap text-xs text-ink-700">
            {t.payments.map((p) => PAYMENT_LABELS[p.method]).join(' + ')}
          </span>
        ),
      },
      {
        key: 'total',
        header: 'Total',
        align: 'right',
        sortBy: (t) => (t.kind === 'refund' ? -t.total : t.total),
        render: (t) => (
          <span
            className={cn(
              'whitespace-nowrap text-xs font-semibold tabular',
              t.kind === 'refund' ? 'text-danger-600' : t.status === 'voided' ? 'text-ink-400 line-through' : 'text-ink-900',
            )}
          >
            {t.kind === 'refund' ? '-' : ''}
            {money(Math.abs(t.total))}
          </span>
        ),
      },
      {
        key: 'status',
        header: 'Status',
        sortBy: (t) => (t.kind === 'refund' ? 'refund' : t.status),
        render: (t) => (
          <Badge
            tone={
              t.kind === 'refund'
                ? 'danger'
                : t.status === 'voided'
                  ? 'neutral'
                  : t.status === 'completed'
                    ? 'success'
                    : 'warning'
            }
          >
            {t.kind === 'refund' ? 'Refund' : t.status.replace('_', ' ')}
          </Badge>
        ),
      },
      {
        key: 'sync',
        header: 'Sync',
        sortBy: (t) => (t.sync === 'synced' ? 1 : 0),
        render: (t) => (
          <Badge tone={t.sync === 'synced' ? 'success' : t.sync === 'failed' ? 'danger' : 'warning'} dot>
            {t.sync === 'synced' ? 'Synced' : t.sync === 'failed' ? 'Failed' : 'Local pending'}
          </Badge>
        ),
      },
    ],
    [shopNameById, employeeNameById, customerNameById, ind.terms.customer],
  )

  const activeShopName =
    shopId === 'all'
      ? `All shops (${biz.shops.length})`
      : shopNameById.get(shopId) ?? 'Shop'

  return (
    <div className="space-y-5">
      <PageHeader
        title="Sales & transactions"
        description={`${rangeLabel(range)} · ${activeShopName} · Click any receipt to inspect, print, or issue a refund`}
        badge={<Badge tone="neutral">Demo data</Badge>}
        actions={
          <Button variant="outline" size="sm" onClick={handleExportCsv} disabled={filtered.length === 0}>
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            Export CSV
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
              <strong className="font-semibold text-ink-900">
                {dataset.pending.length} pending local transaction{dataset.pending.length === 1 ? '' : 's'}
              </strong>{' '}
              shown at the top of the ledger. Summary totals below strictly count synced transactions only.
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

      {/* Summary strip */}
      <Card padded={false} className="overflow-hidden">
        <div className="grid divide-y divide-line sm:grid-cols-5 sm:divide-x sm:divide-y-0">
          <div className="px-4 py-3">
            <p className="text-[11px] font-medium uppercase tracking-wider text-ink-500">Net sales</p>
            <p className="mt-1 text-lg font-semibold text-ink-900 tabular">{money(summary.netSales)}</p>
            <p className="text-[11px] text-ink-400">Synced only</p>
          </div>
          <div className="px-4 py-3">
            <p className="text-[11px] font-medium uppercase tracking-wider text-ink-500">Transactions</p>
            <p className="mt-1 text-lg font-semibold text-ink-900 tabular">{number(summary.transactions)}</p>
            <p className="text-[11px] text-ink-400 tabular">
              {number(summary.itemsSold)} items{pendingFilteredCount > 0 ? ` · +${pendingFilteredCount} pending` : ''}
            </p>
          </div>
          <div className="px-4 py-3">
            <p className="text-[11px] font-medium uppercase tracking-wider text-ink-500">Refunds</p>
            <p className="mt-1 text-lg font-semibold text-danger-600 tabular">{money(summary.refunds)}</p>
            <p className="text-[11px] text-ink-400 tabular">
              {summary.refundCount} refund{summary.refundCount === 1 ? '' : 's'}
            </p>
          </div>
          <div className="px-4 py-3">
            <p className="text-[11px] font-medium uppercase tracking-wider text-ink-500">Discounts</p>
            <p className="mt-1 text-lg font-semibold text-ink-900 tabular">{money(summary.discounts)}</p>
            <p className="text-[11px] text-ink-400">Cart &amp; line</p>
          </div>
          <div className="px-4 py-3">
            <p className="text-[11px] font-medium uppercase tracking-wider text-ink-500">VAT / Tax</p>
            <p className="mt-1 text-lg font-semibold text-ink-900 tabular">{money(summary.tax)}</p>
            <p className="text-[11px] text-ink-400">
              {Math.round(biz.business.taxRate * 100)}% {biz.business.pricesIncludeTax ? 'incl.' : 'excl.'}
            </p>
          </div>
        </div>
      </Card>

      {/* Filters toolbar */}
      <div className="flex flex-wrap items-center gap-2.5">
        <SearchInput
          value={query}
          onChange={setQuery}
          placeholder={`Search receipt #, cashier, ${ind.terms.customer.toLowerCase()}, or ${ind.terms.product.toLowerCase()}…`}
          ariaLabel="Search transactions"
          className="min-w-[240px] max-w-md"
        />

        <Select
          aria-label="Filter by payment method"
          value={paymentFilter}
          onChange={(e) => setPaymentFilter(e.target.value as 'all' | PaymentMethod)}
          className="w-40"
        >
          <option value="all">All payments</option>
          {(Object.keys(PAYMENT_LABELS) as PaymentMethod[]).map((m) => (
            <option key={m} value={m}>
              {PAYMENT_LABELS[m]}
            </option>
          ))}
        </Select>

        <Select
          aria-label="Filter by status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
          className="w-36"
        >
          <option value="all">All statuses</option>
          <option value="completed">Completed</option>
          <option value="refunded">Refunded</option>
          <option value="voided">Voided</option>
        </Select>

        <Select
          aria-label="Filter by sync state"
          value={syncFilter}
          onChange={(e) => setSyncFilter(e.target.value as SyncFilter)}
          className="w-36"
        >
          <option value="all">All sync states</option>
          <option value="synced">Synced</option>
          <option value="pending">Pending ({pendingInShop.length})</option>
        </Select>

        {hasActiveFilters && (
          <Button variant="ghost" size="sm" onClick={clearFilters}>
            <X className="h-3.5 w-3.5" aria-hidden="true" />
            Clear
          </Button>
        )}

        <span className="ml-auto text-xs text-ink-500 tabular">
          {number(filtered.length)} record{filtered.length === 1 ? '' : 's'}
        </span>
      </div>

      {/* Main Ledger DataTable */}
      <DataTable
        rows={filtered}
        columns={columns}
        rowKey={(t) => t.id}
        onRowClick={(t) => setSelectedTxId(t.id)}
        pageSize={15}
        caption="Sales and transactions ledger"
        empty={
          <EmptyState
            icon={<Receipt className="h-5 w-5 text-ink-400" />}
            title="No matching transactions"
            description="No sales match your current search and filter criteria. Try widening the date range or clearing filters."
            action={
              hasActiveFilters ? (
                <Button size="sm" variant="outline" onClick={clearFilters}>
                  Clear filters
                </Button>
              ) : undefined
            }
          />
        }
      />

      {/* Transaction Detail Drawer */}
      <Drawer
        open={!!selectedTx}
        onClose={() => setSelectedTxId(null)}
        title={selectedTx ? `Transaction ${selectedTx.number}` : ''}
        description={
          selectedTx
            ? `${dateTime(selectedTx.createdAt)} · ${shopNameById.get(selectedTx.shopId) ?? ''}`
            : undefined
        }
        footer={
          selectedTx && (
            <div className="flex w-full flex-wrap items-center justify-between gap-2">
              <div>
                {canRefundSelected && (
                  <Button size="sm" variant="outline" onClick={() => openRefundModal(selectedTx)}>
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    Process refund
                  </Button>
                )}
              </div>
              <Button size="sm" variant="primary" onClick={() => window.print()}>
                <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                Print receipt
              </Button>
            </div>
          )
        }
      >
        {selectedTx && (
          <div className="space-y-4">
            {/* Sync & provenance panel */}
            <div
              className={cn(
                'rounded-lg border px-3.5 py-3 text-xs',
                selectedTx.sync === 'synced'
                  ? 'border-brand-200 bg-brand-50/70 text-brand-800'
                  : selectedTx.sync === 'failed'
                    ? 'border-danger-100 bg-danger-50 text-danger-700'
                    : 'border-warning-100 bg-warning-50 text-warning-700',
              )}
            >
              <div className="flex items-start gap-2.5">
                {selectedTx.sync === 'synced' ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                ) : selectedTx.sync === 'failed' ? (
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                ) : (
                  <Clock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                )}
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="font-semibold">
                    {selectedTx.sync === 'synced'
                      ? 'Synced to Perus Cloud'
                      : selectedTx.sync === 'failed'
                        ? 'Upload failed — retained on terminal'
                        : 'Local pending — awaiting upload'}
                  </p>
                  <p className="opacity-90">
                    Terminal: {deviceById.get(selectedTx.deviceId)?.name ?? selectedTx.deviceId}
                    {deviceById.get(selectedTx.deviceId)?.hardwareId
                      ? ` (${deviceById.get(selectedTx.deviceId)?.hardwareId})`
                      : ''}
                  </p>
                  {selectedTx.sync === 'synced' && selectedTx.syncedAt && (
                    <p className="opacity-85">Synced at {dateTime(selectedTx.syncedAt)}</p>
                  )}
                  {selectedTx.syncError && <p className="font-medium">{selectedTx.syncError}</p>}
                </div>
              </div>
            </div>

            {/* Linked refund / original sale cross-references */}
            {originalOfRefund && (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-line bg-ink-50/60 px-3.5 py-2.5 text-xs">
                <div>
                  <span className="text-ink-500">Refund against original receipt </span>
                  <span className="font-mono font-semibold text-ink-900">{originalOfRefund.number}</span>
                  {selectedTx.reason && (
                    <p className="mt-0.5 text-ink-600">Reason: {selectedTx.reason}</p>
                  )}
                </div>
                <Button size="xs" variant="outline" onClick={() => setSelectedTxId(originalOfRefund.id)}>
                  View original
                </Button>
              </div>
            )}

            {linkedRefunds.length > 0 && (
              <div className="rounded-lg border border-line bg-ink-50/60 px-3.5 py-2.5 text-xs">
                <p className="font-medium text-ink-700">
                  Linked refund{linkedRefunds.length === 1 ? '' : 's'} ({linkedRefunds.length})
                </p>
                <ul className="mt-1.5 space-y-1">
                  {linkedRefunds.map((rf) => (
                    <li key={rf.id} className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setSelectedTxId(rf.id)}
                        className="font-mono font-semibold text-brand-700 hover:underline"
                      >
                        {rf.number}
                      </button>
                      <span className="text-danger-600 font-medium tabular">-{money(rf.total)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <ReceiptPaper tx={selectedTx} />
          </div>
        )}
      </Drawer>

      {/* Process Refund Modal */}
      <Modal
        open={!!refundTx}
        onClose={() => setRefundTx(null)}
        title={`Process refund · ${refundTx?.number ?? ''}`}
        description="Select item quantities to refund and return to shop inventory."
        size="md"
        footer={
          <>
            <Button variant="outline" onClick={() => setRefundTx(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              disabled={refundPreviewLines.length === 0 || !refundReason.trim()}
              onClick={handleRefundSubmit}
            >
              Confirm refund ({money(refundTotals.total)})
            </Button>
          </>
        }
      >
        {refundTx && (
          <div className="space-y-4">
            <ul className="divide-y divide-line rounded-lg border border-line">
              {refundTx.lines.map((l) => {
                const maxQty = remainingByLineId[l.id] ?? l.qty
                const curQty = refundQtys[l.id] ?? 0
                return (
                  <li key={l.id} className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 text-xs">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-ink-900">{l.name}</p>
                      <p className="text-ink-500">
                        Sold {qty(l.qty, l.unit)} × {money(l.unitPrice)}
                        {l.variantLabel ? ` · ${l.variantLabel}` : ''}
                        {maxQty < l.qty ? ` · ${qty(maxQty, l.unit)} remaining` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <label htmlFor={`cloud-rf-${l.id}`} className="text-ink-500">
                        Qty
                      </label>
                      <Input
                        id={`cloud-rf-${l.id}`}
                        type="number"
                        min={0}
                        max={maxQty}
                        step={l.unit === 'kg' || l.unit === 'litre' ? '0.1' : '1'}
                        disabled={maxQty <= 0}
                        value={curQty}
                        onChange={(e) => {
                          const parsed = Number(e.target.value)
                          const clamped = Number.isNaN(parsed) ? 0 : Math.min(maxQty, Math.max(0, parsed))
                          setRefundQtys((prev) => ({ ...prev, [l.id]: clamped }))
                        }}
                        className="h-8 w-20 text-right tabular"
                      />
                      <span className="w-16 text-right font-semibold text-ink-900 tabular">
                        {money(round2(lineNet({ ...l, qty: curQty })))}
                      </span>
                    </div>
                  </li>
                )
              })}
            </ul>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Refund payment method" htmlFor="cloud-rf-method" required>
                <Select
                  id="cloud-rf-method"
                  value={refundMethod}
                  onChange={(e) => setRefundMethod(e.target.value as PaymentMethod)}
                >
                  {biz.business.enabledPayments.map((m) => (
                    <option key={m} value={m}>
                      {PAYMENT_LABELS[m]}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Reason" htmlFor="cloud-rf-reason" required>
                <Input
                  id="cloud-rf-reason"
                  value={refundReason}
                  onChange={(e) => setRefundReason(e.target.value)}
                  placeholder="Enter reason for refund"
                />
              </Field>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {REFUND_REASONS.map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setRefundReason(r)}
                  className={cn(
                    'rounded-md border px-2 py-1 text-[11px] font-medium transition-colors',
                    refundReason === r
                      ? 'border-brand-500 bg-brand-50 text-brand-700'
                      : 'border-line bg-ink-50/60 text-ink-600 hover:bg-ink-100',
                  )}
                >
                  {r}
                </button>
              ))}
            </div>

            <div className="flex items-center justify-between rounded-lg border border-line bg-ink-50/70 px-3.5 py-2.5 text-xs">
              <div>
                <span className="font-medium text-ink-700">Total to refund</span>
                <p className="text-[11px] text-ink-500">
                  Includes {money(refundTotals.tax)} VAT ({Math.round(biz.business.taxRate * 100)}%)
                </p>
              </div>
              <span className="text-base font-semibold text-danger-600 tabular">
                {money(refundTotals.total)}
              </span>
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}
