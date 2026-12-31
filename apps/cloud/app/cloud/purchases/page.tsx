'use client'

import { useState } from 'react'
import { api, changed, useData } from '@/lib/api'
import type { Paged, Row } from '@/lib/api'
import { useCan } from '@/lib/session'
import { Button } from '@/components/ui/button'
import { Drawer } from '@/components/ui/dialog'
import { toast } from '@/components/ui/feedback'
import { Action, FormDrawer, useNames } from '@/components/kit/form'
import type { FieldDef } from '@/components/kit/form'
import { Day, Facts, List, Loaded, Money, Qty, Records, Status, When } from '@/components/kit/list'
import { filled, Mini, Page, Part, stockPlace, supplierField, variantField } from '@/components/kit/page'

export default function Purchases() {
  return (
    <Page
      title="Purchases"
      description="Order, receive and return. Receiving adds to the stock and to what you owe the supplier."
      tabs={[
        { key: 'orders', label: 'Orders', body: () => <Orders /> },
        { key: 'receipts', label: 'Deliveries', body: () => <Deliveries /> },
        { key: 'returns', label: 'Returns', body: () => <Returns /> },
      ]}
    />
  )
}

const received: FieldDef[] = [
  { name: 'qty', label: 'Quantity', type: 'number', required: true, half: true },
  { name: 'unit_cost', label: 'Cost each', type: 'number', half: true },
  { name: 'batch_number', label: 'Batch', half: true },
  { name: 'expires_on', label: 'Expires', type: 'date', half: true },
  { name: 'serials', label: 'Serial numbers', type: 'words' },
]
const receive = async (body: Row) => {
  await api('goods-receipts', { body: filled(body) })
  toast('The delivery is in stock')
  await changed('goods-receipts', 'purchase-orders', 'stock', 'suppliers', 'batches', 'inventory')
}

function Orders() {
  const supplier = useNames('suppliers')
  const place = useNames('stock-locations')
  const may = useCan('cloud.manage_purchasing')
  const [arrive, setArrive] = useState<Row>()
  const total = (o: Row) => o.lines.reduce((s: number, l: Row) => s + Number(l.qty_ordered) * Number(l.unit_cost), 0)
  const lines: FieldDef = { name: 'lines', label: 'Products', type: 'lines', fields: [variantField({ fill: (r) => ({ unit_cost: r.cost }) }), { name: 'qty_ordered', label: 'Quantity', type: 'number', required: true, half: true }, { name: 'unit_cost', label: 'Cost each', type: 'number', required: true, half: true }] }
  return (
    <>
      <Records
        path="purchase-orders"
        noun="order"
        manage="cloud.manage_purchasing"
        search="Number or supplier"
        filters={[{ name: 'status', label: 'State', options: [['draft', 'Draft'], ['sent', 'Sent'], ['partially_received', 'Partly received'], ['received', 'Received'], ['cancelled', 'Cancelled']] }]}
        blank={{ lines: [{}] }}
        edit={(r) => r.status === 'draft'}
        fields={[supplierField({ required: true, half: true }), stockPlace({ label: 'Deliver to', half: true }), { name: 'expected_on', label: 'Expected', type: 'date', half: true }, lines, { name: 'notes', label: 'Note', type: 'textarea' }]}
        columns={[
          { key: 'n', header: 'Number', render: (r) => <span className="font-medium">{r.number}</span> },
          { key: 's', header: 'Supplier', render: (r) => supplier(r.supplier) },
          { key: 'e', header: 'Expected', render: (r) => <Day v={r.expected_on} /> },
          { key: 't', header: 'Total', align: 'right', render: (r) => <Money v={total(r)} /> },
          { key: 'c', header: 'Made', render: (r) => <When v={r.created_at} /> },
          { key: 'x', header: 'State', render: (r) => <Status v={r.status} /> },
        ]}
        detail={(o) => (
          <>
            <Facts items={[['Supplier', supplier(o.supplier)], ['Deliver to', place(o.stock_location)], ['Expected', <Day key="e" v={o.expected_on} />], ['State', <Status key="s" v={o.status} />], ['Total', <Money key="t" v={total(o)} />], ...(o.notes ? ([['Note', o.notes]] as [string, string][]) : [])]} />
            <Part title="Products">
              <Mini head={['Product', ['Ordered'], ['Received'], ['Cost']]} rows={o.lines.map((l: Row) => [l.variant_name, <Qty key="q" v={l.qty_ordered} />, <Qty key="r" v={l.qty_received} />, <Money key="c" v={l.unit_cost} />])} />
            </Part>
            {may && (
              <div className="mt-6 flex flex-wrap gap-2 border-t border-line pt-4">
                {o.status === 'draft' && <Action variant="primary" label="Mark as sent" run={() => api(`purchase-orders/${o.id}/status`, { body: { status: 'sent' } })} done="Marked as sent" refresh={['purchase-orders']} />}
                {['sent', 'partially_received'].includes(o.status) && <Button size="sm" variant="primary" onClick={() => setArrive(o)}>Receive</Button>}
                {['draft', 'sent'].includes(o.status) && <Action label="Cancel order" text="The order stays in the list as cancelled." run={() => api(`purchase-orders/${o.id}/status`, { body: { status: 'cancelled' } })} done="Cancelled" refresh={['purchase-orders']} />}
              </div>
            )}
          </>
        )}
      />
      {arrive && (
        <FormDrawer
          title={`Receive ${arrive.number}`}
          description="Remove what did not arrive, or lower the quantity. The rest stays on order."
          submitLabel="Add to stock"
          fields={[{ name: 'supplier_reference', label: 'Their delivery note', half: true }, { name: 'lines', label: 'Products', type: 'lines', fields: [{ name: 'order_line', label: 'Product', type: 'select', required: true, options: arrive.lines.map((l: Row) => [l.id, l.variant_name]) }, ...received] }]}
          initial={{ lines: arrive.lines.filter((l: Row) => Number(l.qty_ordered) > Number(l.qty_received)).map((l: Row) => ({ order_line: l.id, qty: String(Math.round((Number(l.qty_ordered) - Number(l.qty_received)) * 1000) / 1000), unit_cost: l.unit_cost })) }}
          onClose={() => setArrive(undefined)}
          onSubmit={(b) => receive({ ...b, order: arrive.id })}
        />
      )}
    </>
  )
}

