'use client'

import { useEffect, useId, useMemo, useState } from 'react'
import { AlertCircle, Check, ChefHat, Coffee, Flame, Minus, Plus, Utensils } from 'lucide-react'
import type { CartLine, ModifierGroup, ModifierOption, OrderItem, Product, SelectedModifier } from '@/lib/types'
import { useBiz } from '@/lib/store'
import { money } from '@/lib/format'
import { cn, round2, uid } from '@/lib/utils'
import { Modal } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Textarea } from '@/components/ui/input'

export type CourseOption = NonNullable<OrderItem['course']>

export interface ModifierSelectionResult {
  line: CartLine
  course?: CourseOption
}

const COURSES: { value: CourseOption; label: string }[] = [
  { value: 'starter', label: 'Starter' },
  { value: 'main', label: 'Main' },
  { value: 'dessert', label: 'Dessert' },
  { value: 'drink', label: 'Drink' },
]

const QUICK_NOTES = ['No onions', 'Sauce on the side', 'Extra hot', 'Well cooked', 'Allergy alert']

function defaultCourseForProduct(product: Product): CourseOption {
  if (product.categoryId === 'mc_desserts') return 'dessert'
  if (product.categoryId === 'mc_hot' || product.categoryId === 'mc_cold' || product.prepStation === 'bar') return 'drink'
  if (product.categoryId === 'mc_sides') return 'starter'
  return 'main'
}

function defaultOptionForGroup(group: ModifierGroup): ModifierOption | undefined {
  if (!group.required || group.selection !== 'single' || group.options.length === 0) return undefined
  // Sensible hospitality defaults (e.g. Medium for steak doneness, otherwise first option)
  const medium = group.options.find((o) => o.name.toLowerCase() === 'medium')
  return medium ?? group.options[0]
}

function StationBadge({ station }: { station?: Product['prepStation'] }) {
  if (!station) return null
  if (station === 'grill') {
    return (
      <Badge tone="danger">
        <Flame className="h-3 w-3" aria-hidden="true" />
        Grill
      </Badge>
    )
  }
  if (station === 'bar') {
    return (
      <Badge tone="info">
        <Coffee className="h-3 w-3" aria-hidden="true" />
        Bar
      </Badge>
    )
  }
  return (
    <Badge tone="neutral">
      <ChefHat className="h-3 w-3" aria-hidden="true" />
      Kitchen
    </Badge>
  )
}

