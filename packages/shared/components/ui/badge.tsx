import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

export type Tone = 'neutral' | 'brand' | 'success' | 'warning' | 'danger' | 'info' | 'ink'

const tones: Record<Tone, string> = {
  neutral: 'bg-ink-50 text-ink-700 border-line',
  brand: 'bg-brand-50 text-brand-700 border-brand-200/80',
  success: 'bg-success-50 text-success-700 border-brand-200/80',
  warning: 'bg-warning-50 text-warning-700 border-warning-100',
  danger: 'bg-danger-50 text-danger-700 border-danger-100',
  info: 'bg-info-50 text-info-700 border-info-100',
  ink: 'bg-ink-900 text-white border-ink-900',
}

const dots: Record<Tone, string> = {
  neutral: 'bg-ink-400',
  brand: 'bg-brand-500',
  success: 'bg-success-600',
  warning: 'bg-warning-500',
  danger: 'bg-danger-500',
  info: 'bg-info-500',
  ink: 'bg-white',
}

export function Badge({
  tone = 'neutral',
  dot = false,
  pulse = false,
  title,
  className,
  children,
}: {
  tone?: Tone
  dot?: boolean
  pulse?: boolean
  title?: string
  className?: string
  children: ReactNode
}) {
  return (
    <span
      title={title}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-medium leading-4 whitespace-nowrap',
        tones[tone],
        className,
      )}
    >
      {dot && (
        <span className="relative flex h-1.5 w-1.5 shrink-0" aria-hidden="true">
          {pulse && <span className={cn('absolute inline-flex h-full w-full animate-ping rounded-full opacity-60', dots[tone])} />}
          <span className={cn('relative inline-flex h-1.5 w-1.5 rounded-full', dots[tone])} />
        </span>
      )}
      {children}
    </span>
  )
}
