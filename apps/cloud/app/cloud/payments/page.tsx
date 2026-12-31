'use client'

import { useState } from 'react'
import { api, useData } from '@/lib/api'
import type { Row } from '@/lib/api'
import { useCan } from '@/lib/session'
import { PAYMENT_LABELS, rangeFromPreset } from '@/lib/format'
import { Badge } from '@/components/ui/badge'
import { Card, CardHeader } from '@/components/ui/card'
import { Drawer } from '@/components/ui/dialog'
import { AlertBanner } from '@/components/ui/feedback'
import { Action, InlineForm, useNames } from '@/components/kit/form'
import type { FieldDef } from '@/components/kit/form'
import { Facts, List, Loaded, Money, Records, sentence, Status, When } from '@/components/kit/list'
import { Mini, moments, Page, Part } from '@/components/kit/page'

export default function Payments() {
  const may = useCan('cloud.manage_payments')
  return (
    <Page
      title="Payments"
      description="Card and wallet payments. The money goes straight to your own account with the provider."
      tabs={[
        { key: 'intents', label: 'Requests', body: () => <Intents /> },
        { key: 'check', label: 'Check with the provider', show: may, body: () => <Reconcile /> },
        { key: 'unverified', label: 'To compare', show: may, body: () => <Unverified /> },
        { key: 'refunds', label: 'Refunds', show: may, body: () => <Refunds /> },
        { key: 'providers', label: 'Providers', show: may, body: () => <Providers /> },
      ]}
    />
  )
}

function Intents() {
  const shop = useNames('shops')
  const [open, setOpen] = useState<Row>()
  return (
    <>
      <List
        path="payment-intents"
        search="Reference or phone"
        filters={[{ name: 'status', label: 'State', options: ['pending', 'succeeded', 'failed', 'cancelled', 'review', 'refunded'].map((s) => [s, sentence(s)] as const) }, { name: 'method', label: 'Method', options: [['ecocash', 'EcoCash'], ['innbucks', 'InnBucks'], ['card', 'Card']] }]}
        empty={{ title: 'No payment requests yet', description: 'Connect a provider. The till then asks for the payment and waits for the confirmation.' }}
        onOpen={setOpen}
        columns={[
          { key: 'r', header: 'Reference', render: (r) => <span className="font-mono text-xs">{r.reference}</span> },
          { key: 't', header: 'Time', render: (r) => <When v={r.created_at} /> },
          { key: 'm', header: 'Method', render: (r) => PAYMENT_LABELS[r.method as 'card'] },
          { key: 's', header: 'Shop', render: (r) => shop(r.shop) },
          { key: 'a', header: 'Amount', align: 'right', render: (r) => <Money v={r.amount} currency={r.currency} /> },
          { key: 'x', header: 'State', render: (r) => <Status v={r.status} /> },
        ]}
      />
      {open && (
        <Drawer open onClose={() => setOpen(undefined)} title={open.reference}>
          <Facts items={[['Amount', <Money key="a" v={open.amount} currency={open.currency} />], ['State', <Status key="s" v={open.status} />], ['Method', PAYMENT_LABELS[open.method as 'card']], ['Phone', open.phone], ['Number at the provider', open.provider_reference], ['Confirmed', <When key="c" v={open.confirmed_at} />], ...(open.failure ? ([['Problem', open.failure]] as [string, string][]) : [])]} />
          <div className="mt-6 border-t border-line pt-4">
            <Action label="Ask the provider again" run={async () => setOpen(await api(`payment-intents/${open.id}/refresh`, { method: 'POST' }))} done="Checked" refresh={['payment-intents']} />
          </div>
        </Drawer>
      )}
    </>
  )
}

