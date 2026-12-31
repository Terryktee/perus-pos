'use client'

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { Suspense, useEffect, useState, type ReactNode } from 'react'
import {
  Activity, BarChart3, Bell, Boxes, Brain, Building2, ChefHat, ClipboardList, CreditCard, FileCheck2, Landmark, LayoutDashboard, LifeBuoy, LogOut, Menu, MessageSquare,
  Monitor, Package, Plug, Receipt, RefreshCw, ScrollText, Settings, ShieldCheck, Tag, Truck, UserCheck, Users, Wallet,
} from 'lucide-react'
import { api, changed, useData } from '@/lib/api'
import type { Paged, Row } from '@/lib/api'
import { signOut, switchBusiness, useSession } from '@/lib/session'
import { INDUSTRIES } from '@/lib/industry'
import { ROLE_LABELS } from '@/lib/roles'
import type { DatePreset, Permission } from '@/lib/types'
import { rangeFromPreset, relative } from '@/lib/format'
import { cn, initials } from '@/lib/utils'
import { useGate, Waiting } from '@/components/auth/frame'
import { PerusLogo } from '@/components/ui/brand'
import { Button } from '@/components/ui/button'
import { Drawer } from '@/components/ui/dialog'
import { AlertBanner, EmptyState } from '@/components/ui/feedback'

interface Item { href: string; label: string; icon: typeof Menu; needs?: Permission | Permission[]; count?: number; only?: 'restaurant' }

/** Pages whose figures follow the location, shop and period of the top bar */
const FILTERED = ['/cloud', '/cloud/sales', '/cloud/reports', '/cloud/expenses', '/cloud/cash']

export function CloudShell({ children }: { children: ReactNode }) {
  const gate = useGate('/cloud')
  const membership = useSession((s) => s.membership)
  if (!gate.ready || !membership) return <Waiting unreachable={gate.unreachable} />
  // Another business is another workspace: nothing of the last one may stay on the screen.
  return <Workspace key={membership.business_id}>{children}</Workspace>
}

