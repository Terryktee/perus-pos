'use client'

import { api, changed, useData } from '@/lib/api'
import type { Row } from '@/lib/api'
import { loadSession, signOut, useCan, useIndustryKey, useSession } from '@/lib/session'
import { PAYMENT_LABELS, relative } from '@/lib/format'
import { Card, CardHeader } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { AlertBanner, toast } from '@/components/ui/feedback'
import { Action, InlineForm } from '@/components/kit/form'
import type { FieldDef } from '@/components/kit/form'
import { Loaded } from '@/components/kit/list'
import { Page } from '@/components/kit/page'

export default function Settings() {
  const may = useCan('cloud.manage_settings')
  return (
    <Page
      title="Settings"
      tabs={[
        { key: 'business', label: 'Business', body: () => <Business part="business" may={may} /> },
        { key: 'money', label: 'Money & tax', body: () => <Business part="money" may={may} /> },
        { key: 'selling', label: 'Selling', body: () => <Business part="selling" may={may} /> },
        { key: 'you', label: 'You', body: () => <You /> },
      ]}
    />
  )
}

const zones = () => (typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : ['Africa/Harare']).map((z) => [z, z.replaceAll('_', ' ')] as const)

function parts(restaurant: boolean): Record<string, { title: string; text?: string; fields: FieldDef[] }[]> {
  return {
    business: [
      {
        title: 'Business',
        text: 'Printed on receipts and invoices.',
        fields: [
          { name: 'name', label: 'Name', required: true, half: true },
          { name: 'legal_name', label: 'Registered name', half: true },
          { name: 'tagline', label: 'Line under the name' },
          { name: 'email', label: 'Email', type: 'email', half: true },
          { name: 'phone', label: 'Phone', type: 'tel', half: true },
          { name: 'address', label: 'Address', type: 'textarea' },
          { name: 'city', label: 'City', half: true },
          { name: 'country', label: 'Country', half: true },
          { name: 'timezone', label: 'Time zone', type: 'select', required: true, half: true, options: zones(), hint: 'Decides when a day starts in the reports.' },
        ],
      },
    ],
    money: [
      {
        title: 'Tax',
        text: 'Numbers as registered with ZIMRA.',
        fields: [
          { name: 'tin', label: 'TIN', half: true },
          { name: 'vat_number', label: 'VAT number', half: true },
          { name: 'tax_rate', label: 'Standard tax rate', type: 'percent', half: true },
          { name: 'prices_include_tax', label: 'Prices include tax', type: 'switch' },
        ],
      },
      {
        title: 'Currency and payment',
        text: 'Prices are in US dollars. Change the ZiG rate here each day; the tills use the new rate from their next synchronisation.',
        fields: [
          { name: 'zig_rate', label: 'ZiG for one US dollar', type: 'number', half: true },
          { name: 'enabled_payments', label: 'Ways to pay', type: 'checks', options: Object.entries(PAYMENT_LABELS) },
          { name: 'allow_unverified_wallet_payments', label: 'Accept a wallet payment on its reference number', type: 'switch', hint: 'For when the provider cannot be reached. You compare these payments later under Payments.' },
        ],
      },
      {
        title: 'Loyalty',
        fields: [
          { name: 'loyalty_points_per_unit', label: 'Points for each dollar', type: 'number', half: true },
          { name: 'loyalty_point_value', label: 'Value of a point in dollars', type: 'number', half: true },
        ],
      },
    ],
    selling: [
      {
        title: 'Rules at the till',
        fields: [
          { name: 'require_manager_for_refund', label: 'A refund needs a supervisor', type: 'switch' },
          { name: 'require_manager_for_discount_above', label: 'A discount needs a supervisor above', type: 'percent', half: true },
          { name: 'allow_negative_stock', label: 'Sell when the system says there is no stock', type: 'switch' },
          ...(restaurant ? ([{ name: 'delivery_enabled', label: 'Deliveries', type: 'switch' }, { name: 'cleaning_status_enabled', label: 'A table is cleaned before it is free again', type: 'switch' }] as FieldDef[]) : []),
        ],
      },
      {
        title: 'Receipts and alerts',
        fields: [
          { name: 'auto_print_receipt', label: 'Print a receipt after each sale', type: 'switch' },
          { name: 'receipt_footer', label: 'Text at the bottom of the receipt', type: 'textarea' },
          { name: 'low_stock_email_alerts', label: 'Email me when stock runs low', type: 'switch' },
        ],
      },
    ],
  }
}

