'use client'

import { useState } from 'react'
import { api, changed, url, useData } from '@/lib/api'
import type { Row } from '@/lib/api'
import { rangeFromPreset } from '@/lib/format'
import { Button } from '@/components/ui/button'
import { Card, CardHeader } from '@/components/ui/card'
import { Drawer } from '@/components/ui/dialog'
import { toast } from '@/components/ui/feedback'
import { Action, FormDrawer } from '@/components/kit/form'
import type { FieldDef } from '@/components/kit/form'
import { Facts, List, Loaded, Records, sentence, Status, When } from '@/components/kit/list'
import { customerField, Mini, moments, onOff, Page, Part } from '@/components/kit/page'

const CHANNELS = [['whatsapp', 'WhatsApp'], ['sms', 'SMS'], ['email', 'Email']] as const
const channel = (c: string) => CHANNELS.find(([k]) => k === c)?.[1] ?? c
const PURPOSE = [['transactional', 'Receipts and updates'], ['marketing', 'Offers']] as const

export default function Messages() {
  return (
    <Page
      title="Messages"
      description="Receipts, updates and offers by WhatsApp, SMS and email. Only customers who agreed receive them."
      tabs={[
        { key: 'sent', label: 'Messages', body: () => <Sent /> },
        { key: 'templates', label: 'Templates', body: () => <Templates /> },
        { key: 'channels', label: 'Channels', body: () => <Channels /> },
        { key: 'bounced', label: 'Bad addresses', body: () => <Bounced /> },
      ]}
    />
  )
}

function Bounced() {
  return (
    <>
      <p className="mb-3 text-sm text-ink-600">Mail to these addresses came back because they do not exist, so nothing more is sent to them. Correct the address of the customer. If the address was right after all, remove it here.</p>
      <List
        path="bounced-addresses"
        search="Address"
        empty={{ title: 'No bad addresses', description: 'An address appears here when a mail server says it does not exist.' }}
        columns={[
          { key: 'a', header: 'Address', render: (r) => <span className="font-medium">{r.address}</span> },
          { key: 'r', header: 'What the mail server said', render: (r) => <span className="line-clamp-2 max-w-md text-xs text-ink-600">{r.reason}</span> },
          { key: 'w', header: 'Since', render: (r) => <When v={r.created_at} /> },
          { key: 'x', header: '', render: (r) => <Action size="xs" variant="ghost" label="Remove" text={`Messages can be sent to ${r.address} again.`} run={() => api(`bounced-addresses/${r.id}`, { method: 'DELETE' })} done="Removed" refresh={['bounced-addresses']} /> },
        ]}
      />
    </>
  )
}

function Stats() {
  const [{ from, to }] = useState(() => rangeFromPreset('30d'))
  const [start, end] = moments(from, to)
  const found = useData(url('messages/stats', { start, end }))
  const states = ['queued', 'sent', 'delivered', 'read', 'failed', 'suppressed']
  return (
    <Card className="mb-4">
      <CardHeader title="Last 30 days" description="Held back: the customer did not agree, or has no address for the channel." />
      <Loaded from={found} rows={2}>
        {(d) => (
          <>
            <Mini head={['Channel', ...states.map((s): [string] => [s === 'suppressed' ? 'Held back' : sentence(s)])]} rows={Object.entries<Row>(d.channels).map(([c, n]) => [channel(c), ...states.map((s) => n[s] ?? 0)])} empty="Nothing sent yet." />
            {d.problems.length > 0 && (
              <Part title="Most common problems">
                <Mini head={['Channel', 'Problem', ['Times']]} rows={d.problems.map((p: Row) => [channel(p.channel), p.error || 'Unknown', p.n])} />
              </Part>
            )}
          </>
        )}
      </Loaded>
    </Card>
  )
}

