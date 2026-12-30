'use client'

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useState, type ReactNode } from 'react'
import {
  BarChart3,
  Boxes,
  Building2,
  ChevronDown,
  ClipboardList,
  CreditCard,
  LayoutDashboard,
  Menu,
  Monitor,
  Package,
  Receipt,
  RefreshCw,
  Settings,
  ShoppingBag,
  SlidersHorizontal,
  Store,
  Truck,
  Users,
  UserCheck,
  UtensilsCrossed,
  Wallet,
} from 'lucide-react'
import { useApp, useBiz, useHydrated, useIndustry, usePendingCount, usePendingStockCount } from '@/lib/store'
import { shopsInLocation } from '@/lib/hierarchy'
import { INDUSTRIES } from '@/lib/industry'
import type { DatePreset, Industry } from '@/lib/types'
import { rangeFromPreset } from '@/lib/format'
import { cn, initials } from '@/lib/utils'
import { PerusLogo } from '@/components/ui/brand'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Drawer } from '@/components/ui/dialog'
import { ConnectivityPill, OfflineStatusBanner } from './connectivity'

export function CloudShell({ children }: { children: ReactNode }) {
  const pathname = usePathname()
  const router = useRouter()
  const hydrated = useHydrated()
  const biz = useBiz()
  const allData = useApp((s) => s.data)
  const ind = useIndustry()
  const industryKey = useApp((s) => s.industry)
  const setIndustry = useApp((s) => s.setIndustry)
  const locationId = useApp((s) => s.cloud.locationId)
  const setLocationId = useApp((s) => s.setCloudLocation)
  const shopId = useApp((s) => s.cloud.shopId)
  const setShopId = useApp((s) => s.setCloudShop)
  const range = useApp((s) => s.cloud.range)
  const setRange = useApp((s) => s.setCloudRange)
  const cloudUser = useApp((s) => s.cloudUser)
  const setDemoOpen = useApp((s) => s.setDemoPanelOpen)
  const pendingTx = usePendingCount()
  const pendingMv = usePendingStockCount()
  const pending = pendingTx + pendingMv

  const [mobileNav, setMobileNav] = useState(false)

  const filteredShops = locationId === 'all' ? biz.shops : shopsInLocation(biz, locationId)

  const navGroups: {
    label: string
    items: { href: string; label: string; icon: typeof LayoutDashboard; exact?: boolean; badge?: number }[]
  }[] = [
    {
      label: 'Operations',
      items: [
        { href: '/cloud', label: 'Overview', icon: LayoutDashboard, exact: true },
        { href: '/cloud/sales', label: 'Sales', icon: Receipt },
        {
          href: '/cloud/products',
          label: ind.terms.products,
          icon: industryKey === 'restaurant' ? UtensilsCrossed : industryKey === 'boutique' ? ShoppingBag : Package,
        },
        { href: '/cloud/inventory', label: 'Inventory', icon: Boxes },
        { href: '/cloud/purchases', label: 'Purchases', icon: ClipboardList },
        { href: '/cloud/suppliers', label: 'Suppliers', icon: Truck },
      ],
    },
    {
      label: 'People & Finance',
      items: [
        { href: '/cloud/customers', label: ind.terms.customer + 's', icon: Users },
        { href: '/cloud/expenses', label: 'Expenses', icon: Wallet },
        { href: '/cloud/employees', label: 'Employees', icon: UserCheck },
      ],
    },
    {
      label: 'Infrastructure',
      items: [
        { href: '/cloud/locations', label: 'Locations & Shops', icon: Building2 },
        { href: '/cloud/devices', label: 'POS Devices', icon: Monitor },
        { href: '/cloud/reports', label: 'Reports', icon: BarChart3 },
        { href: '/cloud/sync', label: 'Sync monitor', icon: RefreshCw, badge: pending > 0 ? pending : undefined },
        { href: '/cloud/settings', label: 'Settings', icon: Settings },
      ],
    },
  ]

  const isActive = (href: string, exact?: boolean) => (exact ? pathname === href : pathname === href || pathname.startsWith(href + '/'))

  const showAnalyticsBar = pathname === '/cloud' || pathname === '/cloud/sales' || pathname === '/cloud/reports'

  const sidebarContent = (
    <div className="flex h-full flex-col bg-ink-900 text-ink-200">
      <div className="flex h-14 items-center justify-between border-b border-ink-800 px-4">
        <Link href="/cloud" onClick={() => setMobileNav(false)}>
          <PerusLogo tone="dark" subtitle="Cloud" />
        </Link>
        <Badge tone="brand" className="border-brand-500/30 bg-brand-500/15 text-brand-300">
          {ind.shortLabel}
        </Badge>
      </div>

      {/* Business switcher */}
      <div className="border-b border-ink-800 px-3 py-2.5">
        <label htmlFor="cloud-biz-switch" className="sr-only">
          Switch demo business
        </label>
        <div className="relative">
          <Store className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-brand-400" aria-hidden="true" />
          <select
            id="cloud-biz-switch"
            value={industryKey}
            onChange={(e) => setIndustry(e.target.value as Industry)}
            className="h-9 w-full appearance-none rounded-md border border-ink-700 bg-ink-800/80 pl-8 pr-7 text-xs font-semibold text-white focus:border-brand-500 focus:outline-none"
          >
            <option value="retail">{allData.retail.business.name} · Retail</option>
            <option value="restaurant">{allData.restaurant.business.name} · Restaurant</option>
            <option value="boutique">{allData.boutique.business.name} · Boutique</option>
          </select>
          <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-400" aria-hidden="true" />
        </div>
      </div>

      <nav aria-label="Perus Cloud navigation" className="flex-1 space-y-5 overflow-y-auto px-3 py-3 scrollbar-thin">
        {navGroups.map((g) => (
          <div key={g.label}>
            <p className="mb-1.5 px-2.5 text-[10px] font-semibold uppercase tracking-wider text-ink-400">{g.label}</p>
            <ul className="space-y-0.5">
              {g.items.map((item) => {
                const active = isActive(item.href, item.exact)
                const Icon = item.icon
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      onClick={() => setMobileNav(false)}
                      aria-current={active ? 'page' : undefined}
                      className={cn(
                        'flex items-center justify-between gap-2 rounded-md px-2.5 py-2 text-[13px] font-medium transition-colors',
                        active
                          ? 'bg-brand-500/15 text-white'
                          : 'text-ink-300 hover:bg-ink-800 hover:text-white',
                      )}
                    >
                      <span className="flex items-center gap-2.5 truncate">
                        <Icon className={cn('h-4 w-4 shrink-0', active ? 'text-brand-400' : 'text-ink-400')} aria-hidden="true" />
                        <span className="truncate">{item.label}</span>
                      </span>
                      {item.badge !== undefined && (
                        <span className="rounded-full bg-warning-500 px-1.5 py-0.5 text-[10px] font-semibold text-ink-950 tabular">
                          {item.badge}
                        </span>
                      )}
                    </Link>
                  </li>
                )
              })}
            </ul>
          </div>
        ))}
      </nav>

      {/* Launch Desktop POS */}
      <div className="border-t border-ink-800 p-3 space-y-2">
        <Button
          variant="primary"
          size="sm"
          className="w-full"
          onClick={() => {
            setMobileNav(false)
            router.push(INDUSTRIES[industryKey].posHome)
          }}
        >
          <CreditCard className="h-3.5 w-3.5" aria-hidden="true" />
          Open Desktop POS
        </Button>
        <div className="flex items-center justify-between px-1 text-[11px] text-ink-400">
          <span className="truncate">{cloudUser?.name ?? biz.employees[0]?.name}</span>
          <Link href="/" className="hover:text-white">
            Sign out
          </Link>
        </div>
      </div>
    </div>
  )

  return (
    <div className="flex min-h-dvh bg-canvas">
      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 lg:block">{sidebarContent}</aside>

      {/* Mobile navigation drawer */}
      <Drawer open={mobileNav} onClose={() => setMobileNav(false)} title="Navigation" side="left">
        <div className="-mx-5 -my-4 h-[calc(100dvh-4rem)]">{sidebarContent}</div>
      </Drawer>

      {/* Main area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex min-h-14 flex-wrap items-center justify-between gap-2 border-b border-line bg-surface/95 px-4 py-2 backdrop-blur-xs sm:h-14 sm:flex-nowrap sm:py-0 lg:px-6">
          <div className="flex w-full min-w-0 items-center gap-2 sm:w-auto">
            <button
              type="button"
              onClick={() => setMobileNav(true)}
              aria-label="Open navigation menu"
              className="rounded-md p-1.5 text-ink-600 hover:bg-ink-50 lg:hidden"
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>

            {/* Location & Shop cascading hierarchy filter */}
            <div className="flex min-w-0 items-center gap-1.5 overflow-x-auto no-scrollbar">
              <label htmlFor="cloud-location-filter" className="sr-only">
                Filter by location
              </label>
              <select
                id="cloud-location-filter"
                value={locationId}
                onChange={(e) => setLocationId(e.target.value)}
                className="h-8 max-w-[130px] shrink-0 rounded-md border border-line-strong bg-surface px-2 text-xs font-medium text-ink-900 focus:border-brand-500 focus:outline-none sm:max-w-[165px]"
              >
                <option value="all">All locations ({biz.locations.length})</option>
                {biz.locations.map((loc) => (
                  <option key={loc.id} value={loc.id}>
                    {loc.name}
                  </option>
                ))}
              </select>

              <label htmlFor="cloud-shop-filter" className="sr-only">
                Filter by shop
              </label>
              <select
                id="cloud-shop-filter"
                value={shopId}
                onChange={(e) => setShopId(e.target.value)}
                className="h-8 max-w-[145px] shrink-0 rounded-md border border-line-strong bg-surface px-2 text-xs font-medium text-ink-900 focus:border-brand-500 focus:outline-none sm:max-w-[185px]"
              >
                <option value="all">
                  {locationId === 'all' ? `All shops (${biz.shops.length})` : `All shops here (${filteredShops.length})`}
                </option>
                {filteredShops.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>

            {/* Date range presets on analytics pages */}
            {showAnalyticsBar && (
              <div className="hidden items-center gap-1 rounded-md border border-line bg-ink-50/70 p-0.5 md:flex">
                {(
                  [
                    ['today', 'Today'],
                    ['yesterday', 'Yesterday'],
                    ['7d', '7d'],
                    ['30d', '30d'],
                  ] as [Exclude<DatePreset, 'custom'>, string][]
                ).map(([p, label]) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setRange(rangeFromPreset(p))}
                    className={cn(
                      'rounded px-2 py-1 text-xs font-medium transition-colors',
                      range.preset === p ? 'bg-surface text-ink-900 shadow-xs' : 'text-ink-500 hover:text-ink-900',
                    )}
                  >
                    {label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setRange({ preset: 'custom', from: range.from, to: range.to })}
                  className={cn(
                    'rounded px-2 py-1 text-xs font-medium transition-colors',
                    range.preset === 'custom' ? 'bg-surface text-ink-900 shadow-xs' : 'text-ink-500 hover:text-ink-900',
                  )}
                >
                  Custom
                </button>
              </div>
            )}
          </div>

          <div className="flex w-full items-center justify-end gap-2 sm:w-auto">
            <Badge tone="neutral" className="hidden xl:inline-flex">
              Demo data
            </Badge>
            {hydrated && <ConnectivityPill href="/cloud/sync" />}
            <button
              type="button"
              onClick={() => setDemoOpen(true)}
              aria-label="Open simulation controls"
              className="hidden h-8 items-center gap-1.5 rounded-md border border-line bg-surface px-2.5 text-xs font-medium text-ink-700 hover:bg-ink-50 sm:inline-flex"
            >
              <SlidersHorizontal className="h-3.5 w-3.5 text-ink-400" aria-hidden="true" />
              Simulate
            </button>
            <div
              title={cloudUser?.name ?? biz.employees[0]?.name}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-ink-900 text-xs font-semibold text-white"
            >
              {initials(cloudUser?.name ?? biz.employees[0]?.name ?? 'PO')}
            </div>
          </div>
        </header>

        {/* Custom date inputs row when active */}
        {showAnalyticsBar && range.preset === 'custom' && (
          <div className="flex flex-wrap items-center gap-2 border-b border-line bg-surface px-4 py-2 text-xs lg:px-6">
            <span className="font-medium text-ink-600">Custom range:</span>
            <input
              type="date"
              aria-label="From date"
              value={range.from}
              max={range.to}
              onChange={(e) => setRange({ preset: 'custom', from: e.target.value, to: range.to })}
              className="h-7 rounded border border-line-strong px-2 text-xs text-ink-900"
            />
            <span className="text-ink-400">to</span>
            <input
              type="date"
              aria-label="To date"
              value={range.to}
              min={range.from}
              onChange={(e) => setRange({ preset: 'custom', from: range.from, to: e.target.value })}
              className="h-7 rounded border border-line-strong px-2 text-xs text-ink-900"
            />
          </div>
        )}

        <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-5 pb-16 lg:px-6">
          {!hydrated ? (
            <div className="space-y-4">
              <div className="h-7 w-48 animate-pulse rounded bg-ink-100" />
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {[1, 2, 3, 4].map((i) => (
                  <div key={i} className="h-24 animate-pulse rounded-lg bg-ink-100" />
                ))}
              </div>
            </div>
          ) : (
            <>
              <OfflineStatusBanner context="cloud" />
              {children}
            </>
          )}
        </main>
      </div>
    </div>
  )
}
