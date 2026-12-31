'use client'

import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { Suspense } from 'react'
import { api } from '@/lib/api'
import { signedIn } from '@/lib/session'
import type { User } from '@/lib/session'
import { AuthFrame, homeOf } from '@/components/auth/frame'
import { InlineForm } from '@/components/kit/form'
import type { FieldDef } from '@/components/kit/form'

const PASSWORD: FieldDef = { name: 'password', label: 'Password', type: 'password', required: true, hint: 'At least 10 characters. A few words you can remember work well.' }

function SignUp() {
  const router = useRouter()
  const token = useSearchParams().get('invitation')
  const enter = (user: User) => {
    signedIn(user)
    router.replace(homeOf())
  }
  if (token)
    return (
      <AuthFrame title="Join your team on Perus" text="Choose a password. If you already use Perus with this email address, type your present password.">
        <InlineForm
          submitLabel="Join"
          fields={[{ name: 'name', label: 'Your name' }, { ...PASSWORD, hint: undefined }]}
          onSubmit={async (body) => enter((await api<{ user: User }>('auth/accept-invitation', { body: { ...body, token } })).user)}
        />
      </AuthFrame>
    )
  return (
    <AuthFrame title="Register your business" text="First your own account. The business comes next.">
      <InlineForm
        submitLabel="Create account"
        fields={[
          { name: 'name', label: 'Your name', required: true },
          { name: 'email', label: 'Email', type: 'email', required: true },
          { name: 'phone', label: 'Phone', type: 'tel', placeholder: '077 123 4567' },
          PASSWORD,
        ]}
        onSubmit={async (body) => enter((await api<{ user: User }>('auth/sign-up', { body })).user)}
      />
      <p className="mt-5 text-sm text-ink-600">
        Already registered?{' '}
        <Link href="/" className="font-semibold text-brand-700 hover:underline">
          Sign in
        </Link>
      </p>
    </AuthFrame>
  )
}

export default function SignUpPage() {
  return (
    <Suspense>
      <SignUp />
    </Suspense>
  )
}
