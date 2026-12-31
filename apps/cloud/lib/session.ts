'use client'

import { create } from 'zustand'
import { api, ApiError, onSignedOut, setBusiness } from './api'
import type { DateRange, Industry, Permission, Role } from '@/lib/types'
import { rangeFromPreset } from '@/lib/format'

export interface Membership { id: string; business_id: string; business_name: string; industry: Industry; role: Role; scope: string; permissions: Permission[] }
export interface User { id: string; email: string; name: string; phone: string; email_verified_at: string | null; is_platform_staff: boolean; memberships: Membership[] }

interface Session {
  phase: 'loading' | 'out' | 'in' | 'unreachable'
  user?: User
  membership?: Membership
  /** Filters of the top bar */
  location: string
  shop: string
  range: DateRange
}
const KEEP = 'perus.business'

export const useSession = create<Session>()(() => ({ phase: 'loading', location: '', shop: '', range: rangeFromPreset('7d') }))

export function signedIn(user: User, wanted?: string) {
  const last = wanted ?? localStorage.getItem(KEEP)
  const membership = user.memberships.find((m) => m.business_id === last) ?? user.memberships[0]
  setBusiness(membership?.business_id)
  if (membership) localStorage.setItem(KEEP, membership.business_id)
  const same = useSession.getState().membership?.business_id === membership?.business_id
  useSession.setState({ phase: 'in', user, membership, ...(!same && { location: '', shop: '' }) })
}
export async function loadSession() {
  try {
    signedIn(await api<User>('auth/me'))
  } catch (e) {
    useSession.setState({ phase: e instanceof ApiError && e.status === 401 ? 'out' : 'unreachable' })
  }
}
export const switchBusiness = (id: string) => signedIn(useSession.getState().user!, id)
export async function signOut() {
  await api('auth/logout', { method: 'POST' }).catch(() => {})
  setBusiness(undefined)
  useSession.setState({ phase: 'out', user: undefined, membership: undefined })
}
onSignedOut(() => {
  if (useSession.getState().phase === 'in') useSession.setState({ phase: 'out' })
})

export const useCan = (permission: Permission) => useSession((s) => !!s.membership?.permissions.includes(permission))
export const useIndustryKey = () => useSession((s) => s.membership?.industry ?? 'retail')
