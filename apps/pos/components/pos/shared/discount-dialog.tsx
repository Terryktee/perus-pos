'use client'

import { useEffect, useState } from 'react'
import { Percent, DollarSign, ShieldAlert } from 'lucide-react'
import type { Discount } from '@/lib/types'
import { useBiz } from '@/lib/store'
import { money } from '@/lib/format'
import { cn } from '@/lib/utils'
import { Modal } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Field, Input } from '@/components/ui/input'

export function DiscountDialog({
  open,
  onClose,
  title = 'Apply discount',
  baseAmount,
  initial,
  onApply,
}: {
  open: boolean
  onClose: () => void
  title?: string
  baseAmount: number
  initial?: Discount
  onApply: (d: Discount | undefined) => void
}) {
  const biz = useBiz()
  const [type, setType] = useState<'percent' | 'amount'>(initial?.type ?? 'percent')
  const [value, setValue] = useState(initial ? String(initial.value) : '')
  const [reason, setReason] = useState(initial?.reason ?? '')

  useEffect(() => {
    if (open) {
      setType(initial?.type ?? 'percent')
      setValue(initial ? String(initial.value) : '')
      setReason(initial?.reason ?? '')
    }
  }, [open, initial])

  const num = Math.max(0, Number(value) || 0)
  const effectivePct = type === 'percent' ? num : baseAmount > 0 ? (num / baseAmount) * 100 : 0
  const exceedsLimit = effectivePct > biz.business.settings.requireManagerForDiscountAbove

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      description={`Base amount: ${money(baseAmount)}`}
      size="sm"
      footer={
        <>
          {initial && (
            <Button
              variant="ghost"
              className="mr-auto text-danger-600"
              onClick={() => {
                onApply(undefined)
                onClose()
              }}
            >
              Remove
            </Button>
          )}
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            onClick={() => {
              onApply(num > 0 ? { type, value: num, reason: reason.trim() || undefined } : undefined)
              onClose()
            }}
          >
            Apply discount
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setType('percent')}
            className={cn(
              'flex items-center justify-center gap-1.5 rounded-md border py-2 text-xs font-medium',
              type === 'percent' ? 'border-brand-500 bg-brand-50 text-brand-700' : 'border-line text-ink-600',
            )}
          >
            <Percent className="h-3.5 w-3.5" aria-hidden="true" />
            Percentage (%)
          </button>
          <button
            type="button"
            onClick={() => setType('amount')}
            className={cn(
              'flex items-center justify-center gap-1.5 rounded-md border py-2 text-xs font-medium',
              type === 'amount' ? 'border-brand-500 bg-brand-50 text-brand-700' : 'border-line text-ink-600',
            )}
          >
            <DollarSign className="h-3.5 w-3.5" aria-hidden="true" />
            Fixed amount ($)
          </button>
        </div>

        <Field label={type === 'percent' ? 'Discount percentage (%)' : 'Discount amount (USD)'} htmlFor="disc-val">
          <Input
            id="disc-val"
            type="number"
            step="0.5"
            min="0"
            max={type === 'percent' ? 100 : baseAmount}
            autoFocus
            value={value}
            onChange={(e) => setValue(e.target.value)}
            className="text-base font-semibold tabular"
          />
        </Field>

        {type === 'percent' && (
          <div className="flex flex-wrap gap-1.5">
            {[5, 10, 15, 20, 25].map((p) => (
              <Button key={p} size="xs" variant="secondary" onClick={() => setValue(String(p))}>
                {p}%
              </Button>
            ))}
          </div>
        )}

        <Field label="Reason (optional)" htmlFor="disc-reason">
          <Input id="disc-reason" placeholder="e.g. Loyalty, damaged box, staff discount" value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>

        {exceedsLimit && (
          <div className="flex items-start gap-2 rounded-md border border-warning-100 bg-warning-50 p-2.5 text-xs text-warning-700">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              Exceeds cashier discount threshold ({biz.business.settings.requireManagerForDiscountAbove}%). A supervisor has to approve it when you take payment.
            </span>
          </div>
        )}
      </div>
    </Modal>
  )
}
