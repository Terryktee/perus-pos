'use client'

import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { useState } from 'react'
import { Check, Loader2 } from 'lucide-react'
import { api, changed, fileUrl, useData } from '@/lib/api'
import type { Row } from '@/lib/api'
import { date } from '@/lib/format'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Card, CardHeader } from '@/components/ui/card'
import { AlertBanner, PageHeader } from '@/components/ui/feedback'
import { Field, Select, Switch } from '@/components/ui/input'
import { InlineForm } from '@/components/kit/form'
import type { FieldDef } from '@/components/kit/form'
import { Loaded } from '@/components/kit/list'
import { Mini, Part } from '@/components/kit/page'

const STEPS = ['Choose the file', 'Say what the columns are', 'Check', 'Done']

export default function Import() {
  const params = useSearchParams()
  const router = useRouter()
  const run = params.get('run')
  const [step, setStep] = useState(1)
  const at = run ? step : 0
  return (
    <>
      <PageHeader title="Upload a file" breadcrumbs={[{ label: 'Intelligence', href: '/cloud/intelligence' }, { label: 'Upload a file' }]} description="From any other till or accounting program. The file itself is kept unchanged, and an import can be undone." />
      <ol className="mb-5 flex flex-wrap gap-x-6 gap-y-2 text-sm">
        {STEPS.map((s, i) => (
          <li key={s} aria-current={i === at ? 'step' : undefined} className={cn('flex items-center gap-2', i === at ? 'font-semibold text-ink-900' : 'text-ink-500')}>
            <span className={cn('flex h-6 w-6 items-center justify-center rounded-full text-xs', i < at ? 'bg-brand-600 text-white' : i === at ? 'bg-ink-900 text-white' : 'bg-ink-100')}>{i < at ? <Check className="h-3.5 w-3.5" aria-label="Done" /> : i + 1}</span>
            {s}
          </li>
        ))}
      </ol>
      {run ? <Work key={run} id={run} step={step} onStep={setStep} /> : <Choose source={params.get('source')} onReady={(id) => { setStep(1); router.replace(`/cloud/intelligence/import?run=${id}`) }} />}
    </>
  )
}

function Choose({ source, onReady }: { source: string | null; onReady: (run: string) => void }) {
  const fields: FieldDef[] = [
    { name: 'source', label: 'Where does it come from?', type: 'ref', from: 'data-sources?kind=file&page_size=200', none: 'A new source', hint: 'Choose the same source for the next file: Perus then remembers the columns and leaves out rows it already has.' },
    { name: 'name', label: 'Name of the new source', required: true, half: true, placeholder: 'Old till system', show: (v) => !v.source },
    { name: 'dataset', label: 'The file holds', type: 'select', required: true, half: true, options: [['sales', 'Sales'], ['expenses', 'Expenses'], ['stock', 'A stock list']], show: (v) => !v.source },
    { name: 'file', label: 'File', type: 'file', required: true, accept: '.xlsx,.csv,.txt,.json', hint: 'Excel (.xlsx), CSV or JSON. The first row must hold the names of the columns.' },
  ]
  return (
    <Card className="max-w-2xl">
      <InlineForm
        fields={fields}
        initial={{ source, dataset: 'sales' }}
        submitLabel="Read the file"
        onSubmit={async ({ source: known, file, name, dataset }) => {
          const id = known ?? (await api('data-sources', { body: { name, dataset, kind: 'file' } })).id
          const body = new FormData()
          body.set('file', file)
          const run = await api(`data-sources/${id}/upload`, { body })
          await changed('data-sources', 'imports')
          onReady(run.id)
        }}
      />
    </Card>
  )
}

function Work({ id, step, onStep }: { id: string; step: number; onStep: (n: number) => void }) {
  const run = useData<Row>(`imports/${id}`)
  const fields = useData<Record<string, Row[]>>('intelligence/fields')
  return <Loaded from={run}>{(r) => <Loaded from={fields}>{(f) => <Columns run={r} fields={f[r.dataset]!} step={r.status === 'preview' ? step : 3} onStep={onStep} />}</Loaded>}</Loaded>
}