function Workspace({ children }: { children: ReactNode }) {
  const pathname = usePathname()
  const { user, membership: m } = useSession()
  const ind = INDUSTRIES[m!.industry]
  const can = (p?: Permission | Permission[]) => !p || [p].flat().some((x) => m!.permissions.includes(x))
  const [menu, setMenu] = useState(false)
  const refused = useData<Paged>(can('cloud.manage_devices') ? 'sync-operations?status=rejected&page_size=1' : null)

  const groups: { label: string; items: Item[] }[] = [
    {
      label: 'Trade',
      items: [
        { href: '/cloud', label: 'Overview', icon: LayoutDashboard, needs: 'cloud.view_reports' },
        { href: '/cloud/sales', label: 'Sales', icon: Receipt, needs: ['cloud.view_reports', 'pos.sell'] },
        { href: '/cloud/reports', label: 'Reports', icon: BarChart3, needs: 'cloud.view_reports' },
        { href: '/cloud/cash', label: 'Cash-up', icon: Landmark, needs: 'cloud.view_reports' },
        { href: '/cloud/intelligence', label: 'Intelligence', icon: Brain, needs: ['cloud.view_reports', 'cloud.manage_intelligence'] },
      ],
    },
    {
      label: 'Stock',
      items: [
        { href: '/cloud/products', label: ind.terms.products, icon: Package, needs: ['cloud.manage_products', 'cloud.manage_inventory', 'pos.sell'] },
        { href: '/cloud/pricing', label: 'Prices & promotions', icon: Tag, needs: 'cloud.manage_products' },
        { href: '/cloud/inventory', label: 'Inventory', icon: Boxes, needs: ['cloud.manage_inventory', 'cloud.view_reports'] },
        { href: '/cloud/purchases', label: 'Purchases', icon: ClipboardList, needs: ['cloud.manage_purchasing', 'cloud.manage_inventory'] },
        { href: '/cloud/suppliers', label: 'Suppliers', icon: Truck, needs: ['cloud.manage_purchasing', 'cloud.manage_inventory'] },
      ],
    },
    {
      label: 'People & money',
      items: [
        { href: '/cloud/customers', label: `${ind.terms.customer}s`, icon: Users, needs: ['cloud.manage_customers', 'pos.sell'] },
        { href: '/cloud/messages', label: 'Messages', icon: MessageSquare, needs: 'cloud.manage_messaging' },
        { href: '/cloud/employees', label: 'Employees', icon: UserCheck, needs: 'cloud.manage_employees' },
        { href: '/cloud/expenses', label: 'Expenses', icon: Wallet, needs: ['cloud.view_reports', 'cloud.manage_purchasing'] },
        { href: '/cloud/payments', label: 'Payments', icon: CreditCard, needs: ['cloud.manage_payments', 'cloud.view_reports'] },
        { href: '/cloud/fiscal', label: 'Fiscalisation', icon: FileCheck2, needs: ['cloud.manage_fiscalisation', 'cloud.view_reports'] },
      ],
    },
    {
      label: 'Set-up',
      items: [
        { href: '/cloud/locations', label: 'Locations & shops', icon: Building2 },
        { href: '/cloud/floor', label: 'Tables', icon: ChefHat, only: 'restaurant' },
        { href: '/cloud/devices', label: 'Tills & devices', icon: Monitor, needs: 'cloud.manage_devices' },
        { href: '/cloud/sync', label: 'Synchronisation', icon: RefreshCw, needs: 'cloud.manage_devices', count: refused.data?.count },
        { href: '/cloud/integrations', label: 'Integrations', icon: Plug, needs: 'cloud.manage_integrations' },
        { href: '/cloud/audit', label: 'Audit trail', icon: ScrollText, needs: 'cloud.view_audit' },
        { href: '/cloud/subscription', label: 'Subscription', icon: ShieldCheck, needs: 'cloud.manage_subscription' },
        { href: '/cloud/settings', label: 'Settings', icon: Settings },
        { href: '/cloud/support', label: 'Help & support', icon: LifeBuoy },
      ],
    },
  ]
  const shown = groups.map((g) => ({ ...g, items: g.items.filter((i) => can(i.needs) && (!i.only || i.only === m!.industry)) })).filter((g) => g.items.length)
  const here = groups.flatMap((g) => g.items).filter((i) => pathname === i.href || pathname.startsWith(`${i.href}/`)).sort((a, b) => b.href.length - a.href.length)[0]
  const allowed = !here || can(here.needs)

  const sidebar = (
    <div className="flex h-full flex-col bg-ink-900 text-ink-200">
      <div className="flex h-14 shrink-0 items-center border-b border-ink-800 px-4">
        <Link href="/cloud" onClick={() => setMenu(false)}>
          <PerusLogo tone="dark" subtitle="Cloud" />
        </Link>
      </div>
      <div className="border-b border-ink-800 px-3 py-2.5">
        <select
          aria-label="Business"
          value={m!.business_id}
          onChange={(e) => (e.target.value === 'new' ? (window.location.href = '/onboarding') : switchBusiness(e.target.value))}
          className="h-9 w-full rounded-md border border-ink-700 bg-ink-800/80 px-2.5 text-xs font-semibold text-white focus:border-brand-500 focus:outline-none"
        >
          {user!.memberships.map((x) => (
            <option key={x.id} value={x.business_id}>
              {x.business_name}
            </option>
          ))}
          <option value="new">Add a business…</option>
        </select>
      </div>
      <nav aria-label="Perus Cloud" className="flex-1 space-y-4 overflow-y-auto px-3 py-3 scrollbar-thin">
        {shown.map((g) => (
          <div key={g.label}>
            <p className="mb-1 px-2.5 text-[11px] font-semibold text-ink-400">{g.label}</p>
            <ul>
              {g.items.map(({ href, label, icon: Icon, count }) => (
                <li key={href}>
                  <Link
                    href={href}
                    onClick={() => setMenu(false)}
                    aria-current={here?.href === href ? 'page' : undefined}
                    className={cn('flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13px] font-medium transition-colors', here?.href === href ? 'bg-brand-500/15 text-white' : 'text-ink-300 hover:bg-ink-800 hover:text-white')}
                  >
                    <Icon className={cn('h-4 w-4 shrink-0', here?.href === href ? 'text-brand-400' : 'text-ink-400')} aria-hidden="true" />
                    <span className="flex-1 truncate">{label}</span>
                    {!!count && <span className="rounded-full bg-warning-500 px-1.5 text-[10px] font-semibold text-ink-950 tabular">{count}</span>}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
        {user!.is_platform_staff && (
          <Link href="/platform" className="flex items-center gap-2.5 rounded-md border border-ink-700 px-2.5 py-1.5 text-[13px] font-medium text-ink-200 hover:bg-ink-800">
            <Activity className="h-4 w-4" aria-hidden="true" />
            Perus staff
          </Link>
        )}
      </nav>
      <div className="flex items-center justify-between gap-2 border-t border-ink-800 px-4 py-3 text-xs">
        <span className="min-w-0">
          <span className="block truncate font-medium text-white">{user!.name}</span>
          <span className="text-ink-400">{ROLE_LABELS[m!.role]}</span>
        </span>
        <button type="button" onClick={() => void signOut()} aria-label="Sign out" title="Sign out" className="rounded-md p-1.5 text-ink-300 hover:bg-ink-800 hover:text-white">
          <LogOut className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  )

  return (
    <div className="flex min-h-dvh bg-canvas">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-surface focus:px-3 focus:py-2">
        Skip to the page
      </a>
      <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 lg:block">{sidebar}</aside>
      <Drawer open={menu} onClose={() => setMenu(false)} title="Menu" side="left">
        <div className="-mx-5 -my-4 h-[calc(100dvh-4rem)]">{sidebar}</div>
      </Drawer>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex min-h-14 flex-wrap items-center gap-2 border-b border-line bg-surface px-4 py-2 lg:px-6">
          <button type="button" onClick={() => setMenu(true)} aria-label="Open the menu" className="rounded-md p-1.5 text-ink-600 hover:bg-ink-50 lg:hidden">
            <Menu className="h-5 w-5" aria-hidden="true" />
          </button>
          {FILTERED.includes(pathname) && (
            <div className="min-w-0 max-sm:order-last max-sm:w-full">
              <Filters dates />
            </div>
          )}
          <div className="ml-auto flex items-center gap-2">
            <Notifications />
            <Link href="/cloud/settings?tab=you" title={user!.name} aria-label="Your account" className="flex h-8 w-8 items-center justify-center rounded-full bg-ink-900 text-xs font-semibold text-white">
              {initials(user!.name)}
            </Link>
          </div>
        </header>
        <main id="main" className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-5 pb-16 lg:px-6">
          <Standing may={can('cloud.manage_subscription')} />
          {allowed ? <Suspense>{children}</Suspense> : <EmptyState title="You do not have access to this page" description="Ask an owner of the business to change your permissions." />}
        </main>
      </div>
    </div>
  )
}

/** Location, shop and period: `useScope` gives them to a request */
function Filters({ dates }: { dates?: boolean }) {
  const { location, shop, range } = useSession()
  const locations = useData<Paged>('locations?page_size=200')
  const shops = useData<Paged>('shops?page_size=200')
  const box = 'h-8 max-w-40 rounded-md border border-line-strong bg-surface px-2 text-xs font-medium text-ink-900 focus:border-brand-500 focus:outline-none'
  const presets: [Exclude<DatePreset, 'custom'>, string][] = [['today', 'Today'], ['yesterday', 'Yesterday'], ['7d', '7 days'], ['30d', '30 days']]
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
      {(locations.data?.count ?? 0) > 1 && (
        <select aria-label="Location" value={location} onChange={(e) => useSession.setState({ location: e.target.value, shop: '' })} className={box}>
          <option value="">All locations</option>
          {locations.data!.results.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
      )}
      {(shops.data?.count ?? 0) > 1 && (
        <select aria-label="Shop" value={shop} onChange={(e) => useSession.setState({ shop: e.target.value })} className={box}>
          <option value="">All shops</option>
          {shops.data!.results.filter((s) => !location || s.location === location).map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      )}
      {dates && (
        <>
          <div role="group" aria-label="Period" className="flex rounded-md border border-line bg-ink-50/70 p-0.5">
            {presets.map(([p, label]) => (
              <button key={p} type="button" aria-pressed={range.preset === p} onClick={() => useSession.setState({ range: rangeFromPreset(p) })} className={cn('rounded px-2 py-1 text-xs font-medium', range.preset === p ? 'bg-surface text-ink-900 shadow-xs' : 'text-ink-500 hover:text-ink-900')}>
                {label}
              </button>
            ))}
          </div>
          <input type="date" aria-label="From" value={range.from} max={range.to} onChange={(e) => e.target.value && useSession.setState({ range: { ...range, preset: 'custom', from: e.target.value } })} className={box} />
          <span className="text-xs text-ink-400">to</span>
          <input type="date" aria-label="To" value={range.to} min={range.from} onChange={(e) => e.target.value && useSession.setState({ range: { ...range, preset: 'custom', to: e.target.value } })} className={box} />
        </>
      )}
    </div>
  )
}

function Notifications() {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const unread = useData<Paged>('notifications?read_at__isnull=true&page_size=1')
  const list = useData<Paged>(open ? 'notifications?page_size=30' : null)
  const reload = unread.reload
  useEffect(() => {
    const t = setInterval(() => document.visibilityState === 'visible' && void reload(), 60_000)
    return () => clearInterval(t)
  }, [reload])
  const read = async (n: Row) => {
    if (!n.read_at) await api(`notifications/${n.id}/read`, { method: 'POST' }).catch(() => {})
    void changed('notifications')
    if (!n.link) return
    setOpen(false)
    if (n.link.startsWith('/')) router.push(n.link)
    else window.open(n.link, '_blank', 'noopener')
  }
  const count = unread.data?.count ?? 0
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-label={count ? `Notifications, ${count} unread` : 'Notifications'} className="relative rounded-md p-1.5 text-ink-600 hover:bg-ink-50">
        <Bell className="h-5 w-5" aria-hidden="true" />
        {count > 0 && <span className="absolute -right-0.5 -top-0.5 min-w-4 rounded-full bg-danger-600 px-1 text-center text-[10px] font-semibold leading-4 text-white">{count > 99 ? '99+' : count}</span>}
      </button>
      <Drawer
        open={open}
        onClose={() => setOpen(false)}
        title="Notifications"
        footer={count > 0 && <Button variant="outline" onClick={() => void api('notifications/read-all', { method: 'POST' }).then(() => changed('notifications'))}>Mark all as read</Button>}
      >
        <ul className="divide-y divide-line">
          {list.data?.results.map((n) => (
            <li key={n.id}>
              <button type="button" onClick={() => void read(n)} className="flex w-full gap-3 py-3 text-left hover:bg-ink-50/60">
                <span className={cn('mt-1.5 h-2 w-2 shrink-0 rounded-full', n.read_at ? 'bg-transparent' : 'bg-brand-500')} aria-hidden="true" />
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-ink-900">{n.title}</span>
                  {n.body && <span className="mt-0.5 block whitespace-pre-line text-xs text-ink-600">{n.body}</span>}
                  <span className="mt-1 block text-[11px] text-ink-500">{relative(n.created_at)}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
        {list.data && !list.data.count && <EmptyState title="Nothing yet" description="Low stock, rejected payments and announcements appear here." />}
      </Drawer>
    </>
  )
}

/** What everyone has to know: an incident at Perus, or a subscription that needs attention */
function Standing({ may }: { may: boolean }) {
  const status = useData('system-status')
  const plan = useData(may ? 'subscription' : null)
  const incident = status.data?.current?.[0]
  const state = plan.data?.subscription?.status
  return (
    <>
      {incident && <AlertBanner className="mb-4" tone={incident.impact === 'outage' ? 'danger' : 'warning'} title={incident.title} description={incident.body} />}
      {(state === 'grace' || state === 'expired') && (
        <AlertBanner
          className="mb-4"
          tone={state === 'grace' ? 'warning' : 'danger'}
          title={state === 'grace' ? 'Your subscription has run out' : 'Your subscription has expired'}
          description="Selling and your records are not affected. New locations, tills and extra features wait until it is renewed."
          action={
            <Link href="/cloud/subscription" className="text-xs font-semibold underline">
              Subscription
            </Link>
          }
        />
      )}
    </>
  )
}

/** The top bar's choices as request parameters */
export function useScope() {
  const { location, shop, range } = useSession()
  return { location, shop, start: range.from, end: range.to }
}