function Moves({ id }: { id: string }) {
  const moves = useData<Paged>(`stock-movements?source_id=${id}&page_size=200`)
  return <Loaded from={moves}>{(d) => <Mini head={['Product', ['Quantity'], ['Cost']]} rows={d.results.map((m) => [m.variant_name, <Qty key="q" v={m.qty} />, <Money key="c" v={m.unit_cost} />])} />}</Loaded>
}

function Deliveries() {
  const supplier = useNames('suppliers')
  const place = useNames('stock-locations')
  const may = useCan('cloud.manage_inventory')
  const [open, setOpen] = useState<Row>()
  const [add, setAdd] = useState(false)
  return (
    <>
      <List
        path="goods-receipts"
        search="Number or reference"
        actions={may && <Button size="sm" variant="primary" onClick={() => setAdd(true)}>Receive without an order</Button>}
        empty={{ title: 'No deliveries yet', description: 'Open an order and choose Receive when it arrives.' }}
        onOpen={setOpen}
        columns={[
          { key: 'n', header: 'Number', render: (r) => <span className="font-medium">{r.number}</span> },
          { key: 's', header: 'Supplier', render: (r) => supplier(r.supplier) },
          { key: 'p', header: 'Received at', render: (r) => place(r.stock_location) },
          { key: 'r', header: 'Their note', render: (r) => r.supplier_reference || '—' },
          { key: 't', header: 'Total', align: 'right', render: (r) => <Money v={r.total} /> },
          { key: 'd', header: 'When', render: (r) => <When v={r.created_at} /> },
        ]}
      />
      {open && (
        <Drawer open onClose={() => setOpen(undefined)} title={open.number}>
          <Facts items={[['Supplier', supplier(open.supplier)], ['Received at', place(open.stock_location)], ['Their note', open.supplier_reference], ['Total', <Money key="t" v={open.total} />]]} />
          <Part title="Products"><Moves id={open.id} /></Part>
        </Drawer>
      )}
      {add && (
        <FormDrawer
          title="Receive without an order"
          submitLabel="Add to stock"
          initial={{ lines: [{}] }}
          fields={[supplierField({ required: true, half: true }), stockPlace({ half: true }), { name: 'supplier_reference', label: 'Their delivery note', half: true }, { name: 'lines', label: 'Products', type: 'lines', fields: [variantField({ fill: (r) => ({ unit_cost: r.cost }) }), ...received] }]}
          onClose={() => setAdd(false)}
          onSubmit={receive}
        />
      )}
    </>
  )
}

function Returns() {
  const supplier = useNames('suppliers')
  const place = useNames('stock-locations')
  return (
    <Records
      path="supplier-returns"
      noun="return"
      manage="cloud.manage_purchasing"
      edit={false}
      empty="Send goods back to a supplier. It lowers the stock and what you owe."
      blank={{ lines: [{}] }}
      prepare={filled}
      refresh={['stock', 'suppliers']}
      fields={[supplierField({ required: true, half: true }), stockPlace({ half: true }), { name: 'reason', label: 'Reason', required: true }, { name: 'lines', label: 'Products', type: 'lines', fields: [variantField(), { name: 'qty', label: 'Quantity', type: 'number', required: true, half: true }, { name: 'batch_number', label: 'Batch', half: true }, { name: 'serials', label: 'Serial numbers', type: 'words' }] }]}
      columns={[
        { key: 'n', header: 'Number', render: (r) => <span className="font-medium">{r.number}</span> },
        { key: 's', header: 'Supplier', render: (r) => supplier(r.supplier) },
        { key: 'p', header: 'From', render: (r) => place(r.stock_location) },
        { key: 'r', header: 'Reason', render: (r) => r.reason },
        { key: 't', header: 'Total', align: 'right', render: (r) => <Money v={r.total} /> },
        { key: 'd', header: 'When', render: (r) => <When v={r.created_at} /> },
      ]}
      detail={(r) => <Part title="Products"><Moves id={r.id} /></Part>}
    />
  )
}
