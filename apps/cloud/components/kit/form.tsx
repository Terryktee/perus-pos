'use client'

import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Loader2, Plus, Search, Trash2, X } from 'lucide-react'
import { ApiError, changed, url, useData } from '@/lib/api'
import type { Paged, Row } from '@/lib/api'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import type { ButtonProps } from '@/components/ui/button'
import { Drawer, Modal } from '@/components/ui/dialog'
import { Field, Input, PasswordInput, Select, Switch, Textarea } from '@/components/ui/input'
import { AlertBanner, toast } from '@/components/ui/feedback'

export interface FieldDef {
  name: string
  label: string
  /** ref: one record from a short list. find: one record from a long list, by typing. refs, checks: several. finds: several from a long list. lines: rows of fields. */
  type?: 'text' | 'textarea' | 'email' | 'tel' | 'url' | 'password' | 'number' | 'money' | 'percent' | 'date' | 'datetime' | 'select' | 'switch' | 'color' | 'file' | 'ref' | 'find' | 'refs' | 'finds' | 'checks' | 'words' | 'lines'
  options?: readonly (readonly [string, string])[]
  /** Path of the records to choose from */
  from?: string
  title?: (r: Row) => string
  /** What an empty choice means, instead of "None" */
  none?: string
  fields?: FieldDef[]
  /** Values of a new line */
  blank?: Row
  required?: boolean
  hint?: string
  placeholder?: string
  /** Half the width */
  half?: boolean
  show?: (v: Row) => boolean
  accept?: string
  /** For `find`: also fill other fields from the chosen record */
  fill?: (r: Row) => Row
  min?: number
  step?: string
  autoComplete?: string
}

export const nameOf = (r: Row) => r.name ?? r.title ?? r.label ?? r.number ?? r.id

const pad = (n: number) => String(n).padStart(2, '0')
function localTime(iso?: string | null) {
  if (!iso) return ''
  const d = new Date(iso)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}
/** What the inputs hold for a record of the API */
export function toForm(fields: FieldDef[], r: Row = {}): Row {
  const v: Row = {}
  for (const f of fields) {
    const x = r[f.name]
    if (f.type === 'datetime') v[f.name] = localTime(x)
    else if (f.type === 'percent') v[f.name] = x === undefined || x === null || x === '' ? '' : String(Math.round(Number(x) * 1e6) / 1e4)
    else if (f.type === 'switch') v[f.name] = !!x
    else if (f.type === 'refs' || f.type === 'finds' || f.type === 'checks') v[f.name] = x ?? []
    else if (f.type === 'words') v[f.name] = Array.isArray(x) ? x.join(', ') : ''
    else if (f.type === 'lines') v[f.name] = (x ?? []).map((line: Row) => ({ ...line, ...toForm(f.fields!, line), _key: line.id ?? crypto.randomUUID() }))
    else if (f.type === 'file') v[f.name] = undefined
    else v[f.name] = x ?? ''
    if (f.type === 'find' && r[`${f.name}_name`]) v[`${f.name}_name`] = r[`${f.name}_name`]
  }
  return v
}
/** What the API gets. Amounts stay text, so they are never rounded on the way. */
export function toBody(fields: FieldDef[], v: Row): Row {
  const body: Row = {}
  for (const f of fields) {
    if (f.show && !f.show(v)) continue
    const x = v[f.name]
    const empty = x === '' || x === undefined || x === null
    switch (f.type) {
      case 'number': case 'money':
        if (!empty) body[f.name] = String(x).trim()
        else if (!f.required) body[f.name] = undefined
        break
      case 'percent':
        if (!empty) body[f.name] = (Math.round(Number(x) * 100) / 10_000).toFixed(4)
        break
      case 'ref': case 'find': case 'date':
        body[f.name] = empty ? null : x
        break
      case 'datetime':
        body[f.name] = empty ? null : new Date(x).toISOString()
        break
      case 'words':
        body[f.name] = String(x ?? '').split(/[,\n;]/).map((w) => w.trim()).filter(Boolean)
        break
      case 'lines':
        body[f.name] = (x ?? []).map((line: Row) => ({ ...(line.id && { id: line.id }), ...toBody(f.fields!, line) }))
        break
      case 'password': case 'file':
        if (!empty) body[f.name] = x
        break
      default:
        body[f.name] = typeof x === 'string' ? x.trim() : x
    }
    if (f.required && body[f.name] === null) delete body[f.name]
  }
  return body
}

