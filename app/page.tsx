'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import {
  ArrowRight,
  Cloud,
  Monitor,
  ShoppingBag,
  ShoppingCart,
  UtensilsCrossed,
  WifiOff,
  Wrench,
} from 'lucide-react'
import { useApp } from '@/lib/store'
import { INDUSTRIES } from '@/lib/industry'
import type { Industry } from '@/lib/types'
import { PerusLogo } from '@/components/ui/brand'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Field, Input, PasswordInput } from '@/components/ui/input'
import { toast } from '@/components/ui/feedback'

const DEMOS: {
  industry: Industry
  business: string
  hierarchy: string
  highlights: string[]
  icon: typeof ShoppingCart
}[] = [
  {
    industry: 'retail',
    business: 'Kudu FreshMart',
    hierarchy: '3 locations · 5 shops · 10 POS devices (Harare & Bulawayo)',
    highlights: ['EAN-13 barcode scan & weighed goods', 'Multi-shop Bulawayo offline LAN demo', 'Traceable stock ledger & transfers'],
    icon: ShoppingCart,
  },
  {
    industry: 'restaurant',
    business: 'Msasa Grill & Café',
    hierarchy: '2 locations · 3 shops · 7 devices incl. KDS (Avondale & Bulawayo)',
    highlights: ['Order Line, floor plan & table statuses', 'Modifiers, add-ons & course notes', 'Live Kitchen Display (KDS) over LAN'],
    icon: UtensilsCrossed,
  },
  {
    industry: 'boutique',
    business: 'Ndoro Threads',
    hierarchy: "2 locations · 3 shops · 5 POS devices (Sam Levy's & Joina City)",
    highlights: ['Size × colour variant matrix', 'Per-variant SKU, barcode & shop stock', 'Exchanges, returns & gateway failover'],
    icon: ShoppingBag,
  },
]

