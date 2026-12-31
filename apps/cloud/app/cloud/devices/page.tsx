'use client'

import { useState } from 'react'
import { api, changed } from '@/lib/api'
import type { Row } from '@/lib/api'
import { dateTime, relative } from '@/lib/format'
import { AlertBanner, PageHeader } from '@/components/ui/feedback'
import { Action, useNames } from '@/components/kit/form'
import type { FieldDef } from '@/components/kit/form'
import { Facts, Records, sentence, Status } from '@/components/kit/list'
import { Part, shopField } from '@/components/kit/page'
import { AddWithSecret, Secret } from '@/components/kit/secret'

const NOTE = 'Open Perus POS on the computer and type this code. It works once and for a short time.'
const LATE = 15 * 60_000
/** A till that is on reports every minute, so silence means it is off or has no internet */
const contact = (d: Row) => (d.status !== 'active' ? d.status : d.last_seen_at && Date.now() - +new Date(d.last_seen_at) < LATE ? 'connected' : 'not_connected')

const fields: FieldDef[] = [
  { name: 'name', label: 'Name', required: true, half: true, placeholder: 'Till 1' },
  shopField({ half: true }),
  { name: 'kind', label: 'Used as', type: 'select', required: true, options: [['pos', 'Till'], ['kds', 'Kitchen screen'], ['back_office', 'Back office']] },
]

export default function Devices() {
  const shop = useNames('shops')
  return (
    <>
      <PageHeader title="Tills & devices" description="Every computer that runs Perus POS. A till keeps selling when it is not connected." />
      <Records
        path="devices"
        noun="device"
        manage="cloud.manage_devices"
        create={false}
        search="Name"
        filters={[{ name: 'status', label: 'State', options: [['active', 'Connected to the business'], ['pending', 'Waiting for its code'], ['revoked', 'Revoked']] }]}
        empty="Add one, then type its code in Perus POS."
        fields={fields}
        edit={(r) => r.status !== 'revoked'}
        actions={<AddWithSecret label="Add device" path="devices" fields={fields} initial={{ kind: 'pos' }} pick={(a) => a.pairing_code} title="Pairing code" note={NOTE} />}
        columns={[
          { key: 'n', header: 'Name', render: (r) => <span className="font-medium">{r.name}</span> },
          { key: 's', header: 'Shop', render: (r) => shop(r.shop) },
          { key: 'k', header: 'Used as', render: (r) => ({ pos: 'Till', kds: 'Kitchen screen', back_office: 'Back office' })[r.kind as 'pos'] },
          { key: 'v', header: 'Version', render: (r) => r.app_version || '—' },
          { key: 'l', header: 'Seen', render: (r) => <span className="text-xs text-ink-600">{relative(r.last_seen_at)}</span> },
          { key: 'w', header: 'Waiting to send', align: 'right', render: (r) => r.telemetry?.pending_transactions ?? '—' },
          { key: 'x', header: '', render: (r) => <Status v={contact(r)} tone={contact(r) === 'connected' ? 'success' : contact(r) === 'not_connected' ? 'warning' : undefined} /> },
        ]}
        detail={(r) => <Device d={r} shop={shop(r.shop)} />}
      />
    </>
  )
}

function Device({ d, shop }: { d: Row; shop: string }) {
  const [code, setCode] = useState('')
  const t = d.telemetry ?? {}
  return (
    <>
      {t.pending_transactions > 0 && <AlertBanner className="mb-4" tone="warning" title={`${t.pending_transactions} sales had not been sent at ${dateTime(t.reported_at)}`} description="They are safe on the till and arrive when it connects. Do not remove Perus POS from it before that." />}
      <Facts items={[['Shop', shop], ['State', <Status key="s" v={contact(d)} tone={contact(d) === 'connected' ? 'success' : undefined} />], ['Computer', d.platform], ['Version', d.app_version], ['Paired', d.paired_at && dateTime(d.paired_at)], ['Seen', relative(d.last_seen_at)], ['Last synchronised', relative(d.last_sync_at)]]} />
      <Part title="What the till last reported">
        {t.reported_at ? (
          <Facts items={[['Sales to send', t.pending_transactions], ['Stock changes to send', t.pending_stock_movements ?? 0], ['Branch network', t.lan ? sentence(t.lan) : 'Not reported'], ...Object.entries(t.local_db ?? {}).filter(([, v]) => typeof v !== 'object').map(([k, v]): [string, string] => [sentence(k), String(v)])]} />
        ) : (
          <p className="text-xs text-ink-500">Nothing yet.</p>
        )}
      </Part>
      {d.status !== 'revoked' && (
        <div className="mt-6 flex flex-wrap gap-2 border-t border-line pt-4">
          <Action
            label={d.status === 'pending' ? 'New pairing code' : 'Pair another computer'}
            text={d.status === 'pending' ? undefined : 'The computer that is paired now stops being this till. Send its sales first.'}
            run={async () => {
              setCode((await api(`devices/${d.id}/pairing-code`, { method: 'POST' })).pairing_code)
              void changed('devices')
            }}
          />
          <Action label="Revoke" variant="danger" title={`Revoke ${d.name}?`} text="For a stolen or sold computer. It can no longer send or receive anything, also not sales it still holds." run={() => api(`devices/${d.id}/revoke`, { method: 'POST' })} done="Revoked" refresh={['devices']} />
        </div>
      )}
      {code && <Secret title="Pairing code" value={code} note={NOTE} onClose={() => setCode('')} />}
    </>
  )
}