function Reconcile() {
  const [result, setResult] = useState<Row>()
  const [initial] = useState(() => rangeFromPreset('7d'))
  return (
    <div className="grid items-start gap-4 lg:grid-cols-3">
      <Card>
        <CardHeader title="Check a period" description="Asks the provider about every payment and compares it with your sales." />
        <InlineForm
          submitLabel="Check now"
          initial={initial}
          fields={[{ name: 'from', label: 'From', type: 'date', required: true, half: true }, { name: 'to', label: 'To', type: 'date', required: true, half: true }]}
          onSubmit={async (b) => {
            const [start, end] = moments(b.from, b.to)
            setResult(await api('payments/reconcile', { body: { start, end } }))
          }}
        />
      </Card>
      {result && (
        <Card className="lg:col-span-2">
          <CardHeader title={result.issues.length ? `${result.issues.length} to look at` : 'Everything agrees'} description={`${result.checked} payments checked.`} />
          {result.unreachable > 0 && <AlertBanner className="mb-3" tone="warning" title={`The provider did not answer for ${result.unreachable} payments`} description="Try again later." />}
          <Facts className="mb-4" items={[['Confirmed payments', result.confirmed_count], ['Confirmed total', <Money key="t" v={result.confirmed_total} />]]} />
          {result.issues.length > 0 && <Mini head={['Reference', 'What is wrong', ['Amount']]} rows={result.issues.map((i: Row) => [<span key="r" className="font-mono text-xs">{i.reference}</span>, i.detail, <Money key="a" v={i.amount} />])} />}
        </Card>
      )}
    </div>
  )
}

/** Payments taken on a reference number: a person compares them with the statement */
function Unverified() {
  const found = useData<Row[]>('tender-reconciliation')
  const settle = (t: Row, matched: boolean) => (b: Row) => api('tender-reconciliation', { body: { tender: t.id, matched, note: b.note ?? '' } })
  return (
    <Card>
      <CardHeader title="Payments to compare with your statement" description="The till took these on a reference number because the provider could not confirm them." />
      <Loaded from={found}>
        {(rows) => (
          <Mini
            head={['Sale', 'Time', 'Method', 'Reference', ['Amount'], '']}
            empty="Nothing to compare."
            rows={rows.map((t) => [
              t.transaction_number, <When key="w" v={t.occurred_at} />, PAYMENT_LABELS[t.method as 'card'], <span key="r" className="font-mono text-xs">{t.reference || 'None'}</span>, <Money key="a" v={t.currency_amount} currency={t.currency} />,
              <span key="b" className="flex justify-end gap-1.5">
                <Action size="xs" variant="primary" label="Received" run={settle(t, true)} done="Marked as received" refresh={['tender-reconciliation']} />
                <Action size="xs" label="Not received" fields={[{ name: 'note', label: 'Note', required: true }]} run={settle(t, false)} done="Noted" refresh={['tender-reconciliation']} />
              </span>,
            ])}
          />
        )}
      </Loaded>
    </Card>
  )
}

function Refunds() {
  return (
    <>
      <AlertBanner className="mb-4" title="Some refunds you make yourself" description="Paynow has no way to refund from other software. Refund in its portal, then record it here." />
      <List
        path="payment-refunds"
        filters={[{ name: 'status', label: 'State', options: [['action_required', 'For you to do'], ['pending', 'With the provider'], ['succeeded', 'Done'], ['failed', 'Failed']] }]}
        empty={{ title: 'No refunds of card or wallet payments' }}
        columns={[
          { key: 't', header: 'Asked', render: (r) => <When v={r.created_at} /> },
          { key: 'a', header: 'Amount', align: 'right', render: (r) => <Money v={r.amount} /> },
          { key: 'p', header: 'Number at the provider', render: (r) => r.provider_reference || '—' },
          { key: 'n', header: 'Note', render: (r) => r.note || '—' },
          { key: 's', header: 'State', render: (r) => <Status v={r.status} /> },
          { key: 'x', header: '', render: (r) => r.status === 'action_required' && <Action size="xs" variant="primary" label="Record the result" fields={[{ name: 'succeeded', label: 'The money went back', type: 'switch' }, { name: 'provider_reference', label: 'Number at the provider' }, { name: 'note', label: 'Note' }]} initial={{ succeeded: true }} run={({ provider_reference, note, succeeded }) => api(`payment-refunds/${r.id}/complete`, { body: { succeeded, ...(provider_reference && { provider_reference }), ...(note && { note }) } })} done="Recorded" refresh={['payment-refunds']} /> },
        ]}
      />
    </>
  )
}

