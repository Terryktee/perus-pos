'use client'

import { useState } from 'react'
import { api, changed, url, useData } from '@/lib/api'
import type { Paged, Row } from '@/lib/api'
import { useCan } from '@/lib/session'
import { StatCard } from '@/components/ui/card'
import { Drawer } from '@/components/ui/dialog'
import { AlertBanner, EmptyState } from '@/components/ui/feedback'
import { Button } from '@/components/ui/button'
import { Input, Select } from '@/components/ui/input'
import { Action, Find, FormDrawer, InlineForm, useNames } from '@/components/kit/form'
import type { FieldDef } from '@/components/kit/form'
import { Day, Facts, List, Loaded, Money, Opened, Qty, Records, sentence, Status, When } from '@/components/kit/list'
import { filled, Mini, Page, Part, stockPlace, variantField } from '@/components/kit/page'
import { money } from '@/lib/format'

const MANAGE = 'cloud.manage_inventory'

export default function Inventory() {
  const may = useCan(MANAGE)
  return (
    <Page
      title="Inventory"
      description="Stock as the cloud knows it. Sales a till has not sent yet are shown under Synchronisation."
      tabs={[
        { key: 'levels', label: 'Stock levels', body: () => <Levels /> },
        { key: 'advice', label: 'Advice', body: () => <Advice /> },
        { key: 'transfers', label: 'Transfers', show: may, body: () => <Transfers /> },
        { key: 'counts', label: 'Stock counts', show: may, body: () => <Counts /> },
        { key: 'movements', label: 'Movements', body: () => <Movements /> },
        { key: 'batches', label: 'Batches', body: () => <Batches /> },
        { key: 'reserved', label: 'Reserved', show: may, body: () => <Reservations /> },
      ]}
    />
  )
}

/** One stock location, or all */
function usePlace() {
  const [place, setPlace] = useState('')
  const all = useData<Paged>('stock-locations?page_size=200')
  const picker = (all.data?.count ?? 0) > 1 && (
    <Select aria-label="Stock location" value={place} onChange={(e) => setPlace(e.target.value)} className="w-auto! min-w-44">
      <option value="">All stock locations</option>
      {all.data!.results.map((p) => (
        <option key={p.id} value={p.id}>
          {p.name}
        </option>
      ))}
    </Select>
  )
  return { place, picker }
}

const adjustmentFields: FieldDef[] = [
  stockPlace(),
  { name: 'type', label: 'Why', type: 'select', required: true, options: [['adjustment', 'Correction (more or less)'], ['wastage', 'Damaged or wasted'], ['expired', 'Expired'], ['opening', 'Opening stock']] },
  { name: 'reason', label: 'Reason', hint: 'Kept with the movement.', required: true, show: (v) => v.type !== 'opening' },
  {
    name: 'lines', label: 'Products', type: 'lines', blank: {}, fields: [
      variantField(),
      { name: 'qty', label: 'Quantity', type: 'number', required: true, half: true, min: -1e9, hint: 'For a correction: minus when there is less.' },
      { name: 'unit_cost', label: 'Cost each', type: 'number', half: true },
      { name: 'batch_number', label: 'Batch', half: true },
      { name: 'expires_on', label: 'Expires', type: 'date', half: true },
      { name: 'serials', label: 'Serial numbers', type: 'words' },
    ],
  },
]