function Columns({ run, fields, step, onStep }: { run: Row; fields: Row[]; step: number; onStep: (n: number) => void }) {
  const [mapping, setMapping] = useState<Record<string, string>>(run.mapping ?? {})
  const [options, setOptions] = useState<Record<string, string>>({ date_order: 'dmy', decimal: '.', currency: 'USD', ...run.options })
  const [replace, setReplace] = useState(false)
  const [check, setCheck] = useState<Row>()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const missing = fields.filter((f) => f.required && !mapping[f.field])
  const go = async (f: () => Promise<void>) => {
    setBusy(true)
    setProblem('')
    try {
      await f()
    } catch (e) {
      setProblem((e as Error).message)
    }
    setBusy(false)
  }
  const body = { mapping: Object.fromEntries(Object.entries(mapping).filter(([, v]) => v)), options }
  const error = problem && <AlertBanner className="mb-4" tone="danger" title={problem} />

  if (step === 3)
    return (
      <Card className="max-w-2xl">
        <CardHeader title={run.status === 'applied' ? 'Your data is in' : 'This import is finished'} />
        <Mini head={['Rows', ['Number']]} rows={[['Added', run.valid_rows], ['Known already, skipped', run.duplicate_rows], ['Left out because of a problem', run.error_rows]]} />
        <div className="mt-5 flex flex-wrap items-center gap-3">
          <Link href="/cloud/intelligence" className="inline-flex h-9 items-center rounded-md bg-brand-600 px-3.5 text-sm font-semibold text-white hover:bg-brand-700">Open the dashboard</Link>
          {run.error_rows > 0 && <a href={fileUrl(`imports/${run.id}/errors`)} className="text-sm font-medium text-brand-700 underline">Download the rows that were left out</a>}
        </div>
      </Card>
    )

  if (step === 2 && check) {
    const { counts } = check
    const shown = fields.filter((f) => mapping[f.field])
    return (
      <Card>
        {error}
        <CardHeader title={`${counts.valid} rows can be added`} description={`${check.from ? `From ${date(check.from)} to ${date(check.to)}. ` : ''}Total ${check.total} ${options.currency}. Compare this with your own system before you go on.`} />
        <Mini head={['Rows', ['Number']]} rows={[['Ready to add', counts.valid], ['Known already, skipped', counts.duplicate], ['With a problem, left out', counts.error]]} />
        {check.warnings.length > 0 && <AlertBanner className="mt-4" tone="warning" title="Good to know" description={check.warnings.map((w: Row) => w.message ?? String(w)).join(' ')} />}
        <Part title="The first rows, as Perus reads them">
          <Mini head={['Row', ...shown.map((f) => f.label)]} rows={check.sample.map((r: Row) => [r.row, ...shown.map((f) => r[f.field] ?? '—')])} />
        </Part>
        {check.errors.length > 0 && (
          <Part title={`Problems${check.errors.length < counts.error ? ` (the first ${check.errors.length})` : ''}`}>
            <div className="max-h-64 overflow-y-auto scrollbar-thin"><Mini head={['Row', 'Problem']} rows={check.errors.map((e: Row) => [e.row, e.problems.join('; ')])} /></div>
          </Part>
        )}
        <div className="mt-5 space-y-4 border-t border-line pt-4">
          <Switch checked={replace} onChange={setReplace} label="Replace everything this source gave before" description="Off: the new rows are added to what is there." />
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => onStep(1)} disabled={busy}>Back</Button>
            <Button
              variant="primary"
              disabled={busy || (!counts.valid && !replace)}
              onClick={() => go(async () => {
                await api(`imports/${run.id}/apply`, { body: { ...body, replace, save_template: true } })
                await changed('imports', 'intelligence', 'data-sources')
              })}
            >
              {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              Add {counts.valid} rows
            </Button>
          </div>
        </div>
      </Card>
    )
  }

  return (
    <Card>
      {error}
      <CardHeader title={run.filename} description={`${run.total_rows} rows. Perus already chose the columns it recognised: check them.`} />
      <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
        {fields.map((f) => (
          <Field key={f.field} label={f.label} htmlFor={`c-${f.field}`} required={f.required}>
            <Select id={`c-${f.field}`} value={mapping[f.field] ?? ''} onChange={(e) => setMapping((m) => ({ ...m, [f.field]: e.target.value }))}>
              <option value="">{f.required ? 'Choose a column…' : 'Not in the file'}</option>
              {run.columns.map((c: string) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Select>
          </Field>
        ))}
      </div>
      <Part title="How the file is written">
        <div className="grid gap-x-4 gap-y-3 sm:grid-cols-3">
          {([['date_order', 'Dates', [['dmy', 'Day first: 31/12/2026'], ['mdy', 'Month first: 12/31/2026']]], ['decimal', 'Amounts', [['.', 'Point: 1,234.50'], [',', 'Comma: 1.234,50']]], ['currency', 'Currency', [['USD', 'US dollar'], ['ZWG', 'Zimbabwe gold'], ['ZAR', 'Rand']]]] as const).map(([k, label, list]) => (
            <Field key={k} label={label} htmlFor={`o-${k}`}>
              <Select id={`o-${k}`} value={options[k]} onChange={(e) => setOptions((o) => ({ ...o, [k]: e.target.value }))}>
                {list.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </Select>
            </Field>
          ))}
        </div>
      </Part>
      <div className="mt-5 flex items-center gap-3 border-t border-line pt-4">
        <Button
          variant="primary"
          disabled={busy || missing.length > 0}
          onClick={() => go(async () => {
            setCheck(await api(`imports/${run.id}/preview`, { body }))
            onStep(2)
          })}
        >
          {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
          Check the rows
        </Button>
        {missing.length > 0 && <span className="text-xs text-ink-600">Still needed: {missing.map((f) => f.label).join(', ')}</span>}
      </div>
    </Card>
  )
}