function Sent() {
  const [open, setOpen] = useState<Row>()
  const [write, setWrite] = useState<'one' | 'many'>()
  const templates = useData('message-templates?is_active=true&page_size=200')
  const template: FieldDef = { name: 'template', label: 'Template', type: 'select', required: true, options: templates.data?.results.map((t: Row) => [t.id, `${t.name} (${channel(t.channel)})`]) ?? [] }
  /** One input for each {{value}} of the chosen template that Perus cannot fill in itself */
  const names = [...new Set<string>((templates.data?.results ?? []).flatMap((t: Row) => variables(t)))]
  const asks = names.map((n): FieldDef => ({ name: `v_${n}`, label: sentence(n), required: true, show: (v) => variables(templates.data?.results.find((t: Row) => t.id === v.template)).includes(n) }))
  const split = (b: Row) => [Object.fromEntries(Object.entries(b).filter(([k]) => !k.startsWith('v_'))), Object.fromEntries(Object.entries(b).filter(([k]) => k.startsWith('v_')).map(([k, v]) => [k.slice(2), v]))] as const
  return (
    <>
      <Stats />
      <List
        path="messages"
        search="Address or text"
        filters={[{ name: 'channel', label: 'Channel', options: CHANNELS }, { name: 'status', label: 'State', options: ['queued', 'sent', 'delivered', 'read', 'failed', 'suppressed'].map((s) => [s, s === 'suppressed' ? 'Held back' : sentence(s)] as const) }]}
        empty={{ title: 'Nothing sent yet', description: 'Connect a channel, write a template, then send.' }}
        actions={
          <>
            <Button size="sm" variant="outline" onClick={() => setWrite('many')}>Send to several</Button>
            <Button size="sm" variant="primary" onClick={() => setWrite('one')}>Send a message</Button>
          </>
        }
        onOpen={setOpen}
        columns={[
          { key: 't', header: 'Time', render: (r) => <When v={r.created_at} /> },
          { key: 'c', header: 'Channel', render: (r) => channel(r.channel) },
          { key: 'r', header: 'To', render: (r) => <span className="font-medium">{r.recipient || 'No address'}</span> },
          { key: 'b', header: 'Message', render: (r) => <span className="line-clamp-1 max-w-sm text-xs text-ink-600">{r.subject || r.body}</span> },
          { key: 's', header: 'State', render: (r) => <Status v={r.status === 'suppressed' ? 'held_back' : r.status} tone={r.status === 'suppressed' ? 'warning' : undefined} /> },
        ]}
      />
      {open && (
        <Drawer open onClose={() => setOpen(undefined)} title={`${channel(open.channel)} to ${open.recipient || 'no address'}`}>
          <Facts items={[['State', <Status key="s" v={open.status} />], ['Kind', PURPOSE.find(([k]) => k === open.purpose)?.[1]], ['Attempts', open.attempts], ['Sent', <When key="w" v={open.sent_at} />], ...(open.error ? ([['Problem', open.error]] as [string, string][]) : [])]} />
          <Part title="Message">
            {open.subject && <p className="mb-1 text-sm font-medium">{open.subject}</p>}
            <p className="whitespace-pre-wrap rounded-md border border-line bg-ink-50 p-3 text-sm">{open.body}</p>
          </Part>
          <Part title="What happened"><Mini head={['Time', 'State']} rows={open.events.map((e: Row) => [<When key="t" v={e.created_at} />, sentence(e.status)])} /></Part>
        </Drawer>
      )}
      {write && (
        <FormDrawer
          title={write === 'one' ? 'Send a message' : 'Send to several customers'}
          submitLabel="Send"
          fields={[template, write === 'one' ? customerField({ required: true }) : customerField({ name: 'customers', label: 'Customers', type: 'finds', required: true }), ...asks]}
          onClose={() => setWrite(undefined)}
          onSubmit={async (b) => {
            const [body, vars] = split(b)
            const r = await api(write === 'one' ? 'messages' : 'messages/broadcast', { body: { ...body, variables: vars } })
            if (write === 'one' && r.status === 'suppressed') throw new Error(r.error)
            toast('On its way', write === 'many' ? `${r.queued} to send, ${r.suppressed} held back.` : undefined)
            await changed('messages')
          }}
        />
      )}
    </>
  )
}
const variables = (t?: Row) => [...new Set([...`${t?.subject ?? ''} ${t?.body ?? ''}`.matchAll(/{{\s*(\w+)\s*}}/g)].map((m) => m[1]!))].filter((n) => n !== 'customer_name' && n !== 'business_name')

