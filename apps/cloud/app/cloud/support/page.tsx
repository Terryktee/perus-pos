'use client'

import { useRouter, useSearchParams } from 'next/navigation'
import { useState } from 'react'
import { api, changed, useData } from '@/lib/api'
import type { Paged, Row } from '@/lib/api'
import { dateTime } from '@/lib/format'
import { Button } from '@/components/ui/button'
import { Card, CardHeader } from '@/components/ui/card'
import { Drawer } from '@/components/ui/dialog'
import { AlertBanner, EmptyState, toast } from '@/components/ui/feedback'
import { SearchInput } from '@/components/ui/input'
import { Action, FormDrawer, InlineForm, useDebounced } from '@/components/kit/form'
import { List, Loaded, sentence, Status, When } from '@/components/kit/list'
import { Page } from '@/components/kit/page'
import { Conversation, PRIORITY, sendWithFiles, TICKET_ABOUT, TICKET_STATE } from '@/components/kit/ticket'

export default function Support() {
  const ticket = useSearchParams().get('ticket')
  return (
    <>
      <Page
        title="Help & support"
        tabs={[
          { key: 'tickets', label: 'Your questions', body: () => <Tickets /> },
          { key: 'help', label: 'Guides', body: () => <Guides /> },
          { key: 'status', label: 'System status', body: () => <SystemStatus /> },
        ]}
      />
      {ticket && <Ticket key={ticket} id={ticket} />}
    </>
  )
}