function Levels() {
  const may = useCan(MANAGE)
  const { place, picker } = usePlace()
  const places = useNames('stock-locations')
  const value = useData(url('stock-levels/valuation', { stock_location: place }))
  const [open, setOpen] = useState<Row>()
  const [adjust, setAdjust] = useState(false)
  return (
    <>
      {value.data && (
        <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard label="Stock at cost" value={money(Number(value.data.total_cost))} />
          <StatCard label="Stock at selling price" value={money(Number(value.data.total_retail))} />
        </div>
      )}
      <List
        path="stock-levels"
        query={{ stock_location: place }}
        search="Product, barcode or code"
        empty={{ title: 'No stock yet', description: 'Stock appears when a delivery is received or an opening stock is entered.' }}
        actions={
          <>
            {picker}
            {may && <Button size="sm" variant="primary" onClick={() => setAdjust(true)}>Adjust stock</Button>}
          </>
        }
        onOpen={setOpen}
        columns={[
          { key: 'n', header: 'Product', render: (r) => <span><span className="block font-medium">{r.product_name}</span><span className="font-mono text-xs text-ink-500">{r.sku}</span></span> },
          { key: 'p', header: 'Where', render: (r) => places(r.stock_location) },
          { key: 'h', header: 'On hand', align: 'right', render: (r) => <Qty v={r.on_hand} /> },
          { key: 'r', header: 'Reserved', align: 'right', render: (r) => <Qty v={r.reserved} /> },
          { key: 'a', header: 'Free to sell', align: 'right', render: (r) => <Qty v={r.available} /> },
          { key: 'c', header: 'Average cost', align: 'right', render: (r) => <Money v={r.average_cost} /> },
          { key: 's', header: '', render: (r) => <Status v={Number(r.on_hand) <= 0 ? 'out' : Number(r.threshold) > 0 && Number(r.on_hand) <= Number(r.threshold) ? 'low' : 'healthy'} /> },
        ]}
      />
      {adjust && (
        <FormDrawer
          title="Adjust stock"
          description="Every change stays in the history. Nothing is overwritten."
          fields={adjustmentFields}
          initial={{ type: 'adjustment', stock_location: place, lines: [{}] }}
          submitLabel="Post"
          onClose={() => setAdjust(false)}
          onSubmit={async (b) => {
            await api('stock-adjustments', { body: filled(b) })
            await changed('stock', 'batches', 'inventory')
          }}
        />
      )}
      {open && (
        <Drawer open onClose={() => setOpen(undefined)} title={open.product_name}>
          <Opened path="stock-levels" row={open}>
            {(l) => (
              <>
                <Facts items={[['Where', places(l.stock_location)], ['On hand', <Qty key="h" v={l.on_hand} />], ['Reserved', <Qty key="r" v={l.reserved} />], ['Free to sell', <Qty key="a" v={l.available} />], ['Average cost', <Money key="c" v={l.average_cost} />], ['Changed', <When key="w" v={l.updated_at} />]]} />
                {may && (
                  <Part title="Reorder here at">
                    <InlineForm key={l.id} fields={[{ name: 'reorder_level', label: 'Quantity', type: 'number', hint: `Empty: the level of the product (${Number(l.threshold)}).` }]} initial={l} onSubmit={async (b) => { await api(`stock-levels/${l.id}`, { method: 'PATCH', body: { reorder_level: b.reorder_level ?? null } }); await changed('stock') }} />
                  </Part>
                )}
                <Part title="Latest movements">
                  <History query={{ variant: l.variant, stock_location: l.stock_location }} />
                </Part>
              </>
            )}
          </Opened>
        </Drawer>
      )}
    </>
  )
}
function History({ query }: { query: Record<string, string> }) {
  const found = useData<Paged>(url('stock-movements', { ...query, page_size: 20 }))
  return <Loaded from={found}>{(d) => <Mini head={['Time', 'What', ['Change'], ['After']]} rows={d.results.map((m) => [<When key="t" v={m.occurred_at} />, <span key="k">{sentence(m.type)}{(m.reference || m.reason) && <span className="block text-xs text-ink-500">{m.reference || m.reason}</span>}</span>, <Qty key="q" v={m.qty} />, <Qty key="b" v={m.balance_after} />])} />}</Loaded>
}

function Movements() {
  const { place, picker } = usePlace()
  const places = useNames('stock-locations')
  return (
    <List
      path="stock-movements"
      query={{ stock_location: place }}
      search="Product, code or reference"
      actions={picker}
      filters={[{ name: 'type', label: 'Type', options: ['sale', 'refund', 'purchase_received', 'supplier_return', 'adjustment', 'wastage', 'expired', 'transfer_out', 'transfer_in', 'stock_take', 'opening'].map((t) => [t, sentence(t)] as const) }]}
      empty={{ title: 'No movements yet' }}
      columns={[
        { key: 't', header: 'Time', render: (r) => <When v={r.occurred_at} /> },
        { key: 'n', header: 'Product', render: (r) => <span className="font-medium">{r.variant_name}</span> },
        { key: 'k', header: 'Type', render: (r) => sentence(r.type) },
        { key: 'p', header: 'Where', render: (r) => places(r.stock_location) },
        { key: 'q', header: 'Change', align: 'right', render: (r) => <Qty v={r.qty} /> },
        { key: 'b', header: 'After', align: 'right', render: (r) => <Qty v={r.balance_after} /> },
        { key: 'r', header: 'Reference', render: (r) => <span className="text-xs text-ink-600">{r.reference || r.reason || '—'}</span> },
      ]}
    />
  )
}

