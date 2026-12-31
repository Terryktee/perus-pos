'use client'

import { useState } from 'react'
import { api } from '@/lib/api'
import type { Row } from '@/lib/api'
import { rangeFromPreset, relative } from '@/lib/format'
import { Badge } from '@/components/ui/badge'
import { Card, CardHeader } from '@/components/ui/card'
import { Drawer } from '@/components/ui/dialog'
import { AlertBanner } from '@/components/ui/feedback'
import { QrCode } from '@/components/ui/qr'
import { Action, InlineForm } from '@/components/kit/form'
import { Facts, List, Money, Records, sentence, Status, When } from '@/components/kit/list'
import { Mini, moments, Page, Part } from '@/components/kit/page'

export default function Fiscal() {
  return (
    <Page
      title="Fiscalisation"
      description="Fiscal receipts of ZIMRA. The till signs each receipt itself and sends it when it has internet."
      tabs={[
        { key: 'devices', label: 'Fiscal devices', body: () => <Devices /> },
        { key: 'receipts', label: 'Receipts', body: () => <Receipts /> },
        { key: 'days', label: 'Fiscal days', body: () => <Days /> },
        { key: 'check', label: 'Compare with sales', body: () => <Compare /> },
      ]}
    />
  )
}

function Devices() {
  const FORM = [
    { name: 'device', label: 'Till', type: 'ref', from: 'devices?status=active&page_size=200', required: true, half: true },
    { name: 'environment', label: 'ZIMRA system', type: 'select', required: true, half: true, options: [['test', 'Test'], ['production', 'Production']] },
    { name: 'fdms_device_id', label: 'Device ID', type: 'number', step: '1', required: true, half: true, hint: 'From ZIMRA' },
    { name: 'activation_key', label: 'Activation key', required: true, half: true, hint: '8 characters, from ZIMRA' },
    { name: 'serial_no', label: 'Serial number', required: true, half: true, hint: 'As registered with ZIMRA' },
    { name: 'model_name', label: 'Model name', required: true, half: true, hint: 'As approved by ZIMRA' },
    { name: 'model_version', label: 'Model version', required: true, half: true },
  ] as const
  return (
    <>
      <AlertBanner className="mb-4" tone="warning" title="ZIMRA must approve and register the device first" description="Perus works out and signs fiscal receipts by the published specification. It is not a certificate of compliance: use Production only with a device ZIMRA registered for you." />
      <Records
        path="fiscal-devices"
        noun="fiscal device"
        manage="cloud.manage_fiscalisation"
        edit={false}
        detailTitle={(r) => r.device_name}
        blank={{ environment: 'test' }}
        fields={[...FORM]}
        empty="Enter what ZIMRA gave you for a till. The till makes its own key and registers itself."
        columns={[
          { key: 'n', header: 'Till', render: (r) => <span className="font-medium">{r.device_name}</span> },
          { key: 'i', header: 'Device ID', render: (r) => <span className="tabular">{r.fdms_device_id}</span> },
          { key: 'e', header: '', render: (r) => <Badge tone={r.environment === 'production' ? 'success' : 'warning'}>{sentence(r.environment)}</Badge> },
          { key: 'd', header: 'Fiscal day', render: (r) => (r.day_status ? <Status v={r.day_status} /> : '—') },
          { key: 'q', header: 'Waiting to send', align: 'right', render: (r) => r.queued },
          { key: 'l', header: 'Reported', render: (r) => <span className="text-xs text-ink-600">{relative(r.last_report_at)}</span> },
          { key: 's', header: 'State', render: (r) => <Status v={r.status} /> },
        ]}
        detail={(r) => (
          <>
            {r.last_error && <AlertBanner className="mb-4" tone="danger" title="The till reported a problem" description={r.last_error.message ?? r.last_error.title ?? JSON.stringify(r.last_error)} />}
            <Facts items={[['Device ID', r.fdms_device_id], ['ZIMRA system', sentence(r.environment)], ['Serial number', r.serial_no], ['Model', `${r.model_name} ${r.model_version}`], ['State', <Status key="s" v={r.status} />], ['Fiscal day', <Status key="d" v={r.day_status} />], ['Waiting to send', r.queued], ['Certificate until', <When key="c" v={r.certificate_valid_till} />], ['Taxpayer', r.config?.taxPayerName], ['Settings of ZIMRA read', <When key="g" v={r.config_at} />]]} />
            <div className="mt-6 flex flex-wrap gap-2 border-t border-line pt-4">
              {r.status === 'pending' && <Action label="New activation key" fields={[{ name: 'activation_key', label: 'Activation key', required: true }]} run={(b) => api(`fiscal-devices/${r.id}/reset-activation`, { body: b })} done="Saved" refresh={['fiscal-devices']} />}
              {r.status === 'registered' && <Action variant="danger" label="Suspend" text="The till stops making fiscal receipts. Do this only when ZIMRA agrees, for example when the device is replaced." fields={[{ name: 'reason', label: 'Reason', required: true }]} run={(b) => api(`fiscal-devices/${r.id}/suspend`, { body: b })} done="Suspended" refresh={['fiscal-devices']} />}
              {r.status === 'suspended' && <Action label="Use again" fields={[{ name: 'reason', label: 'Reason', required: true }]} run={(b) => api(`fiscal-devices/${r.id}/resume`, { body: b })} done="In use again" refresh={['fiscal-devices']} />}
            </div>
          </>
        )}
      />
    </>
  )
}

