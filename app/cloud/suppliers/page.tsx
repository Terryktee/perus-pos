'use client'

import Link from 'next/link'
import { useEffect, useMemo, useState } from 'react'
import {
  ArrowRight,
  ClipboardList,
  Mail,
  MapPin,
  Package,
  Pencil,
  Phone,
  Plus,
  Truck,
  User,
  Wallet,
} from 'lucide-react'
import { useApp, useBiz } from '@/lib/store'
import { stockOf } from '@/lib/analytics'
import { date, money } from '@/lib/format'
import { cn, round2, sum, uid } from '@/lib/utils'
import type { PurchaseOrder, Supplier } from '@/lib/types'
import { EmptyState, PageHeader, toast } from '@/components/ui/feedback'
import { StatCard } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge, type Tone } from '@/components/ui/badge'
import { DataTable, type Column } from '@/components/ui/table'
import { Drawer } from '@/components/ui/dialog'
import { Field, Input, SearchInput, Select } from '@/components/ui/input'

const PO_TONE: Record<PurchaseOrder['status'], Tone> = {
  draft: 'neutral',
  sent: 'info',
  partially_received: 'warning',
  received: 'success',
  cancelled: 'danger',
}

export default function CloudSuppliersPage() {
  const biz = useBiz()

  const [search, setSearch] = useState('')
  const [balanceFilter, setBalanceFilter] = useState<'all' | 'owed' | 'clear'>('all')
  const [selectedSupplierId, setSelectedSupplierId] = useState<string | null>(null)
  const [editingSupplier, setEditingSupplier] = useState<Supplier | null>(null)
  const [creating, setCreating] = useState(false)

  useEffect(() => {
    setSearch('')
    setBalanceFilter('all')
    setSelectedSupplierId(null)
    setEditingSupplier(null)
    setCreating(false)
  }, [biz.business.id])

  const poCountBySup = useMemo(() => {
    const map = new Map<string, { total: number; open: number }>()
    for (const po of biz.purchaseOrders) {
      const cur = map.get(po.supplierId) ?? { total: 0, open: 0 }
      cur.total += 1
      if (po.status === 'sent' || po.status === 'partially_received') cur.open += 1
      map.set(po.supplierId, cur)
    }
    return map
  }, [biz.purchaseOrders])

  const prodCountBySup = useMemo(() => {
    const map = new Map<string, number>()
    for (const p of biz.products) {
      if (p.supplierId) map.set(p.supplierId, (map.get(p.supplierId) ?? 0) + 1)
    }
    return map
  }, [biz.products])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return biz.suppliers.filter((s) => {
      if (balanceFilter === 'owed' && s.balanceOwed <= 0) return false
      if (balanceFilter === 'clear' && s.balanceOwed > 0) return false
      if (!q) return true
      return (
        s.name.toLowerCase().includes(q) ||
        s.contactName.toLowerCase().includes(q) ||
        s.email.toLowerCase().includes(q) ||
        s.phone.toLowerCase().includes(q) ||
        s.categories.some((c) => c.toLowerCase().includes(q))
      )
    })
  }, [biz.suppliers, balanceFilter, search])

  const totalOwed = round2(sum(biz.suppliers, (s) => s.balanceOwed))
  const openPos = biz.purchaseOrders.filter((p) => p.status === 'sent' || p.status === 'partially_received').length
  const suppliedCount = biz.products.filter((p) => !!p.supplierId).length

  const selectedSupplier = useMemo(
    () => (selectedSupplierId ? biz.suppliers.find((s) => s.id === selectedSupplierId) ?? null : null),
    [biz.suppliers, selectedSupplierId],
  )

  const columns: Column<Supplier>[] = [
    {
      key: 'name',
      header: 'Supplier',
      sortBy: (s) => s.name,
      render: (s) => (
        <div className="min-w-[190px]">
          <div className="font-medium text-ink-900">{s.name}</div>
          <p className="truncate max-w-[260px] text-xs text-ink-500">{s.address}</p>
        </div>
      ),
    },
    {
      key: 'contact',
      header: 'Contact',
      sortBy: (s) => s.contactName,
      render: (s) => (
        <div className="text-xs">
          <div className="font-medium text-ink-800">{s.contactName}</div>
          <div className="text-ink-500">{s.phone}</div>
          <div className="text-ink-400">{s.email}</div>
        </div>
      ),
    },
    {
      key: 'terms',
      header: 'Payment terms',
      sortBy: (s) => s.paymentTerms,
      render: (s) => <Badge tone="neutral">{s.paymentTerms}</Badge>,
    },
    {
      key: 'categories',
      header: 'Categories',
      render: (s) => (
        <div className="flex flex-wrap gap-1 max-w-[200px]">
          {s.categories.map((c) => (
            <Badge key={c} tone="brand">
              {c}
            </Badge>
          ))}
        </div>
      ),
    },
    {
      key: 'balance',
      header: 'Balance owed',
      align: 'right',
      sortBy: (s) => s.balanceOwed,
      render: (s) => (
        <span className={cn('font-semibold tabular', s.balanceOwed > 0 ? 'text-warning-700' : 'text-ink-500')}>
          {money(s.balanceOwed)}
        </span>
      ),
    },
    {
      key: 'pos',
      header: 'POs & Items',
      align: 'right',
      sortBy: (s) => poCountBySup.get(s.id)?.total ?? 0,
      render: (s) => {
        const counts = poCountBySup.get(s.id) ?? { total: 0, open: 0 }
        const prods = prodCountBySup.get(s.id) ?? 0
        return (
          <div className="text-right text-xs tabular">
            <div className="font-medium text-ink-900">
              {counts.total} PO{counts.total === 1 ? '' : 's'}
              {counts.open > 0 && <span className="ml-1 text-brand-700">({counts.open} open)</span>}
            </div>
            <div className="text-ink-400">{prods} products</div>
          </div>
        )
      },
    },
    {
      key: 'edit',
      header: '',
      align: 'right',
      render: (s) => (
        <Button
          variant="ghost"
          size="xs"
          aria-label={`Edit ${s.name}`}
          onClick={(e) => {
            e.stopPropagation()
            setEditingSupplier(s)
          }}
        >
          <Pencil className="h-3.5 w-3.5" />
          Edit
        </Button>
      ),
    },
  ]

  return (
    <div className="space-y-5">
      <PageHeader
        breadcrumbs={[{ label: 'Perus Cloud', href: '/cloud' }, { label: 'Suppliers' }]}
        title="Suppliers"
        description="Manage wholesale vendors, payment terms, balances owed and linked purchase orders."
        actions={
          <Button variant="primary" size="sm" onClick={() => setCreating(true)}>
            <Plus className="h-3.5 w-3.5" />
            Add supplier
          </Button>
        }
      />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Active suppliers" value={String(biz.suppliers.length)} sublabel="Across all categories" icon={<Truck className="h-4 w-4" />} />
        <StatCard label="Total balance owed" value={money(totalOwed)} sublabel={`${biz.suppliers.filter((s) => s.balanceOwed > 0).length} accounts with balance`} icon={<Wallet className="h-4 w-4" />} />
        <StatCard label="Open POs" value={String(openPos)} sublabel="Awaiting delivery" icon={<ClipboardList className="h-4 w-4" />} />
        <StatCard label="Supplied SKUs" value={String(suppliedCount)} sublabel="Catalogue items mapped" icon={<Package className="h-4 w-4" />} />
      </div>

      <div className="flex flex-wrap items-center gap-2.5">
        <SearchInput value={search} onChange={setSearch} placeholder="Search supplier, contact, email or category…" className="min-w-[240px] max-w-sm" />
        <Select aria-label="Filter by balance" value={balanceFilter} onChange={(e) => setBalanceFilter(e.target.value as typeof balanceFilter)} className="w-auto min-w-[165px]">
          <option value="all">All balances</option>
          <option value="owed">Balance owed (&gt; $0)</option>
          <option value="clear">Settled ($0)</option>
        </Select>
      </div>

      <DataTable
        rows={filtered}
        columns={columns}
        rowKey={(s) => s.id}
        onRowClick={(s) => setSelectedSupplierId(s.id)}
        caption="Suppliers directory"
        empty={
          <EmptyState
            icon={<Truck className="h-5 w-5" />}
            title="No suppliers match your search"
            description="Add a supplier to link products and issue purchase orders."
            action={
              <Button variant="primary" size="sm" onClick={() => setCreating(true)}>
                <Plus className="h-3.5 w-3.5" />
                Add supplier
              </Button>
            }
          />
        }
      />

      {/* Detail Drawer */}
      {selectedSupplier && (
        <SupplierDetailDrawer
          supplier={selectedSupplier}
          onClose={() => setSelectedSupplierId(null)}
          onEdit={() => {
            setEditingSupplier(selectedSupplier)
            setSelectedSupplierId(null)
          }}
        />
      )}

      {/* Add / Edit Drawer */}
      {(creating || editingSupplier) && (
        <SupplierFormDrawer
          supplier={editingSupplier}
          onClose={() => { setCreating(false); setEditingSupplier(null) }}
        />
      )}
    </div>
  )
}

