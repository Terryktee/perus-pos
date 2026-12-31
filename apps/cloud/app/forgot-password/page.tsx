'use client'

import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { Suspense, useState } from 'react'
import { api } from '@/lib/api'
import { AuthFrame } from '@/components/auth/frame'
import { InlineForm } from '@/components/kit/form'
import { AlertBanner } from '@/components/ui/feedback'

function Reset() {
  const token = useSearchParams().get('token')
  const [done, setDone] = useState(false)
  return (
    <AuthFrame title={token ? 'Choose a new password' : 'Forgot your password?'} text={token ? 'You will be signed out everywhere else.' : 'We send a link to your email address. It works for one hour.'}>
      {done ? (
        <AlertBanner tone="success" title={token ? 'Your password is changed' : 'Check your email'} description={token ? 'Sign in with the new one.' : 'If that address has an account, a link is on its way.'} />
      ) : token ? (
        <InlineForm
          submitLabel="Change password"
          fields={[{ name: 'password', label: 'New password', type: 'password', required: true, hint: 'At least 10 characters.' }]}
          onSubmit={async (body) => (await api('auth/reset-password', { body: { ...body, token } }), setDone(true))}
        />
      ) : (
        <InlineForm submitLabel="Send the link" fields={[{ name: 'email', label: 'Email', type: 'email', required: true }]} onSubmit={async (body) => (await api('auth/forgot-password', { body }), setDone(true))} />
      )}
      <Link href="/" className="mt-5 inline-block text-sm text-brand-700 hover:underline">
        Back to sign in
      </Link>
    </AuthFrame>
  )
}

export default function ForgotPasswordPage() {
  return (
    <Suspense>
      <Reset />
    </Suspense>
  )
}