function Receipts() {
  const [open, setOpen] = useState<Row>()
  return (
    <>
      <List
        path="fiscal-receipts"
        search="Receipt number"
        filters={[{ name: 'status', label: 'State', options: [['submitted', 'Sent'], ['queued', 'Waiting'], ['invalid', 'Sent, with remarks'], ['rejected', 'Rejected']] }, { name: 'signature_valid', label: 'Signature', options: [['true', 'Correct'], ['false', 'Wrong']] }]}
        empty={{ title: 'No fiscal receipts yet', description: 'They appear when a till with a fiscal device sells.' }}
        onOpen={setOpen}
        columns={[
          { key: 'n', header: 'Receipt', render: (r) => <span className="font-medium">{r.invoice_no}</span> },
          { key: 'g', header: 'Fiscal number', render: (r) => <span className="tabular">{r.counter} / {r.global_no}</span> },
          { key: 'k', header: 'Kind', render: (r) => sentence(r.type.replace(/([a-z])([A-Z])/g, '$1 $2')) },
          { key: 't', header: 'Issued', render: (r) => <When v={r.issued_at} /> },
          { key: 'a', header: 'Total', align: 'right', render: (r) => <Money v={r.total} currency={r.currency} /> },
          { key: 's', header: 'State', render: (r) => <span className="flex gap-1.5"><Status v={r.status} />{!r.signature_valid && <Badge tone="danger">Wrong signature</Badge>}</span> },
        ]}
      />
      {open && (
        <Drawer open onClose={() => setOpen(undefined)} title={open.invoice_no}>
          <Facts items={[['Kind', open.type], ['Total', <Money key="t" v={open.total} currency={open.currency} />], ['Device', open.fdms_device_id], ['Fiscal day', open.day_number], ['Fiscal number', `${open.counter} / ${open.global_no}`], ['Number at ZIMRA', open.fdms_receipt_id], ['Issued', <When key="i" v={open.issued_at} />], ['Sent', <When key="s" v={open.submitted_at} />], ['State', <Status key="x" v={open.status} />], ['Verification code', <span key="c" className="font-mono text-xs">{open.verification_code}</span>]]} />
          {open.error && <AlertBanner className="mt-4" tone="danger" title="Answer of ZIMRA" description={typeof open.error === 'string' ? open.error : JSON.stringify(open.error)} />}
          {open.qr_url && (
            <Part title="Check at ZIMRA">
              <a href={open.qr_url} target="_blank" rel="noreferrer noopener" className="block w-40"><QrCode text={open.qr_url} /></a>
            </Part>
          )}
        </Drawer>
      )}
    </>
  )
}

function Days() {
  return (
    <List
      path="fiscal-days"
      filters={[{ name: 'status', label: 'State', options: [['FiscalDayOpened', 'Open'], ['FiscalDayClosed', 'Closed'], ['FiscalDayCloseInitiated', 'Closing'], ['FiscalDayCloseFailed', 'Closing failed']] }]}
      empty={{ title: 'No fiscal days yet' }}
      columns={[
        { key: 'n', header: 'Day', render: (r) => <span className="font-medium">{r.number}</span> },
        { key: 'o', header: 'Opened', render: (r) => <When v={r.opened_at} /> },
        { key: 'c', header: 'Closed', render: (r) => <When v={r.closed_at} /> },
        { key: 'r', header: 'Receipts', align: 'right', render: (r) => r.receipt_count },
        { key: 'x', header: 'Signature', render: (r) => (r.signature_valid === null ? '—' : <Status v={r.signature_valid ? 'correct' : 'wrong'} tone={r.signature_valid ? 'success' : 'danger'} />) },
        { key: 's', header: 'State', render: (r) => <Status v={r.status} /> },
        { key: 'e', header: 'Problem', render: (r) => r.error || '—' },
      ]}
    />
  )
}

const WRONG: Record<string, string> = { sale_without_fiscal_receipt: 'Sale without a fiscal receipt', signature_invalid: 'The signature is wrong', fiscal_receipt_without_sale: 'Fiscal receipt without a sale', not_accepted_queued: 'Not sent yet', not_accepted_invalid: 'Accepted with remarks', not_accepted_rejected: 'Rejected by ZIMRA', total_differs: 'The total differs from the sale' }
function Compare() {
  const [result, setResult] = useState<Row>()
  const [initial] = useState(() => rangeFromPreset('7d'))
  return (
    <div className="grid items-start gap-4 lg:grid-cols-3">
      <Card>
        <CardHeader title="Compare a period" description="Every sale of a fiscal till should have one accepted fiscal receipt." />
        <InlineForm
          submitLabel="Compare"
          initial={initial}
          fields={[{ name: 'from', label: 'From', type: 'date', required: true, half: true }, { name: 'to', label: 'To', type: 'date', required: true, half: true }]}
          onSubmit={async (b) => {
            const [start, end] = moments(b.from, b.to)
            setResult(await api('fiscal/reconcile', { body: { start, end } }))
          }}
        />
      </Card>
      {result && (
        <Card className="lg:col-span-2">
          <CardHeader title={result.issues.length ? `${result.issues.length} to look at` : 'Everything agrees'} description={`${result.sales} sales, ${result.receipts} fiscal receipts.`} />
          {result.by_type.length > 0 && <Mini head={['Kind', 'Currency', ['Number'], ['Total']]} rows={result.by_type.map((t: Row) => [t.type, t.currency, t.count, <Money key="t" v={t.total} currency={t.currency} />])} />}
          {result.issues.length > 0 && <Part title="Differences"><Mini head={['Number', 'What is wrong', ['Total']]} rows={result.issues.map((i: Row) => [i.number, WRONG[i.kind] ?? sentence(i.kind), <Money key="t" v={i.total} />])} /></Part>}
        </Card>
      )}
    </div>
  )
}
