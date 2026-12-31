import { cn } from '@/lib/utils'

interface BrandProps {
  /** 'light' for light surfaces (dark wordmark); 'dark' for Deep Ink surfaces (white wordmark) */
  tone?: 'light' | 'dark'
  subtitle?: string
  compact?: boolean
  className?: string
}

/**
 * Official PERUS geometric P mark:
 *   Left vertical pill (Peru Indigo #3D3BF3 / light indigo on dark)
 *   Upper lobe (Signal Coral #FF5A4E)
 *   Lower quarter-arc (Lagoon Teal #00A99D)
 *   Accent dot (Spark Amber #FFB81C)
 */
export function PerusMark({ tone = 'light', className }: { tone?: 'light' | 'dark'; className?: string }) {
  return (
    <svg
      viewBox="0 0 36 40"
      fill="none"
      aria-hidden="true"
      className={cn('h-7 w-auto shrink-0', className)}
    >
      <rect
        x="1"
        y="2"
        width="9"
        height="36"
        rx="4.5"
        fill={tone === 'dark' ? '#6D6BF8' : '#3D3BF3'}
      />
      <path d="M13 2H24.5C30.299 2 35 6.70101 35 12.5C35 18.299 30.299 23 24.5 23H13V2Z" fill="#FF5A4E" />
      <path d="M13 25.5C19.9036 25.5 25.5 31.0964 25.5 38H13V25.5Z" fill="#00A99D" />
      <circle cx="31.2" cy="34.2" r="3.8" fill="#FFB81C" />
    </svg>
  )
}

export function PerusLogo({ tone = 'light', subtitle, compact, className }: BrandProps) {
  return (
    <span className={cn('inline-flex items-center gap-2.5 select-none', className)}>
      <PerusMark tone={tone} className={compact ? 'h-6' : 'h-7'} />
      {!compact && (
        <span className="flex flex-col leading-none">
          <span
            className={cn(
              'text-[15px] font-bold tracking-[0.12em] uppercase',
              tone === 'dark' ? 'text-white' : 'text-ink-900',
            )}
          >
            PERUS
          </span>
          {subtitle && (
            <span
              className={cn(
                'mt-0.5 text-[10px] font-medium tracking-wider uppercase',
                tone === 'dark' ? 'text-ink-300' : 'text-ink-500',
              )}
            >
              {subtitle}
            </span>
          )}
        </span>
      )}
    </span>
  )
}
