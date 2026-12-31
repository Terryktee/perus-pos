'use client'

import { useRouter, useSearchParams } from 'next/navigation'
import { useState } from 'react'
import { api } from '@/lib/api'
import type { Row } from '@/lib/api'
import { useCan } from '@/lib/session'
import { useScope } from '@/components/shell/cloud-shell'
import { Badge } from '@/components/ui/badge'
import { Action, useNames } from '@/components/kit/form'
import { List, Money, sentence, Status, When } from '@/components/kit/list'
import { moments, Page } from '@/components/kit/page'
import { flagText, Sale } from '@/components/kit/sale'

export default function Sales() {
  const approve = useCan('pos.approve')
  const orders = useCan('pos.sell')
  return (
    <Page
      title="Sales"
      description="Every sale, refund, exchange and void of every till."
      tabs={[
        { key: 'all', label: 'Sales', body: () => <Transactions /> },
        { key: 'carts', label: 'Held & quotations', show: orders, body: () => <Carts /> },
        { key: 'approvals', label: 'Approvals', show: approve || orders, body: () => <Approvals /> },
      ]}
    />
  )
}

function Transactions() {
  const { shop, location, start, end } = useScope()
  const [from, to] = moments(start, end)
  const params = useSearchParams()
  const router = useRouter()
  const [picked, setOpen] = useState<string>()
  const open = picked ?? params.get('id') ?? undefined
  return (
    <>
      <List
        path="transactions"
        query={{ shop, shop__location: location, occurred_at__gte: from, occurred_at__lt: to }}
        search="Receipt number"
        filters={[
          { name: 'kind', label: 'Type', options: [['sale', 'Sales'], ['refund', 'Refunds'], ['exchange', 'Exchanges'], ['void', 'Voids']] },
          { name: 'was_offline', label: 'Recorded', options: [['true', 'Offline'], ['false', 'With a connection']] },
        ]}
        empty={{ title: 'No sales in this period', description: 'Choose another period in the top bar.' }}
        onOpen={(r) => setOpen(r.id)}
        columns={[
          { key: 'n', header: 'Number', render: (r) => <span className="font-medium">{r.number}</span> },
          { key: 't', header: 'Time', render: (r) => <When v={r.occurred_at} /> },
          { key: 's', header: 'Shop', render: (r) => r.shop_name },
          { key: 'c', header: 'Cashier', render: (r) => r.cashier_name },
          { key: 'u', header: 'Customer', render: (r) => r.customer_name || '—' },
          { key: 'a', header: 'Total', align: 'right', render: (r) => <Money v={r.total} /> },
          {
            key: 'k', header: '', render: (r) => (
              <span className="flex gap-1.5">
                <Status v={r.kind === 'sale' ? r.status : r.kind} />
                {r.review_flags?.length > 0 && <Badge tone="warning" title={r.review_flags.map(flagText).join(' ')}>Look at this</Badge>}
              </span>
            ),
          },
        ]}
      />
      {open && (
        <Sale
          key={open}
          id={open}
          onClose={() => {
            setOpen(undefined)
            if (params.has('id')) router.replace('/cloud/sales')
          }}
        />
      )}
    </>
  )
}

function Carts() {
  const shop = useNames('shops')
  return (
    <List
      path="carts"
      filters={[{ name: 'kind', label: 'Type', options: [['cart', 'Held sales'], ['quotation', 'Quotations']] }]}
      empty={{ title: 'Nothing is held', description: 'Sales put on hold and quotations appear here.' }}
      columns={[
        { key: 'l', header: 'Name', render: (r) => r.label || r.number || 'No name' },
        { key: 'k', header: 'Type', render: (r) => sentence(r.kind) },
        { key: 's', header: 'Shop', render: (r) => shop(r.shop) },
        { key: 'n', header: 'Items', align: 'right', render: (r) => r.lines?.length ?? 0 },
        { key: 't', header: 'Total', align: 'right', render: (r) => <Money v={r.totals?.total} /> },
        { key: 'd', header: 'Changed', render: (r) => <When v={r.updated_at} /> },
        { key: 'x', header: 'State', render: (r) => <Status v={r.status} /> },
      ]}
    />
  )
}

function Approvals() {
  const may = useCan('pos.approve')
  const shop = useNames('shops')
  const decide = (r: Row, approve: boolean) => api(`approvals/${r.id}/decide`, { body: { approve } })
  return (
    <List
      path="approvals"
      filters={[{ name: 'status', label: 'State', options: [['pending', 'Waiting'], ['approved', 'Approved'], ['rejected', 'Rejected'], ['used', 'Used']] }]}
      empty={{ title: 'No approvals asked', description: 'When a cashier needs a supervisor for a discount, refund or void, the request appears here.' }}
      columns={[
        { key: 'a', header: 'What', render: (r) => sentence(r.action) },
        { key: 'v', header: 'Amount', align: 'right', render: (r) => <Money v={r.amount} /> },
        { key: 'r', header: 'Reason', render: (r) => r.reason || '—' },
        { key: 's', header: 'Shop', render: (r) => shop(r.shop) },
        { key: 'd', header: 'Asked', render: (r) => <When v={r.created_at} /> },
        { key: 'x', header: 'State', render: (r) => <Status v={r.status} /> },
        {
          key: 'b', header: '', render: (r) => may && r.status === 'pending' && new Date(r.expires_at) > new Date() && (
            <span className="flex justify-end gap-1.5">
              <Action label="Approve" size="xs" variant="primary" run={() => decide(r, true)} done="Approved" refresh={['approvals']} />
              <Action label="Reject" size="xs" run={() => decide(r, false)} done="Rejected" refresh={['approvals']} />
            </span>
          ),
        },
      ]}
    />
  )
}
