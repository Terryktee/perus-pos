'use client'

import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import type { ReactNode } from 'react'
import type { Row } from '@/lib/api'
import { PAYMENT_LABELS } from '@/lib/format'
import { cn } from '@/lib/utils'
import { EmptyState, PageHeader, Tabs } from '@/components/ui/feedback'
import type { FieldDef } from './form'

export interface PageTab { key: string; label: string; show?: boolean; body: () => ReactNode }

/** Heading, tabs that live in the address, and the open tab */
export function Page({ title, description, actions, tabs, children }: { title: string; description?: string; actions?: ReactNode; tabs?: PageTab[]; children?: ReactNode }) {
  const router = useRouter()
  const pathname = usePathname()
  const wanted = useSearchParams().get('tab')
  const shown = tabs?.filter((t) => t.show !== false) ?? []
  const open = shown.find((t) => t.key === wanted) ?? shown[0]
  return (
    <>
      <PageHeader title={title} description={description} actions={actions} />
      {shown.length > 1 && <Tabs className="mb-5" value={open!.key} onChange={(k) => router.replace(`${pathname}?tab=${k}`, { scroll: false })} items={shown.map(({ key, label }) => ({ key, label }))} />}
      {children}
      {tabs && !open && <EmptyState title="You do not have access to this page" description="Ask an owner of the business to change your permissions." />}
      {open && <div key={open.key}>{open.body()}</div>}
    </>
  )
}

/** The short table inside a drawer or card */
export function Mini({ head, rows, empty = 'Nothing yet.' }: { head: (string | [string])[]; rows: ReactNode[][]; empty?: string }) {
  if (!rows.length) return <p className="text-xs text-ink-500">{empty}</p>
  const right = head.map((h) => Array.isArray(h))
  return (
    <div className="overflow-x-auto rounded-md border border-line scrollbar-thin">
      <table className="w-full text-[13px]">
        <thead className="border-b border-line bg-ink-50/70 text-xs text-ink-600">
          <tr>
            {head.map((h, i) => (
              <th key={i} scope="col" className={cn('px-3 py-2 font-medium', right[i] ? 'text-right' : 'text-left')}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((c, k) => (
                <td key={k} className={cn('px-3 py-2 align-top', right[k] && 'text-right tabular')}>
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
export const Part = ({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) => (
  <section className="mt-6">
    <div className="mb-2 flex items-center justify-between gap-2">
      <h3 className="text-xs font-semibold text-ink-900">{title}</h3>
      {action}
    </div>
    {children}
  </section>
)

/** Leaves out what was not filled in, where the API does not take an empty value */
export function filled(body: Row): Row {
  const out: Row = {}
  for (const [k, v] of Object.entries(body)) {
    if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) continue
    out[k] = Array.isArray(v) ? v.map((x) => (x && typeof x === 'object' ? filled(x) : x)) : v
  }
  return out
}

export function saveCsv(name: string, head: string[], rows: unknown[][]) {
  const cell = (v: unknown) => {
    let s = String(v ?? '')
    if (/^[=+@\t\r]|^-(?![\d.]+$)/.test(s)) s = `'${s}` // a spreadsheet must not run it as a formula
    return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s
  }
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob(['\ufeff', [head, ...rows].map((r) => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv' }))
  a.download = `${name}.csv`
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
}

/** The days of the top bar as moments, for lists that filter on time */
export const moments = (start: string, end: string) => {
  const last = new Date(`${end}T00:00`)
  last.setDate(last.getDate() + 1)
  return [new Date(`${start}T00:00`).toISOString(), last.toISOString()] as const
}

/* ---------------- fields many forms share ---------------- */

export const paidWith = (['cash_usd', 'cash_zig', 'ecocash', 'innbucks', 'card', 'bank'] as const).map((k) => [k, PAYMENT_LABELS[k]] as const)
export const variantField = (o: Partial<FieldDef> = {}): FieldDef => ({ name: 'variant', label: 'Product', type: 'find', from: 'variants?is_active=true', required: true, ...o })
export const customerField = (o: Partial<FieldDef> = {}): FieldDef => ({ name: 'customer', label: 'Customer', type: 'find', from: 'customers?is_active=true', title: (r) => (r.phone ? `${r.name} · ${r.phone}` : r.name), ...o })
export const shopField = (o: Partial<FieldDef> = {}): FieldDef => ({ name: 'shop', label: 'Shop', type: 'ref', from: 'shops', required: true, ...o })
export const supplierField = (o: Partial<FieldDef> = {}): FieldDef => ({ name: 'supplier', label: 'Supplier', type: 'ref', from: 'suppliers', ...o })
export const stockPlace = (o: Partial<FieldDef> = {}): FieldDef => ({ name: 'stock_location', label: 'Stock location', type: 'ref', from: 'stock-locations', required: true, ...o })
export const onOff = [['true', 'Active'], ['false', 'Not active']] as const
