'use client'

import { CloudUpload, Database, FileCheck2, Network, RefreshCw } from 'lucide-react'
import { attempt, pos as till, syncNow, useApp, useBiz, useConnectivity, usePos } from '@/lib/store'
import type { Branch, FiscalState } from '@/lib/store'
import { dateTime, money, relative } from '@/lib/format'
import { cn } from '@/lib/utils'
import { Card, CardHeader, StatCard } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DataTable } from '@/components/ui/table'
import { AlertBanner, EmptyState, toast } from '@/components/ui/feedback'

const KIND: Record<string, string> = {
  sale: 'Sale or refund', void: 'Void', 'shift.open': 'Till opened', 'shift.close': 'Till closed', 'cash.move': 'Cash movement', 'customer.create': 'New customer',
}

export function SyncStatusView() {
  const biz = useBiz()
  const pos = usePos()
  const conn = useConnectivity()
  const { pendingSales, pendingStock, refused, localDb, branch, fiscal } = useApp()
  const waiting = biz.transactions.filter((t) => t.sync !== 'synced' && t.deviceId === pos.deviceId)
  const syncing = conn.syncStatus === 'syncing'

  return (
    <div className="h-full overflow-y-auto p-4 sm:p-6 scrollbar-thin">
      <div className="mx-auto max-w-6xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-semibold text-ink-900">Synchronisation</h1>
            <p className="text-xs text-ink-500">Everything is saved on this computer first, then sent to Perus Cloud.</p>
          </div>
          <Button variant="primary" size="sm" disabled={syncing} onClick={() => void syncNow()}>
            <RefreshCw className={cn('h-3.5 w-3.5', syncing && 'animate-spin')} aria-hidden="true" />
            {syncing ? 'Synchronising…' : 'Synchronise now'}
          </Button>
        </div>

        {conn.syncStatus === 'failed' && conn.lastError && <AlertBanner tone="danger" title="Needs attention" description={conn.lastError} />}

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard label="Perus Cloud" value={conn.online ? 'Connected' : 'No connection'} sublabel={`Last contact ${relative(conn.lastSyncAt)}`} />
          <StatCard label="Sales waiting" value={String(pendingSales)} sublabel="Sent when connected" />
          <StatCard label="Stock movements waiting" value={String(pendingStock)} sublabel="Included in the stock shown here" />
          <StatCard label="Products and staff" value={relative(pos.configSyncedAt)} sublabel="Last download" />
        </div>

        {refused.length > 0 && (
          <Card padded={false}>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
              <div>
                <h2 className="text-sm font-semibold text-danger-700">Refused by Perus Cloud</h2>
                <p className="text-xs text-ink-500">These stay on this till. Fix the cause, then send them again.</p>
              </div>
              <Button size="sm" variant="outline" onClick={() => void attempt(async () => (await till.retryRefused(), toast('Sent again', undefined, 'info')))}>
                Send again
              </Button>
            </div>
            <DataTable
              rows={refused}
              rowKey={(r) => r.id}
              compact
              columns={[
                { key: 'at', header: 'When', render: (r) => <span className="text-xs tabular">{dateTime(r.at)}</span> },
                { key: 'type', header: 'What', render: (r) => <span className="text-xs">{KIND[r.type] ?? r.type} {biz.transactions.find((t) => t.id === r.ref)?.number}</span> },
                { key: 'why', header: 'Why', render: (r) => <span className="text-xs text-danger-700">{r.error.message ?? r.error.code ?? 'Unknown'}</span> },
              ]}
            />
          </Card>
        )}

        <Card padded={false}>
          <div className="border-b border-line px-4 py-3">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-ink-900">
              <CloudUpload className="h-4 w-4 text-ink-400" aria-hidden="true" />
              Sales not yet in the cloud
            </h2>
          </div>
          <DataTable
            rows={waiting}
            rowKey={(t) => t.id}
            pageSize={8}
            compact
            empty={<EmptyState title="Nothing is waiting" description="Every sale of this till is in Perus Cloud." />}
            columns={[
              { key: 'n', header: 'Receipt', render: (t) => <span className="font-mono text-xs font-semibold">{t.number}</span> },
              { key: 'at', header: 'Time', render: (t) => <span className="text-xs tabular">{dateTime(t.createdAt)}</span> },
              { key: 'total', header: 'Total', align: 'right', render: (t) => <span className="tabular">{money(t.total)}</span> },
              {
                key: 's', header: 'State',
                render: (t) => <Badge tone={t.sync === 'failed' ? 'danger' : 'warning'}>{t.sync === 'failed' ? 'Refused' : t.relayedAt ? 'Shared with the branch' : 'On this till only'}</Badge>,
              },
            ]}
          />
        </Card>

        <div className="grid gap-5 lg:grid-cols-2">
          <BranchCard branch={branch} />
          <FiscalCard fiscal={fiscal} />
          <Card className="lg:col-span-2">
            <CardHeader title="What happened" description={`Local database: ${localDb.status}, ${localDb.sizeMb.toFixed(1)} MB. A copy is made every day and kept for a week.`} action={<Database className="h-4 w-4 text-ink-400" aria-hidden="true" />} />
            <ul className="max-h-72 divide-y divide-line overflow-y-auto text-xs scrollbar-thin">
              {conn.log.map((l) => (
                <li key={l.id} className="flex items-start gap-3 py-2">
                  <span className="w-36 shrink-0 text-ink-500 tabular">{dateTime(l.at)}</span>
                  <span className={l.status === 'failed' ? 'text-danger-700' : 'text-ink-800'}>{l.message}</span>
                </li>
              ))}
              {!conn.log.length && <li className="py-6 text-center text-ink-400">Nothing yet.</li>}
            </ul>
          </Card>
        </div>
      </div>
    </div>
  )
}

