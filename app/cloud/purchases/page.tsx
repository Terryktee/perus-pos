'use client'

import { useEffect, useMemo, useState } from 'react'
import {
  CheckCircle2,
  ClipboardList,
  Clock,
  FileEdit,
  PackageCheck,
  Plus,
  Send,
  Trash2,
  Wallet,
} from 'lucide-react'
import { useApp, useBiz } from '@/lib/store'
import { getShopLocation, resolveScopeShopIds } from '@/lib/hierarchy'
import { date, dateTime, money, ymd } from '@/lib/format'
import { cn, round2, sum, uid } from '@/lib/utils'
import type { PurchaseOrder, PurchaseOrderLine } from '@/lib/types'
import { EmptyState, PageHeader, toast } from '@/components/ui/feedback'
import { StatCard } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge, type Tone } from '@/components/ui/badge'
import { DataTable, type Column } from '@/components/ui/table'
import { ConfirmDialog, Drawer } from '@/components/ui/dialog'
import { Field, Input, SearchInput, Select, Textarea } from '@/components/ui/input'

const PO_STATUS_META: Record<PurchaseOrder['status'], { label: string; tone: Tone }> = {
  draft: { label: 'Draft', tone: 'neutral' },
  sent: { label: 'Sent', tone: 'info' },
  partially_received: { label: 'Partially received', tone: 'warning' },
  received: { label: 'Received', tone: 'success' },
  cancelled: { label: 'Cancelled', tone: 'danger' },
}

function poTotal(po: PurchaseOrder) {
  return round2(sum(po.lines, (l) => l.qtyOrdered * l.unitCost))
}