export function Fields({ fields, value, onChange, errors = {}, path = '' }: { fields: FieldDef[]; value: Row; onChange: (patch: Row) => void; errors?: Record<string, string>; path?: string }) {
  return (
    <div className="grid grid-cols-1 gap-x-3 gap-y-4 sm:grid-cols-2">
      {fields.map((f) =>
        f.show && !f.show(value) ? null : (
          <div key={f.name} className={cn(!f.half && 'sm:col-span-2')}>
            <One f={f} value={value} onChange={onChange} errors={errors} path={path} />
          </div>
        ),
      )}
    </div>
  )
}

function One({ f, value, onChange, errors, path }: { f: FieldDef; value: Row; onChange: (patch: Row) => void; errors: Record<string, string>; path: string }) {
  const id = `f-${useId()}`
  const x = value[f.name]
  const set = (v: unknown) => onChange({ [f.name]: v })
  const error = errors[path + f.name]
  if (f.type === 'switch') return <Switch checked={!!x} onChange={set} label={f.label} description={f.hint} />
  if (f.type === 'lines') return <Lines f={f} rows={x ?? []} onChange={set} errors={errors} path={`${path}${f.name}.`} error={error} />
  if (f.type === 'checks' || f.type === 'refs') return <Checks f={f} value={x ?? []} onChange={set} error={error} />
  if (f.type === 'finds') return <Finds id={id} f={f} value={x ?? []} onChange={set} error={error} />
  const common = { id, invalid: !!error, required: f.required, placeholder: f.placeholder, autoComplete: f.autoComplete, value: x ?? '', onChange: (e: { target: { value: string } }) => set(e.target.value) }
  const input = () => {
    switch (f.type) {
      case 'textarea':
        return <Textarea {...common} rows={4} />
      case 'password':
        return <PasswordInput {...common} autoComplete={f.autoComplete ?? 'new-password'} />
      case 'number':
        return <Input {...common} type="number" inputMode="decimal" step={f.step ?? 'any'} min={f.min ?? 0} className="tabular" />
      case 'money':
        return <Input {...common} type="number" inputMode="decimal" step="0.01" min={0} className="tabular" />
      case 'percent':
        return <Input {...common} type="number" inputMode="decimal" step="0.01" min={0} max={100} className="tabular" />
      case 'datetime':
        return <Input {...common} type="datetime-local" />
      case 'file':
        return <Input id={id} type="file" required={f.required} accept={f.accept} onChange={(e) => set(e.target.files?.[0])} className="py-1.5 text-xs" />
      case 'select':
        return (
          <Select {...common}>
            {!f.required && <option value="">—</option>}
            {f.required && !x && <option value="">Choose…</option>}
            {f.options!.map(([v, label]) => (
              <option key={v} value={v}>
                {label}
              </option>
            ))}
          </Select>
        )
      case 'ref':
        return <RefSelect f={f} common={common} />
      case 'find':
        return <Find id={id} f={f} value={x} name={value[`${f.name}_name`]} invalid={!!error} onPick={(r) => onChange({ [f.name]: r?.id ?? '', [`${f.name}_name`]: r && (f.title ?? nameOf)(r), ...(r && f.fill?.(r)) })} />
      default:
        return <Input {...common} type={f.type === 'words' ? 'text' : (f.type ?? 'text')} />
    }
  }
  return (
    <Field label={f.type === 'percent' ? `${f.label} (%)` : f.label} htmlFor={id} required={f.required} hint={f.hint} error={error}>
      {input()}
    </Field>
  )
}

function RefSelect({ f, common }: { f: FieldDef; common: any }) {
  const { data, loading } = useData<Paged>(url(f.from!, f.from!.includes('?') ? undefined : { page_size: 200 }))
  return (
    <Select {...common}>
      <option value="">{loading ? 'Loading…' : f.required ? 'Choose…' : (f.none ?? 'None')}</option>
      {data?.results.map((r) => (
        <option key={r.id} value={r.id}>
          {(f.title ?? nameOf)(r)}
        </option>
      ))}
    </Select>
  )
}