function Batches() {
  const [soon] = useState(() => new Date(Date.now() + 30 * 86400_000).toISOString().slice(0, 10))
  return (
    <List
      path="batches"
      search="Batch or product"
      filters={[{ name: 'expires_on__lte', label: 'Expiry', options: [[soon, 'Within 30 days']] }]}
      empty={{ title: 'No batches', description: 'Turn on batches on a product to follow expiry dates.' }}
      columns={[
        { key: 'n', header: 'Product', render: (r) => <span className="font-medium">{r.variant_name}</span> },
        { key: 'b', header: 'Batch', render: (r) => <span className="font-mono text-xs">{r.number}</span> },
        { key: 'e', header: 'Expires', render: (r) => <Day v={r.expires_on} /> },
        { key: 'q', header: 'Left', align: 'right', render: (r) => (typeof r.on_hand === 'object' && r.on_hand ? <Qty v={Object.values(r.on_hand).reduce((a: number, b) => a + Number(b), 0)} /> : <Qty v={r.on_hand} />) },
        { key: 's', header: '', render: (r) => r.expires_on && <Status v={r.expires_on < new Date().toISOString().slice(0, 10) ? 'expired' : r.expires_on <= soon ? 'expires_soon' : 'healthy'} tone={r.expires_on > new Date().toISOString().slice(0, 10) && r.expires_on <= soon ? 'warning' : undefined} /> },
      ]}
    />
  )
}

function Reservations() {
  const places = useNames('stock-locations')
  return (
    <Records
      path="stock-reservations"
      noun="reservation"
      manage={MANAGE}
      edit={false}
      filters={[{ name: 'status', label: 'State', options: [['active', 'Active'], ['released', 'Released'], ['fulfilled', 'Sold']], start: 'active' }]}
      empty="Hold stock for a customer. Quotations can hold stock as well."
      blank={{ minutes: '1440' }}
      fields={[stockPlace(), variantField(), { name: 'qty', label: 'Quantity', type: 'number', required: true, half: true }, { name: 'minutes', label: 'Hold for (minutes)', type: 'number', step: '1', half: true }, { name: 'note', label: 'Note' }]}
      refresh={['stock-levels']}
      columns={[
        { key: 'n', header: 'Product', render: (r) => <span className="font-medium">{r.variant_name}</span> },
        { key: 'q', header: 'Quantity', align: 'right', render: (r) => <Qty v={r.qty} /> },
        { key: 'p', header: 'Where', render: (r) => places(r.stock_location) },
        { key: 'o', header: 'Note', render: (r) => r.note || '—' },
        { key: 'e', header: 'Until', render: (r) => <When v={r.expires_at} /> },
        { key: 's', header: 'State', render: (r) => <Status v={r.status} /> },
        { key: 'x', header: '', render: (r) => r.status === 'active' && <Action size="xs" label="Release" run={() => api(`stock-reservations/${r.id}`, { method: 'DELETE' })} done="Released" refresh={['stock']} /> },
      ]}
    />
  )
}

/* ---------------- transfers ---------------- */