/* ================================================================== */
/* Supplier Detail Drawer                                              */
/* ================================================================== */

function SupplierDetailDrawer({
  supplier,
  onClose,
  onEdit,
}: {
  supplier: Supplier
  onClose: () => void
  onEdit: () => void
}) {
  const biz = useBiz()
  const shopId = useApp((s) => s.cloud.shopId)

  const linkedPos = useMemo(
    () => biz.purchaseOrders.filter((po) => po.supplierId === supplier.id),
    [biz.purchaseOrders, supplier.id],
  )
  const suppliedProducts = useMemo(
    () => biz.products.filter((p) => p.supplierId === supplier.id),
    [biz.products, supplier.id],
  )

  return (
    <Drawer
      open
      onClose={onClose}
      title={supplier.name}
      description={`${supplier.paymentTerms} · ${supplier.categories.join(', ')}`}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
          <Button variant="primary" onClick={onEdit}>
            <Pencil className="h-3.5 w-3.5" />
            Edit supplier
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        {/* Contact & Account Card */}
        <div className="space-y-2.5 rounded-lg border border-line bg-ink-50/40 p-3.5 text-xs">
          <div className="flex items-center justify-between border-b border-line pb-2.5">
            <span className="text-ink-500">Account balance owed</span>
            <span className={cn('text-base font-semibold tabular', supplier.balanceOwed > 0 ? 'text-warning-700' : 'text-success-700')}>
              {money(supplier.balanceOwed)}
            </span>
          </div>
          <div className="grid gap-2 pt-0.5 text-ink-700">
            <div className="flex items-center gap-2">
              <User className="h-3.5 w-3.5 text-ink-400" />
              <span>{supplier.contactName}</span>
            </div>
            <div className="flex items-center gap-2">
              <Phone className="h-3.5 w-3.5 text-ink-400" />
              <span>{supplier.phone}</span>
            </div>
            <div className="flex items-center gap-2">
              <Mail className="h-3.5 w-3.5 text-ink-400" />
              <span>{supplier.email}</span>
            </div>
            <div className="flex items-center gap-2">
              <MapPin className="h-3.5 w-3.5 text-ink-400" />
              <span>{supplier.address}</span>
            </div>
          </div>
        </div>

        {/* Linked Purchase Orders */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-ink-800">Purchase orders ({linkedPos.length})</h3>
            <Link href="/cloud/purchases" className="inline-flex items-center gap-1 text-xs font-medium text-brand-700 hover:underline">
              Open Purchases
              <ArrowRight className="h-3 w-3" />
            </Link>
          </div>
          {linkedPos.length === 0 ? (
            <p className="rounded-lg border border-line px-3 py-4 text-center text-xs text-ink-400">No purchase orders recorded for this supplier.</p>
          ) : (
            <div className="divide-y divide-line rounded-lg border border-line bg-surface">
              {linkedPos.map((po) => {
                const total = round2(sum(po.lines, (l) => l.qtyOrdered * l.unitCost))
                return (
                  <div key={po.id} className="flex items-center justify-between gap-2 px-3 py-2.5 text-xs">
                    <div>
                      <span className="font-mono font-semibold text-ink-900">{po.number}</span>
                      <p className="text-[11px] text-ink-500">
                        {date(po.createdAt)} · {po.lines.length} lines
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-ink-900 tabular">{money(total)}</span>
                      <Badge tone={PO_TONE[po.status]}>{po.status.replace('_', ' ')}</Badge>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        {/* Supplied Products */}
        <div className="space-y-2">
          <h3 className="text-xs font-semibold text-ink-800">Supplied products ({suppliedProducts.length})</h3>
          {suppliedProducts.length === 0 ? (
            <p className="rounded-lg border border-line px-3 py-4 text-center text-xs text-ink-400">No products currently linked to this supplier.</p>
          ) : (
            <div className="max-h-64 divide-y divide-line overflow-y-auto rounded-lg border border-line bg-surface scrollbar-thin">
              {suppliedProducts.map((p) => (
                <div key={p.id} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                  <div className="min-w-0">
                    <div className="truncate font-medium text-ink-900">{p.name}</div>
                    <div className="font-mono text-[11px] text-ink-400">{p.sku}</div>
                  </div>
                  <div className="shrink-0 text-right tabular">
                    <div className="font-medium text-ink-900">Cost {money(p.cost)}</div>
                    <div className="text-[11px] text-ink-500">Stock: {stockOf(p, shopId)}</div>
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
/* Supplier Add / Edit Drawer                                          */
/* ================================================================== */

function SupplierFormDrawer({ supplier, onClose }: { supplier: Supplier | null; onClose: () => void }) {
  const mutate = useApp((s) => s.mutate)
  const isEdit = !!supplier

  const [name, setName] = useState(supplier?.name ?? '')
  const [contactName, setContactName] = useState(supplier?.contactName ?? '')
  const [phone, setPhone] = useState(supplier?.phone ?? '')
  const [email, setEmail] = useState(supplier?.email ?? '')
  const [address, setAddress] = useState(supplier?.address ?? '')
  const [paymentTerms, setPaymentTerms] = useState(supplier?.paymentTerms ?? '30 days')
  const [categoriesText, setCategoriesText] = useState(supplier?.categories.join(', ') ?? '')
  const [balanceOwed, setBalanceOwed] = useState(String(supplier?.balanceOwed ?? 0))

  const handleSave = () => {
    if (!name.trim()) {
      toast('Supplier name is required', undefined, 'error')
      return
    }
    const cats = categoriesText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    const bal = round2(Math.max(0, parseFloat(balanceOwed) || 0))

    mutate((draft) => {
      if (isEdit && supplier) {
        const t = draft.suppliers.find((x) => x.id === supplier.id)
        if (!t) return
        t.name = name.trim()
        t.contactName = contactName.trim()
        t.phone = phone.trim()
        t.email = email.trim()
        t.address = address.trim()
        t.paymentTerms = paymentTerms.trim() || '30 days'
        t.categories = cats.length ? cats : ['General']
        t.balanceOwed = bal
      } else {
        draft.suppliers.unshift({
          id: uid('sup'),
          name: name.trim(),
          contactName: contactName.trim() || 'Accounts',
          phone: phone.trim(),
          email: email.trim(),
          address: address.trim(),
          paymentTerms: paymentTerms.trim() || '30 days',
          categories: cats.length ? cats : ['General'],
          balanceOwed: bal,
        })
      }
    })
    toast(isEdit ? 'Supplier updated' : 'Supplier added', name.trim())
    onClose()
  }

  return (
    <Drawer
      open
      onClose={onClose}
      title={isEdit ? `Edit ${supplier.name}` : 'Add supplier'}
      description="Maintain vendor contact details, terms and payable balance."
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={handleSave}>
            {isEdit ? 'Save changes' : 'Create supplier'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Company name" htmlFor="sup-name" required>
          <Input id="sup-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. National Foods" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Contact person" htmlFor="sup-contact">
            <Input id="sup-contact" value={contactName} onChange={(e) => setContactName(e.target.value)} placeholder="Full name" />
          </Field>
          <Field label="Phone" htmlFor="sup-phone">
            <Input id="sup-phone" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+263 242 ..." />
          </Field>
        </div>
        <Field label="Email" htmlFor="sup-email">
          <Input id="sup-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="orders@supplier.co.zw" />
        </Field>
        <Field label="Physical address" htmlFor="sup-addr">
          <Input id="sup-addr" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Street, industrial area, city" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Payment terms" htmlFor="sup-terms">
            <Select id="sup-terms" value={paymentTerms} onChange={(e) => setPaymentTerms(e.target.value)}>
              <option value="Cash on delivery">Cash on delivery</option>
              <option value="Prepaid">Prepaid</option>
              <option value="7 days">7 days</option>
              <option value="14 days">14 days</option>
              <option value="30 days">30 days</option>
              <option value="60 days">60 days</option>
              <option value="Internal">Internal</option>
            </Select>
          </Field>
          <Field label="Balance owed (USD)" htmlFor="sup-bal">
            <Input id="sup-bal" type="number" step="0.01" min="0" value={balanceOwed} onChange={(e) => setBalanceOwed(e.target.value)} className="tabular" />
          </Field>
        </div>
        <Field label="Supplied categories" htmlFor="sup-cats" hint="Comma-separated category tags.">
          <Input id="sup-cats" value={categoriesText} onChange={(e) => setCategoriesText(e.target.value)} placeholder="Dairy & Eggs, Pantry" />
        </Field>
      </div>
    </Drawer>
  )
}
