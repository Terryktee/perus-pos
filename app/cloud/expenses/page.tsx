'use client'

import { useEffect, useMemo, useState } from 'react'
import { Download, Layers, Plus, Receipt, Trash2, TrendingUp, Wallet } from 'lucide-react'
import { useApp, useBiz } from '@/lib/store'
import { resolveScopeShopIds } from '@/lib/hierarchy'
import type { Breakdown } from '@/lib/analytics'
import { date, money, PAYMENT_LABELS, percent, ymd } from '@/lib/format'
import { downloadCsv, round2, sum, uid } from '@/lib/utils'
import type { Expense, PaymentMethod } from '@/lib/types'
import { EmptyState, PageHeader, toast } from '@/components/ui/feedback'
import { Card, CardHeader, StatCard } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { DataTable, type Column } from '@/components/ui/table'
import { ConfirmDialog, Modal } from '@/components/ui/dialog'
import { Field, Input, SearchInput, Select } from '@/components/ui/input'
import { HorizontalBarList } from '@/components/charts/charts'

const EXPENSE_CATEGORIES = [
  'Rent',
  'Utilities',
  'Fuel',
  'Maintenance',
  'Transport',
  'Wages',
  'Cleaning',
  'Internet',
  'Marketing',
  'Packaging',
  'Supplies',
  'Other',
]

const PAYMENT_METHODS: PaymentMethod[] = ['cash_usd', 'cash_zig', 'ecocash', 'innbucks', 'card', 'bank']

