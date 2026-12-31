'use client'

import { KeyRound, Loader2 } from 'lucide-react'
import { useState } from 'react'
import { pos as till, useApp } from '@/lib/store'
import { toast } from '@/components/ui/feedback'
import { PerusLogo } from '@/components/ui/brand'
import { Button } from '@/components/ui/button'

/** First start: bind this computer to a shop with the code from Perus Cloud, and download what it needs to sell */
export function PairingScreen() {
  const setup = useApp((s) => s.setup)
  const [code, setCode] = useState('')
  const [cloud, setCloud] = useState(setup?.cloud ?? '')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      await till.pair(code.trim(), cloud.trim() || undefined)
      toast('This till is ready', 'It keeps working without a connection from now on.')
    } catch (x) {
      setError(x instanceof Error ? x.message : String(x))
      setBusy(false)
    }
  }

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-ink-950 px-4 py-10 text-white">
      <form onSubmit={submit} className="w-full max-w-md space-y-5 rounded-xl border border-ink-800 bg-ink-900 p-6 shadow-lg">
        <PerusLogo tone="dark" subtitle="Desktop POS" />
        <div>
          <h1 className="text-lg font-semibold">Set up this till</h1>
          <ol className="mt-2 list-inside list-decimal space-y-1 text-xs text-ink-300">
            <li>In Perus Cloud, open Devices and add a device for this shop.</li>
            <li>Type the code it shows here. A code works once.</li>
            <li>Stay connected while the products and staff are downloaded.</li>
          </ol>
        </div>
        <label className="block text-xs font-medium text-ink-300">
          Pairing code
          <input
            required
            autoFocus
            autoComplete="one-time-code"
            autoCapitalize="characters"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            className="mt-1.5 h-12 w-full rounded-lg border border-ink-700 bg-ink-950 px-3 text-center font-mono text-xl tracking-[0.2em] focus:border-brand-500 focus:outline-none"
          />
        </label>
        <details className="text-xs text-ink-300">
          <summary className="cursor-pointer">Address of Perus Cloud</summary>
          <input type="url" aria-label="Address of Perus Cloud" value={cloud} onChange={(e) => setCloud(e.target.value)} className="mt-2 h-9 w-full rounded-md border border-ink-700 bg-ink-950 px-3 focus:border-brand-500 focus:outline-none" />
        </details>
        {error && (
          <p role="alert" className="rounded-md border border-danger-500/30 bg-danger-500/15 px-3 py-2 text-xs text-danger-100">
            {error}
          </p>
        )}
        <Button type="submit" variant="primary" size="lg" className="w-full" disabled={busy || !code.trim()}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <KeyRound className="h-4 w-4" aria-hidden="true" />}
          {busy ? 'Downloading products and staff…' : 'Pair this till'}
        </Button>
        <p className="text-center text-[11px] text-ink-400">
          {setup?.computer} · {setup?.hardwareId} · version {setup?.version}
        </p>
      </form>
    </div>
  )
}
