'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { AlertTriangle, CheckCircle2, Info, Upload } from 'lucide-react'
import { api, fileUrl, url, useData } from '@/lib/api'
import type { Paged, Query, Row } from '@/lib/api'
import { useCan } from '@/lib/session'
import { date, dateShort, percent, ymd } from '@/lib/format'
import { Bars, Trend } from '@/components/charts/charts'
import { Button } from '@/components/ui/button'
import { Card, CardHeader, StatCard } from '@/components/ui/card'
import { AlertBanner, EmptyState } from '@/components/ui/feedback'
import { Select } from '@/components/ui/input'
import { DataTable } from '@/components/ui/table'
import { Action } from '@/components/kit/form'
import type { FieldDef } from '@/components/kit/form'
import { Day, List, Loaded, Qty, Records, sentence, Status, When } from '@/components/kit/list'
import { Mini, Page } from '@/components/kit/page'
import { AddWithSecret, Secret } from '@/components/kit/secret'

const PERIODS = [['30', 'Last 30 days'], ['90', 'Last 90 days'], ['180', 'Last 6 months'], ['365', 'Last 12 months']] as const

export default function Intelligence() {
  const manage = useCan('cloud.manage_intelligence')
  const view = useCan('cloud.view_reports')
  const [days, setDays] = useState('30')
  const [source, setSource] = useState('')
  const [currency, setCurrency] = useState('USD')
  const sources = useData<Paged>(manage ? 'data-sources?page_size=200' : null)
  const end = new Date()
  const start = new Date(end.getFullYear(), end.getMonth(), end.getDate() - Number(days) + 1)
  const query = { start: ymd(start), end: ymd(end), source, currency }
  const filters = (
    <div className="mb-4 flex flex-wrap items-center gap-2">
      <Pick label="Period" value={days} onChange={setDays} options={PERIODS} />
      {!!sources.data?.count && <Pick label="Data" value={source} onChange={setSource} options={[['', 'All data together'], ['perus', 'Perus tills'], ...sources.data.results.map((s) => [s.id, s.name] as const)]} />}
      <Pick label="Currency" value={currency} onChange={setCurrency} options={[['USD', 'USD'], ['ZWG', 'ZWG'], ['ZAR', 'ZAR']]} />
      <span className="ml-auto flex gap-2">
        {(['pdf', 'xlsx'] as const).map((type) => (
          <a key={type} href={fileUrl('intelligence/export', { ...query, type })} className="inline-flex h-8 items-center rounded-md border border-line-strong bg-surface px-3 text-xs font-medium text-ink-800 hover:bg-ink-50">
            {type === 'pdf' ? 'PDF report' : 'Excel report'}
          </a>
        ))}
      </span>
    </div>
  )
  return (
    <Page
      title="Intelligence"
      description="What your figures say, from Perus or from the files of any other system."
      actions={manage && <Link href="/cloud/intelligence/import" className="inline-flex h-9 items-center gap-2 rounded-md bg-brand-600 px-3.5 text-sm font-semibold text-white hover:bg-brand-700"><Upload className="h-4 w-4" aria-hidden="true" />Upload a file</Link>}
      tabs={[
        { key: 'dashboard', label: 'Dashboard', show: view, body: () => <>{filters}<Dashboard query={query} /></> },
        { key: 'stock', label: 'Stock', show: view, body: () => <>{filters}<Stock query={query} /></> },
        { key: 'customers', label: 'Customers', show: view, body: () => <>{filters}<Customers query={query} /></> },
        { key: 'suppliers', label: 'Suppliers', show: view, body: () => <>{filters}<Suppliers query={query} /></> },
        { key: 'data', label: 'Data', show: manage, body: () => <Data /> },
        { key: 'schedules', label: 'Reports by email', show: manage, body: () => <Schedules /> },
      ]}
    />
  )
}

