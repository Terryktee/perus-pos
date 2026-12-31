'use client'

import Link from 'next/link'
import { api } from '@/lib/api'
import { signedIn } from '@/lib/session'
import type { User } from '@/lib/session'
import { AuthFrame, useGate, Waiting } from '@/components/auth/frame'
import { useForm, Fields } from '@/components/kit/form'
import type { FieldDef } from '@/components/kit/form'
import { AlertBanner } from '@/components/ui/feedback'
import { Button } from '@/components/ui/button'

const FIELDS: FieldDef[] = [
  { name: 'email', label: 'Email', type: 'email', required: true, autoComplete: 'username' },
  { name: 'password', label: 'Password', type: 'password', required: true, autoComplete: 'current-password' },
]

export default function SignInPage() {
  const gate = useGate('/')
  const form = useForm(FIELDS, undefined, async (body) => signedIn((await api<{ user: User }>('auth/login', { body })).user))
  if (!gate.ready) return <Waiting unreachable={gate.unreachable} />
  return (
    <AuthFrame title="Sign in to Perus Cloud">
      <form onSubmit={form.submit} className="space-y-4">
        {form.problem && <AlertBanner tone="danger" title={form.problem} />}
        <Fields fields={FIELDS} value={form.value} onChange={form.change} errors={form.errors} />
        <Button type="submit" variant="primary" size="lg" className="w-full" disabled={form.busy}>
          Sign in
        </Button>
      </form>
      <div className="mt-5 flex flex-wrap justify-between gap-2 text-sm">
        <Link href="/forgot-password" className="text-brand-700 hover:underline">
          Forgot your password?
        </Link>
        <Link href="/signup" className="font-semibold text-brand-700 hover:underline">
          Register a business
        </Link>
      </div>
    </AuthFrame>
  )
}
