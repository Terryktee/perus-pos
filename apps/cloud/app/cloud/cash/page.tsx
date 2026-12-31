'use client'

import { useState } from 'react'
import { api, url, useData } from '@/lib/api'
import type { Paged, Row } from '@/lib/api'
import { useCan } from '@/lib/session'
import { StatCard } from '@/components/ui/card'
import { Drawer } from '@/components/ui/dialog'
import { money, zig } from '@/lib/format'
import { useScope } from '@/components/shell/cloud-shell'
import { Action } from '@/components/kit/form'
import { Facts, List, Loaded, Money, Opened, sentence, Status, When } from '@/components/kit/list'
import { Mini, moments, Page, Part } from '@/components/kit/page'

export default function Cash() {
  const { shop, start, end, location } = useScope()
  const [from, to] = moments(start, end)
  const [open, setOpen] = useState<Row>()
  const report = useData(url('reports/cash', { shop, start, end, location }))
  const off = (r: Row, c: string) => r.reconciliation?.[c]?.variance
  return (
    <Page title="Cash-up" description="What every cashier should have had in the drawer, and what was counted.">
      <Loaded from={report} rows={2}>
        {(d) => (
          <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard label="Shifts closed" value={String(d.shifts.length)} />
            <StatCard label="Difference in USD" value={money(Number(d.total_variance.USD ?? 0))} sublabel="Counted less expected" />
            <StatCard label="Difference in ZiG" value={zig(Number(d.total_variance.ZiG ?? 0))} sublabel="Counted less expected" />
          </div>
        )}
      </Loaded>
      <List
        path="shifts"
        query={{ shop, opened_at__gte: from, opened_at__lt: to }}
        filters={[{ name: 'status', label: 'State', options: [['open', 'Open'], ['closed', 'Closed']] }]}
        empty={{ title: 'No shifts in this period', description: 'A shift starts when a cashier counts the float on the till.' }}
        onOpen={setOpen}
        columns={[
          { key: 'c', header: 'Cashier', render: (r) => <span className="font-medium">{r.cashier_name}</span> },
          { key: 's', header: 'Shop', render: (r) => r.shop_name },
          { key: 'd', header: 'Till', render: (r) => r.till_name || r.device_name },
          { key: 'o', header: 'Opened', render: (r) => <When v={r.opened_at} /> },
          { key: 'x', header: 'Closed', render: (r) => <When v={r.closed_at} /> },
          { key: 'u', header: 'USD difference', align: 'right', render: (r) => <Money v={off(r, 'USD')} /> },
          { key: 'z', header: 'ZiG difference', align: 'right', render: (r) => <Money v={off(r, 'ZiG')} currency="ZiG" /> },
          { key: 't', header: 'State', render: (r) => <Status v={r.status} tone={r.status === 'open' ? 'brand' : 'neutral'} /> },
        ]}
      />
      {open && <Shift row={open} onClose={() => setOpen(undefined)} />}
    </Page>
  )
}

function Shift({ row, onClose }: { row: Row; onClose: () => void }) {
  const moves = useData<Paged>(`shifts/${row.id}/movements?page_size=200`)
  const approve = useCan('pos.approve')
  return (
    <Opened path="shifts" row={row}>
      {(s) => (
        <Drawer open onClose={onClose} title={`Shift of ${s.cashier_name}`}>
          <Facts items={[['Shop', s.shop_name], ['Till', s.till_name || s.device_name], ['Opened', <When key="o" v={s.opened_at} />], ['Closed', <When key="c" v={s.closed_at} />], ...(s.closing_note ? ([['Note', s.closing_note]] as [string, string][]) : [])]} />
          <Part title="Drawer">
            {s.status === 'closed' ? (
              <Mini head={['Currency', ['Expected'], ['Counted'], ['Difference']]} rows={Object.entries<Row>(s.reconciliation ?? {}).map(([c, r]) => [c, <Money key="e" v={r.expected} currency={c} />, <Money key="n" v={r.counted} currency={c} />, <Money key="v" v={r.variance} currency={c} />])} />
            ) : s.expected ? (
              <Mini head={['Currency', ['Should be in the drawer']]} rows={Object.entries(s.expected).map(([c, v]) => [c, <Money key="v" v={v} currency={c} />])} />
            ) : (
              <p className="text-xs text-ink-500">The expected amount shows once the drawer is counted.</p>
            )}
          </Part>
          <Part title="Cash in and out">
            <Loaded from={moves}>{(d) => <Mini head={['Time', 'What', 'Reason', ['Amount']]} rows={d.results.map((m) => [<When key="t" v={m.occurred_at} />, sentence(m.type), m.reason || '—', <Money key="a" v={m.amount} currency={m.currency} />])} />}</Loaded>
          </Part>
          {approve && s.status === 'open' && (
            <div className="mt-6 border-t border-line pt-4">
              <Action
                label="Close this shift"
                text="Only when the till cannot do it, for example because it broke. Sales the till still holds are added when it connects."
                fields={[{ name: 'USD', label: 'USD counted', type: 'money', required: true, half: true }, { name: 'ZiG', label: 'ZiG counted', type: 'money', required: true, half: true }, { name: 'note', label: 'Note' }]}
                run={({ USD, ZiG, note }) => api(`shifts/${s.id}/close`, { body: { counted: { USD, ZiG }, note } })}
                done="The shift is closed"
                refresh={['shifts', 'reports/cash']}
              />
            </div>
          )}
        </Drawer>
      )}
    </Opened>
  )
}
