'use client'

import { useState } from 'react'
import { ChevronLeft, ChevronRight, Plus, RefreshCw } from 'lucide-react'
import { api, changed, url, useData } from '@/lib/api'
import type { ApiError, Paged, Query, Row } from '@/lib/api'
import { useSession } from '@/lib/session'
import type { Permission } from '@/lib/types'
import { date as day, dateTime, money as usd, zig } from '@/lib/format'
import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import type { Tone } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Drawer } from '@/components/ui/dialog'
import { AlertBanner, EmptyState, LoadingSkeleton, toast } from '@/components/ui/feedback'
import { SearchInput, Select } from '@/components/ui/input'
import { DataTable } from '@/components/ui/table'
import type { Column } from '@/components/ui/table'
import { Action, FormDrawer, nameOf, useDebounced } from './form'
import type { FieldDef } from './form'

/* ---------------- how values look ---------------- */

const NAMES: Record<string, string> = { sms: 'SMS', whatsapp: 'WhatsApp', ecocash: 'EcoCash', api: 'API' }
export const sentence = (s?: string | null) => (s ? (NAMES[s] ?? s[0]!.toUpperCase() + s.slice(1).replaceAll('_', ' ').replaceAll('.', ' ')) : '—')
export const Money = ({ v, currency = 'USD', className }: { v: unknown; currency?: string; className?: string }) => (
  <span className={cn('tabular', Number(v) < 0 && 'text-danger-600', className)}>{v === null || v === undefined || v === '' ? '—' : currency === 'USD' ? usd(Number(v)) : currency === 'ZiG' ? zig(Number(v)) : `${currency} ${Number(v).toFixed(2)}`}</span>
)
export const Qty = ({ v }: { v: unknown }) => <span className={cn('tabular', Number(v) < 0 && 'text-danger-600')}>{v === null || v === undefined ? '—' : Number(v).toLocaleString('en-GB', { maximumFractionDigits: 3 })}</span>
export const When = ({ v }: { v?: string | null }) => <span className="whitespace-nowrap text-xs text-ink-600 tabular">{v ? dateTime(v) : '—'}</span>
export const Day = ({ v }: { v?: string | null }) => <span className="whitespace-nowrap text-xs text-ink-600 tabular">{v ? day(v) : '—'}</span>

const GOOD = 'active accepted paid received posted completed succeeded confirmed delivered read sent registered submitted published healthy applied resolved approved FiscalDayClosed closed sale fulfilled'
const BAD = 'revoked rejected failed voided cancelled suspended expired out outage overdue refund void wastage FiscalDayCloseFailed out_of_stock dead invalid'
const WARN = 'pending review unverified low draft in_transit partially_received partially_refunded refunded grace waiting action_required queued degraded running_out slow excess invited trialing suppressed open preview FiscalDayCloseInitiated urgent high'
const tones = new Map<string, Tone>([...GOOD.split(' ').map((s) => [s, 'success'] as const), ...BAD.split(' ').map((s) => [s, 'danger'] as const), ...WARN.split(' ').map((s) => [s, 'warning'] as const)])
export const Status = ({ v, tone }: { v?: string | null; tone?: Tone }) => (v ? <Badge tone={tone ?? tones.get(v) ?? 'neutral'}>{sentence(v.replace(/^FiscalDay/, '').replace(/([a-z])([A-Z])/g, '$1 $2'))}</Badge> : <>—</>)

/** Label and value pairs of a record */
export function Facts({ items, className }: { items: [string, React.ReactNode][]; className?: string }) {
  return (
    <dl className={cn('grid grid-cols-2 gap-x-4 gap-y-3 text-sm', className)}>
      {items.map(([k, v]) => (
        <div key={k} className="min-w-0">
          <dt className="text-xs text-ink-500">{k}</dt>
          <dd className="mt-0.5 break-words text-ink-900">{v === '' || v === null || v === undefined ? '—' : v}</dd>
        </div>
      ))}
    </dl>
  )
}

/* ---------------- states ---------------- */

