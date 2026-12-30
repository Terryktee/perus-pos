'use client'

import { useEffect, useMemo, useState } from 'react'
import { Award, Mail, Pencil, Phone, Plus, Receipt, Users, Wallet } from 'lucide-react'
import { useApp, useBiz, useIndustry } from '@/lib/store'
import { cloudDataset } from '@/lib/analytics'
import { date, dateTime, money, number, PAYMENT_LABELS, relative } from '@/lib/format'
import { initials, round2, sum, uid } from '@/lib/utils'
import type { Customer } from '@/lib/types'
import { EmptyState, PageHeader, toast } from '@/components/ui/feedback'
import { StatCard } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { DataTable, type Column } from '@/components/ui/table'
import { Drawer, Modal } from '@/components/ui/dialog'
import { Field, Input, SearchInput, Select, Textarea } from '@/components/ui/input'

export default function CloudCustomersPage() {
  const biz = useBiz()
  const ind = useIndustry()

  const [search, setSearch] = useState('')
  const [tierFilter, setTierFilter] = useState<'all' | 'vip' | 'recent'>('all')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [modalCustomer, setModalCustomer] = useState<Customer | null>(null)
  const [creating, setCreating] = useState(false)

  useEffect(() => {
    setSearch('')
    setTierFilter('all')
    setSelectedId(null)
    setModalCustomer(null)
    setCreating(false)
  }, [biz.business.id])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    const cutoff30 = Date.now() - 30 * 86400000
    return biz.customers.filter((c) => {
      if (tierFilter === 'vip' && c.totalSpent < 500) return false
      if (tierFilter === 'recent' && (!c.lastVisit || new Date(c.lastVisit).getTime() < cutoff30)) return false
      if (!q) return true
      return (
        c.name.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        (c.email?.toLowerCase().includes(q) ?? false)
      )
    })
  }, [biz.customers, tierFilter, search])

  const totalPoints = sum(biz.customers, (c) => c.loyaltyPoints)
  const totalSpend = round2(sum(biz.customers, (c) => c.totalSpent))
  const avgSpend = biz.customers.length ? round2(totalSpend / biz.customers.length) : 0

  const selectedCustomer = useMemo(
    () => (selectedId ? biz.customers.find((c) => c.id === selectedId) ?? null : null),
    [biz.customers, selectedId],
  )

  const columns: Column<Customer>[] = [
    {
      key: 'name',
      header: ind.terms.customer,
      sortBy: (c) => c.name,
      render: (c) => (
        <div className="flex items-center gap-2.5 min-w-[180px]">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ink-100 text-xs font-semibold text-ink-800">
            {initials(c.name)}
          </div>
          <div className="min-w-0">
            <div className="truncate font-medium text-ink-900">{c.name}</div>
            <p className="text-xs text-ink-400">Since {date(c.createdAt)}</p>
          </div>
        </div>
      ),
    },
    {
      key: 'contact',
      header: 'Contact',
      sortBy: (c) => c.phone,
      render: (c) => (
        <div className="text-xs">
          <div className="text-ink-800 tabular">{c.phone}</div>
          <div className="text-ink-400">{c.email ?? 'No email'}</div>
        </div>
      ),
    },
    {
      key: 'visits',
      header: 'Visits',
      align: 'right',
      sortBy: (c) => c.visits,
      render: (c) => <span className="tabular text-ink-700">{number(c.visits)}</span>,
    },
    {
      key: 'points',
      header: 'Loyalty points',
      align: 'right',
      sortBy: (c) => c.loyaltyPoints,
      render: (c) => (
        <Badge tone="brand" className="tabular">
          {number(c.loyaltyPoints)} pts
        </Badge>
      ),
    },
    {
      key: 'spent',
      header: 'Lifetime spend',
      align: 'right',
      sortBy: (c) => c.totalSpent,
      render: (c) => <span className="font-semibold tabular text-ink-900">{money(c.totalSpent)}</span>,
    },
    {
      key: 'lastVisit',
      header: 'Last visit',
      align: 'right',
      sortBy: (c) => c.lastVisit ?? '',
      render: (c) => <span className="whitespace-nowrap text-xs text-ink-500">{relative(c.lastVisit)}</span>,
    },
    {
      key: 'edit',
      header: '',
      align: 'right',
      render: (c) => (
        <Button
          variant="ghost"
          size="xs"
          onClick={(e) => {
            e.stopPropagation()
            setModalCustomer(c)
          }}
        >
          <Pencil className="h-3.5 w-3.5" />
          Edit
        </Button>
      ),
    },
  ]

  const plural = `${ind.terms.customer}s`

  return (
    <div className="space-y-5">
      <PageHeader
        breadcrumbs={[{ label: 'Perus Cloud', href: '/cloud' }, { label: plural }]}
        title={plural}
        description={`Track ${plural.toLowerCase()}, loyalty balances, notes and synced purchase history across shops.`}
        actions={
          <Button variant="primary" size="sm" onClick={() => setCreating(true)}>
            <Plus className="h-3.5 w-3.5" />
            Add {ind.terms.customer.toLowerCase()}
          </Button>
        }
      />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label={`Total ${plural.toLowerCase()}`} value={number(biz.customers.length)} sublabel="Synced to POS lookup" icon={<Users className="h-4 w-4" />} />
        <StatCard label="Loyalty points issued" value={`${number(totalPoints)} pts`} sublabel="1 point earned per $1 spent" icon={<Award className="h-4 w-4 text-brand-500" />} />
        <StatCard label="Lifetime spend" value={money(totalSpend)} sublabel="Combined recorded sales" icon={<Wallet className="h-4 w-4" />} />
        <StatCard label="Average lifetime value" value={money(avgSpend)} sublabel={`Per registered ${ind.terms.customer.toLowerCase()}`} icon={<Receipt className="h-4 w-4" />} />
      </div>

      <div className="flex flex-wrap items-center gap-2.5">
        <SearchInput value={search} onChange={setSearch} placeholder="Search name, phone or email…" className="min-w-[220px] max-w-sm" />
        <Select aria-label="Filter segment" value={tierFilter} onChange={(e) => setTierFilter(e.target.value as typeof tierFilter)} className="w-auto min-w-[165px]">
          <option value="all">All {plural.toLowerCase()}</option>
          <option value="vip">High spend ($500+)</option>
          <option value="recent">Visited in last 30 days</option>
        </Select>
      </div>

      <DataTable
        rows={filtered}
        columns={columns}
        rowKey={(c) => c.id}
        onRowClick={(c) => setSelectedId(c.id)}
        caption={`${plural} directory`}
        empty={
          <EmptyState
            icon={<Users className="h-5 w-5" />}
            title={`No ${plural.toLowerCase()} found`}
            description="Try a different name or phone search, or register a new profile."
            action={
              <Button variant="primary" size="sm" onClick={() => setCreating(true)}>
                <Plus className="h-3.5 w-3.5" />
                Add {ind.terms.customer.toLowerCase()}
              </Button>
            }
          />
        }
      />

      {selectedCustomer && (
        <CustomerDetailDrawer
          customer={selectedCustomer}
          onClose={() => setSelectedId(null)}
          onEdit={() => {
            setModalCustomer(selectedCustomer)
            setSelectedId(null)
          }}
        />
      )}

      {(creating || modalCustomer) && (
        <CustomerFormModal
          customer={modalCustomer}
          term={ind.terms.customer}
          onClose={() => { setCreating(false); setModalCustomer(null) }}
        />
      )}
    </div>
  )
}