function Providers() {
  const known = useData<{ providers: Row[] }>('payments/providers')
  const all = known.data?.providers ?? []
  const about = (key: string) => all.find((p) => p.provider === key)
  const hidden = /key|password|token|pin|secret/
  const secrets = (show: (v: Row) => boolean) => all.flatMap((p) => [...p.fields, ...p.optional_fields].map((k: string): FieldDef => ({ name: `${p.provider}:${k}`, label: sentence(k), type: hidden.test(k) ? 'password' : 'text', required: p.fields.includes(k), half: true, show: (v) => v.provider === p.provider && show(v) })))
  const base: FieldDef[] = [
    { name: 'provider', label: 'Provider', type: 'select', required: true, half: true, options: all.map((p) => [p.provider, p.name]) },
    { name: 'name', label: 'Name', required: true, half: true },
  ]
  const rest: FieldDef[] = [
    { name: 'is_live', label: 'Real payments', type: 'switch', hint: 'Off: the test environment of the provider. No money moves.' },
    { name: 'priority', label: 'Order of use', type: 'number', step: '1', half: true, hint: 'The lowest is used first when two can take the same method.' },
    { name: 'is_active', label: 'Active', type: 'switch' },
  ]
  const send = ({ renew: _, ...b }: Row) => {
    const keys = Object.entries(b).filter(([k, v]) => k.startsWith(`${b.provider}:`) && v)
    return { ...Object.fromEntries(Object.entries(b).filter(([k]) => !k.includes(':'))), ...(keys.length > 0 && { credentials: Object.fromEntries(keys.map(([k, v]) => [k.split(':')[1], v])) }) }
  }
  return (
    <>
      <Records
        path="provider-accounts"
        noun="provider"
        manage="cloud.manage_payments"
        blank={{ is_live: false, is_active: true, priority: 1 }}
        empty="You need a merchant account with the provider first. They give you the keys."
        description="Keys are stored encrypted and never shown again."
        fields={[...base, ...secrets(() => true), ...rest]}
        editFields={[...base, { name: 'renew', label: 'Replace the keys', type: 'switch' }, ...secrets((v) => v.renew), ...rest]}
        prepare={send}
        columns={[
          { key: 'p', header: 'Provider', render: (r) => <span className="font-medium">{about(r.provider)?.name ?? r.provider}</span> },
          { key: 'n', header: 'Name', render: (r) => r.name },
          { key: 'm', header: 'Takes', render: (r) => about(r.provider)?.methods.map((x: 'card') => PAYMENT_LABELS[x]).join(', ') },
          { key: 'r', header: 'Refunds', render: (r) => (about(r.provider)?.refunds === 'api' ? 'From Perus' : 'In the portal of the provider') },
          { key: 'l', header: '', render: (r) => <Badge tone={r.is_live ? 'success' : 'warning'}>{r.is_live ? 'Real payments' : 'Test'}</Badge> },
          { key: 's', header: '', render: (r) => <Status v={r.is_active ? 'active' : 'off'} /> },
        ]}
      />
      <Part title="What can be connected">
        <Mini head={['Provider', 'Takes', 'Refunds', 'You need']} rows={all.map((p) => [p.name, p.methods.map((x: 'card') => PAYMENT_LABELS[x]).join(', '), p.refunds === 'api' ? 'From Perus' : 'In their portal', p.fields.map(sentence).join(', ')])} />
      </Part>
    </>
  )
}
