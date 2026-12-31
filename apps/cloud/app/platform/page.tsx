'use client'

import Link from 'next/link'
import { Suspense, useState } from 'react'
import { api, changed, useData } from '@/lib/api'
import type { Paged, Row } from '@/lib/api'
import { signOut, useSession } from '@/lib/session'
import { ymd } from '@/lib/format'
import { useGate, Waiting } from '@/components/auth/frame'
import { PerusLogo } from '@/components/ui/brand'
import { Button } from '@/components/ui/button'
import { Drawer } from '@/components/ui/dialog'
import { EmptyState } from '@/components/ui/feedback'
import { Action, InlineForm } from '@/components/kit/form'
import type { FieldDef } from '@/components/kit/form'
import { Day, Facts, List, Loaded, Money, Records, sentence, Status, When } from '@/components/kit/list'
import { Mini, Page, Part } from '@/components/kit/page'
import { Conversation, PRIORITY, sendWithFiles, TICKET_ABOUT, TICKET_STATE } from '@/components/kit/ticket'

const FEATURES = [['intelligence', 'Intelligence'], ['messaging', 'WhatsApp, SMS and email'], ['integrations', 'API and webhooks'], ['fiscalisation', 'ZIMRA fiscalisation'], ['restaurant', 'Restaurant tools'], ['priority_support', 'Priority support']] as const
const INDUSTRY = [['retail', 'Retail'], ['restaurant', 'Restaurant'], ['boutique', 'Boutique']] as const

export default function PlatformPage() {
  return (
    <Suspense fallback={<Waiting unreachable={false} />}>
      <Platform />
    </Suspense>
  )
}

/** For the people of Perus: customers' subscriptions, questions, news and the state of the service */
function Platform() {
  const gate = useGate('/platform')
  const user = useSession((s) => s.user)
  if (!gate.ready || !user) return <Waiting unreachable={gate.unreachable} />
  return (
    <div className="min-h-dvh bg-canvas">
      <header className="flex h-14 items-center justify-between gap-3 border-b border-line bg-surface px-5">
        <PerusLogo subtitle="Staff" />
        <span className="flex gap-2">
          {user.memberships.length > 0 && <Link href="/cloud" className="inline-flex h-8 items-center rounded-md border border-line-strong px-3 text-xs font-medium hover:bg-ink-50">Perus Cloud</Link>}
          <Button size="sm" variant="outline" onClick={() => void signOut()}>Sign out</Button>
        </span>
      </header>
      <main className="mx-auto max-w-[1440px] px-5 py-5">
        {user.is_platform_staff ? (
          <Page
            title="Perus staff"
            tabs={[
              { key: 'tickets', label: 'Questions', body: () => <Tickets /> },
              { key: 'subscriptions', label: 'Subscriptions', body: () => <Subscriptions /> },
              { key: 'invoices', label: 'Invoices', body: () => <Invoices /> },
              { key: 'plans', label: 'Plans', body: () => <Plans /> },
              { key: 'news', label: 'Announcements', body: () => <News /> },
              { key: 'status', label: 'Incidents', body: () => <Incidents /> },
              { key: 'guides', label: 'Guides', body: () => <Guides /> },
              { key: 'catalogue', label: 'Shared catalogue', body: () => <Catalogue /> },
            ]}
          />
        ) : (
          <EmptyState title="Only for the staff of Perus" />
        )}
      </main>
    </div>
  )
}