export function Failure({ error, retry }: { error: ApiError; retry?: () => void }) {
  if (error.status === 403) return <EmptyState title="You do not have access to this" description="Ask an owner of the business to change your permissions." />
  if (error.status === 402) return <AlertBanner tone="warning" title="Not part of your plan" description={error.message} action={<a href="/cloud/subscription" className="text-xs font-semibold underline">See plans</a>} />
  return (
    <AlertBanner
      tone="danger"
      title={error.status ? 'This could not be loaded' : 'No connection'}
      description={error.message}
      action={
        retry && (
          <Button size="xs" variant="outline" onClick={retry}>
            <RefreshCw className="h-3 w-3" aria-hidden="true" />
            Try again
          </Button>
        )
      }
    />
  )
}
/** Shows a request's three outcomes */
export function Loaded<T>({ from, children, rows = 1 }: { from: { data?: T; error?: ApiError; loading: boolean; reload: () => Promise<void> }; children: (data: T) => React.ReactNode; rows?: number }) {
  if (from.data !== undefined && !from.error) return <>{children(from.data)}</>
  if (from.error) return <Failure error={from.error} retry={() => void from.reload()} />
  return <LoadingSkeleton rows={rows} />
}

/* ---------------- lists ---------------- */

export interface Filter { name: string; label: string; options: readonly (readonly [string, string])[]; start?: string }

export function List({ path, query, columns, filters = [], search, empty, onOpen, pageSize = 25, actions, compact }: {
  path: string
  query?: Query
  columns: Column<Row>[]
  filters?: Filter[]
  /** What can be searched, for the placeholder */
  search?: string
  empty: { title: string; description?: string; action?: React.ReactNode }
  onOpen?: (r: Row) => void
  pageSize?: number
  actions?: React.ReactNode
  compact?: boolean
}) {
  const [text, setText] = useState('')
  const [chosen, setChosen] = useState<Query>(() => Object.fromEntries(filters.map((f) => [f.name, f.start])))
  const [page, setPage] = useState(1)
  const wanted = useDebounced(text.trim(), 300)
  const [at, setAt] = useState('')
  const now = JSON.stringify([query, chosen, wanted])
  if (at !== now) {
    setAt(now)
    setPage(1)
  }
  const found = useData<Paged>(url(path, { ...query, ...chosen, search: wanted, page: page > 1 ? page : undefined, page_size: pageSize }))
  const filtered = !!wanted || Object.values(chosen).some(Boolean)
  const total = found.data?.count ?? 0
  return (
    <div className="space-y-3">
      {(search || filters.length > 0 || actions) && (
        <div className="flex flex-wrap items-center gap-2">
          {search && <SearchInput value={text} onChange={setText} placeholder={search} ariaLabel={search} className="w-full max-sm:basis-full! sm:w-72!" />}
          {filters.map((f) => (
            <Select key={f.name} aria-label={f.label} value={String(chosen[f.name] ?? '')} onChange={(e) => setChosen((c) => ({ ...c, [f.name]: e.target.value }))} className="w-auto! min-w-36">
              <option value="">{f.label}: all</option>
              {f.options.map(([v, label]) => (
                <option key={v} value={v}>
                  {label}
                </option>
              ))}
            </Select>
          ))}
          {actions && <div className="ml-auto flex flex-wrap gap-2">{actions}</div>}
        </div>
      )}
      <Loaded from={found} rows={8}>
        {(d) => (
          <>
            <DataTable
              rows={d.results}
              rowKey={(r) => r.id ?? JSON.stringify(r)}
              columns={columns}
              onRowClick={onOpen}
              pageSize={1000}
              compact={compact}
              empty={filtered ? <EmptyState title="Nothing matches" description="Change the search or the filters." /> : <EmptyState {...empty} />}
            />
            {total > pageSize && (
              <div className="flex items-center justify-end gap-2 text-xs text-ink-600">
                <span className="tabular">
                  {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} of {total}
                </span>
                <Button size="xs" variant="outline" aria-label="Previous page" disabled={page === 1} onClick={() => setPage((p) => p - 1)}>
                  <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
                <Button size="xs" variant="outline" aria-label="Next page" disabled={!d.next} onClick={() => setPage((p) => p + 1)}>
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              </div>
            )}
          </>
        )}
      </Loaded>
    </div>
  )
}

