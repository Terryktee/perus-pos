'use client'

import { useState } from 'react'
import { api, useData } from '@/lib/api'
import type { Paged, Row } from '@/lib/api'
import { useCan } from '@/lib/session'
import { PAYMENT_LABELS } from '@/lib/format'
import { Drawer } from '@/components/ui/dialog'
import { AlertBanner } from '@/components/ui/feedback'
import { Action } from './form'
import { Day, Facts, Loaded, Money, Qty, sentence, Status, When } from './list'
import { customerField, Mini, Part } from './page'

export const FLAGS: Record<string, string> = {
  price_differs: 'The till used a price that differs from the price list of that moment.',
  total_mismatch: 'The total of the till differs from the total worked out here.',
}
export const flagText = (f: string) => FLAGS[f] ?? (f.endsWith('_without_approval') ? `${sentence(f.replace('_without_approval', ''))} without the approval the rules ask for.` : sentence(f))

export function Sale({ id, onClose }: { id: string; onClose: () => void }) {
  const sale = useData<Row>(`transactions/${id}`)
  const mayVoid = useCan('pos.void')
  const send = useCan('cloud.manage_messaging')
  const fiscal = useCan('cloud.manage_fiscalisation')
  const receipts = useData<Paged>(fiscal ? `fiscal-receipts?transaction=${id}` : null)
  const [paper, setPaper] = useState(false)
  const text = useData<Row>(paper ? `transactions/${id}/receipt` : null)
  // One id per opened sale, so a repeated request cannot void it twice.
  const [voidId] = useState(() => crypto.randomUUID())
  return (
    <Drawer open onClose={onClose} title={sale.data?.number ?? 'Sale'}>
      <Loaded from={sale}>
        {(t) => (
          <>
            {t.review_flags?.length > 0 && <AlertBanner className="mb-4" tone="warning" title="Needs a look" description={t.review_flags.map(flagText).join(' ')} />}
            <Facts
              items={[
                ['Type', <Status key="k" v={t.kind} />],
                ['Status', <Status key="s" v={t.status} />],
                ['Time', <When key="w" v={t.occurred_at} />],
                ['Shop', t.shop_name],
                ['Cashier', t.cashier_name],
                ['Customer', t.customer_name],
                ['Number on the till', t.till_number],
                ['Recorded', t.was_offline ? 'Offline, sent later' : 'With a connection'],
                ...(t.reason ? ([['Reason', t.reason]] as [string, string][]) : []),
              ]}
            />
            <Part title="Items">
              <Mini
                head={['Item', ['Qty'], ['Price'], ['Total']]}
                rows={t.lines.map((l: Row) => [
                  <span key="n">
                    {l.name} {l.variant_label && <span className="text-ink-500">{l.variant_label}</span>}
                    {l.modifiers?.map((m: Row) => <span key={m.name} className="block text-xs text-ink-500">+ {m.name}</span>)}
                  </span>,
                  <Qty key="q" v={l.qty} />,
                  <Money key="p" v={l.unit_price} />,
                  <Money key="t" v={l.total} />,
                ])}
              />
              <dl className="mt-3 ml-auto w-56 space-y-1 text-sm">
                {([['Before discount', t.subtotal], ['Discount', t.discount_total], ['Tax', t.tax_total]] as const).map(([k, v]) => (
                  <div key={k} className="flex justify-between text-ink-600">
                    <dt>{k}</dt>
                    <dd><Money v={v} /></dd>
                  </div>
                ))}
                <div className="flex justify-between border-t border-line pt-1 font-semibold text-ink-900">
                  <dt>Total</dt>
                  <dd><Money v={t.total} /></dd>
                </div>
              </dl>
            </Part>
            <Part title="Payment">
              <Mini
                head={['Method', 'Reference', ['Amount'], '']}
                rows={t.tenders.map((x: Row) => [
                  x.is_change ? 'Change given' : PAYMENT_LABELS[x.method as 'card'],
                  x.reference || '—',
                  <Money key="a" v={x.currency_amount} currency={x.currency} />,
                  x.verification !== 'not_required' && <Status key="v" v={x.reconciled === true ? 'confirmed' : x.reconciled === false ? 'failed' : x.verification} />,
                ])}
              />
            </Part>
            {!!receipts.data?.count && (
              <Part title="Fiscal receipt">
                {receipts.data.results.map((r) => (
                  <Facts key={r.id} items={[['Number', `${r.counter} / ${r.global_no}`], ['State', <Status key="s" v={r.status} />], ['Verification code', <span key="c" className="font-mono text-xs">{r.verification_code}</span>], ['Issued', <Day key="d" v={r.issued_at} />]]} />
                ))}
              </Part>
            )}
            {paper && (
              <Part title="Receipt">
                <Loaded from={text}>{(r) => <pre className="overflow-x-auto rounded-md border border-line bg-white p-3 font-mono text-xs leading-5">{r.text}</pre>}</Loaded>
              </Part>
            )}
            <div className="mt-6 flex flex-wrap gap-2 border-t border-line pt-4">
              {!paper && <Action label="Show the receipt" run={async () => setPaper(true)} />}
              {send && (
                <Action
                  label="Send the receipt"
                  text="Uses a template of the Messages page. Only customers who agreed to messages receive it."
                  fields={[{ name: 'template', label: 'Template', type: 'ref', from: 'message-templates?is_active=true&purpose=transactional&page_size=200', required: true }, ...(t.customer ? [] : [customerField({ required: true })])]}
                  run={(b) => api('messages/receipt', { body: { ...b, transaction: id } }).then((m) => { if (m.status === 'suppressed') throw new Error(m.error) })}
                  done="The receipt is on its way"
                  refresh={['messages']}
                />
              )}
              {mayVoid && t.kind === 'sale' && t.status === 'completed' && (
                <Action
                  label="Void"
                  title={`Void ${t.number}?`}
                  text="Cancels the whole sale: the stock comes back and the money counts as returned. Use a refund on the till if only some of it comes back."
                  variant="danger"
                  fields={[{ name: 'reason', label: 'Reason', required: true }]}
                  run={(b) => api(`transactions/${id}/void`, { body: { ...b, client_id: voidId } })}
                  done="The sale is voided"
                  refresh={['transactions', 'reports', 'stock']}
                />
              )}
            </div>
          </>
        )}
      </Loaded>
    </Drawer>
  )
}
