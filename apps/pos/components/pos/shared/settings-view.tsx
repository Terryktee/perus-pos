'use client'

import { useEffect, useMemo, useState } from 'react'
import { Printer as PrinterIcon, Scale, Tag } from 'lucide-react'
import { attempt, pos as till, useApp, useBiz, useCan } from '@/lib/store'
import type { Printer, Printing } from '@/lib/store'
import { money } from '@/lib/format'
import { Button } from '@/components/ui/button'
import { Card, CardHeader } from '@/components/ui/card'
import { Field, Input, SearchInput, Select, Switch } from '@/components/ui/input'
import { toast } from '@/components/ui/feedback'

const STATIONS = ['kitchen', 'grill', 'bar'] as const

/** Hardware of this computer. Everything about the business is set in Perus Cloud. */
export function SettingsView() {
  const saved = useApp((s) => s.printing)
  const industry = useApp((s) => s.industry)
  const version = useApp((s) => s.version)
  const may = useCan('pos.approve')
  const [p, setP] = useState<Printing>(saved)
  const [installed, setInstalled] = useState<string[]>([])
  const [scale, setScale] = useState('')
  const key = JSON.stringify(saved)
  useEffect(() => setP(JSON.parse(key)), [key])
  useEffect(() => void till.printers().then((r) => setInstalled(r.printers), () => {}), [])
  const change = (patch: Partial<Printing>) => setP((x) => ({ ...x, ...patch }))
  const save = () =>
    attempt(async () => {
      const [host, port] = scale.split(':')
      await till.saveSettings(p, scale ? { host: host!.trim(), port: Number(port) || 4001 } : undefined)
      toast('Saved')
    }, 'Not saved')

  return (
    <div className="h-full overflow-y-auto p-4 sm:p-6 scrollbar-thin">
      <div className="mx-auto max-w-5xl space-y-5">
        <div>
          <h1 className="text-lg font-semibold text-ink-900">Printers, scale and labels</h1>
          <p className="text-xs text-ink-500">
            For this computer only · version {version}. {!may && 'Only a supervisor can change these.'}
          </p>
        </div>
        <fieldset disabled={!may} className="grid gap-5 lg:grid-cols-2">
          <Card>
            <CardHeader title="Receipt printer" action={<PrinterIcon className="h-4 w-4 text-ink-400" aria-hidden="true" />} />
            <div className="space-y-4">
              <PrinterFields id="receipt" value={p.receipt} installed={installed} onChange={(receipt) => change({ receipt })} />
              <div className="grid grid-cols-2 gap-3">
                <Field label="Paper" htmlFor="paper">
                  <Select id="paper" value={p.width} onChange={(e) => change({ width: Number(e.target.value) })}>
                    <option value={48}>80 mm, 48 letters</option>
                    <option value={42}>80 mm, 42 letters</option>
                    <option value={32}>58 mm, 32 letters</option>
                  </Select>
                </Field>
                <Field label="Copies" htmlFor="copies">
                  <Input id="copies" type="number" min="1" max="5" value={p.copies} onChange={(e) => change({ copies: Math.min(5, Math.max(1, Number(e.target.value) || 1)) })} />
                </Field>
              </div>
              <Switch checked={p.openDrawer} onChange={(openDrawer) => change({ openDrawer })} label="Open the cash drawer for cash sales" description="The drawer is connected to the receipt printer." />
              <Button size="sm" variant="outline" onClick={() => void attempt(async () => (await till.testPrint(), toast('Test page sent')), 'Test page not printed')}>
                Print a test page
              </Button>
              <p className="text-[11px] text-ink-500">The test uses the saved settings.</p>
            </div>
          </Card>

          {industry === 'restaurant' && (
            <Card>
              <CardHeader title="Kitchen printers" description="Leave empty when a station only uses the kitchen screen." />
              <div className="space-y-4">
                {STATIONS.map((s) => (
                  <div key={s} className="space-y-2">
                    <p className="text-xs font-semibold capitalize text-ink-700">{s}</p>
                    <PrinterFields id={s} value={p.kitchen[s] ?? { kind: 'none' }} installed={installed} onChange={(v) => change({ kitchen: { ...p.kitchen, [s]: v } })} />
                  </div>
                ))}
              </div>
            </Card>
          )}

          <Card>
            <CardHeader title="Label printer" action={<Tag className="h-4 w-4 text-ink-400" aria-hidden="true" />} />
            <div className="space-y-4">
              <PrinterFields id="label" value={p.label} installed={installed} onChange={(label) => change({ label })} />
              <Field label="Printer language" htmlFor="language">
                <Select id="language" value={p.labelLanguage} onChange={(e) => change({ labelLanguage: e.target.value as Printing['labelLanguage'] })}>
                  <option value="zpl">ZPL (Zebra and compatible label printers)</option>
                  <option value="escpos">ESC/POS (receipt printer with label paper)</option>
                </Select>
              </Field>
            </div>
          </Card>

          <Card>
            <CardHeader title="Counter scale" action={<Scale className="h-4 w-4 text-ink-400" aria-hidden="true" />} />
            <Field label="Address and port" htmlFor="scale" hint="A scale on the network, or behind a serial-to-network adapter. Leave empty to keep what is saved.">
              <Input id="scale" placeholder="192.168.1.60:4001" value={scale} onChange={(e) => setScale(e.target.value)} />
            </Field>
          </Card>
        </fieldset>
        {may && (
          <Button variant="primary" onClick={save}>
            Save settings
          </Button>
        )}
        {industry !== 'restaurant' && <Labels />}
      </div>
    </div>
  )
}