function Tickets() {
  const me = useSession((s) => s.user!.id)
  const [open, setOpen] = useState<string>()
  const found = useData<Row>(open ? `platform/tickets/${open}` : null)
  const [sent, setSent] = useState(0)
  const patch = (body: Row) => api(`platform/tickets/${open}`, { method: 'PATCH', body })
  return (
    <>
      <List
        path="platform/tickets"
        search="Subject, text or business"
        filters={[{ name: 'status', label: 'State', options: TICKET_STATE }, { name: 'priority', label: 'Priority', options: PRIORITY }, { name: 'category', label: 'About', options: TICKET_ABOUT }, { name: 'assignee', label: 'Whose', options: [[me, 'Mine']] }]}
        empty={{ title: 'No questions' }}
        onOpen={(r) => setOpen(r.id)}
        columns={[
          { key: 'n', header: 'Number', render: (r) => `#${r.number}` },
          { key: 's', header: 'Subject', render: (r) => <span className="font-medium">{r.subject}</span> },
          { key: 'b', header: 'Business', render: (r) => r.business_name },
          { key: 'p', header: 'Priority', render: (r) => <Status v={r.priority} /> },
          { key: 'a', header: 'With', render: (r) => r.assignee_name || 'Nobody' },
          { key: 'c', header: 'Asked', render: (r) => <When v={r.created_at} /> },
          { key: 'x', header: 'State', render: (r) => <Status v={r.status} /> },
        ]}
      />
      {open && (
        <Drawer open onClose={() => setOpen(undefined)} title={found.data ? `#${found.data.number} ${found.data.subject}` : 'Question'}>
          <Loaded from={found}>
            {(t) => (
              <>
                <Facts items={[['Business', t.business_name], ['Asked by', t.opened_by_name], ['State', <Status key="s" v={t.status} />], ['Priority', <Status key="p" v={t.priority} />], ['With', t.assignee_name || 'Nobody'], ['First answer', <When key="f" v={t.first_response_at} />]]} />
                <div className="my-4 flex flex-wrap gap-2">
                  {t.assignee !== me && <Action label="Take it" run={() => patch({ assignee: me })} refresh={['platform/tickets']} />}
                  <Action label="Change" fields={[{ name: 'status', label: 'State', type: 'select', required: true, options: TICKET_STATE }, { name: 'priority', label: 'Priority', type: 'select', required: true, options: PRIORITY }, { name: 'category', label: 'About', type: 'select', required: true, options: TICKET_ABOUT }]} initial={t} run={patch} done="Changed" refresh={['platform/tickets']} />
                  {t.status !== 'resolved' && <Action label="Solve" variant="primary" fields={[{ name: 'resolution', label: 'The solution, for the customer', type: 'textarea', required: true }]} run={(b) => patch({ ...b, status: 'resolved' })} done="Solved" refresh={['platform/tickets']} />}
                </div>
                <Conversation messages={t.messages} base={`platform/tickets/${t.id}`} />
                <div className="mt-5 border-t border-line pt-4">
                  <InlineForm
                    key={sent}
                    submitLabel="Send"
                    fields={[{ name: 'body', label: 'Answer', type: 'textarea', required: true }, { name: 'internal', label: 'Note for colleagues only', type: 'switch' }, { name: 'file', label: 'File', type: 'file' }]}
                    onSubmit={async (b) => {
                      await sendWithFiles(`platform/tickets/${t.id}/reply`, b)
                      await changed('platform/tickets')
                      setSent((n) => n + 1)
                    }}
                  />
                </div>
                <Part title="History"><Mini head={['Time', 'Who', 'What']} rows={t.events.map((e: Row) => [<When key="t" v={e.created_at} />, e.actor, <span key="c" className="font-mono text-xs">{JSON.stringify(e.change)}</span>])} /></Part>
              </>
            )}
          </Loaded>
        </Drawer>
      )}
    </>
  )
}

