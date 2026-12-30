'use client'

import Link from 'next/link'
import { useMemo, useState } from 'react'
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  CheckCircle2,
  Clock,
  CreditCard,
  DollarSign,
  Monitor,
  PackageCheck,
  Percent,
  Printer,
  Receipt,
  RefreshCw,
  ShoppingBag,
  TrendingUp,
} from 'lucide-react'
import {
  byLocation,
  byShop,
  byPayment,
  byProduct,
  cloudDataset,
  delta,
  filterTx,
  lowStockItems,
  salesSeries,
  summarize,
} from '@/lib/analytics'
import { resolveScopeShopIds } from '@/lib/hierarchy'
import {
  dateTime,
  money,
  number,
  ORDER_TYPE_LABELS,
  PAYMENT_LABELS,
  percent,
  previousRange,
  qty,
  rangeFromPreset,
  rangeLabel,
  relative,
} from '@/lib/format'
import { useApp, useBiz, useConnectivity, useIndustry, usePos } from '@/lib/store'
import type { DatePreset, Transaction } from '@/lib/types'
import { cn, round2 } from '@/lib/utils'
import { AreaLineChart, DonutChart, HorizontalBarList } from '@/components/charts/charts'
import { ReceiptPaper } from '@/components/pos/shared/receipt-preview'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardHeader, StatCard } from '@/components/ui/card'
import { Drawer } from '@/components/ui/dialog'
import { EmptyState, PageHeader } from '@/components/ui/feedback'
import { DataTable, type Column } from '@/components/ui/table'

const DATE_PRESETS: [Exclude<DatePreset, 'custom'>, string][] = [
  ['today', 'Today'],
  ['yesterday', 'Yesterday'],
  ['7d', '7d'],
  ['30d', '30d'],
]

