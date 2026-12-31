'use client'

import { useState } from 'react'
import { api, useData } from '@/lib/api'
import type { Row } from '@/lib/api'
import { Drawer } from '@/components/ui/dialog'
import { Action, useNames } from '@/components/kit/form'
import { Facts, List, Records, sentence, Status, When } from '@/components/kit/list'
import { Page, Part, shopField } from '@/components/kit/page'
import { AddWithSecret } from '@/components/kit/secret'
import { permissionLabel } from '@/lib/permissions'

const SCOPES = ['pos.sell', 'cloud.view_reports', 'cloud.manage_products', 'cloud.manage_inventory', 'cloud.manage_customers', 'cloud.manage_purchasing', 'cloud.manage_intelligence'].map((s) => [s, permissionLabel(s)] as const)

export default function Integrations() {
  return (
    <Page
      title="Integrations"
      description="Let other software read or change your data, and be told when something happens."
      tabs={[
        { key: 'keys', label: 'API keys', body: () => <Keys /> },
        { key: 'webhooks', label: 'Webhooks', body: () => <Webhooks /> },
        { key: 'deliveries', label: 'Deliveries', body: () => <Deliveries /> },
      ]}
    />
  )
}

function Keys() {
  const shop = useNames('shops')
  return (
    <List
      path="api-keys"
      empty={{ title: 'No API keys', description: 'Make one for each program, with only the access it needs.' }}
      actions={
        <AddWithSecret
          label="Add API key"
          path="api-keys"
          fields={[{ name: 'name', label: 'Name of the program', required: true }, { name: 'scopes', label: 'May use', type: 'checks', options: SCOPES, required: true }, shopField({ required: false, half: true, hint: 'None: every shop.' }), { name: 'expires_at', label: 'Valid until', type: 'datetime', half: true }]}
          pick={(a) => a.key}
          title="Your new API key"
          note="Copy it now. It is not shown again."
        />
      }
      columns={[
        { key: 'n', header: 'Name', render: (r) => <span className="font-medium">{r.name}</span> },
        { key: 'p', header: 'Starts with', render: (r) => <span className="font-mono text-xs">{r.prefix}…</span> },
        { key: 's', header: 'May use', render: (r) => <span className="text-xs">{r.scopes.map(permissionLabel).join(', ')}</span> },
        { key: 'h', header: 'Shop', render: (r) => (r.shop ? shop(r.shop) : 'Every shop') },
        { key: 'u', header: 'Last used', render: (r) => <When v={r.last_used_at} /> },
        { key: 'x', header: '', render: (r) => (r.revoked_at ? <Status v="revoked" /> : <Action size="xs" label="Revoke" title={`Revoke ${r.name}?`} text="The program that uses this key loses access at once." variant="danger" run={() => api(`api-keys/${r.id}`, { method: 'DELETE' })} done="Revoked" refresh={['api-keys']} />) },
      ]}
    />
  )
}

function Webhooks() {
  const events = useData<string[]>('webhook-endpoints/events')
  const fields = [{ name: 'url', label: 'Address', type: 'url', required: true, placeholder: 'https://…' }, { name: 'description', label: 'Description' }, { name: 'events', label: 'Tell it about', type: 'checks', required: true, options: events.data?.map((e) => [e, sentence(e)] as const) ?? [] }, { name: 'is_active', label: 'Active', type: 'switch' }] as const
  return (
    <Records
      path="webhook-endpoints"
      noun="webhook"
      manage="cloud.manage_integrations"
      create={false}
      remove
      detailTitle={(r) => r.url}
      fields={[...fields]}
      empty="Perus sends a signed message to your address when something happens."
      actions={<AddWithSecret label="Add webhook" path="webhook-endpoints" fields={[...fields]} initial={{ is_active: true }} pick={(a) => a.secret} title="Signing secret" note="Your software checks the X-Perus-Signature of each message with it. It is not shown again." />}
      columns={[
        { key: 'u', header: 'Address', render: (r) => <span className="break-all font-medium">{r.url}</span> },
        { key: 'e', header: 'Events', render: (r) => r.events.length },
        { key: 'f', header: 'Failures in a row', align: 'right', render: (r) => r.consecutive_failures },
        { key: 's', header: 'State', render: (r) => <span title={r.disabled_reason}><Status v={r.is_active ? 'active' : 'off'} /></span> },
      ]}
    />
  )
}

function Deliveries() {
  const [open, setOpen] = useState<Row>()
  return (
    <>
      <List
        path="webhook-deliveries"
        filters={[{ name: 'status', label: 'State', options: [['delivered', 'Delivered'], ['queued', 'Waiting'], ['failed', 'Failed']] }]}
        empty={{ title: 'Nothing sent yet' }}
        onOpen={setOpen}
        columns={[
          { key: 'e', header: 'Event', render: (r) => <span className="font-medium">{sentence(r.event)}</span> },
          { key: 'c', header: 'Made', render: (r) => <When v={r.created_at} /> },
          { key: 'a', header: 'Attempts', align: 'right', render: (r) => r.attempts },
          { key: 'r', header: 'Answer', render: (r) => r.response_status ?? r.error ?? '—' },
          { key: 's', header: 'State', render: (r) => <Status v={r.status} /> },
          { key: 'x', header: '', render: (r) => r.status === 'failed' && <Action size="xs" label="Send again" run={() => api(`webhook-deliveries/${r.id}/retry`, { method: 'POST' })} done="Sending again" refresh={['webhook-deliveries']} /> },
        ]}
      />
      {open && (
        <Drawer open onClose={() => setOpen(undefined)} title={sentence(open.event)}>
          <Facts items={[['State', <Status key="s" v={open.status} />], ['Answer', open.response_status], ['Problem', open.error], ['Next attempt', <When key="n" v={open.next_attempt_at} />]]} />
          <Part title="Message"><pre className="overflow-auto rounded-md border border-line bg-ink-50 p-3 text-xs">{JSON.stringify(open.payload, null, 2)}</pre></Part>
        </Drawer>
      )}
    </>
  )
}