/* ================================================================== */
/* Customer Detail Drawer                                              */
/* ================================================================== */

function CustomerDetailDrawer({
  customer,
  onClose,
  onEdit,
}: {
  customer: Customer
  onClose: () => void
  onEdit: () => void
}) {
  const biz = useBiz()
  const shopMap = useMemo(() => new Map(biz.shops.map((b) => [b.id, b])), [biz.shops])

  const transactions = useMemo(() => {
    const { synced } = cloudDataset(biz)
    return synced
      .filter((t) => t.customerId === customer.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 20)
  }, [biz, customer.id])

  return (
    <Drawer
      open
      onClose={onClose}
      title={customer.name}
      description={`Member since ${date(customer.createdAt)}`}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
          <Button variant="primary" onClick={onEdit}>
            <Pencil className="h-3.5 w-3.5" />
            Edit profile
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        {/* Metrics */}
        <div className="grid grid-cols-3 gap-2.5">
          <div className="rounded-lg border border-line bg-ink-50/40 p-3">
            <span className="text-[11px] font-medium text-ink-500">Loyalty points</span>
            <p className="mt-1 text-lg font-semibold text-brand-700 tabular">{number(customer.loyaltyPoints)}</p>
          </div>
          <div className="rounded-lg border border-line bg-ink-50/40 p-3">
            <span className="text-[11px] font-medium text-ink-500">Lifetime spend</span>
            <p className="mt-1 text-lg font-semibold text-ink-900 tabular">{money(customer.totalSpent)}</p>
          </div>
          <div className="rounded-lg border border-line bg-ink-50/40 p-3">
            <span className="text-[11px] font-medium text-ink-500">Visits</span>
            <p className="mt-1 text-lg font-semibold text-ink-900 tabular">{number(customer.visits)}</p>
          </div>
        </div>

        {/* Contact */}
        <div className="space-y-1.5 rounded-lg border border-line p-3.5 text-xs text-ink-700">
          <div className="flex items-center gap-2">
            <Phone className="h-3.5 w-3.5 text-ink-400" />
            <span className="tabular">{customer.phone}</span>
          </div>
          <div className="flex items-center gap-2">
            <Mail className="h-3.5 w-3.5 text-ink-400" />
            <span>{customer.email || 'No email on file'}</span>
          </div>
          <p className="pt-1 text-[11px] text-ink-400">Last visit: {relative(customer.lastVisit)}</p>
        </div>

        {/* Notes */}
        <div className="space-y-1.5">
          <h3 className="text-xs font-semibold text-ink-800">Notes &amp; preferences</h3>
          <div className="rounded-lg border border-line bg-surface px-3.5 py-2.5 text-xs text-ink-600">
            {customer.notes?.trim() ? customer.notes : <span className="text-ink-400">No notes added yet.</span>}
          </div>
        </div>

        {/* Recent Synced Transactions */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-ink-800">Recent synced transactions ({transactions.length})</h3>
            <span className="text-[11px] text-ink-400">Last 30 days</span>
          </div>
          {transactions.length === 0 ? (
            <div className="rounded-lg border border-line px-4 py-6 text-center text-xs text-ink-400">
              No synced transactions linked to this profile in the last 30 days.
            </div>
          ) : (
            <div className="divide-y divide-line rounded-lg border border-line bg-surface">
              {transactions.map((tx) => (
                <div key={tx.id} className="flex items-center justify-between gap-2 px-3 py-2.5 text-xs">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono font-semibold text-ink-900">{tx.number}</span>
                      {tx.kind !== 'sale' && <Badge tone="warning">{tx.kind}</Badge>}
                    </div>
                    <p className="text-[11px] text-ink-500">
                      {dateTime(tx.createdAt)} · {shopMap.get(tx.shopId)?.name ?? tx.shopId}
                    </p>
                    <p className="text-[11px] text-ink-400">
                      {tx.lines.length} items · {tx.payments.map((p) => PAYMENT_LABELS[p.method]).join(', ')}
                    </p>
                  </div>
                  <div className="shrink-0 text-right tabular">
                    <div className="font-semibold text-ink-900">{money(tx.total)}</div>
                    <Badge tone={tx.status === 'completed' ? 'success' : 'warning'}>{tx.status.replace('_', ' ')}</Badge>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </Drawer>
  )
}

/* ================================================================== */
/* Customer Add / Edit Modal                                           */
/* ================================================================== */

function CustomerFormModal({
  customer,
  term,
  onClose,
}: {
  customer: Customer | null
  term: string
  onClose: () => void
}) {
  const mutate = useApp((s) => s.mutate)
  const isEdit = !!customer

  const [name, setName] = useState(customer?.name ?? '')
  const [phone, setPhone] = useState(customer?.phone ?? '')
  const [email, setEmail] = useState(customer?.email ?? '')
  const [points, setPoints] = useState(String(customer?.loyaltyPoints ?? 0))
  const [notes, setNotes] = useState(customer?.notes ?? '')

  const handleSave = () => {
    if (!name.trim() || !phone.trim()) {
      toast('Name and phone are required', undefined, 'error')
      return
    }
    const pts = Math.max(0, parseInt(points, 10) || 0)
    mutate((draft) => {
      if (isEdit && customer) {
        const t = draft.customers.find((x) => x.id === customer.id)
        if (!t) return
        t.name = name.trim()
        t.phone = phone.trim()
        t.email = email.trim() || undefined
        t.loyaltyPoints = pts
        t.notes = notes.trim() || undefined
      } else {
        draft.customers.unshift({
          id: uid('cus'),
          name: name.trim(),
          phone: phone.trim(),
          email: email.trim() || undefined,
          loyaltyPoints: pts,
          totalSpent: 0,
          visits: 0,
          notes: notes.trim() || undefined,
          createdAt: new Date().toISOString(),
        })
      }
    })
    toast(isEdit ? `${term} updated` : `${term} added`, name.trim())
    onClose()
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={isEdit ? `Edit ${customer.name}` : `Add ${term.toLowerCase()}`}
      description="Changes sync automatically to POS terminals for quick checkout lookup."
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={handleSave}>
            {isEdit ? 'Save changes' : `Create ${term.toLowerCase()}`}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Full name" htmlFor="cus-name" required>
          <Input id="cus-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Tendai Moyo" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Phone number" htmlFor="cus-phone" required>
            <Input id="cus-phone" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+263 77 123 4567" />
          </Field>
          <Field label="Loyalty points" htmlFor="cus-pts">
            <Input id="cus-pts" type="number" min="0" value={points} onChange={(e) => setPoints(e.target.value)} className="tabular" />
          </Field>
        </div>
        <Field label="Email address" htmlFor="cus-email">
          <Input id="cus-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" />
        </Field>
        <Field label="Notes" htmlFor="cus-notes">
          <Textarea id="cus-notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Preferences, size notes, dietary info or account details…" />
        </Field>
      </div>
    </Modal>
  )
}