export function ModifierDialog({
  open,
  product,
  initialItem,
  onClose,
  onConfirm,
}: {
  open: boolean
  product: Product | null
  initialItem?: OrderItem | null
  onClose: () => void
  onConfirm: (result: ModifierSelectionResult) => void
}) {
  const biz = useBiz()
  const noteId = useId()
  const formId = useId()

  const groups = useMemo<ModifierGroup[]>(() => {
    if (!product?.modifierGroupIds?.length) return []
    return product.modifierGroupIds
      .map((gid) => biz.modifierGroups.find((g) => g.id === gid))
      .filter((g): g is ModifierGroup => Boolean(g))
  }, [product, biz.modifierGroups])

  const [selectedByGroup, setSelectedByGroup] = useState<Record<string, string[]>>({})
  const [qty, setQty] = useState(1)
  const [course, setCourse] = useState<CourseOption>('main')
  const [note, setNote] = useState('')
  const [attemptedSubmit, setAttemptedSubmit] = useState(false)

  useEffect(() => {
    if (!open || !product) return
    const nextSelections: Record<string, string[]> = {}
    for (const g of groups) {
      if (initialItem?.modifiers?.length) {
        const existing = initialItem.modifiers.filter((m) => m.groupId === g.id).map((m) => m.optionId)
        if (existing.length > 0) {
          nextSelections[g.id] = existing
          continue
        }
      }
      const def = defaultOptionForGroup(g)
      nextSelections[g.id] = def ? [def.id] : []
    }
    setSelectedByGroup(nextSelections)
    setQty(initialItem?.qty ?? 1)
    setCourse(initialItem?.course ?? defaultCourseForProduct(product))
    setNote(initialItem?.note ?? '')
    setAttemptedSubmit(false)
    // By identity: a sync while the dialog is open brings new objects, and must not undo what was chosen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, product?.id, initialItem?.id])

  const selectedModifiers = useMemo<SelectedModifier[]>(() => {
    const out: SelectedModifier[] = []
    for (const g of groups) {
      const ids = selectedByGroup[g.id] ?? []
      for (const optId of ids) {
        const opt = g.options.find((o) => o.id === optId)
        if (opt) {
          out.push({ groupId: g.id, optionId: opt.id, name: opt.name, price: opt.price })
        }
      }
    }
    return out
  }, [groups, selectedByGroup])

  const missingRequiredIds = useMemo(() => {
    return groups.filter((g) => g.required && (selectedByGroup[g.id]?.length ?? 0) === 0).map((g) => g.id)
  }, [groups, selectedByGroup])

  if (!product) return null

  const extrasPerUnit = round2(selectedModifiers.reduce((sum, m) => sum + m.price, 0))
  const unitTotal = round2(product.price + extrasPerUnit)
  const lineTotal = round2(unitTotal * qty)

  const toggleMultiple = (groupId: string, optionId: string) => {
    setSelectedByGroup((prev) => {
      const cur = prev[groupId] ?? []
      const exists = cur.includes(optionId)
      return {
        ...prev,
        [groupId]: exists ? cur.filter((id) => id !== optionId) : [...cur, optionId],
      }
    })
  }

  const appendQuickNote = (snippet: string) => {
    setNote((prev) => {
      const trimmed = prev.trim()
      if (!trimmed) return snippet
      if (trimmed.toLowerCase().includes(snippet.toLowerCase())) return prev
      return `${trimmed}, ${snippet}`
    })
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (missingRequiredIds.length > 0) {
      setAttemptedSubmit(true)
      return
    }
    const line: CartLine = {
      id: initialItem?.id ?? uid('oi'),
      productId: product.id,
      name: product.name,
      sku: product.sku,
      unit: product.unit,
      unitPrice: product.price,
      qty,
      modifiers: selectedModifiers.length > 0 ? selectedModifiers : undefined,
      note: note.trim() || undefined,
    }
    onConfirm({ line, course })
    onClose()
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={product.name}
      description={product.description ? `${money(product.price)} · ${product.description}` : `Base price ${money(product.price)}`}
      size="lg"
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-3">
          {/* Quantity stepper */}
          <div className="flex items-center gap-1.5 rounded-lg border border-line bg-surface p-1">
            <button
              type="button"
              aria-label="Decrease quantity"
              disabled={qty <= 1}
              onClick={() => setQty((q) => Math.max(1, q - 1))}
              className="flex h-8 w-8 items-center justify-center rounded-md text-ink-700 transition-colors hover:bg-ink-100 disabled:opacity-40"
            >
              <Minus className="h-4 w-4" aria-hidden="true" />
            </button>
            <span className="min-w-[2.25rem] text-center text-sm font-bold text-ink-900 tabular" aria-live="polite">
              {qty}
            </span>
            <button
              type="button"
              aria-label="Increase quantity"
              onClick={() => setQty((q) => q + 1)}
              className="flex h-8 w-8 items-center justify-center rounded-md text-ink-700 transition-colors hover:bg-ink-100"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="submit"
              form={formId}
              variant="primary"
              size="lg"
              disabled={missingRequiredIds.length > 0 && attemptedSubmit}
              className="tabular"
            >
              {initialItem ? `Update item · ${money(lineTotal)}` : `Add to order · ${money(lineTotal)}`}
            </Button>
          </div>
        </div>
      }
    >
      <form id={formId} onSubmit={handleSubmit} className="space-y-5">
        {/* Item metadata strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-ink-50/50 px-3.5 py-2.5">
          <div className="flex items-center gap-2">
            <StationBadge station={product.prepStation} />
            <span className="text-xs text-ink-500">
              Base <span className="font-semibold text-ink-800 tabular">{money(product.price)}</span>
              {extrasPerUnit > 0 && (
                <>
                  {' '}
                  + extras <span className="font-semibold text-brand-700 tabular">{money(extrasPerUnit)}</span>
                </>
              )}
            </span>
          </div>
          <span className="text-sm font-bold text-ink-900 tabular">{money(unitTotal)} each</span>
        </div>

        {/* Modifier Groups */}
        {groups.map((group) => {
          const picked = selectedByGroup[group.id] ?? []
          const isMissing = attemptedSubmit && group.required && picked.length === 0
          return (
            <fieldset
              key={group.id}
              className={cn(
                'rounded-lg border p-3.5 transition-colors',
                isMissing ? 'border-danger-500 bg-danger-50/30' : 'border-line bg-surface',
              )}
            >
              <legend className="sr-only">{group.name}</legend>
              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold text-ink-900">{group.name}</span>
                  {group.required ? (
                    <Badge tone={isMissing ? 'danger' : 'ink'}>Required</Badge>
                  ) : (
                    <Badge tone="neutral">Optional</Badge>
                  )}
                </div>
                <span className="text-xs text-ink-500">
                  {group.selection === 'single'
                    ? group.required
                      ? 'Choose 1'
                      : 'Choose up to 1'
                    : picked.length > 0
                      ? `${picked.length} selected`
                      : 'Select any'}
                </span>
              </div>

              {isMissing && (
                <p role="alert" className="mb-2.5 flex items-center gap-1.5 text-xs font-medium text-danger-600">
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  Please select an option for {group.name}.
                </p>
              )}

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {group.options.map((opt) => {
                  const checked = picked.includes(opt.id)
                  const inputId = `${formId}-${group.id}-${opt.id}`
                  return (
                    <label
                      key={opt.id}
                      htmlFor={inputId}
                      className={cn(
                        'flex cursor-pointer items-center justify-between gap-2.5 rounded-lg border px-3 py-2.5 text-sm transition-colors',
                        checked
                          ? 'border-brand-500 bg-brand-50/70 text-ink-900 ring-1 ring-brand-500'
                          : 'border-line bg-surface text-ink-700 hover:border-ink-300 hover:bg-ink-50/60',
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        {group.selection === 'single' ? (
                          <input
                            id={inputId}
                            type="radio"
                            name={`${formId}-${group.id}`}
                            checked={checked}
                            onChange={() => setSelectedByGroup((prev) => ({ ...prev, [group.id]: [opt.id] }))}
                            onClick={() => {
                              if (!group.required && checked) {
                                setSelectedByGroup((prev) => ({ ...prev, [group.id]: [] }))
                              }
                            }}
                            className="h-4 w-4 shrink-0 accent-brand-500"
                          />
                        ) : (
                          <input
                            id={inputId}
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleMultiple(group.id, opt.id)}
                            className="h-4 w-4 shrink-0 rounded accent-brand-500"
                          />
                        )}
                        <span className={cn('truncate', checked ? 'font-semibold text-ink-900' : 'font-medium')}>
                          {opt.name}
                        </span>
                      </span>
                      <span
                        className={cn(
                          'shrink-0 text-xs font-medium tabular',
                          opt.price > 0 ? (checked ? 'text-brand-700' : 'text-ink-600') : 'text-ink-400',
                        )}
                      >
                        {opt.price > 0 ? `+${money(opt.price)}` : 'Included'}
                      </span>
                    </label>
                  )
                })}
              </div>
            </fieldset>
          )
        })}

        {/* Course Selector */}
        <div>
          <div className="mb-2 flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-ink-500">
              <Utensils className="h-3.5 w-3.5" aria-hidden="true" />
              Course
            </span>
            <span className="text-xs text-ink-400">Helps kitchen time firing</span>
          </div>
          <div className="grid grid-cols-4 gap-2" role="radiogroup" aria-label="Course">
            {COURSES.map((c) => {
              const active = course === c.value
              return (
                <button
                  key={c.value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => setCourse(c.value)}
                  className={cn(
                    'flex h-9 items-center justify-center gap-1.5 rounded-md border text-xs font-medium transition-colors',
                    active
                      ? 'border-ink-900 bg-ink-900 text-white shadow-xs'
                      : 'border-line bg-surface text-ink-700 hover:bg-ink-50',
                  )}
                >
                  {active && <Check className="h-3.5 w-3.5 text-brand-400" aria-hidden="true" />}
                  {c.label}
                </button>
              )
            })}
          </div>
        </div>

        {/* Special Instructions */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label htmlFor={noteId} className="text-xs font-semibold uppercase tracking-wider text-ink-500">
              Special instructions
            </label>
            {note && (
              <button
                type="button"
                onClick={() => setNote('')}
                className="text-xs font-medium text-ink-500 hover:text-ink-800"
              >
                Clear note
              </button>
            )}
          </div>
          <Textarea
            id={noteId}
            rows={2}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="e.g. No onions, sauce on the side, nut allergy…"
            className="min-h-[68px]"
          />
          <div className="flex flex-wrap gap-1.5">
            {QUICK_NOTES.map((chip) => (
              <button
                key={chip}
                type="button"
                onClick={() => appendQuickNote(chip)}
                className="rounded-full border border-line bg-ink-50 px-2.5 py-1 text-[11px] font-medium text-ink-600 transition-colors hover:border-brand-300 hover:bg-brand-50 hover:text-brand-700"
              >
                + {chip}
              </button>
            ))}
          </div>
        </div>
      </form>
    </Modal>
  )
}
