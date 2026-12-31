'use client'

import Link from 'next/link'
import { Fragment, useEffect, useRef, type ReactNode } from 'react'
import { create } from 'zustand'
import { AlertCircle, CheckCircle2, ChevronRight, Info, TriangleAlert, X } from 'lucide-react'
import { cn } from '@/lib/utils'

/* ---------------- Toast notification system ---------------- */

export interface ToastItem {
  id: string
  title: string
  description?: string
  tone?: 'success' | 'error' | 'warning' | 'info'
}

const useToastStore = create<{
  items: ToastItem[]
  push: (t: Omit<ToastItem, 'id'>) => void
  dismiss: (id: string) => void
}>((set) => ({
  items: [],
  push: (t) => {
    const id = Math.random().toString(36).slice(2, 9)
    set((s) => ({ items: [...s.items.slice(-3), { ...t, id }] }))
    setTimeout(() => set((s) => ({ items: s.items.filter((x) => x.id !== id) })), t.tone === 'error' ? 8000 : 4000)
  },
  dismiss: (id) => set((s) => ({ items: s.items.filter((x) => x.id !== id) })),
}))

export function toast(title: string, description?: string, tone: ToastItem['tone'] = 'success') {
  useToastStore.getState().push({ title, description, tone })
}

export function Toaster({ side = 'right' }: { side?: 'left' | 'right' }) {
  const items = useToastStore((s) => s.items)
  const dismiss = useToastStore((s) => s.dismiss)
  const ref = useRef<HTMLDivElement>(null)

  // Dialogs are in the browser's top layer. Entering it again for each message puts messages above them.
  const newest = items.at(-1)?.id
  useEffect(() => {
    const el = ref.current
    if (!el?.showPopover) return
    if (el.matches(':popover-open')) el.hidePopover()
    if (newest) el.showPopover()
  }, [newest])

  return (
    <div
      ref={ref}
      popover="manual"
      role="status"
      aria-live="polite"
      className={cn('pointer-events-none fixed inset-auto bottom-4 z-50 m-0 hidden w-[min(92vw,22rem)] flex-col gap-2 border-0 bg-transparent p-0 [&:popover-open]:flex', side === 'left' ? 'left-4' : 'right-4')}
    >
      {items.map((t) => {
        const Icon =
          t.tone === 'error' ? AlertCircle : t.tone === 'warning' ? TriangleAlert : t.tone === 'info' ? Info : CheckCircle2
        const iconColor =
          t.tone === 'error' ? 'text-danger-500' : t.tone === 'warning' ? 'text-warning-500' : t.tone === 'info' ? 'text-info-500' : 'text-brand-500'
        return (
          <div
            key={t.id}
            className="pointer-events-auto flex items-start gap-2.5 rounded-lg border border-line bg-surface p-3 shadow-md animate-pop-in"
          >
            <Icon className={cn('mt-0.5 h-4 w-4 shrink-0', iconColor)} aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-ink-900">{t.title}</p>
              {t.description && <p className="mt-0.5 text-xs text-ink-500">{t.description}</p>}
            </div>
            <button
              type="button"
              onClick={() => dismiss(t.id)}
              aria-label="Dismiss notification"
              className="rounded p-0.5 text-ink-400 hover:bg-ink-50 hover:text-ink-700"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        )
      })}
    </div>
  )
}

/* ---------------- Breadcrumbs & PageHeader ---------------- */

export function Breadcrumbs({ items }: { items: { label: string; href?: string }[] }) {
  return (
    <nav aria-label="Breadcrumb" className="mb-1 flex items-center gap-1 text-xs text-ink-500">
      {items.map((item, i) => (
        <Fragment key={item.label}>
          {i > 0 && <ChevronRight className="h-3 w-3 text-ink-300" aria-hidden="true" />}
          {item.href ? (
            <Link href={item.href} className="hover:text-ink-900">
              {item.label}
            </Link>
          ) : (
            <span className="font-medium text-ink-700">{item.label}</span>
          )}
        </Fragment>
      ))}
    </nav>
  )
}

export function PageHeader({
  title,
  description,
  breadcrumbs,
  badge,
  actions,
  className,
}: {
  title: string
  description?: string
  breadcrumbs?: { label: string; href?: string }[]
  badge?: ReactNode
  actions?: ReactNode
  className?: string
}) {
  return (
    <div className={cn('mb-5 flex flex-wrap items-end justify-between gap-3', className)}>
      <div className="min-w-0">
        {breadcrumbs && <Breadcrumbs items={breadcrumbs} />}
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-xl font-semibold tracking-tight text-ink-900">{title}</h1>
          {badge}
        </div>
        {description && <p className="mt-0.5 text-sm text-ink-500">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

/* ---------------- Tabs ---------------- */

export function Tabs<K extends string>({
  items,
  value,
  onChange,
  className,
}: {
  items: { key: K; label: string; count?: number }[]
  value: K
  onChange: (k: K) => void
  className?: string
}) {
  return (
    <div role="tablist" className={cn('flex items-center gap-1 overflow-x-auto border-b border-line no-scrollbar', className)}>
      {items.map((item) => {
        const active = item.key === value
        return (
          <button
            key={item.key}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(item.key)}
            className={cn(
              'relative -mb-px flex items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium transition-colors',
              active ? 'border-brand-500 text-ink-900' : 'border-transparent text-ink-500 hover:text-ink-800',
            )}
          >
            {item.label}
            {item.count !== undefined && (
              <span
                className={cn(
                  'rounded-full px-1.5 py-0.5 text-[11px] font-medium tabular',
                  active ? 'bg-brand-50 text-brand-700' : 'bg-ink-100 text-ink-600',
                )}
              >
                {item.count}
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}

/* ---------------- EmptyState, AlertBanner, Skeleton ---------------- */

export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: {
  icon?: ReactNode
  title: string
  description?: string
  action?: ReactNode
  className?: string
}) {
  return (
    <div className={cn('flex flex-col items-center justify-center px-6 py-12 text-center', className)}>
      {icon && <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-lg bg-ink-50 text-ink-400">{icon}</div>}
      <h3 className="text-sm font-semibold text-ink-900">{title}</h3>
      {description && <p className="mt-1 max-w-sm text-xs text-ink-500">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}

export function AlertBanner({
  tone = 'info',
  title,
  description,
  action,
  className,
}: {
  tone?: 'info' | 'warning' | 'danger' | 'success'
  title: string
  description?: string
  action?: ReactNode
  className?: string
}) {
  const styles = {
    info: 'border-info-100 bg-info-50 text-info-700',
    warning: 'border-warning-100 bg-warning-50 text-warning-700',
    danger: 'border-danger-100 bg-danger-50 text-danger-700',
    success: 'border-brand-200 bg-brand-50 text-brand-800',
  }
  const Icon = tone === 'danger' ? AlertCircle : tone === 'warning' ? TriangleAlert : tone === 'success' ? CheckCircle2 : Info
  return (
    <div className={cn('flex flex-wrap items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-sm', styles[tone], className)}>
      <div className="flex items-start gap-2.5">
        <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <div>
          <p className="font-medium leading-5">{title}</p>
          {description && <p className="mt-0.5 text-xs opacity-90">{description}</p>}
        </div>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  )
}

export function LoadingSkeleton({ rows = 4, className }: { rows?: number; className?: string }) {
  return (
    <div className={cn('space-y-2.5', className)} aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="h-9 animate-pulse rounded-md bg-ink-100/80" />
      ))}
    </div>
  )
}