function Subscriptions() {
  const [open, setOpen] = useState<Row>()
  const plans = useData<Paged>('platform/plans?page_size=200')
  const history = useData<Paged>(open ? `platform/subscriptions/${open.id}/history?page_size=50` : null)
  const options = plans.data?.results.map((p) => [p.id, p.name] as const) ?? []
  const act = (path: string) => async (b: Row) => setOpen(await api(`platform/subscriptions/${open!.id}/${path}`, { body: Object.fromEntries(Object.entries(b).filter(([, v]) => v !== null && v !== '')) }))
  return (
    <>
      <List
        path="platform/subscriptions"
        search="Business"
        filters={[{ name: 'status', label: 'State', options: ['trialing', 'active', 'grace', 'expired', 'cancelled'].map((s) => [s, sentence(s)] as const) }, { name: 'plan', label: 'Plan', options }]}
        empty={{ title: 'No subscriptions yet' }}
        onOpen={setOpen}
        columns={[
          { key: 'b', header: 'Business', render: (r) => <span className="font-medium">{r.business_name}</span> },
          { key: 'p', header: 'Plan', render: (r) => r.plan.name },
          { key: 'i', header: 'Paid per', render: (r) => sentence(r.interval) },
          { key: 'e', header: 'Until', render: (r) => <Day v={r.period_end} /> },
          { key: 'f', header: 'Limits', render: (r) => (r.enforced ? 'Kept' : 'Not kept') },
          { key: 's', header: 'State', render: (r) => <Status v={r.status} /> },
        ]}
      />
      {open && (
        <Drawer open onClose={() => setOpen(undefined)} title={open.business_name}>
          <Facts items={[['Plan', open.plan.name], ['State', <Status key="s" v={open.status} />], ['Until', <Day key="e" v={open.period_end} />], ['Next plan', open.next_plan?.name], ['Limits', open.enforced ? 'Kept' : 'Not kept']]} />
          <div className="my-4 flex flex-wrap gap-2">
            <Action label="Change plan" fields={[{ name: 'plan', label: 'Plan', type: 'select', required: true, options }, { name: 'interval', label: 'Paid per', type: 'select', required: true, options: [['month', 'Month'], ['year', 'Year']] }]} initial={{ plan: open.plan.id, interval: open.interval }} run={act('change-plan')} done="Changed" refresh={['platform']} />
            <Action label="Correct" text="For an agreement made outside Perus. The reason is kept in the history." fields={[{ name: 'reason', label: 'Reason', required: true }, { name: 'period_end', label: 'Paid until', type: 'datetime' }, { name: 'enforced', label: 'Keep to the limits of the plan', type: 'switch' }]} initial={open} run={act('adjust')} done="Corrected" refresh={['platform']} />
          </div>
          <Part title="History"><Loaded from={history}>{(d) => <Mini head={['Time', 'What', 'By']} rows={d.results.map((e) => [<When key="t" v={e.created_at} />, sentence(e.type), e.actor])} />}</Loaded></Part>
        </Drawer>
      )}
    </>
  )
}

function Invoices() {
  const paid = (i: Row) => i.payments.reduce((s: number, p: Row) => s + Number(p.amount), 0)
  return (
    <List
      path="platform/invoices"
      search="Number or business"
      filters={[{ name: 'status', label: 'State', options: [['open', 'Open'], ['paid', 'Paid'], ['void', 'Void']] }]}
      empty={{ title: 'No invoices yet' }}
      columns={[
        { key: 'n', header: 'Number', render: (r) => <span className="font-medium">{r.number}</span> },
        { key: 'b', header: 'Business', render: (r) => r.business_name },
        { key: 'd', header: 'For', render: (r) => r.description },
        { key: 'u', header: 'Due', render: (r) => <Day v={r.due_at} /> },
        { key: 'a', header: 'Amount', align: 'right', render: (r) => <Money v={r.amount} currency={r.currency} /> },
        { key: 'p', header: 'Paid', align: 'right', render: (r) => <Money v={paid(r)} currency={r.currency} /> },
        { key: 's', header: 'State', render: (r) => <Status v={r.status} /> },
        { key: 'x', header: '', render: (r) => r.status === 'open' && <Action size="xs" label="Record a payment" fields={[{ name: 'amount', label: 'Amount', type: 'money', required: true, half: true }, { name: 'method', label: 'Paid with', type: 'select', required: true, half: true, options: [['bank', 'Bank transfer'], ['cash', 'Cash'], ['ecocash', 'EcoCash'], ['paynow', 'Paynow'], ['card', 'Card'], ['other', 'Other']] }, { name: 'reference', label: 'Reference', required: true, half: true }, { name: 'received_on', label: 'Received on', type: 'date', required: true, half: true }]} initial={{ amount: (Number(r.amount) - paid(r)).toFixed(2), received_on: ymd(new Date()) }} run={(b) => api(`platform/invoices/${r.id}/record-payment`, { body: b })} done="Recorded" refresh={['platform']} /> },
      ]}
    />
  )
}

