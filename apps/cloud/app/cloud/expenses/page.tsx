'use client'

import { PAYMENT_LABELS, ymd } from '@/lib/format'
import { PageHeader } from '@/components/ui/feedback'
import { useScope } from '@/components/shell/cloud-shell'
import { useNames } from '@/components/kit/form'
import { Day, Money, Records } from '@/components/kit/list'
import { paidWith, shopField, supplierField } from '@/components/kit/page'

export default function Expenses() {
  const { shop, start, end } = useScope()
  const shops = useNames('shops')
  return (
    <>
      <PageHeader title="Expenses" description="Rent, wages, transport and other costs. They count in the profit reports." />
      <Records
        path="expenses"
        noun="expense"
        manage="cloud.manage_purchasing"
        query={{ shop, spent_on__gte: start, spent_on__lte: end }}
        search="Category or description"
        remove
        refresh={['reports']}
        detailTitle={(r) => r.category}
        blank={{ spent_on: ymd(new Date()), method: 'cash_usd', shop }}
        fields={[
          { name: 'category', label: 'Category', required: true, half: true, placeholder: 'Rent' },
          { name: 'amount', label: 'Amount', type: 'money', required: true, half: true },
          { name: 'spent_on', label: 'Date', type: 'date', required: true, half: true },
          { name: 'method', label: 'Paid with', type: 'select', required: true, half: true, options: paidWith },
          shopField({ half: true }),
          supplierField({ half: true }),
          { name: 'description', label: 'Description' },
        ]}
        columns={[
          { key: 'd', header: 'Date', render: (r) => <Day v={r.spent_on} /> },
          { key: 'c', header: 'Category', render: (r) => <span className="font-medium">{r.category}</span> },
          { key: 't', header: 'Description', render: (r) => r.description || '—' },
          { key: 's', header: 'Shop', render: (r) => shops(r.shop) },
          { key: 'm', header: 'Paid with', render: (r) => PAYMENT_LABELS[r.method as 'card'] },
          { key: 'a', header: 'Amount', align: 'right', render: (r) => <Money v={r.amount} /> },
        ]}
      />
    </>
  )
}
