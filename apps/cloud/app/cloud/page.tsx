'use client'

import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { ArrowRight, CheckCircle2, Circle } from 'lucide-react'
import { url, useData } from '@/lib/api'
import type { Paged, Row } from '@/lib/api'
import { useCan, useSession } from '@/lib/session'
import { INDUSTRIES } from '@/lib/industry'
import { dateShort, money, PAYMENT_LABELS, percent, rangeLabel, time } from '@/lib/format'
import { Card, CardHeader, StatCard } from '@/components/ui/card'
import { AlertBanner, PageHeader } from '@/components/ui/feedback'
import { Bars, Trend } from '@/components/charts/charts'
import { useScope } from '@/components/shell/cloud-shell'
import { Loaded, Qty, Status, When } from '@/components/kit/list'
import { Mini } from '@/components/kit/page'

/** Difference to the period before, as a fraction */
const change = (now: unknown, before: unknown) => (Number(before) ? (Number(now) - Number(before)) / Math.abs(Number(before)) : null)

export default function Overview() {
  const scope = useScope()
  const range = useSession((s) => s.range)
  const business = useSession((s) => s.membership!)
  const terms = INDUSTRIES[business.industry].terms
  const inventory = useCan('cloud.manage_inventory')
  const summary = useData(url('reports/summary', scope))
  const series = useData(url('reports/series', scope))
  const products = useData(url('reports/breakdown', { ...scope, by: 'product', limit: 6 }))
  const payments = useData(url('reports/breakdown', { ...scope, by: 'payment' }))
  const shops = useData(url('reports/breakdown', { ...scope, by: 'shop', limit: 6 }))
  const alerts = useData<Paged>('stock-alerts?resolved_at__isnull=true&page_size=6')
  return (
    <>
      <PageHeader title={business.business_name} description={rangeLabel(range)} />
      <SetUp />
      <Loaded from={summary} rows={3}>
        {({ current: c, previous: p }) => (
          <>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <StatCard label="Net sales" value={money(Number(c.net_sales))} delta={change(c.net_sales, p.net_sales)} sublabel={`${money(Number(p.net_sales))} in the period before`} />
              <StatCard label={`${terms.sale}s`} value={String(c.transactions)} delta={change(c.transactions, p.transactions)} sublabel={`${money(Number(c.average_value))} on average`} />
              <StatCard label="Gross profit" value={money(Number(c.gross_profit))} delta={change(c.gross_profit, p.gross_profit)} sublabel={Number(c.net_sales) ? `${percent(Number(c.gross_profit) / Number(c.net_sales))} of net sales` : 'Sales less cost of goods'} />
              <StatCard label="Expenses" value={money(Number(c.expenses))} delta={change(c.expenses, p.expenses)} invertDelta sublabel={`${money(Number(c.refunds))} refunded`} />
            </div>
            {c.needs_review > 0 && (
              <AlertBanner className="mt-3" tone="warning" title={`${c.needs_review} ${c.needs_review === 1 ? 'sale needs' : 'sales need'} a look`} description="Recorded offline with a price or approval that differs from the rules of today." action={<Link href="/cloud/sales" className="text-xs font-semibold underline">Open sales</Link>} />
            )}
          </>
        )}
      </Loaded>
      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="Sales over time" />
          <Loaded from={series}>
            {(d) => <Trend name="Sales over time" data={d.points.map((x: Row) => ({ key: x.at, label: d.interval === 'hour' ? time(x.at) : dateShort(x.at), value: Number(x.value), note: `${x.count} ${x.count === 1 ? 'sale' : 'sales'}` }))} />}
          </Loaded>
        </Card>
        <Card>
          <CardHeader title={`Best selling ${terms.products.toLowerCase()}`} action={<More href="/cloud/reports" />} />
          <Loaded from={products}>{(d) => <Bars name="Best selling products" data={d.results.map((r: Row) => ({ ...r, value: Number(r.value), note: `${Number(r.quantity)} sold` }))} />}</Loaded>
        </Card>
        <Card>
          <CardHeader title="How customers paid" />
          <Loaded from={payments}>{(d) => <Bars name="Payment methods" data={d.results.map((r: Row) => ({ ...r, label: PAYMENT_LABELS[r.key as 'card'] ?? r.label, value: Number(r.value) }))} />}</Loaded>
        </Card>
        <Card>
          <CardHeader title="Shops" />
          <Loaded from={shops}>{(d) => <Bars name="Sales per shop" data={d.results.map((r: Row) => ({ ...r, value: Number(r.value) }))} />}</Loaded>
        </Card>
        <Card>
          <CardHeader title="Running low" action={inventory && <More href="/cloud/inventory" />} />
          <Loaded from={alerts}>{(d) => <Mini head={['Product', ['Left'], '']} rows={d.results.map((a) => [a.product_name, <Qty key="q" v={a.on_hand} />, <Status key="s" v={a.kind} />])} empty="Every stocked product is above its reorder level." />}</Loaded>
        </Card>
      </div>
      <Latest />
    </>
  )
}

