'use client'

import { useState } from 'react'
import { api, useData } from '@/lib/api'
import type { Paged, Row } from '@/lib/api'
import { relative } from '@/lib/format'
import { Card, CardHeader } from '@/components/ui/card'
import { Drawer } from '@/components/ui/dialog'
import { PageHeader } from '@/components/ui/feedback'
import { Action } from '@/components/kit/form'
import { Facts, List, Loaded, sentence, Status, When } from '@/components/kit/list'
import { Mini, Part } from '@/components/kit/page'

export default function Sync() {
  const [open, setOpen] = useState<Row>()
  const tills = useData<Paged>('devices?status=active&page_size=200')
  return (
    <>
      <PageHeader title="Synchronisation" description="What the tills have sent. Each sale is accepted once, also when it is sent again." />
      <Card className="mb-5">
        <CardHeader title="Tills" />
        <Loaded from={tills}>
          {(d) => <Mini head={['Till', 'Last synchronised', ['Sales to send'], ['Stock changes to send'], 'Branch network']} empty="No till is connected yet." rows={d.results.map((t) => [t.name, relative(t.last_sync_at), t.telemetry?.pending_transactions ?? '—', t.telemetry?.pending_stock_movements ?? '—', t.telemetry?.lan ? sentence(t.telemetry.lan) : '—'])} />}
        </Loaded>
      </Card>
      <List
        path="sync-operations"
        filters={[{ name: 'status', label: 'State', options: [['rejected', 'Needs a decision'], ['accepted', 'Accepted'], ['resolved', 'Resolved']], start: 'rejected' }]}
        empty={{ title: 'Nothing has arrived yet' }}
        onOpen={setOpen}
        columns={[
          { key: 't', header: 'What', render: (r) => <span className="font-medium">{sentence(r.type)}</span> },
          { key: 'd', header: 'Till', render: (r) => r.device_name },
          { key: 'e', header: 'Employee', render: (r) => r.employee_name || '—' },
          { key: 'o', header: 'Happened', render: (r) => <When v={r.occurred_at} /> },
          { key: 'c', header: 'Arrived', render: (r) => <When v={r.created_at} /> },
          { key: 'x', header: 'Problem', render: (r) => <span className="text-xs">{r.error?.message ?? '—'}</span> },
          { key: 's', header: 'State', render: (r) => <Status v={r.status} /> },
        ]}
      />
      {open && (
        <Drawer open onClose={() => setOpen(undefined)} title={sentence(open.type)}>
          <Facts items={[['Till', open.device_name], ['Employee', open.employee_name], ['Happened', <When key="o" v={open.occurred_at} />], ['Arrived', <When key="c" v={open.created_at} />], ['State', <Status key="s" v={open.status} />], ['Problem', open.error?.message], ...(open.resolution ? ([['Decision', open.resolution]] as [string, string][]) : [])]} />
          <Part title="What the till sent">
            <pre className="max-h-96 overflow-auto rounded-md border border-line bg-ink-50 p-3 text-xs scrollbar-thin">{JSON.stringify(open.payload, null, 2)}</pre>
          </Part>
          {open.status === 'rejected' && (
            <div className="mt-6 border-t border-line pt-4">
              <Action
                variant="primary"
                label="Mark as resolved"
                text="First correct it yourself, for example with a stock adjustment or a sale on the till. Then note here what was done."
                fields={[{ name: 'resolution', label: 'What was done', type: 'textarea', required: true }]}
                run={async (b) => {
                  await api(`sync-operations/${open.id}/resolve`, { body: b })
                  setOpen(undefined)
                }}
                done="Resolved"
                refresh={['sync-operations']}
              />
            </div>
          )}
        </Drawer>
      )}
    </>
  )
}
