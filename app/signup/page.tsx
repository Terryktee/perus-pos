'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { ArrowLeft, ArrowRight } from 'lucide-react'
import { useApp } from '@/lib/store'
import { PerusLogo } from '@/components/ui/brand'
import { Button } from '@/components/ui/button'
import { Field, Input, PasswordInput } from '@/components/ui/input'

export default function SignUpPage() {
  const router = useRouter()
  const draft = useApp((s) => s.onboarding)
  const update = useApp((s) => s.updateOnboarding)

  const [name, setName] = useState(draft.account?.name ?? '')
  const [email, setEmail] = useState(draft.account?.email ?? '')
  const [phone, setPhone] = useState(draft.account?.phone ?? '+263 77 ')
  const [password, setPassword] = useState('')
  const [err, setErr] = useState('')

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim() || !email.includes('@') || password.length < 8) {
      setErr('Enter your full name, a valid email, and a password of at least 8 characters.')
      return
    }
    update({ account: { name: name.trim(), email: email.trim(), phone: phone.trim() }, step: 3 })
    router.push('/verify')
  }

  return (
    <div className="flex min-h-dvh flex-col bg-canvas">
      <header className="flex items-center justify-between border-b border-line bg-surface px-6 py-4">
        <Link href="/">
          <PerusLogo subtitle="Onboarding" />
        </Link>
        <span className="text-xs font-medium text-ink-500">Step 2 of 12 · Create account</span>
      </header>

      <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 py-10">
        <div className="rounded-xl border border-line bg-surface p-6 shadow-xs sm:p-8">
          <h1 className="text-xl font-semibold text-ink-900">Create your Perus account</h1>
          <p className="mt-1 text-sm text-ink-500">
            Start setting up your business in Perus Cloud. You can pair your desktop POS terminals at the end.
          </p>

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            <Field label="Full name" htmlFor="su-name" required>
              <Input id="su-name" name="name" autoComplete="name" placeholder="e.g. Tatenda Moyo" value={name} onChange={(e) => setName(e.target.value)} required />
            </Field>
            <Field label="Work email" htmlFor="su-email" required>
              <Input id="su-email" name="email" type="email" autoComplete="email" placeholder="tatenda@yourbusiness.co.zw" value={email} onChange={(e) => setEmail(e.target.value)} required />
            </Field>
            <Field label="Phone number" htmlFor="su-phone" hint="Used for shop support & account recovery.">
              <Input id="su-phone" name="tel" type="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
            </Field>
            <Field label="Password" htmlFor="su-pass" required hint="Minimum 8 characters." error={err}>
              <PasswordInput id="su-pass" name="password" autoComplete="new-password" minLength={8} value={password} onChange={(e) => { setPassword(e.target.value); setErr('') }} required />
            </Field>

            <Button type="submit" variant="primary" size="lg" className="w-full">
              Continue &amp; verify email
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Button>
          </form>

          <div className="mt-5 flex items-center justify-between border-t border-line pt-4 text-xs text-ink-500">
            <Link href="/" className="inline-flex items-center gap-1 hover:text-ink-900">
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              Back to sign in
            </Link>
            <button
              type="button"
              onClick={() => {
                setName('Tatenda Moyo')
                setEmail('tatenda@zimtrade.co.zw')
                setPhone('+263 77 451 2209')
                setPassword('PerusDemo2026!')
              }}
              className="font-medium text-brand-700 hover:underline"
            >
              Fill sample details
            </button>
          </div>
        </div>
      </main>
    </div>
  )
}