const More = ({ href }: { href: string }) => (
  <Link href={href} className="inline-flex items-center gap-1 text-xs font-medium text-brand-700 hover:underline">
    More <ArrowRight className="h-3 w-3" aria-hidden="true" />
  </Link>
)

function Latest() {
  const { shop, location } = useScope()
  const latest = useData<Paged>(url('transactions', { shop, shop__location: location, page_size: 6 }))
  return (
    <Card className="mt-4">
      <CardHeader title="Latest sales" action={<More href="/cloud/sales" />} />
      <Loaded from={latest}>
        {(d) => <Mini head={['Number', 'Time', 'Shop', 'Cashier', ['Total'], '']} empty="No sales yet." rows={d.results.map((t) => [t.number, <When key="w" v={t.occurred_at} />, t.shop_name, t.cashier_name, money(Number(t.total)), <Status key="s" v={t.kind === 'sale' ? t.status : t.kind} />])} />}
      </Loaded>
    </Card>
  )
}

/** Shown until the first sale: what is left to do before a till can sell */
function SetUp() {
  const welcome = useSearchParams().has('welcome')
  const products = useCan('cloud.manage_products')
  const devices = useCan('cloud.manage_devices')
  const employees = useCan('cloud.manage_employees')
  const may = products && devices && employees
  const sold = useData<Paged>(may ? 'transactions?page_size=1' : null)
  const fresh = sold.data?.count === 0
  const counts = [useData<Paged>(fresh ? 'products?page_size=1' : null), useData<Paged>(fresh ? 'employees?page_size=1' : null), useData<Paged>(fresh ? 'devices?status=active&page_size=1' : null)]
  if (!fresh || counts.some((c) => !c.data)) return null
  const steps = [
    { done: counts[0]!.data!.count > 0, href: '/cloud/products', title: 'Add what you sell', text: 'With a price, and a barcode if it has one.' },
    { done: counts[1]!.data!.count > 1, href: '/cloud/employees', title: 'Add your staff', text: 'Each person signs in to the till with a PIN.' },
    { done: counts[2]!.data!.count > 0, href: '/cloud/devices', title: 'Connect a till', text: 'Install Perus POS and enter the pairing code.' },
  ]
  return (
    <Card className="mb-4">
      <CardHeader title={welcome ? 'Your business is ready. Three things before the first sale' : 'Before the first sale'} />
      <ol className="grid gap-3 sm:grid-cols-3">
        {steps.map((s) => (
          <li key={s.href}>
            <Link href={s.href} className="flex h-full items-start gap-2.5 rounded-md border border-line p-3 hover:border-brand-500">
              {s.done ? <CheckCircle2 className="h-5 w-5 shrink-0 text-success-600" aria-label="Done" /> : <Circle className="h-5 w-5 shrink-0 text-ink-300" aria-label="To do" />}
              <span>
                <span className="block text-sm font-medium text-ink-900">{s.title}</span>
                <span className="text-xs text-ink-500">{s.text}</span>
              </span>
            </Link>
          </li>
        ))}
      </ol>
    </Card>
  )
}