function Business({ part, may }: { part: string; may: boolean }) {
  const found = useData<Row>('business')
  const restaurant = useIndustryKey() === 'restaurant'
  return (
    <Loaded from={found}>
      {(b) => (
        <div className="max-w-3xl space-y-4">
          {!may && <AlertBanner title="You can see these settings but not change them" />}
          {parts(restaurant)[part]!.map(({ title, text, fields }) => {
            // The discount limit is kept as a percentage, not as a fraction.
            const asIs = fields.map((f) => (f.name === 'require_manager_for_discount_above' ? { ...f, type: 'number' as const, label: `${f.label} (%)` } : f))
            return (
              <Card key={title}>
                <CardHeader title={title} description={text} />
                <InlineForm
                  fields={asIs}
                  initial={b}
                  disabled={!may}
                  onSubmit={async (body) => {
                    await api('business', { method: 'PATCH', body })
                    toast('Saved')
                    await changed('business')
                    if (body.name) await loadSession()
                  }}
                />
              </Card>
            )
          })}
        </div>
      )}
    </Loaded>
  )
}

function You() {
  const user = useSession((s) => s.user!)
  const prefs = useData<Row>('notification-preferences')
  const sessions = useData<any>('auth/sessions')
  const list: Row[] = sessions.data?.results ?? sessions.data ?? []
  return (
    <div className="grid max-w-5xl items-start gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader title="Your details" description={user.email} />
        <InlineForm fields={[{ name: 'name', label: 'Name', required: true }, { name: 'phone', label: 'Phone', type: 'tel' }]} initial={user} onSubmit={async (body) => { await api('auth/me', { method: 'PATCH', body }); await loadSession(); toast('Saved') }} />
      </Card>
      <Card>
        <CardHeader title="Password" description="Changing it signs you out on your other devices." />
        <InlineForm
          submitLabel="Change password"
          fields={[{ name: 'current_password', label: 'Present password', type: 'password', required: true, autoComplete: 'current-password' }, { name: 'new_password', label: 'New password', type: 'password', required: true, hint: 'At least 10 characters.' }]}
          onSubmit={async (body) => {
            await api('auth/change-password', { body })
            toast('Your password is changed')
            await changed('auth/sessions')
          }}
        />
      </Card>
      <Card>
        <CardHeader title="Notifications" description="Receipts, invoices and security messages always arrive." />
        <Loaded from={prefs}>
          {(p) => (
            <InlineForm
              fields={[{ name: 'product_announcements', label: 'News about Perus', type: 'switch' }, { name: 'announcement_email', label: 'Send news by email as well', type: 'switch' }, { name: 'support_email', label: 'Send answers of support by email', type: 'switch' }]}
              initial={p}
              onSubmit={async (body) => { await api('notification-preferences', { method: 'PATCH', body }); toast('Saved') }}
            />
          )}
        </Loaded>
      </Card>
      <Card>
        <CardHeader title="Where you are signed in" action={<Action label="Sign out here" size="xs" run={signOut} />} />
        <Loaded from={sessions}>
          {() => (
            <ul className="divide-y divide-line">
              {list.map((s) => (
                <li key={s.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                  <span className="min-w-0">
                    <span className="block truncate">{browserOf(s.user_agent)} {s.current && <Badge tone="brand">This one</Badge>}</span>
                    <span className="text-xs text-ink-500">{s.ip_address ?? 'Unknown address'}, used {relative(s.last_used_at ?? s.created_at)}</span>
                  </span>
                  {!s.current && <Action size="xs" label="Sign out" run={() => api(`auth/sessions/${s.id}`, { method: 'DELETE' })} done="Signed out" refresh={['auth/sessions']} />}
                </li>
              ))}
            </ul>
          )}
        </Loaded>
      </Card>
    </div>
  )
}
function browserOf(agent = '') {
  const browser = [['Edg/', 'Edge'], ['OPR/', 'Opera'], ['Chrome/', 'Chrome'], ['Firefox/', 'Firefox'], ['Safari/', 'Safari']].find(([k]) => agent.includes(k!))?.[1]
  const system = [['Windows', 'Windows'], ['Android', 'Android'], ['iPhone', 'iPhone'], ['Mac OS', 'Mac'], ['Linux', 'Linux']].find(([k]) => agent.includes(k!))?.[1]
  return browser ? `${browser}${system ? ` on ${system}` : ''}` : agent.slice(0, 40) || 'Unknown browser'
}
