'use client'

import { useEffect, useState } from 'react'
import { ShieldCheck } from 'lucide-react'
import { usePrompt } from '@/lib/prompts'
import { ROLE_LABELS } from '@/lib/roles'
import { useBiz, usePos } from '@/lib/store'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/dialog'
import { Field, Input, Select } from '@/components/ui/input'

/** What the till asks before it accepts an action: a supervisor, a confirmation, serial numbers */
export function Prompts() {
  const { question, answer } = usePrompt()
  if (!question) return null
  if (question.kind === 'confirm') {
    return (
      <Modal
        open
        onClose={() => answer(undefined)}
        title={question.title}
        size="sm"
        footer={
          <>
            <Button variant="outline" onClick={() => answer(undefined)}>
              Go back
            </Button>
            <Button variant="primary" autoFocus onClick={() => answer(true)}>
              {question.action}
            </Button>
          </>
        }
      >
        <p className="text-sm text-ink-700">{question.message}</p>
      </Modal>
    )
  }
  if (question.kind === 'serials') return <Serials key={question.message} message={question.message} count={question.count} answer={answer} />
  return <Approval message={question.message} wrong={question.wrong} answer={answer} />
}

function Approval({ message, wrong, answer }: { message: string; wrong: boolean; answer: (v: unknown) => void }) {
  const biz = useBiz()
  const { cashierId } = usePos()
  const bosses = biz.employees.filter((e) => e.id !== cashierId && e.permissions.includes('pos.approve'))
  const [employeeId, setEmployeeId] = useState(bosses[0]?.id ?? '')
  const [pin, setPin] = useState('')
  useEffect(() => setPin(''), [message, wrong])
  return (
    <Modal open onClose={() => answer(undefined)} title="Supervisor approval" size="sm">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          const typed = pin
          setPin('')
          answer({ employeeId, pin: typed })
        }}
      >
        <p role={wrong ? 'alert' : undefined} className={wrong ? 'text-sm font-medium text-danger-700' : 'text-sm text-ink-700'}>
          {message}
        </p>
        {bosses.length ? (
          <>
            <Field label="Supervisor" htmlFor="ap-who">
              <Select id="ap-who" value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
                {bosses.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} · {ROLE_LABELS[b.role]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="PIN" htmlFor="ap-pin">
              <Input id="ap-pin" type="password" inputMode="numeric" autoComplete="off" maxLength={8} autoFocus value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} className="text-center font-mono text-lg tracking-[0.4em]" />
            </Field>
          </>
        ) : (
          <p className="text-xs text-ink-500">Nobody else who may approve this can sign in on this till. Add a supervisor in Perus Cloud.</p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => answer(undefined)}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={!employeeId || pin.length < 4}>
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            Approve
          </Button>
        </div>
      </form>
    </Modal>
  )
}

function Serials({ message, count, answer }: { message: string; count: number; answer: (v: unknown) => void }) {
  const [values, setValues] = useState<string[]>(() => Array.from({ length: count }, () => ''))
  const clean = values.map((v) => v.trim()).filter(Boolean)
  const ready = new Set(clean).size === count
  return (
    <Modal open onClose={() => answer(undefined)} title="Serial numbers" description={message} size="sm">
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault()
          if (ready) return answer(clean)
          // A scanner presses Enter after each code: go to the next empty box.
          const next = values.findIndex((v) => !v.trim())
          document.getElementById(`serial-${next}`)?.focus()
        }}
      >
        {values.map((v, i) => (
          <Field key={i} label={`Item ${i + 1}`} htmlFor={`serial-${i}`}>
            <Input id={`serial-${i}`} autoFocus={i === 0} autoComplete="off" value={v} onChange={(e) => setValues((all) => all.map((x, k) => (k === i ? e.target.value : x)))} className="font-mono" />
          </Field>
        ))}
        {clean.length === count && !ready && <p className="text-xs text-danger-600">Each item needs its own serial number.</p>}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => answer(undefined)}>
            Cancel
          </Button>
          <Button type="submit" variant="primary">
            Continue
          </Button>
        </div>
      </form>
    </Modal>
  )
}
