'use client'

import { forwardRef, type ButtonHTMLAttributes } from 'react'
import { Loader2 } from 'lucide-react'
import { cn } from '@/lib/utils'

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'dark' | 'outline'
export type ButtonSize = 'xs' | 'sm' | 'md' | 'lg' | 'icon'

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  size?: ButtonSize
  loading?: boolean
}

const variants: Record<ButtonVariant, string> = {
  primary: 'bg-brand-500 text-white hover:bg-brand-600 active:bg-brand-700 border border-transparent shadow-xs',
  dark: 'bg-ink-900 text-white hover:bg-ink-800 active:bg-ink-950 border border-transparent shadow-xs',
  secondary: 'bg-ink-50 text-ink-900 hover:bg-ink-100 active:bg-ink-200/70 border border-line',
  outline: 'bg-surface text-ink-800 hover:bg-ink-50 active:bg-ink-100 border border-line-strong shadow-xs',
  ghost: 'bg-transparent text-ink-700 hover:bg-ink-100/70 active:bg-ink-100 border border-transparent',
  danger: 'bg-danger-600 text-white hover:bg-danger-700 active:bg-danger-700 border border-transparent shadow-xs',
}

const sizes: Record<ButtonSize, string> = {
  xs: 'h-7 px-2.5 text-xs gap-1.5 rounded-md',
  sm: 'h-8 px-3 text-[13px] gap-1.5 rounded-md',
  md: 'h-9 px-3.5 text-sm gap-2 rounded-md',
  lg: 'h-11 px-4 text-sm gap-2 rounded-lg',
  icon: 'h-9 w-9 p-0 justify-center rounded-md',
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = 'outline', size = 'md', loading, disabled, type = 'button', children, ...props }, ref) => (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      className={cn(
        'inline-flex items-center justify-center font-medium whitespace-nowrap transition-colors duration-100 disabled:pointer-events-none disabled:opacity-50',
        variants[variant],
        sizes[size],
        className,
      )}
      {...props}
    >
      {loading && <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden="true" />}
      {children}
    </button>
  ),
)
Button.displayName = 'Button'
