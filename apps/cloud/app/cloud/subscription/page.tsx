'use client'

import { useState } from 'react'
import { api, useData } from '@/lib/api'
import type { Paged, Row } from '@/lib/api'
import { percent } from '@/lib/format'
import { Button } from '@/components/ui/button'
import { Card, CardHeader } from '@/components/ui/card'
import { AlertBanner, EmptyState, PageHeader } from '@/components/ui/feedback'
import { Action } from '@/components/kit/form'
import { Day, Facts, List, Loaded, Money, sentence, Status, When } from '@/components/kit/list'
import { Mini } from '@/components/kit/page'

const FEATURES: Record<string, string> = { intelligence: 'Intelligence', messaging: 'WhatsApp, SMS and email', integrations: 'API and webhooks', fiscalisation: 'ZIMRA fiscalisation', restaurant: 'Restaurant tools', priority_support: 'Priority support' }
const KINDS = { locations: 'Locations', shops: 'Shops', devices: 'Tills', users: 'People' } as const

export default function Subscription() {
  const found = useData('subscription')
  const [interval, setInterval] = useState<'month' | 'year'>('month')
  return (
    <>
      <PageHeader title="Subscription" description="Your plan, how much of it you use, and your invoices. Selling never stops because of a subscription." />
      <Loaded from={found}>
        {({ subscription: s, usage, plans }) => (
          <div className="space-y-4">
            {!s && <AlertBanner title="You have no subscription yet" description={plans.length ? 'Choose a plan below. Until then nothing is limited.' : 'Perus has not published plans yet. Nothing is limited until then.'} />}
            <div className="grid gap-4 lg:grid-cols-2">
              {s && (
                <Card>
                  <CardHeader
                    title={s.plan.name}
                    description={s.plan.description}
                    action={<Status v={s.status} />}
                  />
                  <Facts items={[['Paid per', s.interval === 'year' ? 'Year' : 'Month'], [s.status === 'trialing' ? 'Trial until' : 'Paid until', <Day key="d" v={s.period_end} />], ...(s.next_plan ? ([['Changes to', `${s.next_plan.name} at renewal`]] as [string, string][]) : [])]} />
                  <div className="mt-4">
                    {s.cancel_at_period_end ? (
                      <Action label="Keep my subscription" run={() => api('subscription', { method: 'PATCH', body: { cancel_at_period_end: false } })} done="It renews as before" refresh={['subscription']} />
                    ) : (
                      ['trialing', 'active', 'grace'].includes(s.status) && <Action label="Stop renewing" text="Everything keeps working until the end of the paid period. Your records stay yours after it." run={() => api('subscription', { method: 'PATCH', body: { cancel_at_period_end: true } })} done="It will not renew" refresh={['subscription']} />
                    )}
                  </div>
                </Card>
              )}
              <Card>
                <CardHeader title="What you use" />
                <ul className="space-y-3">
                  {Object.entries(KINDS).map(([k, label]) => {
                    const max = s?.plan[`max_${k}`]
                    const share = max ? Math.min(1, usage[k] / max) : 0
                    return (
                      <li key={k} className="text-sm">
                        <span className="flex justify-between">
                          {label}
                          <span className="tabular">
                            {usage[k]} {max === null || max === undefined ? '' : `of ${max}`}
                          </span>
                        </span>
                        {!!max && (
                          <span role="img" aria-label={`${percent(share, 0)} used`} className="mt-1 block h-1.5 overflow-hidden rounded-full bg-ink-100">
                            <span className={share >= 1 ? 'block h-full bg-warning-500' : 'block h-full bg-brand-500'} style={{ width: `${share * 100}%` }} />
                          </span>
                        )}
                      </li>
                    )
                  })}
                </ul>
              </Card>
            </div>
            <Card>
              <CardHeader
                title="Plans"
                action={
                  <div role="group" aria-label="Pay per" className="flex gap-1">
                    {(['month', 'year'] as const).map((i) => (
                      <Button key={i} size="xs" variant={interval === i ? 'dark' : 'outline'} aria-pressed={interval === i} onClick={() => setInterval(i)}>
                        Per {i}
                      </Button>
                    ))}
                  </div>
                }
              />
              {plans.length ? (
                <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                  {plans.map((p: Row) => {
                    const price = interval === 'month' ? p.monthly_price : p.annual_price
                    const mine = s?.plan.id === p.id && s.interval === interval
                    return (
                      <li key={p.id} className="flex flex-col rounded-lg border border-line p-4">
                        <h3 className="font-semibold text-ink-900">{p.name}</h3>
                        <p className="mt-1 text-xl font-semibold">{price === null ? 'Not offered' : <Money v={price} currency={p.currency} />} {price !== null && <span className="text-xs font-normal text-ink-500">per {interval}</span>}</p>
                        <p className="mt-1 text-xs text-ink-600">{p.description}</p>
                        <ul className="my-3 flex-1 space-y-1 text-xs text-ink-700">
                          {Object.entries(KINDS).map(([k, label]) => <li key={k}>{p[`max_${k}`] ?? 'Unlimited'} {label.toLowerCase()}</li>)}
                          {p.features.map((f: string) => <li key={f}>{FEATURES[f]}</li>)}
                        </ul>
                        {mine ? (
                          <span className="text-xs font-medium text-brand-700">Your plan</span>
                        ) : (
                          price !== null && <Action variant="primary" label={s ? 'Change to this plan' : 'Choose this plan'} text={s ? 'A larger plan starts now and you pay the difference. A smaller plan starts at the next renewal.' : 'You get an invoice with the way to pay.'} run={() => api('subscription', { body: { plan: p.id, interval } })} done="Your plan is changed" refresh={['subscription']} />
                        )}
                      </li>
                    )
                  })}
                </ul>
              ) : (
                <EmptyState title="No plans yet" description="Perus publishes plans and prices here." />
              )}
            </Card>
          </div>
        )}
      </Loaded>
      <h2 className="mb-2 mt-6 text-sm font-semibold">Invoices</h2>
      <Invoices />
      <h2 className="mb-2 mt-6 text-sm font-semibold">History</h2>
      <List path="subscription-events" pageSize={10} empty={{ title: 'No changes yet' }} columns={[{ key: 't', header: 'Time', render: (r) => <When v={r.created_at} /> }, { key: 'k', header: 'What', render: (r) => sentence(r.type) }, { key: 'a', header: 'By', render: (r) => r.actor }]} />
    </>
  )
}

function Invoices() {
  const found = useData<Paged>('subscription-invoices?page_size=50')
  return (
    <Card>
      <Loaded from={found}>
        {(d) => <Mini empty="No invoices yet." head={['Number', 'For', 'Due', ['Amount'], ['Paid'], '']} rows={d.results.map((i) => [i.number, i.description, <Day key="d" v={i.due_at} />, <Money key="a" v={i.amount} currency={i.currency} />, <Money key="p" v={i.payments.reduce((s: number, p: Row) => s + Number(p.amount), 0)} currency={i.currency} />, <Status key="s" v={i.status} />])} />}
      </Loaded>
    </Card>
  )
}
