'use client'

import { api, useData } from '@/lib/api'
import type { Paged, Row } from '@/lib/api'
import { useCan, useIndustryKey } from '@/lib/session'
import { INDUSTRIES } from '@/lib/industry'
import { PAYMENT_LABELS } from '@/lib/format'
import { Badge } from '@/components/ui/badge'
import { PageHeader } from '@/components/ui/feedback'
import { Action, useNames } from '@/components/kit/form'
import { Facts, Loaded, Money, Records, sentence, Status, When } from '@/components/kit/list'
import { Mini, onOff, paidWith, Part } from '@/components/kit/page'

export default function Customers() {
  const { terms } = INDUSTRIES[useIndustryKey()]
  return (
    <>
      <PageHeader title={`${terms.customer}s`} description="Accounts, loyalty points and what each person agreed to receive." />
      <Records
        path="customers"
        noun={terms.customer.toLowerCase()}
        manage="cloud.manage_customers"
        search="Name, phone or email"
        filters={[{ name: 'credit_enabled', label: 'Account', options: [['true', 'Can buy on account'], ['false', 'Pays at once']] }, { name: 'is_active', label: 'State', options: onOff, start: 'true' }]}
        blank={{ is_active: true, credit_limit: '0.00' }}
        fields={[
          { name: 'name', label: 'Name', required: true },
          { name: 'phone', label: 'Phone', type: 'tel', half: true, hint: 'With country code for WhatsApp.' },
          { name: 'email', label: 'Email', type: 'email', half: true },
          { name: 'address', label: 'Address', type: 'textarea' },
          { name: 'tax_number', label: 'Tax number', half: true, hint: 'Printed on fiscal receipts.' },
          { name: 'price_list', label: 'Price list', type: 'ref', from: 'price-lists', half: true },
          { name: 'credit_enabled', label: 'Can buy on account', type: 'switch' },
          { name: 'credit_limit', label: 'May owe at most', type: 'money', half: true, show: (v) => v.credit_enabled },
          { name: 'notes', label: 'Notes', type: 'textarea' },
          { name: 'is_active', label: 'Active', type: 'switch' },
        ]}
        columns={[
          { key: 'n', header: 'Name', render: (r) => <span className="font-medium">{r.name}</span> },
          { key: 'p', header: 'Phone', render: (r) => r.phone || '—' },
          { key: 'e', header: 'Email', render: (r) => r.email || '—' },
          { key: 'l', header: 'Points', align: 'right', render: (r) => <span className="tabular">{r.loyalty_points}</span> },
          { key: 'b', header: 'Owes', align: 'right', render: (r) => <Money v={r.balance} /> },
          { key: 'c', header: '', render: (r) => r.credit_enabled && <Badge tone="info">On account</Badge> },
        ]}
        detail={(r) => <Customer c={r} />}
      />
    </>
  )
}

const CHANNELS = ['whatsapp', 'sms', 'email'] as const

function Customer({ c }: { c: Row }) {
  const may = useCan('cloud.manage_customers')
  const list = useNames('price-lists')
  const statement = useData<Paged>(may ? `customers/${c.id}/statement?page_size=50` : null)
  const loyalty = useData<Paged>(may ? `customers/${c.id}/loyalty?page_size=50` : null)
  const consents = useData<Paged>(`customers/${c.id}/consents?page_size=100`)
  const now = (channel: string, purpose: string) => consents.data?.results.find((x) => x.channel === channel && x.purpose === purpose)
  return (
    <>
      <Facts items={[['Phone', c.phone], ['Email', c.email], ['Address', c.address], ['Tax number', c.tax_number], ['Price list', c.price_list ? list(c.price_list) : 'Normal prices'], ['Points', c.loyalty_points], ['Owes', <Money key="b" v={c.balance} className="font-semibold" />], ['May owe', c.credit_enabled ? <Money key="l" v={c.credit_limit} /> : 'Nothing'], ...(c.notes ? ([['Notes', c.notes]] as [string, string][]) : [])]} />
      {may && (
        <Part title="Account" action={<Action size="xs" label="Record a payment" fields={[{ name: 'amount', label: 'Amount', type: 'money', required: true, half: true }, { name: 'method', label: 'Paid with', type: 'select', required: true, half: true, options: paidWith }, { name: 'reference', label: 'Reference' }]} initial={{ amount: Number(c.balance) > 0 ? c.balance : '' }} run={(b) => api(`customers/${c.id}/payments`, { body: b })} done="Payment recorded" refresh={['customers']} />}>
          <Loaded from={statement}>{(d) => <Mini head={['Time', 'What', 'Reference', ['Amount']]} rows={d.results.map((e) => [<When key="t" v={e.created_at} />, sentence(e.type), e.reference || PAYMENT_LABELS[e.method as 'card'] || '—', <Money key="a" v={e.amount} />])} />}</Loaded>
        </Part>
      )}
      {may && (
        <Part title="Loyalty points" action={<Action size="xs" label="Change points" fields={[{ name: 'points', label: 'Points', type: 'number', step: '1', min: -1e9, required: true, hint: 'With a minus to take points away.' }, { name: 'reason', label: 'Reason', required: true }]} run={(b) => api(`customers/${c.id}/loyalty`, { body: b })} done="Points changed" refresh={['customers']} />}>
          <Loaded from={loyalty}>{(d) => <Mini head={['Time', 'What', ['Points']]} rows={d.results.map((e) => [<When key="t" v={e.created_at} />, e.reason || sentence(e.type), e.points])} />}</Loaded>
        </Part>
      )}
      <Part title="Agreed to receive">
        <Mini
          head={['Channel', 'Receipts and updates', 'Offers']}
          rows={CHANNELS.map((channel) => [
            sentence(channel),
            ...['transactional', 'marketing'].map((purpose) => {
              const x = now(channel, purpose)
              return (
                <span key={purpose} className="flex flex-col items-start gap-1">
                  <Status v={x ? (x.granted ? 'yes' : 'no') : 'not_asked'} tone={x?.granted ? 'success' : 'neutral'} />
                  <Action size="xs" variant="ghost" label={x?.granted ? 'Withdraw' : 'Record consent'} fields={[{ name: 'source', label: 'How did they tell you?', required: true, placeholder: 'In the shop' }]} run={(b) => api(`customers/${c.id}/consents`, { body: { ...b, channel, purpose, granted: !x?.granted } })} done="Saved" refresh={[`customers/${c.id}/consents`]} />
                </span>
              )
            }),
          ])}
        />
      </Part>
    </>
  )
}