function Tickets() {
  const router = useRouter()
  const [ask, setAsk] = useState(false)
  return (
    <>
      <List
        path="support-tickets"
        search="Search your questions"
        filters={[{ name: 'status', label: 'State', options: TICKET_STATE }]}
        empty={{ title: 'No questions yet', description: 'Ask us anything about Perus. You see the answer here and by email.' }}
        actions={<Button size="sm" variant="primary" onClick={() => setAsk(true)}>Ask a question</Button>}
        onOpen={(r) => router.push(`/cloud/support?ticket=${r.id}`)}
        columns={[
          { key: 'n', header: 'Number', render: (r) => <span className="tabular">#{r.number}</span> },
          { key: 's', header: 'Subject', render: (r) => <span className="font-medium">{r.subject}</span> },
          { key: 'c', header: 'About', render: (r) => TICKET_ABOUT.find(([k]) => k === r.category)?.[1] },
          { key: 'b', header: 'Asked by', render: (r) => r.opened_by_name },
          { key: 'u', header: 'Changed', render: (r) => <When v={r.updated_at} /> },
          { key: 'x', header: 'State', render: (r) => <Status v={r.status} /> },
        ]}
      />
      {ask && (
        <FormDrawer
          title="Ask a question"
          submitLabel="Send"
          initial={{ category: 'pos', priority: 'normal' }}
          fields={[{ name: 'subject', label: 'Subject', required: true }, { name: 'category', label: 'About', type: 'select', required: true, half: true, options: TICKET_ABOUT }, { name: 'priority', label: 'How urgent', type: 'select', required: true, half: true, options: PRIORITY }, { name: 'body', label: 'What happened, and what did you expect?', type: 'textarea', required: true }, { name: 'file', label: 'Picture or file', type: 'file', hint: 'Never send passwords or PINs.' }]}
          onClose={() => setAsk(false)}
          onSubmit={async (b) => {
            const t = await sendWithFiles('support-tickets', b)
            toast('Sent', `Your question has number ${t.number}.`)
            await changed('support-tickets')
          }}
        />
      )}
    </>
  )
}

function Ticket({ id }: { id: string }) {
  const router = useRouter()
  const found = useData<Row>(`support-tickets/${id}`)
  const [sent, setSent] = useState(0)
  return (
    <Drawer open onClose={() => router.replace('/cloud/support')} title={found.data ? `#${found.data.number} ${found.data.subject}` : 'Question'}>
      <Loaded from={found}>
        {(t) => (
          <>
            <div className="mb-4 flex items-center justify-between gap-2">
              <Status v={t.status} />
              {t.status !== 'closed' && <Action size="xs" label="This is solved" run={() => api(`support-tickets/${id}/close`, { method: 'POST' })} done="Closed" refresh={['support-tickets']} />}
            </div>
            {t.resolution && <AlertBanner tone="success" className="mb-3" title="Solution" description={t.resolution} />}
            <Conversation messages={t.messages} base={`support-tickets/${id}`} />
            <div className="mt-5 border-t border-line pt-4">
              <InlineForm
                key={sent}
                submitLabel="Send"
                fields={[{ name: 'body', label: t.status === 'closed' ? 'Write again to open it once more' : 'Your answer', type: 'textarea', required: true }, { name: 'file', label: 'Picture or file', type: 'file' }]}
                onSubmit={async (b) => {
                  await sendWithFiles(`support-tickets/${id}/reply`, b)
                  await changed('support-tickets')
                  setSent((n) => n + 1)
                }}
              />
            </div>
          </>
        )}
      </Loaded>
    </Drawer>
  )
}

function Guides() {
  const [text, setText] = useState('')
  const wanted = useDebounced(text.trim(), 300)
  const [open, setOpen] = useState<Row>()
  const found = useData<Paged>(`help-articles?page_size=100${wanted ? `&search=${encodeURIComponent(wanted)}` : ''}`)
  return (
    <>
      <SearchInput value={text} onChange={setText} placeholder="Search the guides" ariaLabel="Search the guides" className="mb-4 w-full sm:w-96!" />
      <Loaded from={found}>
        {(d) =>
          d.count ? (
            <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {d.results.map((a) => (
                <li key={a.id}>
                  <button type="button" onClick={() => setOpen(a)} className="h-full w-full rounded-lg border border-line bg-surface p-4 text-left hover:border-brand-500">
                    <span className="text-xs text-ink-500">{a.topic || sentence(a.kind)}</span>
                    <span className="mt-1 block text-sm font-semibold text-ink-900">{a.title}</span>
                    <span className="mt-1 line-clamp-2 text-xs text-ink-600">{a.body}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title="No guide found" description="Ask a question instead. We answer it here." />
          )
        }
      </Loaded>
      {open && (
        <Drawer open onClose={() => setOpen(undefined)} title={open.title}>
          <div className="space-y-3 text-sm leading-6 text-ink-800">{open.body.split(/\n{2,}/).map((p: string, i: number) => <p key={i} className="whitespace-pre-line">{p}</p>)}</div>
          <p className="mt-6 text-xs text-ink-500">Changed {dateTime(open.updated_at)}</p>
        </Drawer>
      )}
    </>
  )
}

function SystemStatus() {
  const found = useData('system-status')
  return (
    <Loaded from={found}>
      {(d) => (
        <div className="max-w-3xl space-y-4">
          <AlertBanner tone={d.status === 'operational' ? 'success' : d.status === 'outage' ? 'danger' : 'warning'} title={d.status === 'operational' ? 'Everything works' : d.status === 'outage' ? 'Perus Cloud has an outage' : d.status === 'degraded' ? 'Part of Perus Cloud is slow or not working' : 'Maintenance is going on'} description="Tills keep selling whatever the state of the cloud." />
          {([['Now', d.current], ['Planned', d.planned], ['Earlier', d.recent]] as [string, Row[]][]).filter(([, list]) => list.length).map(([title, list]) => (
            <Card key={title}>
              <CardHeader title={title} />
              <ul className="divide-y divide-line">
                {list.map((i) => (
                  <li key={i.id} className="py-3 text-sm">
                    <span className="flex flex-wrap items-center gap-2 font-medium">{i.title} <Status v={i.impact} /></span>
                    {i.body && <span className="mt-1 block whitespace-pre-line text-ink-600">{i.body}</span>}
                    <span className="text-xs text-ink-500">{dateTime(i.starts_at)}{i.resolved_at && ` to ${dateTime(i.resolved_at)}`}</span>
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
      )}
    </Loaded>
  )
}
