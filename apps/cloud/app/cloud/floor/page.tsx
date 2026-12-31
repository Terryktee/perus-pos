'use client'

import { useNames } from '@/components/kit/form'
import { Records, Status } from '@/components/kit/list'
import { Page, shopField } from '@/components/kit/page'

export default function Floor() {
  return (
    <Page
      title="Tables"
      description="The tables a waiter chooses from on the till."
      tabs={[
        { key: 'tables', label: 'Tables', body: () => <Tables /> },
        { key: 'areas', label: 'Areas', body: () => <Areas /> },
      ]}
    />
  )
}
function Tables() {
  const area = useNames('floor-areas')
  return (
    <Records
      path="tables"
      noun="table"
      manage="cloud.manage_settings"
      detailTitle={(r) => `table ${r.label}`}
      remove
      refresh={['floor-areas']}
      empty="Add an area first, for example Garden."
      blank={{ seats: 4, shape: 'square' }}
      fields={[{ name: 'label', label: 'Name or number', required: true, half: true }, { name: 'area', label: 'Area', type: 'ref', from: 'floor-areas', required: true, half: true }, { name: 'seats', label: 'Seats', type: 'number', step: '1', half: true, required: true }, { name: 'shape', label: 'Shape', type: 'select', half: true, required: true, options: [['square', 'Square'], ['round', 'Round'], ['rect', 'Long']] }]}
      columns={[
        { key: 'l', header: 'Table', render: (r) => <span className="font-medium">{r.label}</span> },
        { key: 'a', header: 'Area', render: (r) => area(r.area) },
        { key: 's', header: 'Seats', align: 'right', render: (r) => r.seats },
        { key: 't', header: 'Now', render: (r) => <Status v={r.status} tone={r.status === 'available' ? 'success' : 'warning'} /> },
      ]}
    />
  )
}
function Areas() {
  const shop = useNames('shops')
  return (
    <Records
      path="floor-areas"
      noun="area"
      manage="cloud.manage_settings"
      remove
      refresh={['tables']}
      fields={[{ name: 'name', label: 'Name', required: true }, shopField({ half: true }), { name: 'sort_order', label: 'Place in the list', type: 'number', step: '1', half: true }]}
      columns={[
        { key: 'n', header: 'Name', render: (r) => <span className="font-medium">{r.name}</span> },
        { key: 's', header: 'Shop', render: (r) => shop(r.shop) },
        { key: 't', header: 'Tables', align: 'right', render: (r) => r.tables.length },
      ]}
    />
  )
}