export default function LoginAndDemoPage() {
  const router = useRouter()
  const setIndustry = useApp((s) => s.setIndustry)
  const signInCloud = useApp((s) => s.signInCloud)
  const resetOnboarding = useApp((s) => s.resetOnboarding)
  const startDeviceSetup = useApp((s) => s.startDeviceSetup)

  const [email, setEmail] = useState('tafadzwa@kudufreshmart.co.zw')
  const [password, setPassword] = useState('demo-password')
  const [error, setError] = useState('')

  const handleLogin = (e: React.FormEvent) => {
    e.preventDefault()
    if (!email.includes('@')) {
      setError('Enter a valid email address.')
      return
    }
    signInCloud({ name: email.split('@')[0]!.replace(/^\w/, (c) => c.toUpperCase()), email })
    toast('Signed in to Perus Cloud', 'Demo session started locally.')
    router.push('/cloud')
  }

  const openDemo = (ind: Industry, env: 'cloud' | 'pos' | 'setup') => {
    setIndustry(ind)
    signInCloud({
      name: ind === 'retail' ? 'Tafadzwa Mukono' : ind === 'restaurant' ? 'Chiedza Marange' : 'Rufaro Ndoro',
      email: ind === 'retail' ? 'tafadzwa@kudufreshmart.co.zw' : ind === 'restaurant' ? 'chiedza@msasagrill.co.zw' : 'rufaro@ndorothreads.co.zw',
    })
    if (env === 'setup') {
      startDeviceSetup(ind)
      router.push('/pos/setup')
    } else {
      router.push(env === 'cloud' ? '/cloud' : INDUSTRIES[ind].posHome)
    }
  }

  return (
    <div className="min-h-dvh bg-canvas">
      <div className="mx-auto grid min-h-dvh max-w-6xl lg:grid-cols-12">
        {/* Left: Sign in */}
        <section className="flex flex-col justify-between border-b border-line bg-surface px-6 py-8 sm:px-10 lg:col-span-5 lg:border-b-0 lg:border-r">
          <div>
            <div className="flex items-center justify-between">
              <PerusLogo subtitle="POS Platform" />
              <Badge tone="brand">Offline-First</Badge>
            </div>

            <div className="mt-9">
              <h1 className="text-2xl font-semibold tracking-tight text-ink-900">Sign in to Perus Cloud</h1>
              <p className="mt-1.5 text-sm text-ink-500">
                Register once online. Set up your devices. Synchronise your business. Operate offline. Sync automatically when connected.
              </p>

              <form onSubmit={handleLogin} className="mt-6 space-y-4">
                <Field label="Work email" htmlFor="login-email" required error={error}>
                  <Input
                    id="login-email"
                    name="email"
                    type="email"
                    autoComplete="username"
                    autoCorrect="off"
                    autoCapitalize="none"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value)
                      setError('')
                    }}
                    required
                  />
                </Field>
                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <label htmlFor="login-password" className="text-xs font-medium text-ink-700">
                      Password <span className="text-danger-500">*</span>
                    </label>
                    <Link href="/forgot-password" className="text-xs font-medium text-brand-700 hover:underline">
                      Forgot password?
                    </Link>
                  </div>
                  <PasswordInput
                    id="login-password"
                    name="password"
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                  />
                </div>
                <Button type="submit" variant="primary" size="lg" className="w-full">
                  Sign in to Perus Cloud
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Button>
              </form>

              <div className="mt-5 flex items-center justify-between border-t border-line pt-4 text-xs text-ink-600">
                <span>New business?</span>
                <Link
                  href="/signup"
                  onClick={() => resetOnboarding()}
                  className="font-semibold text-brand-700 hover:underline"
                >
                  Register business online →
                </Link>
              </div>
            </div>
          </div>

          <div className="mt-8 rounded-lg border border-line bg-ink-50/70 p-3.5 text-xs text-ink-600">
            <div className="flex items-center gap-2 font-semibold text-ink-900">
              <WifiOff className="h-3.5 w-3.5 text-brand-600" aria-hidden="true" />
              Multi-location · Multi-shop · Multi-device
            </div>
            <p className="mt-1 leading-relaxed">
              Structured as <strong>Business → Locations → Shops → POS Devices</strong> with local branch gateways, per-device stock projections, and USD/ZiG/EcoCash/InnBucks payments. Use <strong>Demo controls</strong> (bottom-left) to test offline &amp; LAN states anytime.
            </p>
          </div>
        </section>

        {/* Right: Direct 3-industry demo launcher */}
        <section className="flex flex-col justify-center px-6 py-8 sm:px-10 lg:col-span-7">
          <div className="mb-5">
            <p className="text-xs font-semibold uppercase tracking-wider text-brand-700">Interactive frontend prototype</p>
            <h2 className="mt-1 text-xl font-semibold text-ink-900">Explore all three supported industries</h2>
            <p className="mt-1 text-sm text-ink-500">
              Open any pre-seeded business in <strong>Perus Cloud</strong> (owner management), <strong>Perus Desktop POS</strong> (cashier &amp; floor terminal), or walk through first-time computer setup.
            </p>
          </div>

          <div className="space-y-3.5">
            {DEMOS.map((d) => {
              const Icon = d.icon
              return (
                <div key={d.industry} className="rounded-xl border border-line bg-surface p-4 shadow-xs transition-colors hover:border-line-strong">
                  <div className="flex items-start gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-ink-900 text-brand-400">
                      <Icon className="h-5 w-5" aria-hidden="true" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-semibold text-ink-900">{d.business}</h3>
                        <Badge tone="neutral">{INDUSTRIES[d.industry].shortLabel}</Badge>
                      </div>
                      <p className="mt-0.5 text-xs text-ink-500">{d.hierarchy}</p>
                      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-600">
                        {d.highlights.map((h) => (
                          <li key={h} className="flex items-center gap-1.5">
                            <span className="h-1 w-1 rounded-full bg-brand-500" aria-hidden="true" />
                            {h}
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                  <div className="mt-3.5 flex flex-wrap gap-2 border-t border-line pt-3">
                    <Button size="sm" variant="primary" onClick={() => openDemo(d.industry, 'pos')}>
                      <Monitor className="h-3.5 w-3.5" aria-hidden="true" />
                      Launch Desktop POS
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => openDemo(d.industry, 'cloud')}>
                      <Cloud className="h-3.5 w-3.5" aria-hidden="true" />
                      Open Perus Cloud
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => openDemo(d.industry, 'setup')}>
                      <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
                      Device setup
                    </Button>
                  </div>
                </div>
              )
            })}
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-line-strong bg-surface/70 px-4 py-3 text-xs text-ink-600">
            <span>Walk through the full end-to-end journey: Register → Configure → Install POS → Authorise → Initial Sync?</span>
            <Link href="/signup" onClick={() => resetOnboarding()}>
              <Button size="xs" variant="dark">
                Start online registration
              </Button>
            </Link>
          </div>
        </section>
      </div>
    </div>
  )
}
