'use client'

import Link from 'next/link'
import { useState } from 'react'
import { ArrowLeft, ArrowRight, CheckCircle2, KeyRound, Mail } from 'lucide-react'
import { PerusLogo } from '@/components/ui/brand'
import { Button } from '@/components/ui/button'
import { Field, Input, PasswordInput } from '@/components/ui/input'
import { toast } from '@/components/ui/feedback'

export default function ForgotPasswordPage() {
  const [stage, setStage] = useState<'email' | 'reset' | 'done'>('email')
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('619402')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [err, setErr] = useState('')

  const sendLink = (e: React.FormEvent) => {
    e.preventDefault()
    if (!email.includes('@')) {
      setErr('Enter the work email address registered to your Perus account.')
      return
    }
    setErr('')
    toast('Recovery code sent', `Simulated reset code sent to ${email}`, 'info')
    setStage('reset')
  }

  const completeReset = (e: React.FormEvent) => {
    e.preventDefault()
    if (code.replace(/\D/g, '').length < 6) {
      setErr('Enter the 6-digit recovery code.')
      return
    }
    if (password.length < 8) {
      setErr('New password must be at least 8 characters.')
      return
    }
    if (password !== confirm) {
      setErr('Passwords do not match.')
      return
    }
    setErr('')
    toast('Password updated', 'You can now sign in to Perus Cloud with your new password.')
    setStage('done')
  }

  return (
    <div className="flex min-h-dvh flex-col bg-canvas">
      <header className="flex items-center justify-between border-b border-line bg-surface px-6 py-4">
        <Link href="/">
          <PerusLogo subtitle="Account Recovery" />
        </Link>
        <Link href="/" className="text-xs font-medium text-ink-500 hover:text-ink-900">
          Back to sign in
        </Link>
      </header>

      <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 py-10">
        <div className="rounded-xl border border-line bg-surface p-6 shadow-xs sm:p-8">
          {stage === 'email' && (
            <>
              <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-brand-50 text-brand-600">
                <Mail className="h-5 w-5" aria-hidden="true" />
              </div>
              <h1 className="mt-4 text-xl font-semibold text-ink-900">Reset your password</h1>
              <p className="mt-1 text-sm text-ink-500">
                Enter your Perus Cloud email address. We&apos;ll send a 6-digit recovery code so you can set a new password.
              </p>
              <form onSubmit={sendLink} className="mt-6 space-y-4">
                <Field label="Work email" htmlFor="fp-email" required error={err}>
                  <Input
                    id="fp-email"
                    name="email"
                    type="email"
                    autoComplete="username"
                    placeholder="owner@yourbusiness.co.zw"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value)
                      setErr('')
                    }}
                    required
                  />
                </Field>
                <Button type="submit" variant="primary" size="lg" className="w-full">
                  Send recovery code
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Button>
              </form>
              <div className="mt-5 border-t border-line pt-4 text-xs text-ink-500">
                <Link href="/" className="inline-flex items-center gap-1 hover:text-ink-900">
                  <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  Return to sign in
                </Link>
              </div>
            </>
          )}

          {stage === 'reset' && (
            <>
              <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-brand-50 text-brand-600">
                <KeyRound className="h-5 w-5" aria-hidden="true" />
              </div>
              <h1 className="mt-4 text-xl font-semibold text-ink-900">Set a new password</h1>
              <p className="mt-1 text-sm text-ink-500">
                Enter the 6-digit code sent to <strong className="text-ink-800">{email}</strong> and choose a new password.
              </p>
              <form onSubmit={completeReset} className="mt-6 space-y-4">
                <Field label="6-digit recovery code" htmlFor="fp-code" required hint="Pre-filled for frontend prototype testing.">
                  <Input
                    id="fp-code"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                    className="text-center font-mono text-base tracking-[0.35em]"
                    required
                  />
                </Field>
                <Field label="New password" htmlFor="fp-new" required hint="Minimum 8 characters.">
                  <PasswordInput
                    id="fp-new"
                    name="new-password"
                    autoComplete="new-password"
                    minLength={8}
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value)
                      setErr('')
                    }}
                    required
                  />
                </Field>
                <Field label="Confirm new password" htmlFor="fp-confirm" required error={err}>
                  <PasswordInput
                    id="fp-confirm"
                    name="confirm-password"
                    autoComplete="new-password"
                    minLength={8}
                    value={confirm}
                    onChange={(e) => {
                      setConfirm(e.target.value)
                      setErr('')
                    }}
                    required
                  />
                </Field>
                <Button type="submit" variant="primary" size="lg" className="w-full">
                  Update password
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Button>
              </form>
            </>
          )}

          {stage === 'done' && (
            <div className="space-y-4 py-2 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-brand-50 text-brand-600">
                <CheckCircle2 className="h-7 w-7" aria-hidden="true" />
              </div>
              <h1 className="text-xl font-semibold text-ink-900">Password updated</h1>
              <p className="text-sm text-ink-500">
                Your Perus Cloud password for <strong>{email}</strong> has been updated. Offline employee POS PINs are unaffected.
              </p>
              <Link href="/" className="block pt-2">
                <Button variant="primary" size="lg" className="w-full">
                  Sign in to Perus Cloud
                </Button>
              </Link>
            </div>
          )}
        </div>
      </main>
    </div>
  )
}
