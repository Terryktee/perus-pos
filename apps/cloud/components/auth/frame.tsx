'use client'

import { useRouter } from 'next/navigation'
import { useEffect } from 'react'
import { Cloud, RefreshCw, WifiOff } from 'lucide-react'
import { loadSession, useSession } from '@/lib/session'
import { PerusLogo } from '@/components/ui/brand'
import { Button } from '@/components/ui/button'

/** Layout of the pages outside the workspace */
export function AuthFrame({ title, text, children, wide }: { title: string; text?: React.ReactNode; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className="flex min-h-dvh flex-col bg-canvas lg:flex-row">
      <aside className="hidden w-[26rem] shrink-0 flex-col justify-between bg-ink-900 p-10 text-ink-200 lg:flex">
        <PerusLogo tone="dark" subtitle="Cloud" />
        <ul className="space-y-6 text-sm">
          <li className="flex gap-3">
            <WifiOff className="h-5 w-5 shrink-0 text-brand-400" aria-hidden="true" />
            <span>
              <strong className="block text-white">Tills that keep selling</strong>
              Sales are recorded on the till first. No connection is needed.
            </span>
          </li>
          <li className="flex gap-3">
            <RefreshCw className="h-5 w-5 shrink-0 text-brand-400" aria-hidden="true" />
            <span>
              <strong className="block text-white">Everything arrives once</strong>
              Sales and stock reach the cloud when the connection returns.
            </span>
          </li>
          <li className="flex gap-3">
            <Cloud className="h-5 w-5 shrink-0 text-brand-400" aria-hidden="true" />
            <span>
              <strong className="block text-white">All your shops in one place</strong>
              Products, stock, staff and reports for every location.
            </span>
          </li>
        </ul>
        <span className="text-xs text-ink-400">Perus</span>
      </aside>
      <main className="flex flex-1 items-center justify-center px-5 py-10">
        <div className={wide ? 'w-full max-w-2xl' : 'w-full max-w-md'}>
          <div className="mb-8 lg:hidden">
            <PerusLogo subtitle="Cloud" />
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink-900">{title}</h1>
          {text && <p className="mt-1.5 text-sm text-ink-500">{text}</p>}
          <div className="mt-6">{children}</div>
        </div>
      </main>
    </div>
  )
}

/** Where someone who is signed in belongs */
export function homeOf(s = useSession.getState()) {
  if (s.phase !== 'in') return '/'
  if (!s.user!.email_verified_at) return '/verify'
  if (!s.membership) return s.user!.is_platform_staff ? '/platform' : '/onboarding'
  return '/cloud'
}

/** Loads who is signed in, and moves people on who are at the wrong page */
export function useGate(here: '/' | '/verify' | '/onboarding' | '/cloud' | '/platform') {
  const session = useSession()
  const router = useRouter()
  useEffect(() => {
    if (useSession.getState().phase === 'loading' || useSession.getState().phase === 'unreachable') void loadSession()
  }, [])
  const home = homeOf(session)
  const staff = here === '/platform' && session.user?.is_platform_staff
  const another = here === '/onboarding' && home === '/cloud' // adding one more business
  const right = session.phase === 'in' || session.phase === 'out' ? home === here || !!staff || another : false
  useEffect(() => {
    if ((session.phase === 'in' || session.phase === 'out') && !right) router.replace(home)
  }, [session.phase, right, home, router])
  return { ready: right, unreachable: session.phase === 'unreachable' }
}

export function Waiting({ unreachable }: { unreachable: boolean }) {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-canvas p-6 text-center">
      <PerusLogo subtitle="Cloud" />
      {unreachable ? (
        <div role="alert" className="space-y-3 text-sm text-ink-600">
          <p>Perus Cloud is not answering. Your tills go on working.</p>
          <Button variant="outline" onClick={() => void loadSession()}>
            Try again
          </Button>
        </div>
      ) : (
        <p className="text-sm text-ink-500" aria-busy="true">
          Loading…
        </p>
      )}
    </div>
  )
}
