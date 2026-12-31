'use client'

import { useState } from 'react'
import type { Row } from '@/lib/api'
import { Drawer } from '@/components/ui/dialog'
import { PageHeader } from '@/components/ui/feedback'
import { Facts, List, sentence, When } from '@/components/kit/list'
import { Part } from '@/components/kit/page'

const AREAS = ['transaction', 'shift', 'cash', 'stock', 'product', 'employee', 'device', 'payments', 'business', 'auth', 'webhook', 'subscription']

export default function Audit() {
  const [open, setOpen] = useState<Row>()
  return (
    <>
      <PageHeader title="Audit trail" description="Who did what, and when. Entries cannot be changed or removed." />
      <List
        path="audit-events"
        search="Person, action or record"
        filters={[{ name: 'action__startswith', label: 'About', options: AREAS.map((a) => [`${a}.`, sentence(a)] as const) }]}
        empty={{ title: 'Nothing yet' }}
        pageSize={50}
        onOpen={setOpen}
        columns={[
          { key: 't', header: 'Time', render: (r) => <When v={r.created_at} /> },
          { key: 'w', header: 'Who', render: (r) => <span className="font-medium">{r.actor}</span> },
          { key: 'a', header: 'What', render: (r) => sentence(r.action) },
          { key: 'd', header: 'Details', render: (r) => <span className="line-clamp-1 max-w-md font-mono text-xs text-ink-600">{r.data ? JSON.stringify(r.data) : '—'}</span> },
        ]}
      />
      {open && (
        <Drawer open onClose={() => setOpen(undefined)} title={sentence(open.action)}>
          <Facts items={[['Who', open.actor], ['Time', <When key="t" v={open.created_at} />], ['Record', sentence(open.object_type)], ['Id', <span key="i" className="break-all font-mono text-xs">{open.object_id}</span>]]} />
          <Part title="Details">
            <pre className="overflow-auto whitespace-pre-wrap rounded-md border border-line bg-ink-50 p-3 text-xs">{JSON.stringify(open.data, null, 2)}</pre>
          </Part>
        </Drawer>
      )}
    </>
  )
}
