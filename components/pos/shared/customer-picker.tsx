'use client'

import { useState } from 'react'
import { Check, Plus, User } from 'lucide-react'
import { useApp, useBiz } from '@/lib/store'
import { money } from '@/lib/format'
import { uid } from '@/lib/utils'
import { Modal } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Field, Input, SearchInput } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { toast } from '@/components/ui/feedback'

export function CustomerPickerModal({
  open,
  onClose,
  selectedId,
  onSelect,
}: {
  open: boolean
  onClose: () => void
  selectedId?: string
  onSelect: (id: string | undefined) => void
}) {
  const biz = useBiz()
  const mutate = useApp((s) => s.mutate)
  const [q, setQ] = useState('')
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('+263 77 ')
  const [email, setEmail] = useState('')

  const matches = biz.customers.filter((c) => {
    if (!q.trim()) return true
    const s = q.toLowerCase()
    return c.name.toLowerCase().includes(s) || c.phone.toLowerCase().includes(s) || (c.email ?? '').toLowerCase().includes(s)
  })

  const createCustomer = (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim()) return
    const id = uid('cus')
    mutate((draft) => {
      draft.customers.unshift({
        id,
        name: name.trim(),
        phone: phone.trim(),
        email: email.trim() || undefined,
        loyaltyPoints: 0,
        totalSpent: 0,
        visits: 0,
        createdAt: new Date().toISOString(),
      })
    })
    onSelect(id)
    setCreating(false)
    setName('')
    setPhone('+263 77 ')
    setEmail('')
    toast('Customer added', `${name.trim()} attached to sale.`)
    onClose()
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={creating ? 'New customer' : 'Attach customer'}
      description="Link a customer for loyalty points and receipt history."
      size="md"
    >
      {creating ? (
        <form onSubmit={createCustomer} className="space-y-4">
          <Field label="Full name" htmlFor="nc-name" required>
            <Input id="nc-name" autoFocus value={name} onChange={(e) => setName(e.target.value)} required />
          </Field>
          <Field label="Phone number" htmlFor="nc-phone" required>
            <Input id="nc-phone" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} required />
          </Field>
          <Field label="Email (optional)" htmlFor="nc-email">
            <Input id="nc-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setCreating(false)}>
              Back
            </Button>
            <Button type="submit" variant="primary">
              Save &amp; attach
            </Button>
          </div>
        </form>
      ) : (
        <div className="space-y-3">
          <div className="flex gap-2">
            <SearchInput value={q} onChange={setQ} placeholder="Search by name or phone…" />
            <Button variant="dark" size="sm" onClick={() => setCreating(true)}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              New
            </Button>
          </div>

          {selectedId && (
            <Button
              size="xs"
              variant="ghost"
              className="text-danger-600"
              onClick={() => {
                onSelect(undefined)
                onClose()
              }}
            >
              Remove attached customer (walk-in)
            </Button>
          )}

          <ul className="max-h-72 divide-y divide-line overflow-y-auto rounded-lg border border-line scrollbar-thin">
            {matches.map((c) => {
              const active = c.id === selectedId
              return (
                <li key={c.id}>
                  <button
                    type="button"
                    onClick={() => {
                      onSelect(c.id)
                      onClose()
                    }}
                    className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left hover:bg-ink-50"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ink-100 text-ink-600">
                        <User className="h-4 w-4" aria-hidden="true" />
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-ink-900">{c.name}</p>
                        <p className="text-xs text-ink-500">
                          {c.phone} · {c.visits} visits · {money(c.totalSpent)}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge tone="brand">{c.loyaltyPoints} pts</Badge>
                      {active && <Check className="h-4 w-4 text-brand-600" aria-hidden="true" />}
                    </div>
                  </button>
                </li>
              )
            })}
            {matches.length === 0 && <li className="py-8 text-center text-xs text-ink-400">No customers match “{q}”.</li>}
          </ul>
        </div>
      )}
    </Modal>
  )
}