export default function CloudOverviewPage() {
  const biz = useBiz()
  const ind = useIndustry()
  const pos = usePos()
  const conn = useConnectivity()
  const range = useApp((s) => s.cloud.range)
  const setRange = useApp((s) => s.setCloudRange)
  const locationId = useApp((s) => s.cloud.locationId)
  const setLocationId = useApp((s) => s.setCloudLocation)
  const shopId = useApp((s) => s.cloud.shopId)
  const setShopId = useApp((s) => s.setCloudShop)
  const syncNow = useApp((s) => s.syncNow)

  const [selectedTxId, setSelectedTxId] = useState<string | null>(null)
  const [perfTab, setPerfTab] = useState<'locations' | 'shops'>('locations')

  const scopeShopIds = useMemo(() => resolveScopeShopIds(biz, locationId, shopId), [biz, locationId, shopId])
  const scopeArg = locationId === 'all' && shopId === 'all' ? 'all' : shopId !== 'all' ? shopId : scopeShopIds

  const activeShop = useMemo(
    () => (shopId === 'all' ? undefined : biz.shops.find((b) => b.id === shopId)),
    [biz.shops, shopId],
  )
  const activeLocation = useMemo(
    () => (locationId === 'all' ? undefined : biz.locations.find((l) => l.id === locationId)),
    [biz.locations, locationId],
  )
  const shopLabel = activeShop
    ? `${activeLocation ? `${activeLocation.name} › ` : ''}${activeShop.name}`
    : activeLocation
      ? `${activeLocation.name} (${scopeShopIds.size} shops)`
      : `All ${biz.locations.length} locations · ${biz.shops.length} shops`

  const dataset = useMemo(() => cloudDataset(biz), [biz])

  const syncedInRange = useMemo(
    () => filterTx(dataset.synced, range, scopeArg),
    [dataset.synced, range, scopeArg],
  )
  const syncedAllShopsInRange = useMemo(
    () => filterTx(dataset.synced, range, 'all'),
    [dataset.synced, range],
  )
  const prevRange = useMemo(() => previousRange(range), [range])
  const prevInRange = useMemo(
    () => filterTx(dataset.synced, prevRange, scopeArg),
    [dataset.synced, prevRange, scopeArg],
  )

  const pendingInShop = useMemo(
    () => dataset.pending.filter((t) => scopeShopIds.has(t.shopId)),
    [dataset.pending, scopeShopIds],
  )
  const pendingValue = useMemo(
    () => round2(dataset.pending.reduce((s, t) => s + (t.kind === 'refund' ? -t.total : t.total), 0)),
    [dataset.pending],
  )

  const cur = useMemo(() => summarize(syncedInRange, biz), [syncedInRange, biz])
  const prev = useMemo(() => summarize(prevInRange, biz), [prevInRange, biz])
  const grossMargin = cur.netSales > 0 ? cur.grossProfit / cur.netSales : 0

  const series = useMemo(() => salesSeries(syncedInRange, range), [syncedInRange, range])
  const paymentMix = useMemo(() => byPayment(syncedInRange), [syncedInRange])
  const topProducts = useMemo(() => byProduct(syncedInRange), [syncedInRange])
  const shopPerf = useMemo(
    () => byShop(syncedAllShopsInRange, biz),
    [syncedAllShopsInRange, biz],
  )
  const locationPerf = useMemo(
    () => byLocation(syncedAllShopsInRange, biz),
    [syncedAllShopsInRange, biz],
  )
  const lowStock = useMemo(() => lowStockItems(biz, scopeArg), [biz, scopeArg])

  const devicesInScope = useMemo(
    () => biz.devices.filter((d) => scopeShopIds.has(d.shopId)),
    [biz.devices, scopeShopIds],
  )

  const shopNameById = useMemo(
    () => new Map(biz.shops.map((b) => [b.id, b.name])),
    [biz.shops],
  )
  const employeeNameById = useMemo(
    () => new Map(biz.employees.map((e) => [e.id, e.name])),
    [biz.employees],
  )

  const recentTransactions = useMemo(() => {
    const merged = [...pendingInShop, ...syncedInRange.slice(0, 12)]
    return merged.slice(0, 12)
  }, [pendingInShop, syncedInRange])

  const selectedTx = useMemo(() => {
    if (!selectedTxId) return null
    return (
      pendingInShop.find((t) => t.id === selectedTxId) ??
      syncedInRange.find((t) => t.id === selectedTxId) ??
      dataset.synced.find((t) => t.id === selectedTxId) ??
      null
    )
  }, [selectedTxId, pendingInShop, syncedInRange, dataset.synced])

  const topProductsTitle =
    ind.id === 'restaurant'
      ? 'Top-selling menu items'
      : ind.id === 'boutique'
        ? 'Top-selling styles'
        : 'Top-selling products'

  const recentColumns = useMemo<Column<Transaction>[]>(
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
          </div>
        ),
      },
      {
        key: 'createdAt',
        header: 'Date & time',
        sortBy: (t) => t.createdAt,
        render: (t) => <span className="text-xs text-ink-600 tabular">{dateTime(t.createdAt)}</span>,
      },
      {
        key: 'shop',
        header: 'Shop',
        sortBy: (t) => shopNameById.get(t.shopId) ?? '',
        render: (t) => <span className="text-xs text-ink-700">{shopNameById.get(t.shopId) ?? '—'}</span>,
      },
      {
        key: 'cashier',
        header: 'Cashier',
        sortBy: (t) => employeeNameById.get(t.cashierId) ?? '',
        render: (t) => (
          <span className="text-xs text-ink-700">{employeeNameById.get(t.cashierId) ?? 'Staff'}</span>
        ),
      },
      {
        key: 'payment',
        header: 'Payment',
        render: (t) => (
          <span className="text-xs text-ink-700">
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
              'text-xs font-semibold tabular',
              t.kind === 'refund' ? 'text-danger-600' : 'text-ink-900',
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
            {t.sync === 'synced' ? 'Synced' : t.sync === 'failed' ? 'Sync failed' : 'Local pending'}
          </Badge>
        ),
      },
    ],
    [shopNameById, employeeNameById],
  )

  return (
    <div className="space-y-5">
      <PageHeader
        title={biz.business.name}
        description={`${rangeLabel(range)} · ${shopLabel} · Online analytics reflect synced transactions only`}
        badge={
          <div className="flex items-center gap-1.5">
            <Badge tone="neutral">Demo data</Badge>
            <Badge tone="brand">{ind.shortLabel}</Badge>
          </div>
        }
        actions={
          <>
            <Link href="/cloud/reports">
              <Button variant="outline" size="sm">
                <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" />
                Reports
              </Button>
            </Link>
            <Link href={ind.posHome}>
              <Button variant="primary" size="sm">
                <CreditCard className="h-3.5 w-3.5" aria-hidden="true" />
                Launch Desktop POS
              </Button>
            </Link>
          </>
        }
      />

      {/* Mobile-friendly quick date preset strip */}
      <div className="flex items-center justify-between gap-2 md:hidden">
        <div
          role="group"
          aria-label="Date range presets"
          className="flex flex-1 items-center gap-1 rounded-md border border-line bg-surface p-0.5 shadow-xs"
        >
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
      </div>

      {/* Subtle callout when local pending transactions exist */}
      {dataset.pending.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-surface px-4 py-2.5 text-xs text-ink-700 shadow-xs">
          <div className="flex items-center gap-2.5">
            <Clock className="h-4 w-4 shrink-0 text-warning-500" aria-hidden="true" />
            <p>
              <strong className="font-semibold text-ink-900">
                {dataset.pending.length} local pending transaction{dataset.pending.length === 1 ? '' : 's'}
              </strong>{' '}
              ({money(pendingValue)}) not yet included in synced KPIs or charts. They are previewed at the top of Recent Transactions below.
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
            <Link href="/cloud/sync" className="font-medium text-brand-700 hover:text-brand-800 hover:underline">
              Sync queue →
            </Link>
          </div>
        </div>
      )}

      {/* 4 KPI StatCards */}
      <section aria-label="Key performance metrics" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Net sales"
          value={money(cur.netSales)}
          delta={delta(cur.netSales, prev.netSales)}
          sublabel={`Gross ${money(cur.grossSales)} · Refunds ${money(cur.refunds)}`}
          icon={<DollarSign className="h-4 w-4 text-brand-500" aria-hidden="true" />}
        />
        <StatCard
          label="Transactions"
          value={number(cur.transactions)}
          delta={delta(cur.transactions, prev.transactions)}
          sublabel={`${number(cur.itemsSold)} items sold${cur.refundCount > 0 ? ` · ${cur.refundCount} refund${cur.refundCount === 1 ? '' : 's'}` : ''}`}
          icon={<Receipt className="h-4 w-4 text-ink-400" aria-hidden="true" />}
        />
        <StatCard
          label="Average transaction value"
          value={money(cur.averageValue)}
          delta={delta(cur.averageValue, prev.averageValue)}
          sublabel={`Discounts ${money(cur.discounts)}`}
          icon={<TrendingUp className="h-4 w-4 text-ink-400" aria-hidden="true" />}
        />
        <StatCard
          label="Gross profit"
          value={money(cur.grossProfit)}
          delta={delta(cur.grossProfit, prev.grossProfit)}
          sublabel={`Margin ${percent(grossMargin, 1)} · Est. cost basis`}
          icon={<Percent className="h-4 w-4 text-ink-400" aria-hidden="true" />}
        />
      </section>

      {/* Main grid: Sales Trend + Payment Method */}
      <section className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader
            title="Sales trend"
            description={`${range.from === range.to ? 'Hourly' : 'Daily'} synced sales · ${rangeLabel(range)}`}
            action={
              <Link
                href="/cloud/reports"
                className="inline-flex items-center gap-1 text-xs font-medium text-brand-700 hover:text-brand-800"
              >
                Full analytics
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            }
          />
          <AreaLineChart data={series} height={224} />
        </Card>

        <Card>
          <CardHeader
            title="Sales by payment method"
            description={`Synced tender breakdown · ${rangeLabel(range)}`}
          />
          <div className="pt-2">
            <DonutChart data={paymentMix} />
          </div>
        </Card>
      </section>

      {/* Second row: Top-Selling Products/Menu Items + Low-Stock Alerts */}
      <section className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader
            title={topProductsTitle}
            description={`By synced sales revenue · ${rangeLabel(range)}`}
            action={
              <Link
                href="/cloud/reports"
                className="inline-flex items-center gap-1 text-xs font-medium text-brand-700 hover:text-brand-800"
              >
                All {ind.terms.products.toLowerCase()}
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            }
          />
          <HorizontalBarList
            data={topProducts}
            limit={6}
            subtitle={(r) => `${number(Math.round(r.qty ?? r.count))} sold`}
          />
        </Card>

        <Card>
          <CardHeader
            title="Low-stock alerts"
            description={
              lowStock.length > 0
                ? `${lowStock.length} tracked item${lowStock.length === 1 ? '' : 's'} at or below reorder threshold`
                : 'All tracked inventory is above reorder thresholds'
            }
            action={
              <Link
                href="/cloud/inventory"
                className="inline-flex items-center gap-1 text-xs font-medium text-brand-700 hover:text-brand-800"
              >
                Inventory
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            }
          />
          {lowStock.length === 0 ? (
            <EmptyState
              className="py-8"
              icon={<PackageCheck className="h-5 w-5 text-brand-500" />}
              title="Stock levels healthy"
              description="No active tracked items are out of stock or below reorder level for this shop filter."
            />
          ) : (
            <ul className="divide-y divide-line">
              {lowStock.slice(0, 6).map(({ product, qty: onHand, level }) => {
                const reorderThreshold =
                  shopId === 'all' ? product.reorderLevel * biz.shops.length : product.reorderLevel
                return (
                  <li key={product.id} className="flex items-center justify-between gap-3 py-2.5 text-xs">
                    <div className="min-w-0">
                      <p className="truncate font-medium text-ink-900">{product.name}</p>
                      <p className="text-ink-500">
                        <span className="font-mono text-[11px]">{product.sku}</span> · Reorder ≤{' '}
                        <span className="tabular">{reorderThreshold}</span>
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2.5">
                      <span className="font-semibold text-ink-900 tabular">{qty(onHand, product.unit)}</span>
                      <Badge tone={level === 'out' ? 'danger' : 'warning'}>
                        {level === 'out' ? 'Out' : 'Low'}
                      </Badge>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
          {lowStock.length > 6 && (
            <div className="mt-3 border-t border-line pt-2.5 text-right">
              <Link href="/cloud/inventory" className="text-xs font-medium text-brand-700 hover:underline">
                View all {lowStock.length} alerts →
              </Link>
            </div>
          )}
        </Card>
      </section>

      {/* Third row: Location & Shop Performance + Device Synchronisation Status */}
      <section className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader
            title="Sales by location & shop"
            description={`Synced sales · ${rangeLabel(range)}`}
            action={
              <div className="flex items-center gap-2">
                <div className="inline-flex rounded-md border border-line bg-ink-50 p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setPerfTab('locations')}
                    className={cn(
                      'rounded px-2 py-0.5 font-medium transition-colors',
                      perfTab === 'locations' ? 'bg-surface text-ink-900 shadow-xs' : 'text-ink-500 hover:text-ink-900',
                    )}
                  >
                    Locations ({biz.locations.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setPerfTab('shops')}
                    className={cn(
                      'rounded px-2 py-0.5 font-medium transition-colors',
                      perfTab === 'shops' ? 'bg-surface text-ink-900 shadow-xs' : 'text-ink-500 hover:text-ink-900',
                    )}
                  >
                    Shops ({biz.shops.length})
                  </button>
                </div>
                <Link
                  href="/cloud/locations"
                  className="inline-flex items-center gap-1 text-xs font-medium text-brand-700 hover:text-brand-800"
                >
                  Manage
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>
            }
          />
          <div tabIndex={0} role="region" aria-label="Location and shop performance table" className="table-scroll scrollbar-thin">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-line text-ink-500">
                  <th scope="col" className="pb-2 pr-3 font-medium">
                    {perfTab === 'locations' ? 'Location' : 'Shop'}
                  </th>
                  <th scope="col" className="px-3 pb-2 text-right font-medium">
                    Transactions
                  </th>
                  <th scope="col" className="px-3 pb-2 text-right font-medium">
                    Sales
                  </th>
                  <th scope="col" className="pb-2 pl-3 text-right font-medium">
                    Share
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {(perfTab === 'locations' ? locationPerf : shopPerf).map((row) => {
                  const isSelected = perfTab === 'locations' ? locationId === row.key : shopId === row.key
                  return (
                    <tr
                      key={row.key}
                      onClick={() => {
                        if (perfTab === 'locations') {
                          setLocationId(isSelected ? 'all' : row.key)
                        } else {
                          setShopId(isSelected ? 'all' : row.key)
                        }
                      }}
                      className={cn(
                        'cursor-pointer transition-colors hover:bg-ink-50/70',
                        isSelected && 'bg-brand-50/50',
                      )}
                    >
                      <td className="py-2.5 pr-3 font-medium text-ink-900">
                        <div className="flex items-center gap-2">
                          <span>{row.label}</span>
                          {isSelected && <Badge tone="brand">Filtered</Badge>}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right text-ink-700 tabular">{number(row.count)}</td>
                      <td className="px-3 py-2.5 text-right font-semibold text-ink-900 tabular">
                        {money(row.value)}
                      </td>
                      <td className="py-2.5 pl-3 text-right tabular">
                        <div className="inline-flex items-center justify-end gap-2">
                          <div className="hidden h-1.5 w-14 overflow-hidden rounded-full bg-ink-100 sm:block">
                            <div
                              className="h-full rounded-full bg-brand-500"
                              style={{ width: `${Math.max(2, row.share * 100)}%` }}
                            />
                          </div>
                          <span className="w-10 text-ink-600">{percent(row.share, 1)}</span>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </Card>

        <Card>
          <CardHeader
            title="Device synchronisation status"
            description="Registered POS terminals and upload queues"
            action={
              <div className="flex items-center gap-3 text-xs font-medium">
                <Link href="/cloud/devices" className="text-ink-600 hover:text-ink-900">
                  Devices
                </Link>
                <Link
                  href="/cloud/sync"
                  className="inline-flex items-center gap-1 text-brand-700 hover:text-brand-800"
                >
                  Sync status
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>
            }
          />
          {devicesInScope.length === 0 ? (
            <EmptyState
              className="py-8"
              icon={<Monitor className="h-5 w-5 text-ink-400" />}
              title="No devices in shop"
              description="Authorise a Desktop POS terminal in Devices to start syncing sales."
            />
          ) : (
            <ul className="divide-y divide-line">
              {devicesInScope.map((d) => {
                const statusTone =
                  d.status === 'revoked'
                    ? 'danger'
                    : d.status === 'pending'
                      ? 'info'
                      : d.online
                        ? 'success'
                        : 'warning'
                const statusLabel =
                  d.status === 'revoked'
                    ? 'Revoked'
                    : d.status === 'pending'
                      ? 'Pending'
                      : d.online
                        ? 'Online'
                        : 'Offline'
                return (
                  <li key={d.id} className="flex items-center justify-between gap-3 py-2.5 text-xs">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate font-medium text-ink-900">{d.name}</span>
                        {d.id === pos.deviceId && <Badge tone="brand">This POS</Badge>}
                      </div>
                      <p className="mt-0.5 text-ink-500">
                        {shopNameById.get(d.shopId) ?? '—'} · Last sync{' '}
                        <span className="text-ink-700">{relative(d.lastSyncAt)}</span>
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {d.pendingTransactions > 0 && (
                        <Badge tone="warning" className="tabular">
                          {d.pendingTransactions} pending
                        </Badge>
                      )}
                      <Badge tone={statusTone} dot>
                        {statusLabel}
                      </Badge>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </Card>
      </section>

      {/* Bottom: Recent Transactions (Local pending + Synced) */}
      <Card padded={false}>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3.5 sm:px-5">
          <div>
            <h2 className="text-sm font-semibold text-ink-900">Recent transactions</h2>
            <p className="mt-0.5 text-xs text-ink-500">
              Showing local pending POS sales first, followed by synced receipts in {rangeLabel(range).toLowerCase()}. Click any row to inspect the receipt.
            </p>
          </div>
          <Link
            href="/cloud/sales"
            className="inline-flex items-center gap-1 text-xs font-medium text-brand-700 hover:text-brand-800"
          >
            All sales &amp; refunds
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>
        <DataTable
          rows={recentTransactions}
          columns={recentColumns}
          rowKey={(t) => t.id}
          onRowClick={(t) => setSelectedTxId(t.id)}
          pageSize={12}
          compact
          caption="Recent transactions"
          className="rounded-none border-0 shadow-none"
          empty={
            <EmptyState
              icon={<ShoppingBag className="h-5 w-5 text-ink-400" />}
              title="No transactions in selected period"
              description="Try expanding the date range or switching shops, or ring up a sale in Desktop POS."
            />
          }
        />
      </Card>

      {/* Receipt inspection Drawer */}
      <Drawer
        open={!!selectedTx}
        onClose={() => setSelectedTxId(null)}
        title={selectedTx ? `Receipt ${selectedTx.number}` : ''}
        description={
          selectedTx
            ? `${dateTime(selectedTx.createdAt)} · ${shopNameById.get(selectedTx.shopId) ?? ''}`
            : undefined
        }
        footer={
          selectedTx && (
            <div className="flex w-full flex-wrap items-center justify-between gap-2">
              <Link href="/cloud/sales" onClick={() => setSelectedTxId(null)}>
                <Button size="sm" variant="ghost">
                  Open in Sales ledger →
                </Button>
              </Link>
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
            <div
              className={cn(
                'flex items-start justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-xs',
                selectedTx.sync === 'synced'
                  ? 'border-brand-200 bg-brand-50/70 text-brand-800'
                  : selectedTx.sync === 'failed'
                    ? 'border-danger-100 bg-danger-50 text-danger-700'
                    : 'border-warning-100 bg-warning-50 text-warning-700',
              )}
            >
              <div className="flex items-start gap-2">
                {selectedTx.sync === 'synced' ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                ) : selectedTx.sync === 'failed' ? (
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                ) : (
                  <Clock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                )}
                <div>
                  <p className="font-semibold">
                    {selectedTx.sync === 'synced'
                      ? 'Synced to Perus Cloud'
                      : selectedTx.sync === 'failed'
                        ? 'Upload failed — kept locally on POS'
                        : 'Local pending — not yet counted in Cloud analytics'}
                  </p>
                  <p className="mt-0.5 opacity-90">
                    {selectedTx.sync === 'synced' && selectedTx.syncedAt
                      ? `Received ${dateTime(selectedTx.syncedAt)}`
                      : selectedTx.syncError ?? 'Will upload automatically when the POS terminal connects.'}
                  </p>
                </div>
              </div>
            </div>

            <ReceiptPaper tx={selectedTx} />
          </div>
        )}
      </Drawer>
    </div>
  )
}