function BranchCard({ branch }: { branch: Branch }) {
  return (
    <Card>
      <CardHeader title="Branch network" description="Tills of one branch share orders, tickets and stock over the local network." action={<Network className="h-4 w-4 text-ink-400" aria-hidden="true" />} />
      {branch.state === 'not_configured' ? (
        <p className="text-xs text-ink-500">Not set up for this location. Choose the main till in Perus Cloud, under Locations.</p>
      ) : (
        <div className="space-y-3 text-xs">
          <p className="flex flex-wrap items-center gap-2">
            <Badge tone={branch.state === 'connected' ? 'success' : 'warning'} dot>
              {branch.state === 'connected' ? 'Connected' : 'Main till not reachable'}
            </Badge>
            {branch.isHost ? 'This is the main till.' : branch.host && `Main till at ${branch.host}`}
            {branch.waiting > 0 && ` ${branch.waiting} updates waiting.`}
          </p>
          <ul className="divide-y divide-line">
            {branch.tills.map((t) => (
              <li key={t.id} className="flex items-center justify-between py-2">
                <span className="font-medium text-ink-900">{t.name}</span>
                <Badge tone={t.online ? 'success' : 'neutral'}>{t.online ? 'Here now' : `Seen ${relative(t.lastSeenAt)}`}</Badge>
              </li>
            ))}
            {!branch.tills.length && <li className="py-2 text-ink-500">No other till seen yet.</li>}
          </ul>
        </div>
      )}
    </Card>
  )
}

function FiscalCard({ fiscal: f }: { fiscal: FiscalState }) {
  return (
    <Card>
      <CardHeader title="Fiscal receipts (ZIMRA)" description="Signed on this till and sent to ZIMRA when connected." action={<FileCheck2 className="h-4 w-4 text-ink-400" aria-hidden="true" />} />
      {!f.enabled ? (
        <p className="text-xs text-ink-500">Not set up for this device. Add its ZIMRA device in Perus Cloud, under Fiscalisation.</p>
      ) : (
        <div className="space-y-3 text-xs">
          <p className="flex flex-wrap items-center gap-2">
            <Badge tone={f.registered ? 'success' : 'warning'} dot>
              {f.registered ? `Device ${f.deviceId}` : 'Not registered with ZIMRA yet'}
            </Badge>
            {f.environment === 'test' && <Badge tone="warning">Test system: receipts are not valid for tax</Badge>}
          </p>
          {f.day && (
            <p>
              Fiscal day {f.day.number}: {f.day.status.replace('FiscalDay', '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()}, since {dateTime(f.day.openedAt)}, {f.day.receipts} receipts
            </p>
          )}
          <p>{f.queued ?? 0} receipts waiting to be sent</p>
          {(f.day?.error || f.error) && <p className="text-danger-700">{f.day?.error ?? f.error}</p>}
          {!!f.rejected && <p className="text-danger-700">{f.rejected} rejected</p>}
          <div className="flex flex-wrap gap-2">
            <Button
              size="xs"
              variant="outline"
              disabled={!f.day || f.day.closing || f.day.status === 'FiscalDayClosed'}
              onClick={() => void attempt(async () => (await till.closeFiscalDay(), toast('The fiscal day will close', 'It closes once every receipt has reached ZIMRA.', 'info')), 'Fiscal day not closed')}
            >
              Close the fiscal day
            </Button>
            {!!f.rejected && (
              <Button size="xs" variant="outline" onClick={() => void attempt(() => till.retryFiscal(), 'Not sent again')}>
                Send rejected again
              </Button>
            )}
          </div>
        </div>
      )}
    </Card>
  )
}
