'use client'

import { api, useData } from '@/lib/api'
import type { Row } from '@/lib/api'
import { useCan, useIndustryKey, useSession } from '@/lib/session'
import { relative } from '@/lib/format'
import { permissionLabel, PERMISSIONS } from '@/lib/permissions'
import { ROLE_LABELS } from '@/lib/roles'
import { Badge } from '@/components/ui/badge'
import { PageHeader } from '@/components/ui/feedback'
import { Action, useNames } from '@/components/kit/form'
import type { FieldDef } from '@/components/kit/form'
import { Facts, Records, Status } from '@/components/kit/list'
import { Part } from '@/components/kit/page'

export default function Employees() {
  const me = useSession((s) => s.membership!.id)
  const restaurant = useIndustryKey() === 'restaurant'
  const roles = useData<Record<string, string[]>>('employees/roles')
  const names = Object.entries(ROLE_LABELS).filter(([k]) => restaurant || (k !== 'waiter' && k !== 'kitchen'))
  const fields: FieldDef[] = [
    { name: 'name', label: 'Name', required: true },
    { name: 'role', label: 'Role', type: 'select', required: true, half: true, options: names },
    { name: 'pin', label: 'Till PIN', type: 'password', half: true, hint: '4 to 8 digits. Empty keeps the PIN there is.' },
    { name: 'email', label: 'Email', type: 'email', half: true, hint: 'Only for people who use Perus Cloud.' },
    { name: 'phone', label: 'Phone', type: 'tel', half: true },
    { name: 'scope', label: 'Works in', type: 'select', required: true, options: [['business', 'The whole business'], ['location', 'Chosen locations'], ['shop', 'Chosen shops'], ['device', 'Chosen tills']] },
    { name: 'locations', label: 'Locations', type: 'refs', from: 'locations', required: true, show: (v) => v.scope === 'location' },
    { name: 'shops', label: 'Shops', type: 'refs', from: 'shops', required: true, show: (v) => v.scope === 'shop' },
    { name: 'devices', label: 'Tills', type: 'refs', from: 'devices', required: true, show: (v) => v.scope === 'device' },
    { name: 'own', label: 'Choose permissions one by one', type: 'switch', hint: 'Off: the permissions of the role.' },
    { name: 'permissions', label: 'Permissions', type: 'checks', options: PERMISSIONS, show: (v) => v.own },
  ]
  return (
    <>
      <PageHeader title="Employees" description="Who works here, where, and what each person may do." />
      <Records
        path="employees"
        noun="employee"
        manage="cloud.manage_employees"
        search="Name, email or phone"
        filters={[{ name: 'role', label: 'Role', options: names }, { name: 'status', label: 'State', options: [['active', 'Active'], ['invited', 'Invited'], ['suspended', 'Suspended']] }]}
        edit={(r) => r.id !== me}
        blank={{ role: 'cashier', scope: 'business', own: false }}
        fields={fields}
        editFields={fields.map((f) => (f.name === 'own' ? { ...f, label: 'Change permissions', hint: 'Off: they get the permissions of the role chosen above.' } : f))}
        prepare={({ own, permissions, ...b }) => ({ ...b, permissions: own ? permissions : (roles.data?.[b.role] ?? undefined) })}
        columns={[
          { key: 'n', header: 'Name', render: (r) => <span><span className="font-medium">{r.name}</span>{r.id === me && <span className="text-ink-500"> (you)</span>}</span> },
          { key: 'r', header: 'Role', render: (r) => ROLE_LABELS[r.role as 'owner'] },
          { key: 'e', header: 'Email', render: (r) => r.email || '—' },
          { key: 'p', header: 'Till PIN', render: (r) => (r.has_pin ? 'Set' : 'None') },
          { key: 'l', header: 'Last active', render: (r) => <span className="text-xs text-ink-600">{relative(r.last_active_at)}</span> },
          { key: 's', header: 'State', render: (r) => <Status v={r.status} /> },
        ]}
        detail={(r) => <Employee e={r} standard={roles.data?.[r.role]} me={r.id === me} />}
      />
    </>
  )
}

function Employee({ e, standard, me }: { e: Row; standard?: string[]; me: boolean }) {
  const may = useCan('cloud.manage_employees') && !me
  const locations = useNames(e.scope === 'location' ? 'locations' : null)
  const shops = useNames(e.scope === 'shop' ? 'shops' : null)
  const devices = useNames(e.scope === 'device' ? 'devices' : null)
  const where = e.scope === 'location' ? e.locations.map(locations) : e.scope === 'shop' ? e.shops.map(shops) : e.scope === 'device' ? e.devices.map(devices) : ['The whole business']
  const own = standard && (standard.length !== e.permissions.length || standard.some((p) => !e.permissions.includes(p)))
  const patch = (body: Row) => api(`employees/${e.id}`, { method: 'PATCH', body })
  return (
    <>
      <Facts items={[['Role', ROLE_LABELS[e.role as 'owner']], ['State', <Status key="s" v={e.status} />], ['Email', e.email], ['Phone', e.phone], ['Works in', where.join(', ')], ['Till PIN', e.has_pin ? 'Set' : 'None'], ['Last active', relative(e.last_active_at)]]} />
      <Part title={own ? 'Permissions (chosen one by one)' : 'Permissions of the role'}>
        <ul className="flex flex-wrap gap-1.5">
          {e.permissions.map((p: string) => (
            <li key={p}>
              <Badge>{permissionLabel(p)}</Badge>
            </li>
          ))}
        </ul>
      </Part>
      {may && (
        <div className="mt-6 flex flex-wrap gap-2 border-t border-line pt-4">
          {e.email && !e.user && <Action label={e.status === 'invited' ? 'Send the invitation again' : 'Invite to Perus Cloud'} run={() => api(`employees/${e.id}/invite`, { method: 'POST' })} done="Invitation sent" refresh={['employees']} />}
          <Action label="Set a new PIN" fields={[{ name: 'pin', label: 'New PIN', type: 'password', required: true, hint: '4 to 8 digits' }]} run={patch} done="PIN changed" refresh={['employees']} />
          {e.status === 'suspended' ? (
            <Action label="Let back in" run={() => patch({ status: 'active' })} done="Active again" refresh={['employees']} />
          ) : (
            <Action label="Suspend" variant="danger" text={`${e.name} is signed out everywhere and cannot sign in. Their sales stay in the records.`} run={() => patch({ status: 'suspended' })} done="Suspended" refresh={['employees']} />
          )}
        </div>
      )}
    </>
  )
}
