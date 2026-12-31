'use client'

import { useState } from 'react'
import { Download } from 'lucide-react'
import { url, useData } from '@/lib/api'
import type { Row } from '@/lib/api'
import { useSession } from '@/lib/session'
import { INDUSTRIES } from '@/lib/industry'
import { dateShort, ORDER_TYPE_LABELS, PAYMENT_LABELS, percent, time } from '@/lib/format'
import { useScope } from '@/components/shell/cloud-shell'
import { Bars, Trend } from '@/components/charts/charts'
import { Button } from '@/components/ui/button'
import { Card, CardHeader } from '@/components/ui/card'
import { AlertBanner, EmptyState } from '@/components/ui/feedback'
import { Select } from '@/components/ui/input'
import { DataTable } from '@/components/ui/table'
import { Loaded, Money, Qty, sentence } from '@/components/kit/list'
import { Mini, Page, saveCsv } from '@/components/kit/page'

export default function Reports() {
  return (
    <Page
      title="Reports"
      description="Refunds and voids are taken off the day they happened."
      tabs={[
        { key: 'summary', label: 'Profit & loss', body: () => <Summary /> },
        { key: 'by', label: 'Sales by…', body: () => <Breakdown /> },
        { key: 'tax', label: 'Tax', body: () => <Tax /> },
      ]}
    />
  )
}

function Summary() {
  const scope = useScope()
  const summary = useData(url('reports/summary', scope))
  const series = useData(url('reports/series', scope))
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <Loaded from={summary}>
          {({ current: c, previous: p }) => {
            const v = (k: string) => [c[k], p[k]]
            const less = (a: string, b: string) => [Number(c[a]) - Number(c[b]), Number(p[a]) - Number(p[b])]
            const rows: [string, unknown[], boolean?][] = [
              ['Gross sales', v('gross_sales')], ['Refunds', v('refunds')], ['Discounts given', v('discounts')], ['Net sales', v('net_sales'), true], ['Tax', v('tax')],
              ['Cost of goods', v('cost_of_goods')], ['Gross profit', v('gross_profit'), true], ['Expenses', v('expenses')], ['Profit after expenses', less('gross_profit', 'expenses'), true],
            ]
            return (
              <>
                <CardHeader title="Profit & loss" action={<Csv run={() => saveCsv(`profit-and-loss-${scope.start}-${scope.end}`, ['', 'This period', 'Period before'], rows.map(([k, [a, b]]) => [k, Number(a).toFixed(2), Number(b).toFixed(2)]))} />} />
                <Mini head={['', ['This period'], ['Period before']]} rows={rows.map(([k, [a, b], bold]) => [bold ? <strong key="k">{k}</strong> : k, <Money key="a" v={a} className={bold ? 'font-semibold' : ''} />, <Money key="b" v={b} />])} />
                <p className="mt-3 text-xs text-ink-500">
                  Sales: {c.transactions}, refunds: {c.refund_count}, voids: {c.void_count}. Cost of goods uses the average cost at the time of each sale.
                </p>
              </>
            )
          }}
        </Loaded>
      </Card>
      <Card>
        <CardHeader title="Sales over time" />
        <Loaded from={series}>
          {(d) => <Trend height={280} name="Sales over time" data={d.points.map((x: Row) => ({ key: x.at, label: d.interval === 'hour' ? time(x.at) : dateShort(x.at), value: Number(x.value), note: `${x.count} sales` }))} />}
        </Loaded>
      </Card>
    </div>
  )
}