/* Records asks for a permission of a business, which staff do not need; the API checks for staff itself. */
function Staff({ path, noun, fields, columns, blank, extra, search, note }: { path: string; noun: string; fields: FieldDef[]; columns: Parameters<typeof Records>[0]['columns']; blank?: Row; extra?: (r: Row) => React.ReactNode; search?: string; note?: string }) {
  return <Records path={path} noun={noun} fields={fields} columns={extra ? [...columns, { key: 'act', header: '', render: extra }] : columns} blank={blank} manage="staff" search={search} empty={note} />
}

function Plans() {
  const number = (name: string, label: string): FieldDef => ({ name, label, type: 'number', step: '1', half: true })
  return (
    <Staff
      path="platform/plans"
      noun="plan"
      note="Prices and limits are decided here. Until a plan is published, nothing is limited."
      blank={{ currency: 'USD', trial_days: 14, grace_days: 7, is_active: true, features: [] }}
      fields={[{ name: 'name', label: 'Name', required: true, half: true }, { name: 'code', label: 'Code', required: true, half: true }, { name: 'description', label: 'Description' }, { name: 'monthly_price', label: 'Price per month', type: 'money', half: true }, { name: 'annual_price', label: 'Price per year', type: 'money', half: true }, number('trial_days', 'Trial (days)'), number('grace_days', 'Time to pay (days)'), ...(['locations', 'shops', 'devices', 'users'] as const).map((k) => ({ ...number(`max_${k}`, `Most ${k}`), hint: 'Empty: no limit' })), { name: 'features', label: 'Includes', type: 'checks', options: FEATURES }, { name: 'is_default', label: 'New businesses start with this plan', type: 'switch' }, { name: 'is_active', label: 'Offered', type: 'switch' }]}
      columns={[
        { key: 'n', header: 'Plan', render: (r) => <span className="font-medium">{r.name}</span> },
        { key: 'm', header: 'Per month', align: 'right', render: (r) => <Money v={r.monthly_price} currency={r.currency} /> },
        { key: 'y', header: 'Per year', align: 'right', render: (r) => <Money v={r.annual_price} currency={r.currency} /> },
        { key: 'l', header: 'Limits', render: (r) => ['locations', 'shops', 'devices', 'users'].map((k) => `${r[`max_${k}`] ?? '∞'} ${k}`).join(', ') },
        { key: 'd', header: 'Default', render: (r) => (r.is_default ? 'Yes' : 'No') },
        { key: 's', header: 'State', render: (r) => <Status v={r.is_active ? 'active' : 'off'} /> },
      ]}
    />
  )
}

function News() {
  return (
    <Staff
      path="platform/announcements"
      noun="announcement"
      blank={{ category: 'feature', industries: [] }}
      fields={[{ name: 'title', label: 'Title', required: true }, { name: 'body', label: 'Text', type: 'textarea', required: true }, { name: 'category', label: 'About', type: 'select', required: true, half: true, options: ['feature', 'integration', 'service', 'maintenance', 'subscription', 'security'].map((c) => [c, sentence(c)] as const) }, { name: 'link', label: 'Link', half: true }, { name: 'industries', label: 'For', type: 'checks', options: INDUSTRY, hint: 'None chosen: everyone.' }, { name: 'publish_at', label: 'Publish at', type: 'datetime', half: true, hint: 'Empty: when you choose Publish.' }, { name: 'by_email', label: 'Send by email as well', type: 'switch', hint: 'Only to people who want news by email.' }]}
      columns={[
        { key: 't', header: 'Title', render: (r) => <span className="font-medium">{r.title}</span> },
        { key: 'c', header: 'About', render: (r) => sentence(r.category) },
        { key: 'p', header: 'Published', render: (r) => <When v={r.published_at} /> },
        { key: 'r', header: 'Receivers', align: 'right', render: (r) => r.recipients },
      ]}
      extra={(r) => !r.published_at && <Action size="xs" variant="primary" label="Publish" text="It goes to everyone it is for, and cannot be taken back." run={() => api(`platform/announcements/${r.id}/publish`, { method: 'POST' })} done="Published" refresh={['platform/announcements']} />}
    />
  )
}