/** Type to find one of many records */
export function Find({ id, f, value, name, invalid, onPick }: { id?: string; f: Pick<FieldDef, 'from' | 'title' | 'placeholder' | 'required'>; value?: string; name?: string; invalid?: boolean; onPick: (r: Row | undefined) => void }) {
  const [text, setText] = useState('')
  const [open, setOpen] = useState(false)
  const [at, setAt] = useState(0)
  const wanted = useDebounced(text, 250)
  const title = f.title ?? nameOf
  const [path, extra] = f.from!.split('?')
  const { data, loading } = useData<Paged>(open ? url(path!, { ...Object.fromEntries(new URLSearchParams(extra)), search: wanted, page_size: 10 }) : null)
  const listId = useId()
  // What was found before stays until there is something newer, so the list does not vanish under a finger.
  const [shown, setShown] = useState<Row[]>([])
  if (data && data.results !== shown) setShown(data.results)
  const rows = data?.results ?? shown
  const pick = (r: Row) => {
    setOpen(false)
    setText('')
    onPick(r)
  }
  if (value)
    return (
      <div className="flex h-9 items-center justify-between gap-2 rounded-md border border-line-strong bg-ink-50/60 px-3 text-sm">
        <span className="truncate">{name ?? 'Chosen'}</span>
        <button type="button" aria-label={`Change ${name ?? 'choice'}`} onClick={() => onPick(undefined)} className="rounded p-0.5 text-ink-400 hover:text-ink-800">
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
    )
  return (
    <div className="relative" onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setOpen(false)}>
      <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-ink-400" aria-hidden="true" />
      <Input
        id={id}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open && rows[at] ? `${listId}-${at}` : undefined}
        autoComplete="off"
        invalid={invalid}
        required={f.required}
        placeholder={f.placeholder ?? 'Type to search'}
        className="pl-8"
        value={text}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          setText(e.target.value)
          setOpen(true)
          setAt(0)
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            setOpen(true)
            setAt((i) => Math.min(rows.length - 1, Math.max(0, i + (e.key === 'ArrowDown' ? 1 : -1))))
          } else if (e.key === 'Enter' && open) {
            e.preventDefault()
            if (rows[at] && wanted === text) pick(rows[at])
          } else if (e.key === 'Escape' && open) {
            e.preventDefault()
            setOpen(false)
          }
        }}
      />
      {open && (
        <ul id={listId} role="listbox" className="absolute z-20 mt-1 max-h-64 w-full overflow-y-auto rounded-md border border-line bg-surface py-1 text-sm shadow-lg scrollbar-thin">
          {rows.map((r, i) => (
            <li key={r.id} id={`${listId}-${i}`} role="option" aria-selected={i === at} tabIndex={-1} onMouseDown={(e) => {
              // At the press, not the click: the list may be replaced by newer results in between.
              e.preventDefault()
              if (e.button === 0) pick(r)
            }} className={cn('cursor-pointer px-3 py-1.5', i === at ? 'bg-brand-50' : 'hover:bg-ink-50')}>
              {title(r)} {r.sku && <span className="font-mono text-xs text-ink-400">{r.sku}</span>}
            </li>
          ))}
          {!rows.length && <li className="px-3 py-1.5 text-ink-500">{loading ? 'Searching…' : 'Nothing found'}</li>}
        </ul>
      )}
    </div>
  )
}

/** Several of many records: found by typing, shown as chips */
function Finds({ id, f, value, onChange, error }: { id: string; f: FieldDef; value: string[]; onChange: (v: string[]) => void; error?: string }) {
  return (
    <Field label={f.label} htmlFor={id} required={f.required} hint={f.hint} error={error}>
      <Find id={id} f={{ ...f, required: f.required && !value.length }} onPick={(r) => r && !value.includes(r.id) && onChange([...value, r.id])} />
      {value.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-1.5">
          {value.map((v) => (
            <Chip key={v} path={`${f.from!.split('?')[0]}/${v}`} title={f.title ?? nameOf} onRemove={() => onChange(value.filter((k) => k !== v))} />
          ))}
        </ul>
      )}
    </Field>
  )
}
function Chip({ path, title, onRemove }: { path: string; title: (r: Row) => string; onRemove: () => void }) {
  const { data } = useData<Row>(path)
  const name = data ? title(data) : '…'
  return (
    <li className="flex items-center gap-1 rounded-md border border-line bg-ink-50 py-0.5 pl-2 pr-1 text-xs">
      {name}
      <button type="button" aria-label={`Remove ${name}`} onClick={onRemove} className="rounded p-0.5 text-ink-400 hover:text-danger-600">
        <X className="h-3 w-3" aria-hidden="true" />
      </button>
    </li>
  )
}