function Breakdown() {
  const scope = useScope()
  const industry = useSession((s) => s.membership!.industry)
  const { terms, features } = INDUSTRIES[industry]
  const choices: [string, string][] = [
    ['product', terms.product], ['variant', 'Product and variant'], ['category', terms.category], ...((features.variants ? [['size', 'Size'], ['color', 'Colour']] : []) as [string, string][]),
    ['employee', 'Employee'], ['payment', 'Payment method'], ['shop', 'Shop'], ['location', 'Location'], ...((features.orderTypes ? [['order_type', 'Order type'], ['table', 'Table']] : []) as [string, string][]),
  ]
  const [by, setBy] = useState('product')
  const found = useData(url('reports/breakdown', { ...scope, by, limit: 200 }))
  const name = choices.find(([k]) => k === by)![1]
  const label = (r: Row) => (by === 'payment' ? PAYMENT_LABELS[r.key as 'card'] : by === 'order_type' ? ORDER_TYPE_LABELS[r.key as 'dine_in'] : undefined) ?? r.label ?? '—'
  const profit = !['payment'].includes(by)
  return (
    <>
      <div className="mb-3 flex items-center gap-2">
        <Select aria-label="Sales by" value={by} onChange={(e) => setBy(e.target.value)} className="w-56!">
          {choices.map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </Select>
      </div>
      <Loaded from={found}>
        {(d) =>
          d.results.length ? (
            <div className="grid items-start gap-4 lg:grid-cols-5">
              <Card className="lg:col-span-2">
                <CardHeader title={`Top by ${name.toLowerCase()}`} />
                <Bars name={`Sales by ${name}`} limit={12} data={d.results.map((r: Row) => ({ key: String(r.key), label: label(r), value: Number(r.value), note: r.share === null ? undefined : percent(Number(r.share)) }))} />
              </Card>
              <div className="space-y-2 lg:col-span-3">
                <div className="flex justify-end">
                  <Csv run={() => saveCsv(`sales-by-${by}-${scope.start}-${scope.end}`, [name, 'Sales', 'Quantity', 'Count', ...(profit ? ['Profit'] : []), 'Share'], d.results.map((r: Row) => [label(r), r.value, r.quantity, r.count, ...(profit ? [r.profit] : []), r.share]))} />
                </div>
                <DataTable
                  rows={d.results as Row[]}
                  rowKey={(r) => String(r.key)}
                  compact
                  pageSize={25}
                  columns={[
                    { key: 'l', header: name, sortBy: label, render: label },
                    { key: 'v', header: 'Sales', align: 'right', sortBy: (r) => Number(r.value), render: (r) => <Money v={r.value} /> },
                    { key: 'q', header: 'Quantity', align: 'right', sortBy: (r) => Number(r.quantity), render: (r) => <Qty v={r.quantity} /> },
                    ...(profit ? [{ key: 'p', header: 'Profit', align: 'right' as const, sortBy: (r: Row) => Number(r.profit), render: (r: Row) => <Money v={r.profit} /> }] : []),
                    { key: 's', header: 'Share', align: 'right', sortBy: (r) => Number(r.share), render: (r) => <span className="tabular">{r.share === null ? '—' : percent(Number(r.share))}</span> },
                  ]}
                />
              </div>
            </div>
          ) : (
            <Card><EmptyState title="Nothing sold in this period" description="Choose another period in the top bar." /></Card>
          )
        }
      </Loaded>
    </>
  )
}

function Tax() {
  const scope = useScope()
  const found = useData(url('reports/tax', scope))
  return (
    <Card>
      <Loaded from={found}>
        {(d) => (
          <>
            <CardHeader title="Tax on sales" action={<Csv run={() => saveCsv(`tax-${scope.start}-${scope.end}`, ['Kind', 'Rate', 'Taxable', 'Tax', 'Including tax'], d.rates.map((r: Row) => [sentence(r.tax_kind), r.tax_rate, r.taxable, r.tax, r.gross]))} />} />
            <Mini
              head={['Kind', ['Rate'], ['Taxable'], ['Tax'], ['Including tax']]}
              empty="Nothing sold in this period."
              rows={[
                ...d.rates.map((r: Row) => [sentence(r.tax_kind), percent(Number(r.tax_rate)), <Money key="x" v={r.taxable} />, <Money key="t" v={r.tax} />, <Money key="g" v={r.gross} />]),
                ...(d.rates.length ? [[<strong key="k">Total</strong>, '', <Money key="x" v={d.totals.taxable} />, <Money key="t" v={d.totals.tax} />, <Money key="g" v={d.totals.gross} />]] : []),
              ]}
            />
          </>
        )}
      </Loaded>
      <AlertBanner className="mt-4" title="This is your own record of sales" description="Compare it with the fiscal day reports before you file a return." />
    </Card>
  )
}

const Csv = ({ run }: { run: () => void }) => (
  <Button size="xs" variant="outline" onClick={run}>
    <Download className="h-3.5 w-3.5" aria-hidden="true" />
    Download CSV
  </Button>
)
