'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { ArrowRight, MailCheck } from 'lucide-react'
import { useApp } from '@/lib/store'
import { PerusLogo } from '@/components/ui/brand'
import { Button } from '@/components/ui/button'
import { Field, Input } from '@/components/ui/input'
import { toast } from '@/components/ui/feedback'

export default function VerifyEmailPage() {
  const router = useRouter()
  const draft = useApp((s) => s.onboarding)
  const update = useApp((s) => s.updateOnboarding)

  const [code, setCode] = useState('482910')
  const [resent, setResent] = useState(false)
  const email = draft.account?.email ?? 'owner@yourbusiness.co.zw'

  const verify = (e: React.FormEvent) => {
    e.preventDefault()
    if (code.replace(/\D/g, '').length < 6) return
    update({ verified: true, step: 4 })
    toast('Email verified', 'Now let’s configure your business profile.')
    router.push('/onboarding')
  }

  return (
    <div className="flex min-h-dvh flex-col bg-canvas">
      <header className="flex items-center justify-between border-b border-line bg-surface px-6 py-4">
        <Link href="/">
          <PerusLogo subtitle="Onboarding" />
        </Link>
        <span className="text-xs font-medium text-ink-500">Step 3 of 12 · Verify email</span>
      </header>

      <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 py-10">
        <div className="rounded-xl border border-line bg-surface p-6 shadow-xs sm:p-8">
          <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-brand-50 text-brand-600">
            <MailCheck className="h-5 w-5" aria-hidden="true" />
          </div>
          <h1 className="mt-4 text-xl font-semibold text-ink-900">Check your inbox</h1>
          <p className="mt-1 text-sm text-ink-500">
            We sent a 6-digit verification code to <strong className="text-ink-800">{email}</strong>.
            <span className="mt-1 block text-xs text-ink-400">(Visual flow only — code is pre-filled for prototype review.)</span>
          </p>

          <form onSubmit={verify} className="mt-6 space-y-4">
            <Field label="6-digit verification code" htmlFor="verify-code">
              <Input
                id="verify-code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                className="h-11 text-center font-mono text-lg tracking-[0.35em]"
                required
              />
            </Field>
            <Button type="submit" variant="primary" size="lg" className="w-full">
              Verify &amp; continue
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Button>
          </form>

          <div className="mt-5 flex items-center justify-between border-t border-line pt-4 text-xs text-ink-500">
            <Link href="/signup" className="hover:text-ink-900">
              Change email
            </Link>
            <button
              type="button"
              onClick={() => {
                setResent(true)
                toast('Verification code resent', `Demo code sent to ${email}`, 'info')
              }}
              className="font-medium text-brand-700 hover:underline"
            >
              {resent ? 'Code resent' : 'Resend code'}
            </button>
          </div>
        </div>
      </main>
    </div>
  )
}