export default function CloudPurchasesPage() {
  const biz = useBiz()
  const locationId = useApp((s) => s.cloud.locationId)
  const shopId = useApp((s) => s.cloud.shopId)

  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<'all' | PurchaseOrder['status']>('all')
  const [supplierFilter, setSupplierFilter] = useState('all')
  const [newPoOpen, setNewPoOpen] = useState(false)
  const [selectedPoId, setSelectedPoId] = useState<string | null>(null)

  useEffect(() => {
    setSearch('')
    setStatusFilter('all')
    setSupplierFilter('all')
    setNewPoOpen(false)
    setSelectedPoId(null)
  }, [biz.business.id])

  const supMap = useMemo(() => new Map(biz.suppliers.map((s) => [s.id, s])), [biz.suppliers])
  const shopMap = useMemo(() => new Map(biz.shops.map((b) => [b.id, b])), [biz.shops])
  const scopeShopIds = useMemo(() => resolveScopeShopIds(biz, locationId, shopId), [biz, locationId, shopId])

  const shopScoped = useMemo(
    () => (locationId === 'all' && shopId === 'all' ? biz.purchaseOrders : biz.purchaseOrders.filter((po) => scopeShopIds.has(po.shopId))),
    [biz.purchaseOrders, locationId, shopId, scopeShopIds],
  )

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return shopScoped.filter((po) => {
      if (statusFilter !== 'all' && po.status !== statusFilter) return false
      if (supplierFilter !== 'all' && po.supplierId !== supplierFilter) return false
      if (!q) return true
      const supName = supMap.get(po.supplierId)?.name.toLowerCase() ?? ''
      return po.number.toLowerCase().includes(q) || supName.includes(q)
    })
  }, [shopScoped, statusFilter, supplierFilter, search, supMap])

  const openCount = shopScoped.filter((p) => p.status === 'sent' || p.status === 'partially_received').length
  const draftCount = shopScoped.filter((p) => p.status === 'draft').length
  const partialCount = shopScoped.filter((p) => p.status === 'partially_received').length
  const totalValue = round2(sum(shopScoped.filter((p) => p.status !== 'cancelled'), poTotal))

  const selectedPo = useMemo(
    () => (selectedPoId ? biz.purchaseOrders.find((p) => p.id === selectedPoId) ?? null : null),
    [biz.purchaseOrders, selectedPoId],
  )

  const columns: Column<PurchaseOrder>[] = [
    {
      key: 'number',
      header: 'PO #',
      sortBy: (po) => po.number,
      render: (po) => (
        <div>
          <span className="font-mono text-xs font-semibold text-ink-900">{po.number}</span>
          <p className="text-[11px] text-ink-400 tabular">{date(po.createdAt)}</p>
        </div>
      ),
    },
    {
      key: 'supplier',
      header: 'Supplier',
      sortBy: (po) => supMap.get(po.supplierId)?.name ?? '',
      render: (po) => {
        const sup = supMap.get(po.supplierId)
        return (
          <div>
            <div className="font-medium text-ink-900">{sup?.name ?? po.supplierId}</div>
            {sup?.paymentTerms && <p className="text-xs text-ink-500">{sup.paymentTerms}</p>}
          </div>
        )
      },
    },
    {
      key: 'shop',
      header: 'Destination',
      sortBy: (po) => shopMap.get(po.shopId)?.name ?? '',
      render: (po) => {
        const sh = shopMap.get(po.shopId)
        const loc = getShopLocation(biz, po.shopId)
        return (
          <div className="text-xs">
            <p className="font-medium text-ink-800">{sh?.name ?? po.shopId}</p>
            {loc && <p className="text-[11px] text-ink-400">{loc.name}</p>}
          </div>
        )
      },
    },
    {
      key: 'lines',
      header: 'Items & receipt progress',
      sortBy: (po) => po.lines.length,
      render: (po) => {
        const ordered = sum(po.lines, (l) => l.qtyOrdered)
        const received = sum(po.lines, (l) => l.qtyReceived)
        return (
          <div className="text-xs tabular">
            <span className="font-medium text-ink-900">
              {po.lines.length} {po.lines.length === 1 ? 'line' : 'lines'}
            </span>
            <p className="text-ink-500">
              {received} / {ordered} units received
            </p>
          </div>
        )
      },
    },
    {
      key: 'total',
      header: 'Ordered total',
      align: 'right',
      sortBy: (po) => poTotal(po),
      render: (po) => <span className="font-semibold tabular text-ink-900">{money(poTotal(po))}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      sortBy: (po) => po.status,
      render: (po) => {
        const meta = PO_STATUS_META[po.status]
        return (
          <Badge tone={meta.tone} dot>
            {meta.label}
          </Badge>
        )
      },
    },
    {
      key: 'expected',
      header: 'Expected date',
      align: 'right',
      sortBy: (po) => po.expectedAt ?? '',
      render: (po) => (
        <span className="whitespace-nowrap text-xs text-ink-600 tabular">
          {po.receivedAt ? `Rec. ${date(po.receivedAt)}` : po.expectedAt ? date(po.expectedAt) : '—'}
        </span>
      ),
    },
  ]

  return (
    <div className="space-y-5">
      <PageHeader
        breadcrumbs={[{ label: 'Perus Cloud', href: '/cloud' }, { label: 'Purchases' }]}
        title="Purchase Orders"
        description="Create supplier orders, track deliveries and receive stock directly into shop inventory."
        actions={
          <Button variant="primary" size="sm" onClick={() => setNewPoOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            New purchase order
          </Button>
        }
      />

      {/* Summary Stats */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Open POs" value={String(openCount)} sublabel="Sent or awaiting balance" icon={<ClipboardList className="h-4 w-4" />} />
        <StatCard label="Draft POs" value={String(draftCount)} sublabel="Not yet dispatched" icon={<FileEdit className="h-4 w-4" />} />
        <StatCard label="Partially received" value={String(partialCount)} sublabel="Remaining units pending" icon={<Clock className="h-4 w-4 text-warning-500" />} />
        <StatCard label="Total PO value" value={money(totalValue)} sublabel={`${shopScoped.length} purchase orders`} icon={<Wallet className="h-4 w-4" />} />
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2.5">
        <SearchInput value={search} onChange={setSearch} placeholder="Search PO # or supplier…" className="min-w-[220px] max-w-sm" />
        <Select aria-label="Filter by status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)} className="w-auto min-w-[160px]">
          <option value="all">All statuses</option>
          {(Object.keys(PO_STATUS_META) as PurchaseOrder['status'][]).map((s) => (
            <option key={s} value={s}>
              {PO_STATUS_META[s].label}
            </option>
          ))}
        </Select>
        <Select aria-label="Filter by supplier" value={supplierFilter} onChange={(e) => setSupplierFilter(e.target.value)} className="w-auto min-w-[180px]">
          <option value="all">All suppliers</option>
          {biz.suppliers.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
      </div>

      <DataTable
        rows={filtered}
        columns={columns}
        rowKey={(po) => po.id}
        onRowClick={(po) => setSelectedPoId(po.id)}
        caption="Purchase orders"
        empty={
          <EmptyState
            icon={<ClipboardList className="h-5 w-5" />}
            title="No purchase orders found"
            description="Create a purchase order to replenish stock from your suppliers."
            action={
              <Button variant="primary" size="sm" onClick={() => setNewPoOpen(true)}>
                <Plus className="h-3.5 w-3.5" />
                New purchase order
              </Button>
            }
          />
        }
      />

      {newPoOpen && <NewPurchaseOrderDrawer onClose={() => setNewPoOpen(false)} />}
      {selectedPo && <PurchaseOrderDetailDrawer po={selectedPo} onClose={() => setSelectedPoId(null)} />}
    </div>
  )
}

/* ================================================================== */
/* New Purchase Order Drawer                                           */
/* ================================================================== */

function NewPurchaseOrderDrawer({ onClose }: { onClose: () => void }) {
  const biz = useBiz()
  const cloudShop = useApp((s) => s.cloud.shopId)
  const mutate = useApp((s) => s.mutate)
  const tracked = useMemo(() => biz.products.filter((p) => p.trackStock), [biz.products])

  const [supplierId, setSupplierId] = useState(biz.suppliers[0]?.id ?? '')
  const [shopId, setShopId] = useState(cloudShop === 'all' ? biz.shops[0]?.id ?? '' : cloudShop)
  const [expectedDate, setExpectedDate] = useState(ymd(new Date(Date.now() + 3 * 86400000)))
  const [notes, setNotes] = useState('')
  const [lines, setLines] = useState<({ key: string } & PurchaseOrderLine)[]>(() => {
    const first = tracked[0]
    return first
      ? [{ key: uid('pol'), productId: first.id, variantId: first.variants?.[0]?.id, qtyOrdered: first.reorderQty || 12, qtyReceived: 0, unitCost: first.cost }]
      : []
  })

  const addLine = () => {
    const next = tracked.find((p) => p.supplierId === supplierId && !lines.some((l) => l.productId === p.id)) ?? tracked[0]
    if (!next) return
    setLines((cur) => [
      ...cur,
      { key: uid('pol'), productId: next.id, variantId: next.variants?.[0]?.id, qtyOrdered: next.reorderQty || 10, qtyReceived: 0, unitCost: next.cost },
    ])
  }

  const grandTotal = round2(sum(lines, (l) => l.qtyOrdered * l.unitCost))

  const handleCreate = (status: 'draft' | 'sent') => {
    if (!supplierId || !shopId) {
      toast('Select a supplier and destination shop', undefined, 'error')
      return
    }
    const cleanLines = lines.filter((l) => l.productId && l.qtyOrdered > 0)
    if (!cleanLines.length) {
      toast('Add at least one order line', undefined, 'error')
      return
    }
    let poNum = ''
    mutate((draft) => {
      draft.counters.po += 1
      poNum = `PO-${draft.business.code}-${String(draft.counters.po).padStart(4, '0')}`
      draft.purchaseOrders.unshift({
        id: uid('po'),
        number: poNum,
        supplierId,
        shopId,
        status,
        lines: cleanLines.map(({ productId, variantId, qtyOrdered, unitCost }) => ({
          productId,
          variantId,
          qtyOrdered: round2(qtyOrdered),
          qtyReceived: 0,
          unitCost: round2(unitCost),
        })),
        createdAt: new Date().toISOString(),
        expectedAt: expectedDate ? new Date(expectedDate + 'T10:00:00').toISOString() : undefined,
        createdBy: draft.employees[0]?.id ?? 'unknown',
        notes: notes.trim() || undefined,
      })
    })
    toast(status === 'sent' ? 'Purchase order sent' : 'Draft PO saved', `${poNum} · ${money(grandTotal)}`)
    onClose()
  }

  return (
    <Drawer
      open
      onClose={onClose}
      title="New purchase order"
      description="Order stock from a supplier. Unit costs auto-fill from the product catalogue."
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <div className="text-xs text-ink-500">
            Total: <strong className="text-sm text-ink-900 tabular">{money(grandTotal)}</strong>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={() => handleCreate('draft')}>
              Save as draft
            </Button>
            <Button variant="primary" onClick={() => handleCreate('sent')}>
              <Send className="h-3.5 w-3.5" />
              Save &amp; mark sent
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        <Field label="Supplier" htmlFor="po-sup" required>
          <Select id="po-sup" value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
            {biz.suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.paymentTerms})
              </option>
            ))}
          </Select>
        </Field>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Deliver to shop" htmlFor="po-shop" required>
            <Select id="po-shop" value={shopId} onChange={(e) => setShopId(e.target.value)}>
              {biz.shops.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Expected delivery" htmlFor="po-date">
            <Input id="po-date" type="date" value={expectedDate} onChange={(e) => setExpectedDate(e.target.value)} />
          </Field>
        </div>

        <div className="space-y-2.5 rounded-lg border border-line p-3">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-ink-800">Order lines ({lines.length})</p>
            <Button variant="outline" size="xs" onClick={addLine}>
              <Plus className="h-3 w-3" />
              Add product
            </Button>
          </div>
          <div className="space-y-2.5">
            {lines.map((line) => {
              const prod = tracked.find((p) => p.id === line.productId)
              return (
                <div key={line.key} className="space-y-2 rounded-md border border-line bg-ink-50/40 p-2.5">
                  <div className="flex items-center gap-2">
                    <Select
                      aria-label="Product"
                      value={line.productId}
                      onChange={(e) => {
                        const p = tracked.find((x) => x.id === e.target.value)
                        setLines((cur) =>
                          cur.map((l) =>
                            l.key === line.key
                              ? { ...l, productId: e.target.value, variantId: p?.variants?.[0]?.id, unitCost: p?.cost ?? l.unitCost }
                              : l,
                          ),
                        )
                      }}
                      className="flex-1"
                    >
                      {tracked.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </Select>
                    <button
                      type="button"
                      aria-label="Remove order line"
                      disabled={lines.length <= 1}
                      onClick={() => setLines((cur) => cur.filter((l) => l.key !== line.key))}
                      className="rounded p-1.5 text-ink-400 hover:bg-danger-50 hover:text-danger-600 disabled:opacity-30"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {prod?.variants?.length ? (
                    <Select
                      aria-label="Variant"
                      value={line.variantId ?? ''}
                      onChange={(e) =>
                        setLines((cur) => cur.map((l) => (l.key === line.key ? { ...l, variantId: e.target.value } : l)))
                      }
                      className="h-8 text-xs"
                    >
                      {prod.variants.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.size} · {v.color} ({v.sku})
                        </option>
                      ))}
                    </Select>
                  ) : null}

                  <div className="grid grid-cols-3 gap-2">
                    <Field label="Qty" htmlFor={`pol-q-${line.key}`}>
                      <Input
                        id={`pol-q-${line.key}`}
                        type="number"
                        min="1"
                        value={line.qtyOrdered}
                        onChange={(e) =>
                          setLines((cur) =>
                            cur.map((l) => (l.key === line.key ? { ...l, qtyOrdered: Math.max(0, parseFloat(e.target.value) || 0) } : l)),
                          )
                        }
                        className="h-8 text-xs tabular"
                      />
                    </Field>
                    <Field label="Unit cost ($)" htmlFor={`pol-c-${line.key}`}>
                      <Input
                        id={`pol-c-${line.key}`}
                        type="number"
                        step="0.01"
                        min="0"
                        value={line.unitCost}
                        onChange={(e) =>
                          setLines((cur) =>
                            cur.map((l) => (l.key === line.key ? { ...l, unitCost: Math.max(0, parseFloat(e.target.value) || 0) } : l)),
                          )
                        }
                        className="h-8 text-xs tabular"
                      />
                    </Field>
                    <div className="flex flex-col justify-between">
                      <span className="text-xs font-medium text-ink-700">Subtotal</span>
                      <div className="flex h-8 items-center text-xs font-semibold text-ink-900 tabular">
                        {money(line.qtyOrdered * line.unitCost)}
                      </div>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </div>

        <Field label="Notes to supplier" htmlFor="po-notes">
          <Textarea id="po-notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Delivery dock hours, reference numbers…" />
        </Field>
      </div>
    </Drawer>
  )
}

/* ================================================================== */
/* Purchase Order Detail & Receive Goods Drawer                        */
/* ================================================================== */

function PurchaseOrderDetailDrawer({ po, onClose }: { po: PurchaseOrder; onClose: () => void }) {
  const biz = useBiz()
  const mutate = useApp((s) => s.mutate)

  const supplier = biz.suppliers.find((s) => s.id === po.supplierId)
  const shop = biz.shops.find((b) => b.id === po.shopId)
  const creator = biz.employees.find((e) => e.id === po.createdBy)
  const canReceive = po.status === 'sent' || po.status === 'partially_received'

  const [receiveQty, setReceiveQty] = useState<Record<number, string>>(() => {
    const init: Record<number, string> = {}
    po.lines.forEach((l, i) => {
      const rem = Math.max(0, l.qtyOrdered - l.qtyReceived)
      init[i] = rem > 0 ? String(rem) : '0'
    })
    return init
  })
  const [confirmCancel, setConfirmCancel] = useState(false)

  useEffect(() => {
    const next: Record<number, string> = {}
    po.lines.forEach((l, i) => {
      const rem = Math.max(0, l.qtyOrdered - l.qtyReceived)
      next[i] = rem > 0 ? String(rem) : '0'
    })
    setReceiveQty(next)
  }, [po.id, po.status, po.lines])

  const totalIncoming = useMemo(
    () => po.lines.reduce((acc, _l, i) => acc + Math.max(0, parseFloat(receiveQty[i] ?? '0') || 0), 0),
    [po.lines, receiveQty],
  )

  const markSent = () => {
    mutate((draft) => {
      const target = draft.purchaseOrders.find((p) => p.id === po.id)
      if (target && target.status === 'draft') target.status = 'sent'
    })
    toast('Purchase order sent', `${po.number} is now open for goods receiving.`)
  }

  const cancelPo = () => {
    mutate((draft) => {
      const target = draft.purchaseOrders.find((p) => p.id === po.id)
      if (target) target.status = 'cancelled'
    })
    toast('Purchase order cancelled', po.number, 'warning')
    onClose()
  }

  const receiveGoods = () => {
    if (totalIncoming <= 0) {
      toast('Enter quantities to receive', 'At least one line must have a receiving quantity above 0.', 'error')
      return
    }
    const willComplete = po.lines.every((l, idx) => {
      const inc = round2(Math.max(0, parseFloat(receiveQty[idx] ?? '0') || 0))
      return round2(l.qtyReceived + inc) >= l.qtyOrdered
    })
    mutate((draft) => {
      const target = draft.purchaseOrders.find((p) => p.id === po.id)
      if (!target) return
      const now = new Date().toISOString()
      const userId = draft.employees[0]?.id ?? 'unknown'

      target.lines.forEach((line, idx) => {
        const inc = round2(Math.max(0, parseFloat(receiveQty[idx] ?? '0') || 0))
        if (inc <= 0) return
        line.qtyReceived = round2(line.qtyReceived + inc)

        const p = draft.products.find((x) => x.id === line.productId)
        if (!p) return
        let bal = 0
        if (line.variantId && p.variants) {
          const v = p.variants.find((x) => x.id === line.variantId)
          if (v) {
            v.stock[target.shopId] = round2((v.stock[target.shopId] ?? 0) + inc)
            bal = v.stock[target.shopId]!
          }
        } else {
          p.stock[target.shopId] = round2((p.stock[target.shopId] ?? 0) + inc)
          bal = p.stock[target.shopId]!
        }
        draft.stockMovements.unshift({
          id: uid('mv'),
          productId: p.id,
          variantId: line.variantId,
          shopId: target.shopId,
          type: 'purchase_received',
          qty: inc,
          balanceAfter: bal,
          reference: target.number,
          reason: `Received from ${supplier?.name ?? 'supplier'}`,
          userId,
          createdAt: now,
        })
      })

      const allComplete = target.lines.every((l) => l.qtyReceived >= l.qtyOrdered)
      target.status = allComplete ? 'received' : 'partially_received'
      if (allComplete) target.receivedAt = now
    })

    toast(
      willComplete ? 'PO fully received' : 'Goods partially received',
      `${round2(totalIncoming)} units added to ${shop?.name ?? 'shop'} inventory.`,
    )
    if (willComplete) onClose()
  }

  const meta = PO_STATUS_META[po.status]

  return (
    <>
      <Drawer
        open
        onClose={onClose}
        title={po.number}
        description={`${supplier?.name ?? 'Supplier'} · ${shop?.name ?? 'Shop'}`}
        footer={
          <div className="flex w-full items-center justify-between gap-2">
            {po.status === 'draft' || po.status === 'sent' ? (
              <Button variant="ghost" size="sm" className="text-danger-600 hover:bg-danger-50" onClick={() => setConfirmCancel(true)}>
                Cancel PO
              </Button>
            ) : (
              <span />
            )}
            <div className="flex items-center gap-2">
              <Button variant="outline" onClick={onClose}>
                Close
              </Button>
              {po.status === 'draft' && (
                <Button variant="primary" onClick={markSent}>
                  <Send className="h-3.5 w-3.5" />
                  Mark as sent
                </Button>
              )}
              {canReceive && (
                <Button variant="primary" onClick={receiveGoods} disabled={totalIncoming <= 0}>
                  <PackageCheck className="h-3.5 w-3.5" />
                  Receive goods ({round2(totalIncoming)})
                </Button>
              )}
            </div>
          </div>
        }
      >
        <div className="space-y-4">
          {/* Metadata summary */}
          <div className="grid grid-cols-2 gap-3 rounded-lg border border-line bg-ink-50/50 p-3 text-xs">
            <div>
              <span className="text-ink-500">Status</span>
              <div className="mt-1">
                <Badge tone={meta.tone} dot>
                  {meta.label}
                </Badge>
              </div>
            </div>
            <div>
              <span className="text-ink-500">Ordered value</span>
              <div className="mt-1 text-sm font-semibold text-ink-900 tabular">{money(poTotal(po))}</div>
            </div>
            <div>
              <span className="text-ink-500">Destination shop</span>
              <div className="mt-0.5 font-medium text-ink-900">{shop?.name ?? po.shopId}</div>
            </div>
            <div>
              <span className="text-ink-500">Created by</span>
              <div className="mt-0.5 font-medium text-ink-900">
                {creator?.name ?? 'Staff'} · {date(po.createdAt)}
              </div>
            </div>
            {po.expectedAt && (
              <div>
                <span className="text-ink-500">Expected delivery</span>
                <div className="mt-0.5 font-medium text-ink-900 tabular">{date(po.expectedAt)}</div>
              </div>
            )}
            {po.receivedAt && (
              <div>
                <span className="text-ink-500">Fully received</span>
                <div className="mt-0.5 font-medium text-success-700 tabular">{dateTime(po.receivedAt)}</div>
              </div>
            )}
          </div>

          {po.notes && (
            <div className="rounded-md border border-line bg-surface px-3 py-2 text-xs text-ink-600">
              <strong className="text-ink-800">Note:</strong> {po.notes}
            </div>
          )}

          {/* Lines & Receiving inputs */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-ink-800">
                {canReceive ? 'Receive goods (partial or full)' : 'Ordered items'}
              </h3>
              {canReceive && (
                <div className="flex items-center gap-1.5">
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() => {
                      const z: Record<number, string> = {}
                      po.lines.forEach((_, i) => (z[i] = '0'))
                      setReceiveQty(z)
                    }}
                  >
                    Clear
                  </Button>
                  <Button
                    variant="outline"
                    size="xs"
                    onClick={() => {
                      const f: Record<number, string> = {}
                      po.lines.forEach((l, i) => (f[i] = String(Math.max(0, l.qtyOrdered - l.qtyReceived))))
                      setReceiveQty(f)
                    }}
                  >
                    Fill remaining
                  </Button>
                </div>
              )}
            </div>

            <div className="divide-y divide-line rounded-lg border border-line bg-surface">
              {po.lines.map((line, idx) => {
                const prod = biz.products.find((p) => p.id === line.productId)
                const variant = line.variantId ? prod?.variants?.find((v) => v.id === line.variantId) : undefined
                const remaining = Math.max(0, round2(line.qtyOrdered - line.qtyReceived))
                const done = remaining === 0

                return (
                  <div key={`${line.productId}-${line.variantId ?? idx}`} className="flex items-center justify-between gap-3 p-3 text-xs">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate font-medium text-ink-900">{prod?.name ?? line.productId}</span>
                        {done && <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-success-600" />}
                      </div>
                      {variant && (
                        <p className="text-[11px] text-ink-500">
                          {variant.size} · {variant.color} ({variant.sku})
                        </p>
                      )}
                      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-ink-500 tabular">
                        <span>Cost: {money(line.unitCost)}</span>
                        <span>Ordered: <strong className="text-ink-800">{line.qtyOrdered}</strong></span>
                        <span>Received: <strong className={cn(line.qtyReceived > 0 ? 'text-success-700' : 'text-ink-600')}>{line.qtyReceived}</strong></span>
                        {!done && <span>Remaining: <strong className="text-warning-700">{remaining}</strong></span>}
                      </div>
                    </div>

                    {canReceive && (
                      <div className="w-24 shrink-0">
                        <label htmlFor={`rec-${idx}`} className="mb-1 block text-[10px] font-medium text-ink-500 text-right">
                          Receive now
                        </label>
                        <Input
                          id={`rec-${idx}`}
                          type="number"
                          min="0"
                          step="1"
                          disabled={done}
                          value={receiveQty[idx] ?? '0'}
                          onChange={(e) => setReceiveQty((cur) => ({ ...cur, [idx]: e.target.value }))}
                          className="h-8 text-right text-xs tabular"
                        />
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      </Drawer>

      <ConfirmDialog
        open={confirmCancel}
        onClose={() => setConfirmCancel(false)}
        onConfirm={cancelPo}
        title={`Cancel ${po.number}?`}
        message="This purchase order will be marked cancelled and cannot be received into stock."
        confirmLabel="Cancel PO"
      />
    </>
  )
}