/** A list whose records can be added and changed */
export function Records({ path, noun, columns, fields, editFields = fields, blank, manage, search, filters, query, empty, detail, detailTitle = nameOf, edit = true, create = true, remove, refresh = [], prepare = (b) => b, actions, description }: {
  path: string
  /** One record, in lower case: "supplier" */
  noun: string
  columns: Column<Row>[]
  fields: FieldDef[]
  editFields?: FieldDef[]
  blank?: Row
  /** Who may add and change. 'staff': the staff of Perus. */
  manage: Permission | 'staff'
  search?: string
  filters?: Filter[]
  query?: Query
  empty?: string
  /** Shown when a row is opened, with an Edit button. Without it a row opens its form. */
  detail?: (r: Row, close: () => void) => React.ReactNode
  detailTitle?: (r: Row) => string
  edit?: boolean | ((r: Row) => boolean)
  create?: boolean
  remove?: boolean
  refresh?: string[]
  prepare?: (body: Row, form: Row) => Row
  actions?: React.ReactNode
  description?: string
}) {
  const may = useSession((s) => (manage === 'staff' ? !!s.user?.is_platform_staff : !!s.membership?.permissions.includes(manage)))
  const [open, setOpen] = useState<{ mode: 'new' | 'edit' | 'view'; row?: Row }>()
  const close = () => setOpen(undefined)
  const canEdit = (r: Row) => may && (typeof edit === 'function' ? edit(r) : edit)
  const saved = () => changed(path.split('?')[0]!, ...refresh)
  const add = may && create && (
    <Button variant="primary" size="sm" onClick={() => setOpen({ mode: 'new' })}>
      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
      Add {noun}
    </Button>
  )
  return (
    <>
      <List
        path={path}
        query={query}
        columns={columns}
        search={search}
        filters={filters}
        actions={
          <>
            {actions}
            {add}
          </>
        }
        empty={{ title: `No ${plural(noun)} yet`, description: empty, action: add || undefined }}
        onOpen={(row) => (detail ? setOpen({ mode: 'view', row }) : canEdit(row) && setOpen({ mode: 'edit', row }))}
      />
      {open?.mode === 'view' && (
        <Opened path={path} row={open.row!}>
          {(row) => (
            <Drawer
              open
              onClose={close}
              title={String(detailTitle(row))}
              footer={
                canEdit(row) && (
                  <Button variant="outline" onClick={() => setOpen({ mode: 'edit', row })}>
                    Edit
                  </Button>
                )
              }
            >
              {detail!(row, close)}
            </Drawer>
          )}
        </Opened>
      )}
      {(open?.mode === 'new' || open?.mode === 'edit') && (
        <FormDrawer
          title={open.row ? `Edit ${String(detailTitle(open.row))}` : `Add ${noun}`}
          description={description}
          fields={open.row ? editFields : fields}
          initial={open.row ?? blank}
          onClose={close}
          onSubmit={async (body, form) => {
            await api(open.row ? `${path.split('?')[0]}/${open.row.id}` : path.split('?')[0]!, { method: open.row ? 'PATCH' : 'POST', body: prepare(body, form) })
            toast('Saved')
            await saved()
          }}
        >
          {open.row && remove && (
            <div className="border-t border-line pt-4">
              <Action
                label={`Delete ${noun}`}
                variant="danger"
                text={`Delete ${String(detailTitle(open.row))}? This cannot be undone.`}
                run={async () => {
                  await api(`${path.split('?')[0]}/${open.row!.id}`, { method: 'DELETE' })
                  close()
                }}
                done="Deleted"
                refresh={[path.split('?')[0]!, ...refresh]}
              />
            </div>
          )}
        </FormDrawer>
      )}
    </>
  )
}
/** Keeps an open record as fresh as the list it came from */
export function Opened({ path, row, children }: { path: string; row: Row; children: (r: Row) => React.ReactNode }) {
  const { data } = useData<Row>(`${path.split('?')[0]}/${row.id}`)
  return children(data ? { ...row, ...data } : row)
}
export const plural = (noun: string) => (/(s|x|ch|sh)$/.test(noun) ? `${noun}es` : /[^aeiou]y$/.test(noun) ? `${noun.slice(0, -1)}ies` : `${noun}s`)