export default function CloudExpensesPage() {
  const biz = useBiz()
  const cloudLocationId = useApp((s) => s.cloud.locationId)
  const cloudShopId = useApp((s) => s.cloud.shopId)
  const mutate = useApp((s) => s.mutate)

  const [search, setSearch] = useState('')
  const [shopFilter, setShopFilter] = useState<string>(cloudShopId)
  const [categoryFilter, setCategoryFilter] = useState('all')
  const [recordOpen, setRecordOpen] = useState(false)
  const [deleting, setDeleting] = useState<Expense | null>(null)

  useEffect(() => {
    setShopFilter(cloudShopId)
  }, [cloudShopId])

  useEffect(() => {
    setSearch('')
    setCategoryFilter('all')
    setRecordOpen(false)
    setDeleting(null)
  }, [biz.business.id])

  const shopMap = useMemo(() => new Map(biz.shops.map((b) => [b.id, b])), [biz.shops])
  const empMap = useMemo(() => new Map(biz.employees.map((e) => [e.id, e])), [biz.employees])
  const supMap = useMemo(() => new Map(biz.suppliers.map((s) => [s.id, s])), [biz.suppliers])
  const scopeShopIds = useMemo(
    () => resolveScopeShopIds(biz, cloudLocationId, shopFilter),
    [biz, cloudLocationId, shopFilter],
  )

  const allCategories = useMemo(() => {
    const set = new Set<string>(biz.expenses.map((e) => e.category))
    return [...set].sort()
  }, [biz.expenses])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return biz.expenses
      .filter((e) => {
        if ((cloudLocationId !== 'all' || shopFilter !== 'all') && !scopeShopIds.has(e.shopId)) return false
        if (categoryFilter !== 'all' && e.category !== categoryFilter) return false
        if (!q) return true
        const supName = e.supplierId ? supMap.get(e.supplierId)?.name.toLowerCase() ?? '' : ''
        return (
          e.description.toLowerCase().includes(q) ||
          e.category.toLowerCase().includes(q) ||
          supName.includes(q)
        )
      })
      .sort((a, b) => b.date.localeCompare(a.date))
  }, [biz.expenses, cloudLocationId, shopFilter, scopeShopIds, categoryFilter, search, supMap])

  const totalExpenses = round2(sum(filtered, (e) => e.amount))

  const categoryBreakdown: Breakdown[] = useMemo(() => {
    const map = new Map<string, { key: string; label: string; value: number; count: number }>()
    for (const e of filtered) {
      const cur = map.get(e.category) ?? { key: e.category, label: e.category, value: 0, count: 0 }
      cur.value = round2(cur.value + e.amount)
      cur.count += 1
      map.set(e.category, cur)
    }
    const total = totalExpenses || 1
    return [...map.values()]
      .map((r) => ({ ...r, share: r.value / total }))
      .sort((a, b) => b.value - a.value)
  }, [filtered, totalExpenses])

  const highestCat = categoryBreakdown[0]

  const exportCsv = () => {
    const rows: (string | number)[][] = [
      ['Date', 'Shop', 'Category', 'Description', 'Supplier', 'Payment Method', 'Recorded By', 'Amount (USD)'],
      ...filtered.map((e) => [
        date(e.date),
        shopMap.get(e.shopId)?.name ?? e.shopId,
        e.category,
        e.description,
        e.supplierId ? supMap.get(e.supplierId)?.name ?? '' : '',
        PAYMENT_LABELS[e.method],
        empMap.get(e.recordedBy)?.name ?? '',
        e.amount,
      ]),
    ]
    downloadCsv(`${biz.business.code.toLowerCase()}-expenses.csv`, rows)
    toast('Expenses exported', `${filtered.length} entries saved as CSV.`)
  }

  const confirmDelete = () => {
    if (!deleting) return
    mutate((draft) => {
      draft.expenses = draft.expenses.filter((x) => x.id !== deleting.id)
    })
    toast('Expense removed', deleting.description, 'info')
  }

  const columns: Column<Expense>[] = [
    {
      key: 'date',
      header: 'Date',
      sortBy: (e) => e.date,
      render: (e) => <span className="whitespace-nowrap text-xs text-ink-600 tabular">{date(e.date)}</span>,
    },
    {
      key: 'description',
      header: 'Description',
      sortBy: (e) => e.description,
      render: (e) => (
        <div className="min-w-[200px]">
          <div className="font-medium text-ink-900">{e.description}</div>
          {e.supplierId && <p className="text-xs text-ink-500">Supplier: {supMap.get(e.supplierId)?.name ?? e.supplierId}</p>}
        </div>
      ),
    },
    {
      key: 'category',
      header: 'Category',
      sortBy: (e) => e.category,
      render: (e) => <Badge tone="neutral">{e.category}</Badge>,
    },
    {
      key: 'shop',
      header: 'Shop',
      sortBy: (e) => shopMap.get(e.shopId)?.name ?? '',
      render: (e) => <span className="text-xs text-ink-700">{shopMap.get(e.shopId)?.name ?? e.shopId}</span>,
    },
    {
      key: 'method',
      header: 'Payment',
      sortBy: (e) => PAYMENT_LABELS[e.method],
      render: (e) => <span className="text-xs text-ink-600">{PAYMENT_LABELS[e.method]}</span>,
    },
    {
      key: 'recordedBy',
      header: 'Recorded by',
      sortBy: (e) => empMap.get(e.recordedBy)?.name ?? '',
      render: (e) => <span className="text-xs text-ink-500">{empMap.get(e.recordedBy)?.name ?? 'Staff'}</span>,
    },
    {
      key: 'amount',
      header: 'Amount',
      align: 'right',
      sortBy: (e) => e.amount,
      render: (e) => <span className="font-semibold tabular text-ink-900">{money(e.amount)}</span>,
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (e) => (
        <button
          type="button"
          aria-label={`Delete expense ${e.description}`}
          onClick={() => setDeleting(e)}
          className="rounded p-1.5 text-ink-400 hover:bg-danger-50 hover:text-danger-600"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      ),
    },
  ]

  return (
    <div className="space-y-5">
      <PageHeader
        breadcrumbs={[{ label: 'Perus Cloud', href: '/cloud' }, { label: 'Expenses' }]}
        title="Expenses"
        description="Track operating costs across shops — rent, utilities, generator fuel, maintenance and supplies."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={exportCsv}>
              <Download className="h-3.5 w-3.5" />
              Export CSV
            </Button>
            <Button variant="primary" size="sm" onClick={() => setRecordOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              Record expense
            </Button>
          </>
        }
      />

      {/* Summary Cards */}
      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard
          label="Total expenses"
          value={money(totalExpenses)}
          sublabel={shopFilter === 'all' ? `Across all ${biz.shops.length} shops` : shopMap.get(shopFilter)?.name}
          icon={<Wallet className="h-4 w-4" />}
        />
        <StatCard
          label="Highest category"
          value={highestCat ? highestCat.label : '—'}
          sublabel={highestCat ? `${money(highestCat.value)} (${percent(highestCat.share, 0)} of total)` : 'No expenses recorded'}
          icon={<TrendingUp className="h-4 w-4" />}
        />
        <StatCard
          label="Entries count"
          value={String(filtered.length)}
          sublabel={filtered.length ? `Avg ${money(totalExpenses / filtered.length)} per entry` : 'No matching records'}
          icon={<Receipt className="h-4 w-4" />}
        />
      </div>

      {/* Category breakdown + Filters */}
      <div className="grid gap-4 lg:grid-cols-12">
        <Card className="lg:col-span-4">
          <CardHeader
            title="Category breakdown"
            description="Share of filtered expenses by cost category."
            action={<Layers className="h-4 w-4 text-ink-400" />}
          />
          <HorizontalBarList
            data={categoryBreakdown}
            limit={8}
            subtitle={(r) => `${r.count} ${r.count === 1 ? 'entry' : 'entries'} · ${percent(r.share, 0)}`}
          />
        </Card>

        <div className="space-y-3 lg:col-span-8">
          <div className="flex flex-wrap items-center gap-2.5">
            <SearchInput value={search} onChange={setSearch} placeholder="Search description, category or supplier…" className="min-w-[200px] max-w-sm" />
            <Select aria-label="Filter by shop" value={shopFilter} onChange={(e) => setShopFilter(e.target.value)} className="w-auto min-w-[155px]">
              <option value="all">All shops</option>
              {biz.shops.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
            <Select aria-label="Filter by category" value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)} className="w-auto min-w-[155px]">
              <option value="all">All categories</option>
              {allCategories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Select>
          </div>

          <DataTable
            rows={filtered}
            columns={columns}
            rowKey={(e) => e.id}
            caption="Recorded operating expenses"
            empty={
              <EmptyState
                icon={<Wallet className="h-5 w-5" />}
                title="No expenses found"
                description="Record an expense or clear your filters to view operating entries."
                action={
                  <Button variant="primary" size="sm" onClick={() => setRecordOpen(true)}>
                    <Plus className="h-3.5 w-3.5" />
                    Record expense
                  </Button>
                }
              />
            }
          />
        </div>
      </div>

      {recordOpen && (
        <RecordExpenseModal
          defaultShopId={shopFilter === 'all' ? biz.shops[0]?.id ?? '' : shopFilter}
          onClose={() => setRecordOpen(false)}
        />
      )}

      <ConfirmDialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        onConfirm={confirmDelete}
        title="Delete expense entry?"
        message={deleting ? `Remove "${deleting.description}" (${money(deleting.amount)}) from expense records?` : ''}
        confirmLabel="Delete expense"
      />
    </div>
  )
}