function Checks({ f, value, onChange, error }: { f: FieldDef; value: string[]; onChange: (v: string[]) => void; error?: string }) {
  const { data } = useData<Paged>(f.from ? url(f.from, { page_size: 200 }) : null)
  const options = f.options ?? data?.results.map((r) => [r.id, (f.title ?? nameOf)(r)] as const) ?? []
  return (
    <fieldset>
      <legend className="mb-1.5 text-xs font-medium text-ink-700">
        {f.label} {f.required && <span className="text-danger-500">*</span>}
      </legend>
      <div className="grid max-h-56 gap-x-3 gap-y-1.5 overflow-y-auto rounded-md border border-line p-3 text-sm scrollbar-thin sm:grid-cols-2">
        {options.map(([v, label]) => (
          <label key={v} className="flex items-start gap-2">
            <input type="checkbox" className="mt-0.5 accent-brand-500" checked={value.includes(v)} onChange={(e) => onChange(e.target.checked ? [...value, v] : value.filter((k) => k !== v))} />
            {label}
          </label>
        ))}
        {!options.length && <span className="text-xs text-ink-500">Nothing to choose from yet.</span>}
      </div>
      {(error ?? f.hint) && <p className={cn('mt-1 text-xs', error ? 'text-danger-600' : 'text-ink-500')}>{error ?? f.hint}</p>}
    </fieldset>
  )
}

function Lines({ f, rows, onChange, errors, path, error }: { f: FieldDef; rows: Row[]; onChange: (v: Row[]) => void; errors: Record<string, string>; path: string; error?: string }) {
  const add = () => onChange([...rows, { ...toForm(f.fields!), ...f.blank, _key: crypto.randomUUID() }])
  return (
    <fieldset className="space-y-2">
      <legend className="mb-1.5 text-xs font-medium text-ink-700">{f.label}</legend>
      {rows.map((row, i) => (
        <div key={row._key} className="relative rounded-md border border-line bg-ink-50/40 p-3 pr-9">
          <Fields fields={f.fields!} value={row} path={`${path}${i}.`} errors={errors} onChange={(patch) => onChange(rows.map((r, k) => (k === i ? { ...r, ...patch } : r)))} />
          <button type="button" aria-label={`Remove line ${i + 1}`} onClick={() => onChange(rows.filter((_, k) => k !== i))} className="absolute right-2 top-2 rounded p-1 text-ink-400 hover:bg-danger-50 hover:text-danger-600">
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      ))}
      {error && <p className="text-xs text-danger-600">{error}</p>}
      <Button size="sm" variant="outline" onClick={add}>
        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
        Add {rows.length ? 'another' : 'a line'}
      </Button>
    </fieldset>
  )
}

export function useDebounced<T>(value: T, ms: number): T {
  const [late, setLate] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setLate(value), ms)
    return () => clearTimeout(t)
  }, [value, ms])
  return late
}

