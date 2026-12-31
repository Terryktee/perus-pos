'use client'

import { api } from '@/lib/api'
import { signedIn, signOut, useSession } from '@/lib/session'
import type { User } from '@/lib/session'
import { AuthFrame, useGate, Waiting } from '@/components/auth/frame'
import { Action, InlineForm } from '@/components/kit/form'

export default function VerifyPage() {
  const gate = useGate('/verify')
  const user = useSession((s) => s.user)
  if (!gate.ready) return <Waiting unreachable={gate.unreachable} />
  return (
    <AuthFrame title="Check your email" text={<>We sent a code of six digits to {user?.email}.</>}>
      <InlineForm
        submitLabel="Confirm"
        fields={[{ name: 'code', label: 'Code', required: true, placeholder: '123456' }]}
        onSubmit={async (body) => signedIn(await api<User>('auth/verify-email', { body }))}
      />
      <div className="mt-5 flex gap-2">
        <Action label="Send a new code" variant="ghost" run={() => api('auth/resend-verification', { method: 'POST' })} done="A new code is on its way" />
        <Action label="Use another account" variant="ghost" run={signOut} />
      </div>
    </AuthFrame>
  )
}
