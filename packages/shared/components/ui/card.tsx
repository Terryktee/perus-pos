import type { ReactNode } from 'react'
import { ArrowDownRight, ArrowUpRight } from 'lucide-react'
import { cn } from '@/lib/utils'

export function Card({
  className,
  padded = true,
  children,
}: {
  className?: string
  padded?: boolean
  children: ReactNode
}) {
  return (
    <div className={cn('min-w-0 rounded-lg border border-line bg-surface shadow-xs', padded && 'p-4 sm:p-5', className)}>
      {children}
    </div>
  )
}

export function CardHeader({
  title,
  description,
  action,
  className,
}: {
  title: string
  description?: string
  action?: ReactNode
  className?: string
}) {
  return (
    <div className={cn('flex flex-wrap items-start justify-between gap-2 pb-3.5', className)}>
      <div className="min-w-0">
        <h2 className="text-sm font-semibold text-ink-900">{title}</h2>
        {description && <p className="mt-0.5 text-xs text-ink-500">{description}</p>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  )
}

export function StatCard({
  label,
  value,
  sublabel,
  delta,
  invertDelta,
  icon,
  className,
}: {
  label: string
  value: string
  sublabel?: string
  /** Fractional change vs previous period, e.g. 0.12 = +12% */
  delta?: number | null
  invertDelta?: boolean
  icon?: ReactNode
  className?: string
}) {
  const positive = delta != null ? (invertDelta ? delta <= 0 : delta >= 0) : true
  return (
    <div className={cn('rounded-lg border border-line bg-surface p-4 shadow-xs', className)}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-ink-500">{label}</span>
        {icon && <span className="text-ink-400">{icon}</span>}
      </div>
      <div className="mt-2 flex items-baseline gap-2">
        <span className="text-[26px] leading-8 font-bold tracking-tight text-ink-900 tabular">{value}</span>
        {delta != null && (
          <span
            className={cn(
              'inline-flex items-center gap-0.5 text-xs font-medium tabular',
              positive ? 'text-success-700' : 'text-danger-600',
            )}
          >
            {delta >= 0 ? <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" /> : <ArrowDownRight className="h-3.5 w-3.5" aria-hidden="true" />}
            {Math.abs(delta * 100).toFixed(1)}%
          </span>
        )}
      </div>
      {sublabel && <p className="mt-1 text-xs text-ink-500">{sublabel}</p>}
    </div>
  )
}