function Transfers() {
  const places = useNames('stock-locations')
  return (
    <Records
      path="stock-transfers"
      noun="transfer"
      manage={MANAGE}
      edit={false}
      search="Number"
      filters={[{ name: 'status', label: 'State', options: [['draft', 'Draft'], ['in_transit', 'In transit'], ['received', 'Received'], ['cancelled', 'Cancelled']] }]}
      empty="Move stock between shops and stores. It leaves one place when it is sent and arrives when it is received."
      blank={{ lines: [{}] }}
      fields={[
        stockPlace({ name: 'from_location', label: 'From', half: true }),
        stockPlace({ name: 'to_location', label: 'To', half: true }),
        { name: 'lines', label: 'Products', type: 'lines', fields: [variantField(), { name: 'qty', label: 'Quantity', type: 'number', required: true, half: true }, { name: 'serials', label: 'Serial numbers', type: 'words', half: true }] },
        { name: 'notes', label: 'Note' },
      ]}
      columns={[
        { key: 'n', header: 'Number', render: (r) => <span className="font-medium">{r.number}</span> },
        { key: 'f', header: 'From', render: (r) => places(r.from_location) },
        { key: 't', header: 'To', render: (r) => places(r.to_location) },
        { key: 'l', header: 'Products', align: 'right', render: (r) => r.lines.length },
        { key: 'd', header: 'Made', render: (r) => <When v={r.created_at} /> },
        { key: 's', header: 'State', render: (r) => <Status v={r.status} /> },
      ]}
      detail={(t) => (
        <>
          <Facts items={[['From', places(t.from_location)], ['To', places(t.to_location)], ['State', <Status key="s" v={t.status} />], ['Made', <When key="c" v={t.created_at} />], ['Sent', <When key="d" v={t.dispatched_at} />], ['Received', <When key="r" v={t.received_at} />], ...(t.notes ? ([['Note', t.notes]] as [string, string][]) : [])]} />
          <Part title="Products">
            <Mini head={['Product', ['Sent'], ['Received']]} rows={t.lines.map((l: Row) => [l.variant_name, <Qty key="q" v={l.qty} />, <Qty key="r" v={l.qty_received} />])} />
          </Part>
          <div className="mt-6 flex flex-wrap gap-2 border-t border-line pt-4">
            {t.status === 'draft' && <Action variant="primary" label="Send" text="Takes the stock out of the first place. It counts as in transit until it is received." run={() => api(`stock-transfers/${t.id}/dispatch`, { method: 'POST' })} done="On its way" refresh={['stock']} />}
            {t.status === 'in_transit' && (
              <Action
                variant="primary"
                label="Receive"
                text="Enter what arrived. A shortage is recorded with the transfer."
                fields={t.lines.map((l: Row): FieldDef => ({ name: l.id, label: l.variant_name, type: 'number', required: true }))}
                initial={Object.fromEntries(t.lines.map((l: Row) => [l.id, String(Number(l.qty))]))}
                run={(b) => api(`stock-transfers/${t.id}/receive`, { body: { lines: Object.entries(b).map(([line, qty]) => ({ line, qty })) } })}
                done="Received"
                refresh={['stock']}
              />
            )}
            {['draft', 'in_transit'].includes(t.status) && <Action label="Cancel" title="Cancel this transfer?" text={t.status === 'draft' ? 'Nothing has left yet.' : 'The stock returns to where it came from.'} run={() => api(`stock-transfers/${t.id}/cancel`, { method: 'POST' })} done="Cancelled" refresh={['stock']} />}
          </div>
        </>
      )}
    />
  )
}

/* ---------------- counts ---------------- */

