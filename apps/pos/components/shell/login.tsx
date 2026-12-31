'use client'

import { Delete } from 'lucide-react'
import { useEffect, useState } from 'react'
import { AgentError } from '@/lib/agent'
import { relative } from '@/lib/format'
import { ROLE_LABELS } from '@/lib/roles'
import { attempt, pos as till, syncNow, useApp, useBiz, useConnectivity, usePos } from '@/lib/store'
import { cn, initials } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { PerusLogo } from '@/components/ui/brand'
import { Button } from '@/components/ui/button'

/** Works without a connection: the till checks PINs itself */
export function LoginScreen() {
  const biz = useBiz()
  const pos = usePos()
  const conn = useConnectivity()
  const branch = useApp((s) => s.branch)
  const staff = biz.employees
  const [selectedId, setSelectedId] = useState(staff[0]?.id ?? '')
  const [pin, setPin] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const selected = staff.find((e) => e.id === selectedId) ?? staff[0]
  const location = biz.locations[0]
  const shop = biz.shops[0]
  const device = biz.devices.find((d) => d.id === pos.deviceId)

  const enter = async () => {
    if (!selected || pin.length < 4 || busy) return
    setBusy(true)
    try {
      await till.signIn(selected.id, pin)
    } catch (e) {
      const left = e instanceof AgentError ? e.details?.left : undefined
      setError(`${e instanceof Error ? e.message : e}${left !== undefined && left <= 2 ? ` ${left} more ${left === 1 ? 'try' : 'tries'} before a 15-minute pause.` : ''}`)
    }
    setPin('')
    setBusy(false)
  }
  const press = (d: string) => {
    setError('')
    setPin((p) => (p.length < 8 ? p + d : p))
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey) return
      if (/^\d$/.test(e.key)) press(e.key)
      else if (e.key === 'Backspace') setPin((p) => p.slice(0, -1))
      else if (e.key === 'Enter' && document.activeElement?.tagName !== 'BUTTON') void enter()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })

  return (
    <div className="flex min-h-dvh flex-col bg-ink-950 text-white">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-ink-800 bg-ink-900/90 px-5 py-3.5">
        <div className="flex items-center gap-3">
          <PerusLogo tone="dark" subtitle="Desktop POS" />
          <div className="hidden h-5 w-px bg-ink-800 sm:block" aria-hidden="true" />
          <p className="hidden text-xs text-ink-300 sm:block">
            <span className="font-semibold text-white">{biz.business.name}</span> › {location?.name} › <span className="font-medium text-brand-300">{shop?.name}</span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={conn.online ? 'success' : 'warning'} dot>
            {conn.online ? 'Connected to Perus Cloud' : 'No connection. You can still sign in and sell.'}
          </Badge>
          {branch.state !== 'not_configured' && (
            <Badge tone={branch.state === 'connected' ? 'brand' : 'warning'} dot>
              {branch.state === 'connected' ? 'Branch network' : 'Branch network down'}
            </Badge>
          )}
        </div>
      </header>

      <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col items-center justify-center gap-6 px-5 py-8 lg:flex-row lg:items-stretch">
        <div className="w-full flex-1 rounded-xl border border-ink-800 bg-ink-900 p-5">
          <h1 className="text-lg font-semibold">Who is selling?</h1>
          <p className="mt-0.5 border-b border-ink-800 pb-4 text-xs text-ink-400">
            {device?.name} · staff list from {relative(pos.configSyncedAt)}
          </p>
          <div className="mt-3.5 grid max-h-[420px] gap-2 overflow-y-auto pr-1 scrollbar-thin sm:grid-cols-2">
            {staff.map((emp) => {
              const active = emp.id === selected?.id
              return (
                <button
                  key={emp.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setSelectedId(emp.id)
                    setPin('')
                    setError('')
                  }}
                  className={cn('flex items-center gap-3 rounded-lg border p-3 text-left transition-colors', active ? 'border-brand-500 bg-brand-500/15' : 'border-ink-800 bg-ink-950/60 text-ink-300 hover:border-ink-700 hover:text-white')}
                >
                  <span className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold', active ? 'bg-brand-500 text-white' : 'bg-ink-800 text-ink-200')}>{initials(emp.name)}</span>
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">{emp.name}</span>
                    <span className="block text-[11px] text-ink-400">{ROLE_LABELS[emp.role]}</span>
                  </span>
                </button>
              )
            })}
          </div>
          <p className="mt-4 text-xs text-ink-400">
            {staff.length ? 'Someone missing?' : 'Nobody may sign in here yet.'} Give them access to this shop and a PIN in Perus Cloud, then{' '}
            <button type="button" className="font-medium text-brand-300 underline" onClick={() => void syncNow()}>
              synchronise
            </button>
            .
          </p>
        </div>

        <div className="w-full max-w-xs rounded-xl border border-ink-800 bg-ink-900 p-5">
          <p className="text-center text-xs text-ink-400">PIN of</p>
          <p className="mt-0.5 truncate text-center text-base font-semibold">{selected?.name ?? '—'}</p>
          <div className="my-5 flex h-4 items-center justify-center gap-3" role="status" aria-label={`${pin.length} digits entered`}>
            {Array.from({ length: Math.max(4, pin.length) }, (_, i) => (
              <span key={i} className={cn('h-3.5 w-3.5 rounded-full border', pin.length > i ? 'border-brand-400 bg-brand-400' : 'border-ink-600')} />
            ))}
          </div>
          {error && (
            <p role="alert" className="mb-3 rounded-md border border-danger-500/30 bg-danger-500/15 px-2.5 py-2 text-center text-xs text-danger-100">
              {error}
            </p>
          )}
          <div className="grid grid-cols-3 gap-2">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
              <Key key={d} onClick={() => press(d)}>
                {d}
              </Key>
            ))}
            <Key small onClick={() => setPin('')}>
              Clear
            </Key>
            <Key onClick={() => press('0')}>0</Key>
            <Key small label="Delete the last digit" onClick={() => setPin((p) => p.slice(0, -1))}>
              <Delete className="mx-auto h-4 w-4" aria-hidden="true" />
            </Key>
          </div>
          <Button variant="primary" size="lg" className="mt-3 w-full" disabled={pin.length < 4 || busy || !selected} onClick={() => void attempt(enter)}>
            Sign in
          </Button>
        </div>
      </div>
    </div>
  )
}

function Key({ children, small, label, onClick }: { children: React.ReactNode; small?: boolean; label?: string; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className={cn('h-12 rounded-lg border transition-colors active:bg-brand-500', small ? 'border-ink-800 bg-ink-950/60 text-xs font-medium text-ink-300 hover:bg-ink-800' : 'border-ink-700 bg-ink-800/80 text-lg font-semibold hover:bg-ink-700')}
    >
      {children}
    </button>
  )
}
