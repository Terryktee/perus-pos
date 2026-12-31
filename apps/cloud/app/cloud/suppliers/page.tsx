'use client'

import { api, useData } from '@/lib/api'
import type { Paged, Row } from '@/lib/api'
import { useCan } from '@/lib/session'
import { PAYMENT_LABELS } from '@/lib/format'
import { PageHeader } from '@/components/ui/feedback'
import { Action } from '@/components/kit/form'
import { Facts, Loaded, Money, Records, sentence, When } from '@/components/kit/list'
import { Mini, onOff, paidWith, Part, variantField } from '@/components/kit/page'

export default function Suppliers() {
  return (
    <>
      <PageHeader title="Suppliers" description="Who you buy from, what they charge, and what you owe them." />
      <Records
        path="suppliers"
        noun="supplier"
        manage="cloud.manage_purchasing"
        search="Name, contact or phone"
        filters={[{ name: 'is_active', label: 'State', options: onOff, start: 'true' }]}
        blank={{ is_active: true }}
        fields={[
          { name: 'name', label: 'Name', required: true },
          { name: 'contact_name', label: 'Contact', half: true },
          { name: 'phone', label: 'Phone', type: 'tel', half: true },
          { name: 'email', label: 'Email', type: 'email', half: true },
          { name: 'tax_number', label: 'Tax number', half: true },
          { name: 'payment_terms', label: 'Payment terms', half: true, placeholder: '30 days' },
          { name: 'address', label: 'Address', type: 'textarea' },
          { name: 'is_active', label: 'Active', type: 'switch' },
        ]}
        columns={[
          { key: 'n', header: 'Name', render: (r) => <span className="font-medium">{r.name}</span> },
          { key: 'c', header: 'Contact', render: (r) => r.contact_name || '—' },
          { key: 'p', header: 'Phone', render: (r) => r.phone || '—' },
          { key: 't', header: 'Terms', render: (r) => r.payment_terms || '—' },
          { key: 'b', header: 'You owe', align: 'right', render: (r) => <Money v={r.balance_owed} /> },
        ]}
        detail={(r) => <Supplier s={r} />}
      />
    </>
  )
}

function Supplier({ s }: { s: Row }) {
  const may = useCan('cloud.manage_purchasing')
  const statement = useData<Paged>(may ? `suppliers/${s.id}/statement?page_size=50` : null)
  const products = useData<Paged>(`supplier-products?supplier=${s.id}&page_size=200`)
  const fields = [variantField(), { name: 'unit_cost', label: 'Price', type: 'number', half: true }, { name: 'supplier_sku', label: 'Their code', half: true }] as const
  return (
    <>
      <Facts items={[['You owe', <Money key="b" v={s.balance_owed} className="font-semibold" />], ['Terms', s.payment_terms], ['Contact', s.contact_name], ['Phone', s.phone], ['Email', s.email], ['Tax number', s.tax_number], ['Address', s.address]]} />
      <Part title="What they supply" action={may && <Action size="xs" label="Add" title="Add a product" fields={[...fields]} run={(b) => api('supplier-products', { body: { ...b, unit_cost: b.unit_cost ?? null, supplier: s.id } })} refresh={['supplier-products']} />}>
        <Loaded from={products}>
          {(d) => (
            <Mini
              head={['Product', 'Their code', ['Price'], '']}
              rows={d.results.map((p) => [p.variant_name, p.supplier_sku || '—', <Money key="c" v={p.unit_cost} />, may && <Action key="x" size="xs" variant="ghost" label="Remove" text={`Remove ${p.variant_name} from this supplier?`} run={() => api(`supplier-products/${p.id}`, { method: 'DELETE' })} refresh={['supplier-products']} />])}
            />
          )}
        </Loaded>
      </Part>
      {may && (
        <Part
          title="Account"
          action={<Action size="xs" label="Record a payment" fields={[{ name: 'amount', label: 'Amount', type: 'money', required: true, half: true }, { name: 'method', label: 'Paid with', type: 'select', required: true, half: true, options: paidWith }, { name: 'reference', label: 'Reference' }]} initial={{ amount: Number(s.balance_owed) > 0 ? s.balance_owed : '' }} run={(b) => api(`suppliers/${s.id}/payments`, { body: b })} done="Payment recorded" refresh={['suppliers']} />}
        >
          <Loaded from={statement}>{(d) => <Mini head={['Time', 'What', 'Reference', ['Amount']]} rows={d.results.map((e) => [<When key="t" v={e.created_at} />, sentence(e.type), e.reference || PAYMENT_LABELS[e.method as 'card'] || '—', <Money key="a" v={e.amount} />])} />}</Loaded>
        </Part>
      )}
    </>
  )
}