function Counts() {
  const places = useNames('stock-locations')
  return (
    <Records
      path="stock-counts"
      noun="count"
      manage={MANAGE}
      edit={false}
      filters={[{ name: 'status', label: 'State', options: [['open', 'Open'], ['posted', 'Posted']] }]}
      empty="Count the shelves, compare with the system, and post the differences."
      description="Selling can go on while you count: sales made after a product was counted are taken into account when the count is posted."
      fields={[stockPlace()]}
      columns={[
        { key: 'n', header: 'Number', render: (r) => <span className="font-medium">{r.number}</span> },
        { key: 'p', header: 'Where', render: (r) => places(r.stock_location) },
        { key: 'l', header: 'Products', align: 'right', render: (r) => r.lines.length },
        { key: 'd', header: 'Started', render: (r) => <When v={r.created_at} /> },
        { key: 's', header: 'State', render: (r) => <Status v={r.status} /> },
      ]}
      detail={(c) => <Counting c={c} />}
    />
  )
}
function Counting({ c }: { c: Row }) {
  const [picked, setPicked] = useState<Row>()
  const [qty, setQty] = useState('')
  const [problem, setProblem] = useState('')
  const lines: Row[] = c.lines
  const add = async (e: React.FormEvent) => {
    e.preventDefault()
    setProblem('')
    try {
      await api(`stock-counts/${c.id}/lines`, { body: [{ variant: picked!.id, counted: qty }] })
      await changed('stock-counts')
      setPicked(undefined)
      setQty('')
    } catch (x) {
      setProblem((x as Error).message)
    }
  }
  return (
    <>
      <p className="text-sm text-ink-600">
        {lines.length} counted, {lines.filter((l) => Number(l.counted) !== Number(l.expected)).length} different.
      </p>
      {c.status === 'open' && (
        <form onSubmit={add} className="my-4 flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <Find f={{ from: 'variants?is_active=true', placeholder: 'Scan or type a product' }} value={picked?.id} name={picked?.name} onPick={setPicked} />
          </div>
          <Input aria-label="Counted" type="number" min={0} step="any" required placeholder="Counted" value={qty} onChange={(e) => setQty(e.target.value)} className="w-28! tabular" />
          <Button type="submit" variant="primary" disabled={!picked || !qty}>Add</Button>
        </form>
      )}
      {problem && <AlertBanner tone="danger" title={problem} className="mb-3" />}
      <Mini head={['Product', ['Expected'], ['Counted'], ['Difference']]} empty="Nothing counted yet." rows={lines.map((l) => [l.variant_name, <Qty key="e" v={l.expected} />, <Qty key="c" v={l.counted} />, <Qty key="d" v={Number(l.counted) - Number(l.expected)} />])} />
      {c.status === 'open' && lines.length > 0 && (
        <div className="mt-6 border-t border-line pt-4">
          <Action variant="primary" label="Post the count" text="Corrects the stock of the counted products. Products that were not counted do not change." run={() => api(`stock-counts/${c.id}/post`, { method: 'POST' })} done="The count is posted" refresh={['stock', 'inventory']} />
        </div>
      )}
    </>
  )
}

/* ---------------- advice ---------------- */

const KINDS: Record<string, string> = { frequent_stockout: 'Often sold out', no_sales: 'Not selling', slowing: 'Selling slower', excess: 'Too much', low_sell_through: 'Sells through slowly', expiring: 'Expires soon' }

function Advice() {
  const may = useCan(MANAGE)
  const found = useData('inventory/insights')
  const policy = useData(may ? 'inventory/insight-policy' : null)
  const [rules, setRules] = useState(false)
  return (
    <>
      {may && (
        <div className="mb-3 flex justify-end">
          <Button size="sm" variant="outline" disabled={!policy.data} onClick={() => setRules(true)}>Change the rules</Button>
        </div>
      )}
      <Loaded from={found}>
        {(d) =>
          d.results.length ? (
            <ul className="space-y-2">
              {d.results.map((r: Row, i: number) => (
                <li key={i} className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-line bg-surface p-4">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink-900">
                      {r.product_name} {r.variant_label} <Status v={KINDS[r.kind] ?? r.kind} tone={r.severity === 'high' ? 'danger' : 'warning'} />
                    </p>
                    <p className="mt-1 max-w-3xl text-sm text-ink-600">{r.recommendation.text}</p>
                  </div>
                  <p className="text-right text-xs text-ink-500">
                    {r.stock_location_name}
                    <span className="block text-ink-900"><Qty v={r.on_hand} /> on hand, <Money v={r.value_at_cost} /></span>
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title="Nothing needs attention" description="Slow, excess, expiring and often missing stock appears here, with what to do about it." />
          )
        }
      </Loaded>
      {rules && (
        <FormDrawer
          title="Rules for advice"
          description="Days and shares that decide when stock is called slow, excess or expiring."
          initial={policy.data}
          onClose={() => setRules(false)}
          onSubmit={async (b) => {
            await api('inventory/insight-policy', { method: 'PATCH', body: b })
            await changed('inventory')
          }}
          fields={([['window_days', 'Days of sales looked at'], ['baseline_days', 'Days to compare with'], ['no_sale_days', 'Not selling after (days)'], ['min_stock_age_days', 'Ignore stock newer than (days)'], ['slow_ratio', 'Slow below this share of its usual speed'], ['min_sell_through', 'Lowest healthy sell-through'], ['excess_cover_days', 'Too much above (days of stock)'], ['target_cover_days', 'Aim for (days of stock)'], ['expiry_days', 'Warn before expiry (days)'], ['stockout_count', 'Often sold out after (times)'], ['lead_time_days', 'Delivery time (days)']] as const).map(([name, label]) => ({ name, label, type: 'number', required: true, half: true }))}
        />
      )}
    </>
  )
}