function Templates() {
  return (
    <Records
      path="message-templates"
      noun="template"
      manage="cloud.manage_messaging"
      search="Name or text"
      filters={[{ name: 'channel', label: 'Channel', options: CHANNELS }, { name: 'is_active', label: 'State', options: onOff }]}
      remove
      blank={{ channel: 'whatsapp', purpose: 'transactional', language: 'en', is_active: true }}
      fields={[
        { name: 'name', label: 'Name', required: true },
        { name: 'channel', label: 'Channel', type: 'select', required: true, half: true, options: CHANNELS },
        { name: 'purpose', label: 'Kind', type: 'select', required: true, half: true, options: PURPOSE, hint: 'Offers need a separate agreement.' },
        { name: 'subject', label: 'Subject', show: (v) => v.channel === 'email' },
        { name: 'body', label: 'Text', type: 'textarea', required: true, hint: 'Perus fills in {{customer_name}} and {{business_name}}, and for receipts {{receipt_number}}, {{total}} and {{receipt}}.' },
        { name: 'provider_name', label: 'Name of the template at Meta', half: true, show: (v) => v.channel === 'whatsapp', hint: 'WhatsApp only sends templates Meta approved.' },
        { name: 'language', label: 'Language code', half: true, show: (v) => v.channel === 'whatsapp' },
        { name: 'is_active', label: 'Active', type: 'switch' },
      ]}
      columns={[
        { key: 'n', header: 'Name', render: (r) => <span className="font-medium">{r.name}</span> },
        { key: 'c', header: 'Channel', render: (r) => channel(r.channel) },
        { key: 'p', header: 'Kind', render: (r) => PURPOSE.find(([k]) => k === r.purpose)?.[1] },
        { key: 'b', header: 'Text', render: (r) => <span className="line-clamp-1 max-w-md text-xs text-ink-600">{r.body}</span> },
        { key: 's', header: 'State', render: (r) => <Status v={r.is_active ? 'active' : 'off'} /> },
      ]}
    />
  )
}

const KEYS: Record<string, [string, string, boolean?][]> = {
  whatsapp: [['phone_number_id', 'Phone number ID'], ['access_token', 'Access token', true], ['app_secret', 'App secret', true], ['verify_token', 'Verify token (you choose it)', true]],
  email: [['host', 'Mail server'], ['port', 'Port'], ['username', 'User name'], ['password', 'Password', true], ['from_email', 'Send from'], ['bounce_host', 'Server for mail that comes back (IMAP, may be empty)']],
  sms: [['account_sid', 'Account SID'], ['auth_token', 'Auth token', true], ['sender', 'Send from (number or name)']],
}
function Channels() {
  const secrets = Object.entries(KEYS).flatMap(([c, keys]) => keys.map(([k, label, hidden]): FieldDef => ({ name: `${c}:${k}`, label, half: true, type: hidden ? 'password' : 'text', show: (v) => v.channel === c && (!v.id || v.renew) })))
  const send = ({ renew, ...b }: Row) => {
    const mine = Object.entries(b).filter(([k, v]) => k.startsWith(`${b.channel}:`) && v)
    const rest = Object.fromEntries(Object.entries(b).filter(([k]) => !k.includes(':')))
    return { ...rest, ...((mine.length > 0 || renew) && { credentials: Object.fromEntries(mine.map(([k, v]) => [k.split(':')[1], v])) }) }
  }
  const base: FieldDef[] = [
    { name: 'channel', label: 'Channel', type: 'select', required: true, half: true, options: CHANNELS },
    { name: 'name', label: 'Name', required: true, half: true },
    { name: 'sender', label: 'Shown as', half: true, hint: 'The number or address customers see.' },
  ]
  const last: FieldDef = { name: 'is_active', label: 'Active', type: 'switch' }
  return (
    <Records
      path="channel-accounts"
      noun="channel"
      manage="cloud.manage_messaging"
      empty="Email works at once through the server of Perus. WhatsApp and SMS need your own account with Meta and Twilio."
      description="The keys come from your account with Meta (WhatsApp), Twilio (SMS) or your mail provider. They are stored encrypted and never shown again."
      blank={{ channel: 'whatsapp', is_active: true }}
      fields={[...base, ...secrets, last]}
      editFields={[...base, { name: 'renew', label: 'Replace the keys', type: 'switch' }, ...secrets.map((f) => ({ ...f, show: (v: Row) => v.renew && v.channel === f.name.split(':')[0] })), last]}
      prepare={send}
      columns={[
        { key: 'c', header: 'Channel', render: (r) => <span className="font-medium">{channel(r.channel)}</span> },
        { key: 'n', header: 'Name', render: (r) => r.name },
        { key: 'f', header: 'Shown as', render: (r) => r.sender || '—' },
        { key: 's', header: 'State', render: (r) => <Status v={r.is_active ? 'active' : 'off'} /> },
      ]}
    />
  )
}