/* ================================================================== */
/* Record Expense Modal                                                */
/* ================================================================== */

function RecordExpenseModal({ defaultShopId, onClose }: { defaultShopId: string; onClose: () => void }) {
  const biz = useBiz()
  const mutate = useApp((s) => s.mutate)

  const [expenseDate, setExpenseDate] = useState(ymd(new Date()))
  const [shopId, setShopId] = useState(defaultShopId || biz.shops[0]?.id || '')
  const [category, setCategory] = useState('Utilities')
  const [description, setDescription] = useState('')
  const [amount, setAmount] = useState('')
  const [method, setMethod] = useState<PaymentMethod>('cash_usd')
  const [supplierId, setSupplierId] = useState('')

  const handleSave = () => {
    const val = round2(parseFloat(amount) || 0)
    if (!description.trim()) {
      toast('Enter an expense description', undefined, 'error')
      return
    }
    if (val <= 0) {
      toast('Enter a valid amount above $0', undefined, 'error')
      return
    }
    mutate((draft) => {
      draft.expenses.unshift({
        id: uid('ex'),
        date: new Date(expenseDate + 'T10:00:00').toISOString(),
        shopId,
        category,
        description: description.trim(),
        amount: val,
        method,
        supplierId: supplierId || undefined,
        recordedBy: draft.employees[0]?.id ?? 'unknown',
      })
    })
    toast('Expense recorded', `${description.trim()} · ${money(val)}`)
    onClose()
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Record expense"
      description="Log a shop operating cost for profit & loss tracking."
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={handleSave}>
            Save expense
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Date" htmlFor="ex-date" required>
            <Input id="ex-date" type="date" value={expenseDate} onChange={(e) => setExpenseDate(e.target.value)} />
          </Field>
          <Field label="Shop" htmlFor="ex-shop" required>
            <Select id="ex-shop" value={shopId} onChange={(e) => setShopId(e.target.value)}>
              {biz.shops.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Category" htmlFor="ex-cat" required>
            <Select id="ex-cat" value={category} onChange={(e) => setCategory(e.target.value)}>
              {EXPENSE_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Amount (USD)" htmlFor="ex-amt" required>
            <Input id="ex-amt" type="number" step="0.01" min="0" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" className="tabular" />
          </Field>
        </div>

        <Field label="Description" htmlFor="ex-desc" required>
          <Input id="ex-desc" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="e.g. ZESA prepaid electricity tokens" />
        </Field>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Payment method" htmlFor="ex-method">
            <Select id="ex-method" value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
              {PAYMENT_METHODS.map((m) => (
                <option key={m} value={m}>
                  {PAYMENT_LABELS[m]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Supplier (optional)" htmlFor="ex-sup">
            <Select id="ex-sup" value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
              <option value="">None</option>
              {biz.suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      </div>
    </Modal>
  )
}
