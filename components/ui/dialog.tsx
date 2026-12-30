'use client'

import { useEffect, useId, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button, type ButtonVariant } from './button'

interface BaseDialogProps {
  open: boolean
  onClose: () => void
  title: string
  description?: string
  dismissible?: boolean
  size?: 'sm' | 'md' | 'lg' | 'xl'
  footer?: ReactNode
  children: ReactNode
}

const modalSizes = {
  sm: 'w-[min(92vw,24rem)]',
  md: 'w-[min(94vw,32rem)]',
  lg: 'w-[min(94vw,44rem)]',
  xl: 'w-[min(96vw,58rem)]',
}

/**
 * Native <dialog> modal using showModal(), closedby="any" + pointer-position fallback
 * so focus containment, Esc dismissal, and inert background come straight from the browser.
 */
function useNativeDialog(ref: React.RefObject<HTMLDialogElement | null>, open: boolean, onClose: () => void, dismissible: boolean) {
  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (open && !el.open) {
      el.showModal()
    } else if (!open && el.open) {
      el.close()
    }
  }, [open, ref])

  useEffect(() => {
    const el = ref.current
    if (!el) return

    const handleClose = () => {
      el.returnValue = ''
      onClose()
    }
    const handleCancel = (e: Event) => {
      if (!dismissible) {
        e.preventDefault()
      }
    }
    el.addEventListener('close', handleClose)
    el.addEventListener('cancel', handleCancel)

    // Light-dismiss fallback for browsers without closedby="any"
    let cleanupBackdrop: (() => void) | undefined
    if (dismissible && typeof HTMLDialogElement !== 'undefined' && !('closedBy' in HTMLDialogElement.prototype)) {
      const outside = (e: PointerEvent) => {
        const r = el.getBoundingClientRect()
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom
      }
      let pressedOutside = false
      const onDown = (e: PointerEvent) => {
        pressedOutside = outside(e)
      }
      const onUp = (e: PointerEvent) => {
        if (pressedOutside && outside(e)) el.close()
      }
      el.addEventListener('pointerdown', onDown)
      el.addEventListener('pointerup', onUp)
      cleanupBackdrop = () => {
        el.removeEventListener('pointerdown', onDown)
        el.removeEventListener('pointerup', onUp)
      }
    }

    return () => {
      el.removeEventListener('close', handleClose)
      el.removeEventListener('cancel', handleCancel)
      cleanupBackdrop?.()
    }
  }, [ref, onClose, dismissible])
}

export function Modal({
  open,
  onClose,
  title,
  description,
  dismissible = true,
  size = 'md',
  footer,
  children,
}: BaseDialogProps) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useNativeDialog(ref, open, onClose, dismissible)

  if (!open) return null

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      {...({ closedby: dismissible ? 'any' : 'none' } as Record<string, string>)}
      className={cn(modalSizes[size], 'animate-pop-in')}
    >
      <div className="flex max-h-[calc(100dvh-2rem)] flex-col overflow-hidden rounded-xl border border-line bg-surface shadow-lg">
        <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div className="min-w-0">
            <h1 id={titleId} className="text-base font-semibold text-ink-900">
              {title}
            </h1>
            {description && <p className="mt-0.5 text-xs text-ink-500">{description}</p>}
          </div>
          {dismissible && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close dialog"
              className="-mr-1 -mt-0.5 rounded-md p-1 text-ink-400 hover:bg-ink-50 hover:text-ink-700"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4 scrollbar-thin">{children}</div>
        {footer && <div className="flex items-center justify-end gap-2 border-t border-line bg-ink-50/40 px-5 py-3">{footer}</div>}
      </div>
    </dialog>
  )
}

export function Drawer({
  open,
  onClose,
  title,
  description,
  side = 'right',
  footer,
  children,
}: {
  open: boolean
  onClose: () => void
  title: string
  description?: string
  side?: 'right' | 'left'
  footer?: ReactNode
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useNativeDialog(ref, open, onClose, true)

  if (!open) return null

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as Record<string, string>)}
      className={cn(
        side === 'left' ? 'perus-drawer-left w-72' : 'perus-drawer w-[min(100vw,34rem)]',
        'animate-slide-in-right',
      )}
    >
      <div className="flex h-full flex-col border-l border-line bg-surface shadow-lg">
        <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div className="min-w-0">
            <h1 id={titleId} className="text-base font-semibold text-ink-900">
              {title}
            </h1>
            {description && <p className="mt-0.5 text-xs text-ink-500">{description}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close panel"
            className="-mr-1 -mt-0.5 rounded-md p-1 text-ink-400 hover:bg-ink-50 hover:text-ink-700"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4 scrollbar-thin">{children}</div>
        {footer && <div className="flex items-center justify-end gap-2 border-t border-line bg-ink-50/40 px-5 py-3">{footer}</div>}
      </div>
    </dialog>
  )
}

export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  variant = 'danger',
  children,
}: {
  open: boolean
  onClose: () => void
  onConfirm: () => void
  title: string
  message: string
  confirmLabel?: string
  cancelLabel?: string
  variant?: ButtonVariant
  children?: ReactNode
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      size="sm"
      footer={
        <>
          <Button variant="outline" autoFocus={variant === 'danger'} onClick={onClose}>
            {cancelLabel}
          </Button>
          <Button
            variant={variant}
            autoFocus={variant !== 'danger'}
            onClick={() => {
              onConfirm()
              onClose()
            }}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <p className="text-sm text-ink-600">{message}</p>
      {children && <div className="mt-3">{children}</div>}
    </Modal>
  )
}