function Incidents() {
  return (
    <Staff
      path="platform/incidents"
      noun="incident"
      blank={{ impact: 'degraded', starts_at: new Date().toISOString() }}
      fields={[{ name: 'title', label: 'Title', required: true }, { name: 'impact', label: 'Effect', type: 'select', required: true, half: true, options: [['degraded', 'Slow or partly down'], ['outage', 'Down'], ['maintenance', 'Maintenance']] }, { name: 'component', label: 'Part', half: true, placeholder: 'Payments' }, { name: 'body', label: 'What customers should know', type: 'textarea' }, { name: 'starts_at', label: 'From', type: 'datetime', required: true, half: true }, { name: 'resolved_at', label: 'Solved at', type: 'datetime', half: true }]}
      columns={[
        { key: 't', header: 'Title', render: (r) => <span className="font-medium">{r.title}</span> },
        { key: 'i', header: 'Effect', render: (r) => <Status v={r.impact} tone={r.impact === 'maintenance' ? 'info' : undefined} /> },
        { key: 'f', header: 'From', render: (r) => <When v={r.starts_at} /> },
        { key: 'u', header: 'Solved', render: (r) => <When v={r.resolved_at} /> },
      ]}
      extra={(r) => !r.resolved_at && <Action size="xs" label="Solved now" run={() => api(`platform/incidents/${r.id}`, { method: 'PATCH', body: { resolved_at: new Date().toISOString() } })} refresh={['platform/incidents', 'system-status']} />}
    />
  )
}

function Guides() {
  return (
    <Staff
      path="platform/articles"
      noun="guide"
      search="Title or text"
      blank={{ kind: 'guide', is_published: false, sort_order: 0 }}
      fields={[{ name: 'title', label: 'Title', required: true }, { name: 'slug', label: 'Address', required: true, half: true, placeholder: 'connect-a-till' }, { name: 'kind', label: 'Kind', type: 'select', required: true, half: true, options: [['guide', 'Guide'], ['faq', 'Question and answer'], ['troubleshooting', 'Solving a problem']] }, { name: 'topic', label: 'Topic', half: true }, { name: 'sort_order', label: 'Place in the list', type: 'number', step: '1', half: true }, { name: 'body', label: 'Text', type: 'textarea', required: true }, { name: 'is_published', label: 'Published', type: 'switch' }]}
      columns={[
        { key: 't', header: 'Title', render: (r) => <span className="font-medium">{r.title}</span> },
        { key: 'o', header: 'Topic', render: (r) => r.topic || '—' },
        { key: 'u', header: 'Changed', render: (r) => <When v={r.updated_at} /> },
        { key: 's', header: 'State', render: (r) => <Status v={r.is_published ? 'published' : 'draft'} /> },
      ]}
    />
  )
}

function Catalogue() {
  const base: FieldDef[] = [{ name: 'name', label: 'Name', required: true }, { name: 'brand', label: 'Brand', half: true }, { name: 'category', label: 'Category', half: true }, { name: 'manufacturer_reference', label: 'Number of the maker', half: true }, { name: 'image_url', label: 'Picture (address)', type: 'url', half: true }, { name: 'description', label: 'Description', type: 'textarea' }, { name: 'is_active', label: 'Shown', type: 'switch' }]
  return (
    <Records
      path="global-catalogue"
      noun="product"
      manage="staff"
      search="Name, brand or barcode"
      blank={{ is_active: true, variants: [{}] }}
      fields={[...base, { name: 'variants', label: 'Barcodes', type: 'lines', fields: [{ name: 'barcode', label: 'Barcode', half: true }, { name: 'size', label: 'Size', half: true }, { name: 'color', label: 'Colour', half: true }] }]}
      editFields={base}
      columns={[
        { key: 'n', header: 'Name', render: (r) => <span className="font-medium">{r.name}</span> },
        { key: 'b', header: 'Brand', render: (r) => r.brand || '—' },
        { key: 'c', header: 'Category', render: (r) => r.category || '—' },
        { key: 'v', header: 'Barcodes', align: 'right', render: (r) => r.variants.length },
      ]}
    />
  )
}
