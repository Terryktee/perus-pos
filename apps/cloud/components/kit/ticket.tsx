'use client'

import { Paperclip } from 'lucide-react'
import { api, fileUrl } from '@/lib/api'
import type { Row } from '@/lib/api'
import { dateTime } from '@/lib/format'
import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'

export const TICKET_ABOUT = [['pos', 'Selling at the till'], ['sync', 'Synchronisation'], ['payments', 'Payments'], ['fiscalisation', 'Fiscalisation'], ['hardware', 'Printer, scanner or scale'], ['intelligence', 'Intelligence'], ['account', 'My account'], ['billing', 'Subscription'], ['other', 'Something else']] as const
export const PRIORITY = [['low', 'Low'], ['normal', 'Normal'], ['high', 'High'], ['urgent', 'Urgent: I cannot sell']] as const
export const TICKET_STATE = [['open', 'Open'], ['in_progress', 'In progress'], ['waiting', 'Waiting for an answer'], ['resolved', 'Resolved'], ['closed', 'Closed']] as const

/** Sends a form that may carry a file */
export function sendWithFiles(path: string, { file, ...body }: Row) {
  if (!file) return api(path, { body })
  const form = new FormData()
  for (const [k, v] of Object.entries(body)) if (v !== undefined && v !== '') form.set(k, String(v))
  form.append('files', file)
  return api(path, { body: form })
}

export function Conversation({ messages, base }: { messages: Row[]; base: string }) {
  return (
    <ol className="space-y-3">
      {messages.map((m) => (
        <li key={m.id} className={cn('rounded-lg border p-3', m.is_internal ? 'border-warning-100 bg-warning-50' : m.from_support ? 'border-brand-200 bg-brand-50/50' : 'border-line bg-surface')}>
          <p className="flex flex-wrap items-center gap-2 text-xs text-ink-500">
            <strong className="text-ink-900">{m.author}</strong>
            {m.from_support && <Badge tone="brand">Perus</Badge>}
            {m.is_internal && <Badge tone="warning">Internal</Badge>}
            <span>{dateTime(m.created_at)}</span>
          </p>
          <p className="mt-1.5 whitespace-pre-line break-words text-sm text-ink-900">{m.body}</p>
          {m.attachments.map((a: Row) => (
            <a key={a.id} href={fileUrl(`${base}/attachments/${a.id}`)} className="mt-2 mr-2 inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-2 py-1 text-xs font-medium hover:bg-ink-50">
              <Paperclip className="h-3.5 w-3.5" aria-hidden="true" />
              {a.name} <span className="text-ink-500">{Math.ceil(a.size / 1024)} KB</span>
            </a>
          ))}
        </li>
      ))}
    </ol>
  )
}