function PrinterFields({ id, value, installed, onChange }: { id: string; value: Printer; installed: string[]; onChange: (p: Printer) => void }) {
  return (
    <div className="grid grid-cols-2 gap-3">
      <Field label="Connection" htmlFor={`${id}-kind`}>
        <Select
          id={`${id}-kind`}
          value={value.kind}
          onChange={(e) => {
            const kind = e.target.value as Printer['kind']
            onChange(kind === 'network' ? { kind, host: '', port: 9100 } : kind === 'windows' ? { kind, name: installed[0] ?? '' } : { kind })
          }}
        >
          <option value="none">None</option>
          <option value="network">Network</option>
          <option value="windows">Installed in Windows</option>
        </Select>
      </Field>
      {value.kind === 'network' && (
        <Field label="Address" htmlFor={`${id}-host`}>
          <Input id={`${id}-host`} placeholder="192.168.1.50" value={value.host} onChange={(e) => onChange({ ...value, host: e.target.value.trim() })} />
        </Field>
      )}
      {value.kind === 'windows' && (
        <Field label="Printer" htmlFor={`${id}-name`}>
          <Select id={`${id}-name`} value={value.name} onChange={(e) => onChange({ ...value, name: e.target.value })}>
            {[...new Set([value.name, ...installed])].filter(Boolean).map((n) => (
              <option key={n}>{n}</option>
            ))}
          </Select>
        </Field>
      )}
    </div>
  )
}

function Labels() {
  const products = useBiz().products
  const [q, setQ] = useState('')
  const [copies, setCopies] = useState(1)
  const found = useMemo(() => {
    const s = q.trim().toLowerCase()
    if (!s) return []
    return products
      .flatMap((p) => (p.variants ? p.variants.map((v) => ({ id: v.id, name: `${p.name} ${[v.size, v.color].filter(Boolean).join(' ')}`, code: v.barcode || v.sku, price: v.price ?? p.price })) : [{ id: p.id, name: p.name, code: p.barcode || p.sku, price: p.price }]))
      .filter((x) => x.code && (x.name.toLowerCase().includes(s) || x.code.toLowerCase().includes(s)))
      .slice(0, 8)
  }, [products, q])
  return (
    <Card>
      <CardHeader title="Print shelf and product labels" />
      <div className="flex gap-3">
        <SearchInput value={q} onChange={setQ} placeholder="Product name or barcode" ariaLabel="Find a product to label" />
        <Input type="number" min="1" max="200" aria-label="Copies of each label" value={copies} onChange={(e) => setCopies(Math.min(200, Math.max(1, Number(e.target.value) || 1)))} className="w-24" />
      </div>
      <ul className="mt-3 divide-y divide-line text-sm">
        {found.map((x) => (
          <li key={x.id} className="flex items-center justify-between gap-3 py-2">
            <span>
              {x.name} <span className="font-mono text-xs text-ink-500">{x.code}</span>
            </span>
            <Button size="xs" variant="outline" onClick={() => void attempt(async () => (await till.printLabels([{ name: x.name, code: x.code, price: money(x.price), copies }]), toast('Labels sent to the printer')), 'Labels not printed')}>
              Print {copies}
            </Button>
          </li>
        ))}
      </ul>
    </Card>
  )
}