/** State, sending and error handling of any form */
export function useForm(fields: FieldDef[], initial: Row | undefined, send: (body: Row, form: Row) => Promise<unknown>) {
  const [value, setValue] = useState<Row>(() => toForm(fields, initial))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault()
    e?.stopPropagation()
    if (running.current) return
    running.current = true
    setBusy(true)
    setErrors({})
    setProblem('')
    try {
      await send(toBody(fields, value), value)
    } catch (x) {
      const found = x instanceof ApiError ? x.fields : {}
      setErrors(found)
      const known = new Set(Object.keys(found))
      const shown = (k: string) => fields.some((f) => k === f.name || k.startsWith(`${f.name}.`))
      const others = [...known].filter((k) => !shown(k)).map((k) => (k.endsWith('non_field_errors') ? found[k] : `${k.replaceAll('_', ' ')}: ${found[k]}`))
      setProblem(others.join(' ') || (known.size ? 'Check the marked fields.' : x instanceof Error ? x.message : String(x)))
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  return { value, change: (patch: Row) => setValue((v) => ({ ...v, ...patch })), errors, problem, busy, submit }
}

export function FormDrawer({ title, description, fields, initial, submitLabel = 'Save', onSubmit, onClose, children }: {
  title: string; description?: string; fields: FieldDef[]; initial?: Row; submitLabel?: string
  onSubmit: (body: Row, form: Row) => Promise<unknown>
  onClose: () => void
  children?: React.ReactNode
}) {
  const id = useId()
  const form = useForm(fields, initial, async (body, raw) => {
    await onSubmit(body, raw)
    onClose()
  })
  return (
    <Drawer
      open
      onClose={onClose}
      title={title}
      description={description}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form={id} variant="primary" disabled={form.busy}>
            {form.busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            {submitLabel}
          </Button>
        </>
      }
    >
      <form id={id} onSubmit={form.submit} className="space-y-4">
        {form.problem && <AlertBanner tone="danger" title={form.problem} />}
        <Fields fields={fields} value={form.value} onChange={form.change} errors={form.errors} />
        {children}
      </form>
    </Drawer>
  )
}

/** A form that is part of a page */
export function InlineForm({ fields, initial, submitLabel = 'Save', onSubmit, disabled }: { fields: FieldDef[]; initial?: Row; submitLabel?: string; onSubmit: (body: Row, form: Row) => Promise<unknown>; disabled?: boolean }) {
  const form = useForm(fields, initial, onSubmit)
  return (
    <form onSubmit={form.submit} className="space-y-4">
      {form.problem && <AlertBanner tone="danger" title={form.problem} />}
      <fieldset disabled={disabled} className="min-w-0">
        <Fields fields={fields} value={form.value} onChange={form.change} errors={form.errors} />
      </fieldset>
      {!disabled && (
        <Button type="submit" variant="primary" disabled={form.busy}>
          {form.busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
          {submitLabel}
        </Button>
      )}
    </form>
  )
}

/** A button that changes something: asks first when that is wanted, shows what went wrong, and refreshes the page */
export function Action({ label, title, text, fields, initial, run, done, refresh = [], variant = 'outline', size = 'sm', icon, disabled }: {
  label: string
  /** Heading of the question. Without `text` and `fields` the button acts at once. */
  title?: string
  text?: string
  fields?: FieldDef[]
  initial?: Row
  run: (body: Row) => Promise<unknown>
  done?: string
  refresh?: string[]
  variant?: ButtonProps['variant']
  size?: ButtonProps['size']
  icon?: React.ReactNode
  disabled?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const go = async (body: Row) => {
    await run(body)
    if (done) toast(done)
    if (refresh.length) await changed(...refresh)
  }
  const now = async () => {
    setBusy(true)
    try {
      await go({})
    } catch (e) {
      toast('That did not work', e instanceof Error ? e.message : String(e), 'error')
    }
    setBusy(false)
  }
  return (
    <>
      <Button variant={variant} size={size} disabled={disabled || busy} onClick={() => (text || fields ? setOpen(true) : void now())}>
        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : icon}
        {label}
      </Button>
      {open && createPortal(<Ask title={title ?? label} text={text} label={label} danger={variant === 'danger'} fields={fields ?? []} initial={initial} onClose={() => setOpen(false)} onSubmit={go} />, document.body)}
    </>
  )
}
function Ask({ title, text, label, danger, fields, initial, onSubmit, onClose }: { title: string; text?: string; label: string; danger: boolean; fields: FieldDef[]; initial?: Row; onSubmit: (b: Row) => Promise<unknown>; onClose: () => void }) {
  const id = useId()
  const form = useForm(fields, initial, async (body) => {
    await onSubmit(body)
    onClose()
  })
  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      dismissible={!form.busy}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={form.busy}>
            Cancel
          </Button>
          <Button type="submit" form={id} variant={danger ? 'danger' : 'primary'} disabled={form.busy}>
            {form.busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            {label}
          </Button>
        </>
      }
    >
      <form id={id} onSubmit={form.submit} className="space-y-4">
        {text && <p className="text-sm text-ink-700">{text}</p>}
        {form.problem && <AlertBanner tone="danger" title={form.problem} />}
        <Fields fields={fields} value={form.value} onChange={form.change} errors={form.errors} />
      </form>
    </Modal>
  )
}

/** Names for ids, from a list short enough to load whole */
export function useNames(path: string | null) {
  const { data } = useData<Paged>(path && url(path, { page_size: 200 }))
  return useMemo(() => {
    const names = new Map(data?.results.map((r) => [r.id, nameOf(r)]))
    return (id?: string | null) => (id ? (names.get(id) ?? '…') : '—')
  }, [data])
}