function Pick({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: readonly (readonly [string, string])[] }) {
  return (
    <Select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className="w-auto! min-w-28">
      {options.map(([v, l]) => (
        <option key={v} value={v}>
          {l}
        </option>
      ))}
    </Select>
  )
}
const amount = (currency: string) => (n: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency, notation: Math.abs(n) >= 100_000 ? 'compact' : 'standard' }).format(n)

/* ---------------- dashboard ---------------- */

const WEEK = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const DIMENSIONS = [['product', 'Product'], ['category', 'Category'], ['branch', 'Branch'], ['employee', 'Employee'], ['customer', 'Customer'], ['week', 'Week'], ['month', 'Month']] as const

function Dashboard({ query }: { query: Query }) {
  const cash = amount(String(query.currency))
  const overview = useData(url('intelligence/overview', query))
  const insights = useData(url('intelligence/insights', query))
  const [by, setBy] = useState('product')
  const breakdown = useData(url('intelligence/breakdown', { ...query, by, limit: 100 }))
  return (
    <Loaded from={overview} rows={8}>
      {(o) =>
        !o.quality.from ? (
          <Card><EmptyState title="There is no sales data yet" description="Sell with Perus, or upload a file from your present system: Excel, CSV or JSON." /></Card>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <StatCard label="Sales without tax" value={cash(Number(o.sales))} delta={o.growth} sublabel="Against the period before" />
              <StatCard label="Receipts" value={String(o.receipts)} sublabel={o.average_receipt === null ? 'No receipt numbers in the data' : `${cash(Number(o.average_receipt))} on average`} />
              <StatCard label="Gross profit" value={o.gross_profit === null ? 'Unknown' : cash(Number(o.gross_profit))} sublabel={o.margin === null ? 'The data has no cost' : `${percent(Number(o.margin))} margin, on ${percent(Number(o.cost_coverage ?? 0), 0)} of sales`} />
              <StatCard label="Net profit" value={o.net_profit === null ? 'Unknown' : cash(Number(o.net_profit))} sublabel={o.net_profit === null ? 'Needs the cost of everything sold' : `After ${cash(Number(o.expenses))} of expenses`} />
            </div>
            {o.quality.notes.length > 0 && <AlertBanner tone="warning" title="What limits these figures" description={o.quality.notes.join(' ')} />}
            <Loaded from={insights} rows={2}>
              {(d) => d.insights.length > 0 && (
                <Card>
                  <CardHeader title="What stands out" />
                  <ul className="grid gap-2 md:grid-cols-2">
                    {d.insights.map((i: Row, k: number) => (
                      <li key={k} className="flex gap-2.5 rounded-md border border-line p-3">
                        {i.level === 'good' ? <CheckCircle2 className="h-4 w-4 shrink-0 text-success-600" aria-label="Good" /> : i.level === 'info' ? <Info className="h-4 w-4 shrink-0 text-info-500" aria-label="Note" /> : <AlertTriangle className={i.level === 'critical' ? 'h-4 w-4 shrink-0 text-danger-600' : 'h-4 w-4 shrink-0 text-warning-500'} aria-label="Attention" />}
                        <span>
                          <span className="block text-sm font-medium text-ink-900">{i.title}</span>
                          <span className="text-xs text-ink-600">{i.detail}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                </Card>
              )}
            </Loaded>
            <div className="grid gap-4 lg:grid-cols-3">
              <Card className="lg:col-span-2">
                <CardHeader title="Sales per day" />
                <Trend name="Sales per day" format={cash} axis={cash} data={o.series.map((p: Row) => ({ key: p.date, label: dateShort(p.date), value: Number(p.sales), note: `${Number(p.quantity)} items` }))} />
              </Card>
              <Card>
                <CardHeader title="An average weekday" />
                <Bars name="Average sales per weekday" format={cash} data={o.weekdays.map((w: Row) => ({ key: String(w.weekday), label: WEEK[w.weekday]!, value: Number(w.average) }))} />
              </Card>
            </div>
            <Forecast query={query} cash={cash} history={o.series} />
            <Card>
              <CardHeader title="Compare" action={<Pick label="Compare by" value={by} onChange={setBy} options={DIMENSIONS} />} />
              <Loaded from={breakdown}>
                {(d) => (
                  <DataTable
                    compact
                    rows={d.results as Row[]}
                    rowKey={(r) => r.label}
                    empty={<EmptyState title="Nothing sold in this period" />}
                    columns={[
                      { key: 'l', header: DIMENSIONS.find(([k]) => k === by)![1], sortBy: (r) => r.label, render: (r) => <span className="font-medium">{r.label}</span> },
                      { key: 's', header: 'Sales', align: 'right', sortBy: (r) => Number(r.sales), render: (r) => <span className="tabular">{cash(Number(r.sales))}</span> },
                      { key: 'q', header: 'Quantity', align: 'right', sortBy: (r) => Number(r.quantity), render: (r) => <Qty v={r.quantity} /> },
                      { key: 'h', header: 'Share', align: 'right', sortBy: (r) => Number(r.share), render: (r) => (r.share === null ? '—' : percent(Number(r.share))) },
                      { key: 'p', header: 'Gross profit', align: 'right', sortBy: (r) => Number(r.gross_profit), render: (r) => (r.gross_profit === null ? <span className="text-ink-500">Unknown</span> : <span className="tabular">{cash(Number(r.gross_profit))}</span>) },
                      { key: 'm', header: 'Margin', align: 'right', sortBy: (r) => Number(r.margin), render: (r) => (r.margin === null ? '—' : percent(Number(r.margin))) },
                    ]}
                  />
                )}
              </Loaded>
            </Card>
          </div>
        )
      }
    </Loaded>
  )
}

const METHOD: Record<string, string> = { average: 'the average of the last four weeks', same_weekday: 'the same weekday of the last four weeks', same_weekday_trend: 'the same weekday, corrected for the recent trend' }
function Forecast({ query, cash, history }: { query: Query; cash: (n: number) => string; history: Row[] }) {
  const { source, currency } = query
  const [horizon, setHorizon] = useState('14')
  const found = useData(url('intelligence/forecast', { source, currency, horizon }))
  const today = ymd(new Date())
  return (
    <Card>
      <CardHeader title="What to expect" action={<Pick label="Days ahead" value={horizon} onChange={setHorizon} options={[['7', '7 days'], ['14', '14 days'], ['30', '30 days']]} />} />
      <Loaded from={found}>
        {(f) =>
          f.available ? (
            <>
              <p className="mb-3 text-sm text-ink-700">
                About <strong>{cash(Number(f.total))}</strong> in the next {horizon} days. Confidence is {f.confidence}: on the {f.tested_on_days} days it was tested on, it was {percent(Number(f.typical_error), 0)} off on average.
              </p>
              <Trend
                name="Expected sales"
                format={cash}
                axis={cash}
                data={[...history.filter((p) => p.date < today).slice(-28).map((p) => ({ key: p.date, label: dateShort(p.date), value: Number(p.sales) })), ...f.points.map((p: Row) => ({ key: p.date, label: dateShort(p.date), value: Number(p.value), low: Number(p.low), high: Number(p.high), estimate: true }))]}
              />
              <p className="mt-2 text-xs text-ink-500">The dashed line is an estimate from {METHOD[f.method]}, using {f.history_days} days of history. {f.note}</p>
            </>
          ) : (
            <EmptyState title="Not enough history to estimate" description={f.reason} />
          )
        }
      </Loaded>
    </Card>
  )
}

/* ---------------- stock, customers, suppliers ---------------- */

const STATES: Record<string, [string, 'danger' | 'warning' | 'success' | 'neutral']> = { out_of_stock: ['Sold out', 'danger'], running_out: ['Running out', 'danger'], dead: ['Does not sell', 'warning'], excess: ['Far too much', 'warning'], slow: ['Slow', 'warning'], no_sales: ['No sales yet', 'neutral'], healthy: ['Healthy', 'success'], none: ['None, no demand', 'neutral'] }

function Stock({ query }: { query: Query }) {
  const cash = amount(String(query.currency))
  const found = useData(url('intelligence/stock', query))
  const [state, setState] = useState('')
  return (
    <Loaded from={found}>
      {(d) => (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard label="Stock at cost" value={cash(Number(d.valuation))} sublabel={d.products_without_cost ? `${d.products_without_cost} products have no cost and are left out` : undefined} />
            <StatCard label="Sold out or running out" value={String(d.states.out_of_stock + d.states.running_out)} />
            <StatCard label="Slow or too much" value={String(d.states.slow + d.states.excess + d.states.dead)} />
          </div>
          <div className="mb-3"><Pick label="State" value={state} onChange={setState} options={[['', 'Every state'], ...Object.entries(STATES).map(([k, [l]]) => [k, `${l} (${d.states[k]})`] as const)]} /></div>
          <DataTable
            compact
            pageSize={50}
            rows={(d.results as Row[]).filter((r) => !state || r.state === state)}
            rowKey={(r) => r.product}
            empty={<EmptyState title="No stock figures" description="Upload a stock list, or receive deliveries in Perus." />}
            columns={[
              { key: 'p', header: 'Product', sortBy: (r) => r.product, render: (r) => <span className="font-medium">{r.product}</span> },
              { key: 's', header: 'State', render: (r) => <Status v={STATES[r.state]![0]} tone={STATES[r.state]![1]} /> },
              { key: 'h', header: 'On hand', align: 'right', sortBy: (r) => Number(r.on_hand), render: (r) => <Qty v={r.on_hand} /> },
              { key: 'd', header: 'Sold per day', align: 'right', sortBy: (r) => Number(r.per_day), render: (r) => <Qty v={r.per_day} /> },
              { key: 'c', header: 'Lasts (days)', align: 'right', sortBy: (r) => r.days_of_cover ?? 1e9, render: (r) => r.days_of_cover ?? '—' },
              { key: 'l', header: 'Delivery (days)', align: 'right', render: (r) => (r.lead_time_assumed ? <span className="text-ink-500">7, assumed</span> : r.lead_days) },
              { key: 'o', header: 'Order', align: 'right', sortBy: (r) => Number(r.suggested_order), render: (r) => (Number(r.suggested_order) ? <strong><Qty v={r.suggested_order} /></strong> : '—') },
              { key: 'v', header: 'Value', align: 'right', sortBy: (r) => Number(r.value), render: (r) => (r.value === null ? <span className="text-ink-500">Unknown</span> : <span className="tabular">{cash(Number(r.value))}</span>) },
            ]}
          />
        </>
      )}
    </Loaded>
  )
}

const SEGMENTS: Record<string, string> = { best: 'Best', regular: 'Regular', new: 'New', one_time: 'Came once', lapsing: 'Stopped coming' }
function Customers({ query }: { query: Query }) {
  const cash = amount(String(query.currency))
  const found = useData(url('intelligence/customers', query))
  return (
    <Loaded from={found}>
      {(d) => (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard label="Customers with a name" value={String(d.customers)} sublabel={d.named_share === null ? undefined : `${percent(Number(d.named_share), 0)} of sales`} />
            <StatCard label="Came back" value={d.repeat_rate === null ? '—' : percent(Number(d.repeat_rate), 0)} sublabel={`${d.repeat} customers`} />
            <StatCard label="Stopped coming" value={String(d.segments.lapsing ?? 0)} />
          </div>
          <DataTable
            compact
            pageSize={50}
            rows={d.results as Row[]}
            rowKey={(r) => r.customer}
            empty={<EmptyState title="No sales with a named customer" description="Choose the customer on the till, or map a customer column when you import." />}
            columns={[
              { key: 'c', header: 'Customer', sortBy: (r) => r.customer, render: (r) => <span className="font-medium">{r.customer}</span> },
              { key: 'g', header: 'Group', render: (r) => <Status v={SEGMENTS[r.segment]} tone={r.segment === 'lapsing' ? 'warning' : r.segment === 'best' ? 'success' : 'neutral'} /> },
              { key: 's', header: 'Spent', align: 'right', sortBy: (r) => Number(r.sales), render: (r) => <span className="tabular">{cash(Number(r.sales))}</span> },
              { key: 'v', header: 'Visits', align: 'right', sortBy: (r) => r.visits, render: (r) => r.visits },
              { key: 'a', header: 'Per visit', align: 'right', sortBy: (r) => Number(r.average), render: (r) => <span className="tabular">{cash(Number(r.average))}</span> },
              { key: 'b', header: 'Days between visits', align: 'right', render: (r) => r.days_between_visits ?? '—' },
              { key: 'l', header: 'Last visit', render: (r) => <Day v={r.last} /> },
            ]}
          />
        </>
      )}
    </Loaded>
  )
}

function Suppliers({ query }: { query: Query }) {
  const cash = amount(String(query.currency))
  const found = useData(url('intelligence/suppliers', query))
  return (
    <Loaded from={found}>
      {(d) => (
        <DataTable
          compact
          rows={d.results as Row[]}
          rowKey={(r) => r.supplier}
          empty={<EmptyState title="No deliveries in this period" description="These figures come from orders and deliveries recorded in Perus." />}
          columns={[
            { key: 's', header: 'Supplier', render: (r) => <span className="font-medium">{r.supplier}</span> },
            { key: 'p', header: 'Bought', align: 'right', render: (r) => <span className="tabular">{cash(Number(r.purchases))}</span> },
            { key: 'd', header: 'Deliveries', align: 'right', render: (r) => r.deliveries },
            { key: 'l', header: 'Days to deliver', align: 'right', render: (r) => r.lead_days ?? '—' },
            { key: 'x', header: 'Late', align: 'right', render: (r) => (r.late_share === null ? '—' : percent(Number(r.late_share), 0)) },
            { key: 'c', header: 'Changed prices', render: (r) => r.price_changes.slice(0, 3).map((c: Row) => `${c.product}: ${cash(Number(c.from))} to ${cash(Number(c.to))}`).join(', ') || '—' },
          ]}
        />
      )}
    </Loaded>
  )
}

/* ---------------- data ---------------- */

const DATASETS = [['sales', 'Sales'], ['expenses', 'Expenses'], ['stock', 'Stock list']] as const
const KINDS = [['file', 'Files I upload'], ['url', 'A file on a web address, read on a schedule'], ['webhook', 'Another system pushes rows (signed)'], ['api', 'Another system uses the Perus API']] as const

function Data() {
  const router = useRouter()
  const known = useData<Record<string, Row[]>>('intelligence/fields')
  const [secret, setSecret] = useState('')
  const columns: FieldDef[] = Object.entries(known.data ?? {}).flatMap(([set, list]) => list.map((f): FieldDef => ({ name: `m:${set}:${f.field}`, label: f.label, required: f.required, half: true, show: (v) => v.kind !== 'file' && v.dataset === set, hint: 'Name of the column' })))
  const fields: FieldDef[] = [
    { name: 'name', label: 'Name', required: true, half: true, placeholder: 'Old till system' },
    { name: 'dataset', label: 'It holds', type: 'select', required: true, half: true, options: DATASETS },
    { name: 'kind', label: 'It arrives as', type: 'select', required: true, options: KINDS },
    { name: 'url', label: 'Address of the file', type: 'url', required: true, show: (v) => v.kind === 'url' },
    { name: 'authorization', label: 'Authorization header', type: 'password', half: true, show: (v) => v.kind === 'url', hint: 'Only if the address asks for one.' },
    { name: 'every_hours', label: 'Read it every (hours)', type: 'number', step: '1', min: 1, half: true, required: true, show: (v) => v.kind === 'url' },
    ...columns,
    { name: 'is_active', label: 'Active', type: 'switch' },
  ]
  const pack = (b: Row) => ({ ...Object.fromEntries(Object.entries(b).filter(([k]) => !k.startsWith('m:'))), ...(b.kind !== 'file' && { mapping: Object.fromEntries(Object.entries(b).filter(([k, v]) => k.startsWith(`m:${b.dataset}:`) && v).map(([k, v]) => [k.split(':')[2], v])) }) })
  return (
    <>
      <Records
        path="data-sources"
        noun="source"
        manage="cloud.manage_intelligence"
        search="Name"
        create={false}
        actions={<AddWithSecret label="Add source" path="data-sources" fields={fields} initial={{ dataset: 'sales', kind: 'file', every_hours: 24, is_active: true }} prepare={pack} pick={() => ''} title="" note="" />}
        fields={fields}

        prepare={(b, form) => pack({ ...b, kind: form.kind, dataset: form.dataset })}
        edit={false}
        empty="Upload a file, or connect another system."
        columns={[
          { key: 'n', header: 'Name', render: (r) => <span className="font-medium">{r.name}</span> },
          { key: 'd', header: 'Holds', render: (r) => DATASETS.find(([k]) => k === r.dataset)?.[1] },
          { key: 'k', header: 'Arrives as', render: (r) => KINDS.find(([k]) => k === r.kind)?.[1] },
          { key: 'x', header: 'Next', render: (r) => <When v={r.next_run_at} /> },
          { key: 'e', header: 'Problem', render: (r) => <span className="text-xs text-danger-700">{r.last_error || ''}</span> },
          { key: 's', header: 'State', render: (r) => <Status v={r.is_active ? 'active' : 'off'} /> },
        ]}
        detail={(r) => (
          <>
            <Mini head={['Field', 'Column in the data']} empty="The columns are chosen with the first file." rows={Object.entries(r.mapping ?? {}).map(([f, c]) => [known.data?.[r.dataset]?.find((k) => k.field === f)?.label ?? f, String(c)])} />
            {r.webhook_url && <p className="mt-4 break-all text-xs text-ink-600">Send <code>{'{"rows": [...]}'}</code> with POST to <code className="text-ink-900">{r.webhook_url}</code>, with the header X-Signature: sha256= and the HMAC of the body.</p>}
            {r.kind === 'api' && <p className="mt-4 text-xs text-ink-600">POST the rows to <code className="text-ink-900">/api/v1/data-sources/{r.id}/rows</code> with an API key that may use Intelligence data.</p>}
            <div className="mt-6 flex flex-wrap gap-2 border-t border-line pt-4">
              {r.kind === 'file' && <Button size="sm" variant="primary" onClick={() => router.push(`/cloud/intelligence/import?source=${r.id}`)}>Upload a file</Button>}
              {r.kind === 'webhook' && <Action label="New signing secret" text="The old one stops working at once." run={async () => setSecret((await api(`data-sources/${r.id}/webhook-secret`, { method: 'POST' })).secret)} />}
              {r.kind === 'url' && <Action label="Change" fields={fields.filter((f) => ['name', 'url', 'authorization', 'every_hours'].includes(f.name))} initial={r} run={(b) => api(`data-sources/${r.id}`, { method: 'PATCH', body: b })} done="Saved" refresh={['data-sources']} />}
              <Action label={r.is_active ? 'Pause' : 'Use again'} run={() => api(`data-sources/${r.id}`, { method: 'PATCH', body: { is_active: !r.is_active } })} refresh={['data-sources']} />
            </div>
          </>
        )}
      />
      {secret && <Secret title="Signing secret" value={secret} note="Copy it now. It is not shown again." onClose={() => setSecret('')} />}
      <h2 className="mb-2 mt-6 text-sm font-semibold">Imports</h2>
      <List
        path="imports"
        filters={[{ name: 'status', label: 'State', options: [['preview', 'Not finished'], ['applied', 'Added'], ['reverted', 'Undone'], ['failed', 'Failed']] }]}
        empty={{ title: 'No imports yet' }}
        columns={[
          { key: 'f', header: 'File', render: (r) => <span className="font-medium">{r.filename || 'Rows from another system'}</span> },
          { key: 's', header: 'Source', render: (r) => r.source_name },
          { key: 'd', header: 'When', render: (r) => <When v={r.created_at} /> },
          { key: 'b', header: 'By', render: (r) => r.created_by_name || '—' },
          { key: 'v', header: 'Added', align: 'right', render: (r) => (r.status === 'preview' ? '—' : r.valid_rows) },
          { key: 'u', header: 'Known already', align: 'right', render: (r) => (r.status === 'preview' ? '—' : r.duplicate_rows) },
          { key: 'e', header: 'Left out', align: 'right', render: (r) => (r.error_rows ? <a href={fileUrl(`imports/${r.id}/errors`)} className="font-medium text-danger-700 underline">{r.error_rows}</a> : 0) },
          { key: 'x', header: 'State', render: (r) => <Status v={{ preview: 'not_finished', applied: 'added', reverted: 'undone', failed: 'failed' }[r.status as 'failed']} tone={r.status === 'applied' ? 'success' : undefined} /> },
          {
            key: 'a', header: '', render: (r) => (
              <span className="flex justify-end gap-1.5">
                {r.status === 'preview' && <Button size="xs" variant="primary" onClick={() => router.push(`/cloud/intelligence/import?run=${r.id}`)}>Go on</Button>}
                {r.status === 'applied' && <Action size="xs" label="Undo" text="Takes the rows of this import out of the figures. The file stays." run={() => api(`imports/${r.id}/revert`, { method: 'POST' })} done="Undone" refresh={['imports', 'intelligence']} />}
                {r.filename && <a href={fileUrl(`imports/${r.id}/original`)} className="px-1 py-1 text-xs font-medium text-brand-700 hover:underline">File</a>}
              </span>
            ),
          },
        ]}
      />
    </>
  )
}

function Schedules() {
  return (
    <Records
      path="report-schedules"
      noun="report"
      manage="cloud.manage_intelligence"
      remove
      empty="Perus sends the report by itself each day, week or month."
      blank={{ frequency: 'weekly', format: 'pdf', is_active: true }}
      fields={[
        { name: 'name', label: 'Name', required: true },
        { name: 'frequency', label: 'How often', type: 'select', required: true, half: true, options: [['daily', 'Every day'], ['weekly', 'Every week'], ['monthly', 'Every month']] },
        { name: 'format', label: 'As', type: 'select', required: true, half: true, options: [['pdf', 'PDF'], ['xlsx', 'Excel']] },
        { name: 'recipients', label: 'Send to', type: 'words', required: true, hint: 'Email addresses, separated by commas.' },
        { name: 'is_active', label: 'Active', type: 'switch' },
      ]}
      columns={[
        { key: 'n', header: 'Name', render: (r) => <span className="font-medium">{r.name}</span> },
        { key: 'f', header: 'How often', render: (r) => sentence(r.frequency) },
        { key: 't', header: 'To', render: (r) => r.recipients.join(', ') },
        { key: 'x', header: 'Next', render: (r) => <When v={r.next_run_at} /> },
        { key: 'l', header: 'Last sent', render: (r) => (r.last_sent_at ? date(r.last_sent_at) : 'Never') },
        { key: 'e', header: 'Problem', render: (r) => r.last_error || '—' },
        { key: 's', header: 'State', render: (r) => <Status v={r.is_active ? 'active' : 'off'} /> },
      ]}
    />
  )
}
