'use client'

import { relative } from '@/lib/format'
import { api } from '@/lib/api'
import type { Row } from '@/lib/api'
import { useCan } from '@/lib/session'
import { Badge } from '@/components/ui/badge'
import { Action, useNames } from '@/components/kit/form'
import type { FieldDef } from '@/components/kit/form'
import { Facts, Records } from '@/components/kit/list'
import { Page, Part, shopField } from '@/components/kit/page'

const MANAGE = 'cloud.manage_settings'
const State = ({ v }: { v: boolean }) => <Badge tone={v ? 'success' : 'neutral'}>{v ? 'Active' : 'Not active'}</Badge>

export default function Locations() {
  return (
    <Page
      title="Locations & shops"
      description="A location is a place, such as a mall or a building. It has one or more shops, and shops and store rooms hold stock."
      tabs={[
        { key: 'shops', label: 'Shops', body: () => <Shops /> },
        { key: 'locations', label: 'Locations', body: () => <Places /> },
        { key: 'stock', label: 'Stock locations', body: () => <Stock /> },
      ]}
    />
  )
}

/** Only people who manage employees can see the list to choose from */
const useManager = (): FieldDef[] => (useCan('cloud.manage_employees') ? [{ name: 'manager', label: 'Manager', type: 'ref', from: 'employees', half: true }] : [])

function Shops() {
  const location = useNames('locations')
  const manager = useManager()
  return (
    <Records
      path="shops"
      noun="shop"
      manage={MANAGE}
      search="Name or code"
      blank={{ is_active: true }}
      refresh={['stock-locations']}
      fields={[
        { name: 'name', label: 'Name', required: true, half: true },
        { name: 'location', label: 'Location', type: 'ref', from: 'locations', required: true, half: true },
        { name: 'code', label: 'Short code', half: true, hint: 'Part of the receipt numbers.' },
        { name: 'kind', label: 'Kind', half: true, placeholder: 'Main shop, bar, counter' },
        { name: 'phone', label: 'Phone', type: 'tel', half: true },
        ...manager,
        { name: 'address', label: 'Address', type: 'textarea' },
        { name: 'opening_hours', label: 'Opening hours', placeholder: 'Mon–Sat 08:00–18:00' },
        { name: 'is_active', label: 'Active', type: 'switch' },
      ]}
      prepare={({ code, ...b }) => ({ ...b, ...(code && { code }) })}
      columns={[
        { key: 'n', header: 'Name', render: (r) => <span className="font-medium">{r.name} {r.is_main && <Badge tone="brand">Main</Badge>}</span> },
        { key: 'l', header: 'Location', render: (r) => location(r.location) },
        { key: 'c', header: 'Code', render: (r) => <span className="font-mono text-xs">{r.code}</span> },
        { key: 'p', header: 'Phone', render: (r) => r.phone || '—' },
        { key: 'h', header: 'Opening hours', render: (r) => r.opening_hours || '—' },
        { key: 's', header: 'State', render: (r) => <State v={r.is_active} /> },
      ]}
    />
  )
}

function Places() {
  const manager = useManager()
  return (
    <Records
      path="locations"
      noun="location"
      manage={MANAGE}
      search="Name, code or city"
      blank={{ is_active: true }}
      fields={[
        { name: 'name', label: 'Name', required: true, half: true },
        { name: 'code', label: 'Short code', required: true, half: true },
        { name: 'city', label: 'City', half: true },
        { name: 'phone', label: 'Phone', type: 'tel', half: true },
        ...manager,
        { name: 'address', label: 'Address', type: 'textarea' },
        { name: 'is_active', label: 'Active', type: 'switch' },
      ]}
      columns={[
        { key: 'n', header: 'Name', render: (r) => <span className="font-medium">{r.name}</span> },
        { key: 'c', header: 'Code', render: (r) => <span className="font-mono text-xs">{r.code}</span> },
        { key: 'y', header: 'City', render: (r) => r.city || '—' },
        { key: 'g', header: 'Branch host', render: (r) => (r.gateway ? `${r.gateway.name}, ${relative(r.gateway.last_seen_at)}` : 'None') },
        { key: 's', header: 'State', render: (r) => <State v={r.is_active} /> },
      ]}
      detail={(r) => <Place r={r} />}
    />
  )
}
function Place({ r }: { r: Row }) {
  const devices = useCan('cloud.manage_devices')
  const settings = useCan(MANAGE)
  const may = devices && settings
  return (
    <>
      <Facts items={[['Code', r.code], ['City', r.city], ['Phone', r.phone], ['Address', r.address]]} />
      <Part title="Branch host">
        {r.gateway ? (
          <Facts items={[['Till', r.gateway.name], ['Address', r.gateway.ip || 'Found by the tills themselves'], ['Version', r.gateway.version], ['Seen', relative(r.gateway.last_seen_at)]]} />
        ) : (
          <p className="text-xs text-ink-500">Tills in one building can share open orders, tables, kitchen tickets and stock without internet. One of them has to be the host.</p>
        )}
        {may && (
          <div className="mt-3 flex flex-wrap gap-2">
            <Action
              label={r.gateway ? 'Choose another host' : 'Choose the host'}
              title="Host of the branch"
              text="Choose the till that stays on all day. The other tills find it by themselves when all are on the same network."
              fields={[
                { name: 'device', label: 'Till', type: 'ref', from: `devices?kind=pos&status=active&shop__location=${r.id}&page_size=200`, required: true },
                { name: 'ip', label: 'Its address on the network', half: true, placeholder: '192.168.1.20', hint: 'Only when the other tills do not find it.' },
              ]}
              initial={{ device: r.gateway?.device, ip: r.gateway?.ip }}
              run={async (b) => {
                const { name } = await api(`devices/${b.device}`)
                await api(`locations/${r.id}`, { method: 'PATCH', body: { gateway: { device: b.device, name, ip: b.ip || null } } })
              }}
              done="The tills know it within a minute"
              refresh={['locations']}
            />
            {r.gateway && <Action label="Stop sharing" variant="outline" text="Every till goes on alone. Open orders are then only on the till that made them." run={() => api(`locations/${r.id}`, { method: 'PATCH', body: { gateway: null } })} done="Stopped" refresh={['locations']} />}
          </div>
        )}
      </Part>
    </>
  )
}

function Stock() {
  const location = useNames('locations')
  const shop = useNames('shops')
  return (
    <Records
      path="stock-locations"
      noun="stock location"
      manage={MANAGE}
      search="Name"
      blank={{ is_active: true }}
      fields={[{ name: 'name', label: 'Name', required: true, placeholder: 'Store room' }, { name: 'location', label: 'Location', type: 'ref', from: 'locations', required: true, half: true }, shopField({ required: false, half: true, hint: 'None for a store room several shops use.' }), { name: 'is_active', label: 'Active', type: 'switch' }]}
      columns={[
        { key: 'n', header: 'Name', render: (r) => <span className="font-medium">{r.name}</span> },
        { key: 'l', header: 'Location', render: (r) => location(r.location) },
        { key: 's', header: 'Shop', render: (r) => shop(r.shop) },
        { key: 'd', header: 'Sales take stock from here', render: (r) => (r.is_default ? 'Yes' : 'No') },
        { key: 'a', header: 'State', render: (r) => <State v={r.is_active} /> },
      ]}
    />
  )
}
