'use client'

import { useState } from 'react'
import { Copy, Plus } from 'lucide-react'
import { api, changed } from '@/lib/api'
import type { Row } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/dialog'
import { toast } from '@/components/ui/feedback'
import { FormDrawer } from './form'
import type { FieldDef } from './form'

/** Something that is shown once, large enough to type over */
export function Secret({ title, value, note, onClose }: { title: string; value: string; note: string; onClose: () => void }) {
  const copy = () => navigator.clipboard.writeText(value).then(() => toast('Copied'), () => toast('Copy it by hand', 'The browser did not allow copying.', 'error'))
  return (
    <Modal open onClose={onClose} title={title} dismissible={false} footer={<Button variant="primary" onClick={onClose}>Done</Button>}>
      <p className="text-sm text-ink-600">{note}</p>
      <div className="mt-3 flex items-center gap-2 rounded-md border border-line bg-ink-50 p-3">
        <code data-secret className={value.length < 14 ? 'flex-1 text-center text-2xl font-semibold tracking-widest text-ink-900' : 'flex-1 break-all text-sm text-ink-900'}>{value}</code>
        <Button size="icon" variant="ghost" aria-label="Copy" onClick={copy}>
          <Copy className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
    </Modal>
  )
}

/** A button that adds a record and then shows the secret that came with it */
export function AddWithSecret({ label, path, fields, initial, prepare = (b) => b, pick, title, note, description }: {
  label: string; path: string; fields: FieldDef[]; initial?: Row; prepare?: (b: Row) => Row; pick: (answer: Row) => string; title: string; note: string; description?: string
}) {
  const [open, setOpen] = useState(false)
  const [secret, setSecret] = useState('')
  return (
    <>
      <Button size="sm" variant="primary" onClick={() => setOpen(true)}>
        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
        {label}
      </Button>
      {open && (
        <FormDrawer
          title={label}
          description={description}
          fields={fields}
          initial={initial}
          submitLabel="Add"
          onClose={() => setOpen(false)}
          onSubmit={async (b) => {
            setSecret(pick(await api(path, { body: prepare(b) })))
            await changed(path)
          }}
        />
      )}
      {secret && <Secret title={title} value={secret} note={note} onClose={() => setSecret('')} />}
    </>
  )
}
