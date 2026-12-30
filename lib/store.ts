'use client'

import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { immer } from 'zustand/middleware/immer'
import { useEffect, useState } from 'react'
import type {
  AccessScope,
  BusinessState,
  CartLine,
  CashMovement,
  Connectivity,
  DateRange,
  Device,
  DeviceKind,
  Discount,
  Employee,
  HeldSale,
  Industry,
  KitchenStatus,
  OrderItem,
  OrderType,
  Payment,
  PaymentMethod,
  PosSession,
  RestaurantOrder,
  Role,
  StockMovement,
  SyncState,
  TableStatus,
  TillSession,
  Transaction,
  TransactionKind,
} from './types'
import { seedRetail, RETAIL_POS_SHOP, RETAIL_POS_DEVICE } from './mock/retail'
import { seedRestaurant, RESTAURANT_POS_SHOP, RESTAURANT_POS_DEVICE } from './mock/restaurant'
import { seedBoutique, BOUTIQUE_POS_SHOP, BOUTIQUE_POS_DEVICE } from './mock/boutique'
import { ROLE_PERMISSIONS, gateway } from './mock/common'
import { getShopLocation } from './hierarchy'
import { cartTotals, changeDue, isCash } from './pos'
import { rangeFromPreset } from './format'
import { INDUSTRIES } from './industry'
import { round2, uid } from './utils'

/* ------------------------------------------------------------------ */
/* Types                                                                */
/* ------------------------------------------------------------------ */

export interface OnboardingDraft {
  step: number
  account?: { name: string; email: string; phone: string }
  verified: boolean
  business?: {
    name: string
    legalName: string
    phone: string
    email: string
    country: string
    city: string
    address: string
    timezone: string
    vatNumber: string
    tin: string
  }
  industry?: Industry
  details?: Record<string, string | boolean | string[]>
  location?: {
    name: string
    code: string
    city: string
    address: string
    phone: string
    enableGateway: boolean
  }
  shops?: { name: string; kind: string; code: string; openingHours: string }[]
  /** Back-compat single shop alias */
  shop?: { name: string; city: string; address: string; phone: string; openingHours: string }
  currency?: { zigEnabled: boolean; zigRate: number; taxRate: number; pricesIncludeTax: boolean; payments: PaymentMethod[] }
  products?: { name: string; price: number; category: string; sku?: string; barcode?: string; sizes?: string; colors?: string; stock?: number }[]
  invites?: { name: string; email: string; role: Role; scope: AccessScope; active: boolean }[]
  device?: { name: string; pairingCode: string }
  completed: boolean
}

export interface DeviceSetupInput {
  industry: Industry
  locationId: string
  shopId: string
  deviceName: string
  kind: DeviceKind
  platform: Device['platform']
  existingPendingDeviceId?: string
}

export interface SaleInput {
  lines: CartLine[]
  cartDiscount?: Discount
  payments: Payment[]
  customerId?: string
  kind?: TransactionKind
  refOf?: string
  reason?: string
  orderType?: OrderType
  tableId?: string
  orderId?: string
}

export interface RefundInput {
  originalId: string
  /** lines with qty to refund (positive numbers) */
  lines: CartLine[]
  reason: string
  method: PaymentMethod
}

export interface NewOrderInput {
  type: OrderType
  tableId?: string
  guests?: number
  customerName?: string
  customerPhone?: string
  customerId?: string
  deliveryAddress?: string
  note?: string
}

interface AppState {
  industry: Industry
  data: Record<Industry, BusinessState>
  pos: Record<Industry, PosSession>
  connectivity: Connectivity
  cloud: { range: DateRange; locationId: string | 'all'; shopId: string | 'all' }
  onboarding: OnboardingDraft
  /** Signed-in Cloud user (demo) */
  cloudUser?: { name: string; email: string }
  seededAt: string
  demoPanelOpen: boolean
}

interface AppActions {
  setIndustry: (i: Industry) => void
  /** Generic mutation on the current business (immer draft) */
  mutate: (fn: (draft: BusinessState) => void) => void
  setCloudRange: (r: DateRange) => void
  setCloudLocation: (id: string | 'all') => void
  setCloudShop: (id: string | 'all') => void
  signInCloud: (u: { name: string; email: string }) => void
  signOutCloud: () => void
  resetDemo: () => void
  setDemoPanelOpen: (v: boolean) => void

  // onboarding
  updateOnboarding: (patch: Partial<OnboardingDraft>) => void
  completeOnboarding: (requireDeviceSetup?: boolean) => void
  resetOnboarding: () => void

  // POS session & first-launch device setup
  startDeviceSetup: (targetIndustry?: Industry) => void
  completeDeviceSetup: (input: DeviceSetupInput) => Device
  posLogin: (employeeId: string) => void
  posLogout: () => void
  openTill: (openingFloat: number, tillName: string) => string
  addCashMovement: (type: CashMovement['type'], amount: number, reason: string) => void
  closeTill: (counted: number, denominations: Record<string, number>, note?: string) => void

  // sales
  recordSale: (input: SaleInput) => Transaction
  recordRefund: (input: RefundInput) => Transaction
  holdSale: (sale: Omit<HeldSale, 'id' | 'createdAt' | 'cashierId'>) => void
  removeHeld: (id: string) => void

  // restaurant
  createOrder: (input: NewOrderInput) => string
  addOrderItems: (orderId: string, items: CartLine[]) => void
  updateOrderItem: (orderId: string, itemId: string, patch: Partial<OrderItem>) => void
  removeOrderItem: (orderId: string, itemId: string) => void
  updateOrder: (orderId: string, patch: Partial<RestaurantOrder>) => void
  sendToKitchen: (orderId: string) => number
  setTicketStatus: (orderId: string, ticketId: string, status: KitchenStatus) => void
  setTableStatus: (tableId: string, status: TableStatus) => void
  moveOrderToTable: (orderId: string, tableId: string) => void
  payOrder: (orderId: string, payments: Payment[], cartDiscount?: Discount) => Transaction
  cancelOrder: (orderId: string, reason: string) => void

  // devices
  createPendingDevice: (name: string, shopId: string, kind?: DeviceKind) => Device
  approveDevice: (deviceId: string) => void
  revokeDevice: (deviceId: string) => void
  renameDevice: (deviceId: string, name: string, shopId: string) => void
  /** Desktop POS: enter pairing code issued in Cloud */
  authoriseThisDevice: (code: string) => boolean

  // connectivity & local location network simulation
  setOnline: (v: boolean) => void
  setLanAvailable: (v: boolean) => void
  setForceSyncFailure: (v: boolean) => void
  setDeviceAuthorised: (v: boolean) => void
  setSessionExpired: (v: boolean) => void
  syncNow: () => void
}

export type AppStore = AppState & AppActions

/* ------------------------------------------------------------------ */
/* Seed                                                                 */
/* ------------------------------------------------------------------ */

function seedData(): Record<Industry, BusinessState> {
  return { retail: seedRetail(), restaurant: seedRestaurant(), boutique: seedBoutique() }
}

function seedPos(data: Record<Industry, BusinessState>): Record<Industry, PosSession> {
  const syncOf = (ind: Industry, devId: string) =>
    data[ind].devices.find((d) => d.id === devId)?.lastSyncAt ?? new Date(Date.now() - 3 * 60000).toISOString()
  return {
    retail: { setupComplete: true, deviceId: RETAIL_POS_DEVICE, shopId: RETAIL_POS_SHOP, configSyncedAt: syncOf('retail', RETAIL_POS_DEVICE) },
    restaurant: { setupComplete: true, deviceId: RESTAURANT_POS_DEVICE, shopId: RESTAURANT_POS_SHOP, configSyncedAt: syncOf('restaurant', RESTAURANT_POS_DEVICE) },
    boutique: { setupComplete: true, deviceId: BOUTIQUE_POS_DEVICE, shopId: BOUTIQUE_POS_SHOP, configSyncedAt: syncOf('boutique', BOUTIQUE_POS_DEVICE) },
  }
}

function seedConnectivity(): Connectivity {
  const threeMinsAgo = new Date(Date.now() - 3 * 60000).toISOString()
  return {
    online: true,
    lanAvailable: true,
    syncStatus: 'completed',
    lastSyncAt: threeMinsAgo,
    forceSyncFailure: false,
    deviceAuthorised: true,
    sessionExpired: false,
    log: [
      { id: uid('log'), at: threeMinsAgo, status: 'success', message: 'Shop configuration, catalogue & employee credentials synchronised', count: 0 },
      { id: uid('log'), at: new Date(Date.now() - 12 * 60000).toISOString(), status: 'info', message: 'Connected to local branch gateway over LAN', count: 0 },
    ],
  }
}

const emptyOnboarding: OnboardingDraft = { step: 0, verified: false, completed: false }

function initialState(): AppState {
  const data = seedData()
  return {
    industry: 'retail',
    data,
    pos: seedPos(data),
    connectivity: seedConnectivity(),
    cloud: { range: rangeFromPreset('today'), locationId: 'all', shopId: 'all' },
    onboarding: emptyOnboarding,
    seededAt: new Date().toISOString(),
    demoPanelOpen: false,
  }
}

/* ------------------------------------------------------------------ */
/* Internal helpers (operate on immer drafts)                           */
/* ------------------------------------------------------------------ */

function adjustStock(
  biz: BusinessState,
  shopId: string,
  line: { productId: string; variantId?: string; qty: number },
  type: StockMovement['type'],
  userId: string,
  reference?: string,
  reason?: string,
  deviceId?: string,
  sync: SyncState = 'synced',
) {
  const p = biz.products.find((x) => x.id === line.productId)
  if (!p) return
  // Restaurant menu items deplete their ingredients
  if (!p.trackStock && p.ingredients?.length) {
    for (const ing of p.ingredients) {
      adjustStock(biz, shopId, { productId: ing.productId, qty: ing.qty * line.qty }, type, userId, reference, reason, deviceId, sync)
    }
    return
  }
  if (!p.trackStock) return
  const delta = type === 'sale' || type === 'transfer_out' || type === 'wastage' ? -line.qty : line.qty
  let balance = 0
  if (line.variantId && p.variants) {
    const v = p.variants.find((x) => x.id === line.variantId)
    if (!v) return
    v.stock[shopId] = round2((v.stock[shopId] ?? 0) + delta)
    balance = v.stock[shopId]!
  } else {
    p.stock[shopId] = round2((p.stock[shopId] ?? 0) + delta)
    balance = p.stock[shopId]!
  }
  biz.stockMovements.unshift({
    id: uid('mv'),
    productId: p.id,
    variantId: line.variantId,
    shopId,
    deviceId,
    type,
    qty: round2(delta),
    balanceAfter: balance,
    reference,
    reason,
    userId,
    createdAt: new Date().toISOString(),
    sync,
  })
  if (biz.stockMovements.length > 500) biz.stockMovements.length = 500
}

function nextReceipt(biz: BusinessState, shopId: string) {
  biz.counters.receipt += 1
  const code = biz.shops.find((b) => b.id === shopId)?.code ?? 'XXX'
  return `${biz.business.code}-${code}-${String(biz.counters.receipt).padStart(6, '0')}`
}

function syncDeviceRecord(s: AppState, industry: Industry) {
  const biz = s.data[industry]
  const ses = s.pos[industry]
  const dev = biz.devices.find((d) => d.id === ses.deviceId)
  if (!dev) return
  dev.pendingTransactions = biz.transactions.filter((t) => t.deviceId === dev.id && t.sync !== 'synced').length
  dev.pendingStockMovements = biz.stockMovements.filter((m) => m.deviceId === dev.id && m.sync && m.sync !== 'synced').length
  dev.online = s.connectivity.online
  const loc = getShopLocation(biz, dev.shopId)
  dev.lan = !loc?.gateway
    ? 'not_configured'
    : loc.gateway.status === 'online' && s.connectivity.lanAvailable
      ? 'connected'
      : 'unavailable'
  dev.lastSeenAt = new Date().toISOString()
  if (ses.configSyncedAt) dev.lastSyncAt = ses.configSyncedAt
}

let syncTimer: ReturnType<typeof setTimeout> | undefined

/* ------------------------------------------------------------------ */
/* Store                                                                */
/* ------------------------------------------------------------------ */

export const useApp = create<AppStore>()(
  persist(
    immer((set, get) => {
      const biz = (s: AppState) => s.data[s.industry]
      const session = (s: AppState) => s.pos[s.industry]
      const scheduleSync = () => {
        if (get().connectivity.online) setTimeout(() => get().syncNow(), 1200)
      }

      const recordSaleDraft = (s: AppState, input: SaleInput): Transaction => {
        const b = biz(s)
        const ses = session(s)
        const totals = cartTotals(input.lines, input.cartDiscount, b.business.taxRate, b.business.pricesIncludeTax)
        const change = changeDue(Math.max(0, totals.total), input.payments)
        const now = new Date().toISOString()
        const loc = getShopLocation(b, ses.shopId)
        const lanRelayed = !!(loc?.gateway && loc.gateway.status === 'online' && s.connectivity.lanAvailable)
        const tx: Transaction = {
          id: uid('tx'),
          number: nextReceipt(b, ses.shopId),
          kind: input.kind ?? 'sale',
          shopId: ses.shopId,
          deviceId: ses.deviceId,
          cashierId: ses.cashierId ?? 'unknown',
          tillSessionId: ses.tillSessionId,
          createdAt: now,
          lines: input.lines,
          cartDiscount: input.cartDiscount,
          subtotal: totals.subtotal,
          discountTotal: totals.discountTotal,
          tax: totals.tax,
          total: totals.total,
          payments: input.payments,
          change,
          customerId: input.customerId,
          status: 'completed',
          refOf: input.refOf,
          reason: input.reason,
          orderType: input.orderType,
          tableId: input.tableId,
          orderId: input.orderId,
          sync: 'pending',
          relayedAt: lanRelayed ? now : undefined,
        }
        b.transactions.unshift(tx)
        for (const l of input.lines) {
          if (l.qty >= 0) {
            adjustStock(b, ses.shopId, l, 'sale', tx.cashierId, tx.number, undefined, ses.deviceId, 'pending')
          } else {
            adjustStock(b, ses.shopId, { ...l, qty: -l.qty }, 'refund', tx.cashierId, tx.number, input.reason ?? 'Exchange return', ses.deviceId, 'pending')
          }
        }
        // Cash drawer movement (net cash retained)
        const till = b.tillSessions.find((t) => t.id === ses.tillSessionId && t.status === 'open')
        if (till) {
          const cash = input.payments.filter((p) => isCash(p.method)).reduce((a, p) => a + p.amount, 0)
          if (cash > 0) till.movements.push({ id: uid('cm'), type: 'cash_sale', amount: round2(cash - change), reason: `Sale ${tx.number}`, createdAt: tx.createdAt, userId: tx.cashierId, transactionId: tx.id })
          if (totals.total < 0) {
            const refundCash = input.payments.filter((p) => isCash(p.method)).length ? Math.abs(totals.total) : 0
            if (refundCash) till.movements.push({ id: uid('cm'), type: 'cash_refund', amount: refundCash, reason: `Exchange ${tx.number}`, createdAt: tx.createdAt, userId: tx.cashierId, transactionId: tx.id })
          }
        }
        if (input.customerId) {
          const c = b.customers.find((x) => x.id === input.customerId)
          if (c) {
            c.visits += 1
            c.totalSpent = round2(c.totalSpent + Math.max(0, totals.total))
            c.loyaltyPoints += Math.floor(Math.max(0, totals.total))
            c.lastVisit = tx.createdAt
          }
        }
        syncDeviceRecord(s, s.industry)
        return tx
      }

      return {
        ...initialState(),

        setIndustry: (i) =>
          set((s) => {
            s.industry = i
            s.cloud.locationId = 'all'
            s.cloud.shopId = 'all'
          }),
        mutate: (fn) => set((s) => fn(biz(s))),
        setCloudRange: (r) => set((s) => void (s.cloud.range = r)),
        setCloudLocation: (id) =>
          set((s) => {
            s.cloud.locationId = id
            if (id !== 'all' && s.cloud.shopId !== 'all') {
              const sh = biz(s).shops.find((x) => x.id === s.cloud.shopId)
              if (!sh || sh.locationId !== id) s.cloud.shopId = 'all'
            }
          }),
        setCloudShop: (id) =>
          set((s) => {
            s.cloud.shopId = id
            if (id !== 'all') {
              const sh = biz(s).shops.find((x) => x.id === id)
              if (sh) s.cloud.locationId = sh.locationId
            }
          }),
        signInCloud: (u) => set((s) => void (s.cloudUser = u)),
        signOutCloud: () => set((s) => void (s.cloudUser = undefined)),
        setDemoPanelOpen: (v) => set((s) => void (s.demoPanelOpen = v)),
        resetDemo: () => {
          const keepIndustry = get().industry
          set(() => ({ ...initialState(), industry: keepIndustry }))
        },

        updateOnboarding: (patch) => set((s) => void Object.assign(s.onboarding, patch)),
        resetOnboarding: () => set((s) => void (s.onboarding = { ...emptyOnboarding })),
        completeOnboarding: (requireDeviceSetup = false) =>
          set((s) => {
            const o = s.onboarding
            o.completed = true
            if (!o.industry) return
            s.industry = o.industry
            s.cloud.locationId = 'all'
            s.cloud.shopId = 'all'
            const b = s.data[o.industry]
            const now = new Date().toISOString()

            if (o.business?.name) {
              b.business.name = o.business.name
              b.business.legalName = o.business.legalName || o.business.name
              b.business.email = o.business.email || b.business.email
              b.business.phone = o.business.phone || b.business.phone
              b.business.city = o.business.city || b.business.city
              b.business.country = o.business.country || b.business.country
              b.business.address = o.business.address || b.business.address
              b.business.timezone = o.business.timezone || b.business.timezone
              b.business.vatNumber = o.business.vatNumber || b.business.vatNumber
              b.business.tin = o.business.tin || b.business.tin
            }

            // Update primary location from wizard
            let primaryLocId = b.locations[0]?.id ?? 'loc_primary'
            if (o.location?.name && b.locations[0]) {
              primaryLocId = b.locations[0].id
              b.locations[0].name = o.location.name
              b.locations[0].code = o.location.code || b.locations[0].code
              b.locations[0].city = o.location.city || b.locations[0].city
              b.locations[0].address = o.location.address || b.locations[0].address
              b.locations[0].phone = o.location.phone || b.locations[0].phone
              b.locations[0].gateway = o.location.enableGateway
                ? b.locations[0].gateway ?? gateway(uid('gw'), `${o.location.name} Branch Server`, '192.168.10.2', 'online')
                : undefined
            }

            // Apply configured shops (update first shop, append additional shops configured in wizard)
            if (o.shops?.length) {
              o.shops.forEach((sh, idx) => {
                if (idx === 0 && b.shops[0]) {
                  b.shops[0].name = sh.name
                  b.shops[0].kind = sh.kind || b.shops[0].kind
                  b.shops[0].code = sh.code || b.shops[0].code
                  b.shops[0].openingHours = sh.openingHours || b.shops[0].openingHours
                  b.shops[0].locationId = primaryLocId
                } else if (!b.shops.some((existing) => existing.name.toLowerCase() === sh.name.toLowerCase())) {
                  const newShopId = uid('sh')
                  b.shops.push({
                    id: newShopId,
                    locationId: primaryLocId,
                    name: sh.name,
                    kind: sh.kind || 'Outlet',
                    code: sh.code || sh.name.slice(0, 4).toUpperCase(),
                    city: o.location?.city || b.business.city,
                    address: o.location?.address || b.business.address,
                    phone: o.location?.phone || b.business.phone,
                    isMain: false,
                    openingHours: sh.openingHours || 'Mon–Sat 08:00–18:00',
                    status: 'active',
                  })
                  for (const p of b.products) {
                    if (p.variants?.length) {
                      for (const v of p.variants) v.stock[newShopId] = v.stock[b.shops[0]!.id] ?? 3
                    } else if (p.trackStock) {
                      p.stock[newShopId] = p.stock[b.shops[0]!.id] ?? 15
                    }
                  }
                }
              })
            } else if (o.shop?.name && b.shops[0]) {
              Object.assign(b.shops[0], { name: o.shop.name, city: o.shop.city, address: o.shop.address, phone: o.shop.phone || b.shops[0].phone, openingHours: o.shop.openingHours || b.shops[0].openingHours })
            }

            // Persist custom products entered in onboarding if not already in catalogue
            if (o.products?.length) {
              const firstShopId = b.shops[0]?.id ?? ''
              const defaultCatId = b.categories[0]?.id ?? 'cat_general'
              for (const item of o.products) {
                if (b.products.some((p) => p.name.toLowerCase() === item.name.toLowerCase())) continue
                const pid = uid('p_ob')
                const stockMap: Record<string, number> = {}
                for (const sh of b.shops) stockMap[sh.id] = item.stock ?? 20
                if (o.industry === 'boutique') {
                  const sizes = (item.sizes || 'S, M, L').split(',').map((x) => x.trim()).filter(Boolean)
                  const colors = (item.colors || 'Black, Navy').split(',').map((x) => x.trim()).filter(Boolean)
                  const variants = colors.flatMap((color) =>
                    sizes.map((size) => {
                      const vStock: Record<string, number> = {}
                      for (const sh of b.shops) vStock[sh.id] = 4
                      return {
                        id: uid('v'),
                        size,
                        color,
                        sku: `${b.business.code}-${item.name.slice(0, 3).toUpperCase()}-${color.slice(0, 2).toUpperCase()}-${size}`,
                        barcode: `6009${String(Math.floor(100000000 + Math.random() * 899999999))}`,
                        stock: vStock,
                      }
                    }),
                  )
                  b.products.unshift({
                    id: pid,
                    name: item.name,
                    categoryId: defaultCatId,
                    sku: `${b.business.code}-${String(b.products.length + 101)}`,
                    price: item.price,
                    cost: round2(item.price * 0.55),
                    unit: 'each',
                    stock: {},
                    reorderLevel: 2,
                    reorderQty: 6,
                    trackStock: true,
                    active: true,
                    variants,
                    sizes,
                    colors,
                  })
                } else {
                  b.products.unshift({
                    id: pid,
                    name: item.name,
                    categoryId: defaultCatId,
                    sku: item.sku || `${b.business.code}-${String(b.products.length + 101)}`,
                    barcode: item.barcode,
                    price: item.price,
                    cost: round2(item.price * 0.65),
                    unit: 'each',
                    stock: o.industry === 'restaurant' ? {} : stockMap,
                    reorderLevel: 10,
                    reorderQty: 30,
                    trackStock: o.industry !== 'restaurant',
                    active: true,
                    prepStation: o.industry === 'restaurant' ? 'kitchen' : undefined,
                  })
                  void firstShopId
                }
              }
            }

            // Persist invited employees from onboarding
            if (o.invites?.length) {
              const firstShopId = b.shops[0]?.id
              for (const inv of o.invites) {
                if (b.employees.some((e) => e.email.toLowerCase() === inv.email.toLowerCase())) continue
                const role = inv.role || 'cashier'
                const scope = inv.scope || 'shop'
                const shopIdsForEmp =
                  scope === 'business'
                    ? b.shops.map((x) => x.id)
                    : scope === 'location'
                      ? b.shops.filter((x) => x.locationId === primaryLocId).map((x) => x.id)
                      : firstShopId
                        ? [firstShopId]
                        : []
                b.employees.push({
                  id: uid('emp_ob'),
                  name: inv.name,
                  email: inv.email,
                  phone: '+263 77 000 0000',
                  role,
                  scope,
                  locationIds: scope === 'location' || scope === 'business' ? [primaryLocId] : [],
                  shopIds: shopIdsForEmp,
                  deviceIds: [],
                  pin: String(Math.floor(1000 + Math.random() * 9000)),
                  status: inv.active ? 'active' : 'invited',
                  permissions: [...ROLE_PERMISSIONS[role]],
                  hiredAt: now,
                  credentialsUpdatedAt: now,
                })
              }
            }

            if (o.currency) {
              b.business.zigRate = o.currency.zigRate
              b.business.taxRate = o.currency.taxRate
              b.business.pricesIncludeTax = o.currency.pricesIncludeTax
              b.business.enabledPayments = o.currency.payments
            }
            if (o.account) s.cloudUser = { name: o.account.name, email: o.account.email }
            if (requireDeviceSetup) {
              s.pos[o.industry].setupComplete = false
              s.pos[o.industry].cashierId = undefined
              s.pos[o.industry].tillSessionId = undefined
            }
          }),

        startDeviceSetup: (targetIndustry) =>
          set((s) => {
            const ind = targetIndustry ?? s.industry
            s.industry = ind
            s.pos[ind].setupComplete = false
            s.pos[ind].cashierId = undefined
            s.pos[ind].tillSessionId = undefined
          }),

        completeDeviceSetup: (input) => {
          let result!: Device
          set((s) => {
            s.industry = input.industry
            const b = s.data[input.industry]
            const now = new Date().toISOString()
            const loc = b.locations.find((l) => l.id === input.locationId)
            const lan: Device['lan'] = !loc?.gateway
              ? 'not_configured'
              : loc.gateway.status === 'online' && s.connectivity.lanAvailable
                ? 'connected'
                : 'unavailable'

            const existing = input.existingPendingDeviceId
              ? b.devices.find((d) => d.id === input.existingPendingDeviceId)
              : undefined

            if (existing) {
              existing.name = input.deviceName.trim()
              existing.shopId = input.shopId
              existing.kind = input.kind
              existing.platform = input.platform
              existing.status = 'active'
              existing.pairingCode = undefined
              existing.online = s.connectivity.online
              existing.lan = lan
              existing.lastSeenAt = now
              existing.lastSyncAt = now
              existing.syncHistory.unshift({
                id: uid('sh'),
                at: now,
                status: 'success',
                message: 'Initial shop synchronisation completed during device setup',
                count: 0,
              })
              result = existing
            } else {
              const newDev: Device = {
                id: uid('dev'),
                name: input.deviceName.trim(),
                kind: input.kind,
                hardwareId: `PRS-${Math.random().toString(16).slice(2, 6).toUpperCase()}-${Math.random().toString(16).slice(2, 6).toUpperCase()}`,
                shopId: input.shopId,
                status: 'active',
                platform: input.platform,
                appVersion: '2.1.0',
                registeredAt: now,
                lastSeenAt: now,
                lastSyncAt: now,
                pendingTransactions: 0,
                pendingStockMovements: 0,
                online: s.connectivity.online,
                lan,
                localDb: { status: 'healthy', sizeMb: 24, schema: 'v14' },
                syncHistory: [
                  {
                    id: uid('sh'),
                    at: now,
                    status: 'success',
                    message: 'Initial shop synchronisation completed during device setup',
                    count: 0,
                  },
                ],
              }
              b.devices.unshift(newDev)
              result = newDev
            }

            s.pos[input.industry] = {
              setupComplete: true,
              deviceId: result.id,
              shopId: result.shopId,
              configSyncedAt: now,
              cashierId: undefined,
              tillSessionId: undefined,
            }
            s.connectivity.deviceAuthorised = true
            s.connectivity.syncStatus = 'completed'
            s.connectivity.lastSyncAt = now
            s.connectivity.lastError = undefined
            s.connectivity.log.unshift({
              id: uid('log'),
              at: now,
              status: 'success',
              message: `Authorised ${result.name} and completed initial shop sync`,
            })
          })
          return result
        },

        posLogin: (employeeId) =>
          set((s) => {
            const ses = session(s)
            ses.cashierId = employeeId
            const open = biz(s).tillSessions.find((t) => t.status === 'open' && t.deviceId === ses.deviceId && t.cashierId === employeeId)
            ses.tillSessionId = open?.id
            s.connectivity.sessionExpired = false
            const e = biz(s).employees.find((x) => x.id === employeeId)
            if (e) e.lastActive = new Date().toISOString()
          }),
        posLogout: () =>
          set((s) => {
            const ses = session(s)
            ses.cashierId = undefined
            ses.tillSessionId = undefined
          }),
        openTill: (openingFloat, tillName) => {
          const id = uid('till')
          set((s) => {
            const ses = session(s)
            const till: TillSession = {
              id,
              tillName,
              shopId: ses.shopId,
              deviceId: ses.deviceId,
              cashierId: ses.cashierId ?? 'unknown',
              openedAt: new Date().toISOString(),
              openingFloat,
              movements: [{ id: uid('cm'), type: 'float', amount: openingFloat, reason: 'Opening float', createdAt: new Date().toISOString(), userId: ses.cashierId ?? 'unknown' }],
              status: 'open',
              sync: 'pending',
            }
            biz(s).tillSessions.unshift(till)
            ses.tillSessionId = id
          })
          scheduleSync()
          return id
        },
        addCashMovement: (type, amount, reason) =>
          set((s) => {
            const ses = session(s)
            const till = biz(s).tillSessions.find((t) => t.id === ses.tillSessionId)
            if (!till) return
            till.movements.push({ id: uid('cm'), type, amount: round2(amount), reason, createdAt: new Date().toISOString(), userId: ses.cashierId ?? 'unknown' })
            till.sync = 'pending'
          }),
        closeTill: (counted, denominations, note) => {
          set((s) => {
            const ses = session(s)
            const till = biz(s).tillSessions.find((t) => t.id === ses.tillSessionId)
            if (!till) return
            till.countedCash = round2(counted)
            till.denominations = denominations
            till.closingNote = note
            till.closedAt = new Date().toISOString()
            till.status = 'closed'
            till.sync = 'pending'
            ses.tillSessionId = undefined
          })
          scheduleSync()
        },

        recordSale: (input) => {
          let tx!: Transaction
          set((s) => {
            tx = recordSaleDraft(s, input)
          })
          scheduleSync()
          return tx
        },

        recordRefund: ({ originalId, lines, reason, method }) => {
          let tx!: Transaction
          set((s) => {
            const b = biz(s)
            const ses = session(s)
            const totals = cartTotals(lines, undefined, b.business.taxRate, b.business.pricesIncludeTax)
            tx = {
              id: uid('rf'),
              number: nextReceipt(b, ses.shopId) + '-R',
              kind: 'refund',
              shopId: ses.shopId,
              deviceId: ses.deviceId,
              cashierId: ses.cashierId ?? 'unknown',
              tillSessionId: ses.tillSessionId,
              createdAt: new Date().toISOString(),
              lines,
              subtotal: totals.subtotal,
              discountTotal: 0,
              tax: totals.tax,
              total: totals.total,
              payments: [{ method, amount: totals.total, currency: method === 'cash_zig' ? 'ZiG' : 'USD' }],
              change: 0,
              status: 'completed',
              refOf: originalId,
              reason,
              sync: 'pending',
            }
            b.transactions.unshift(tx)
            const orig = b.transactions.find((t) => t.id === originalId)
            if (orig) {
              const refundedQty = b.transactions.filter((t) => t.kind === 'refund' && t.refOf === originalId).reduce((a, t) => a + t.lines.reduce((x, l) => x + l.qty, 0), 0)
              const origQty = orig.lines.reduce((x, l) => x + l.qty, 0)
              orig.status = refundedQty >= origQty ? 'refunded' : 'partially_refunded'
              if (orig.sync === 'synced') orig.sync = 'pending' // status change must sync
            }
            for (const l of lines) adjustStock(b, ses.shopId, l, 'refund', tx.cashierId, tx.number, reason, ses.deviceId, 'pending')
            const till = b.tillSessions.find((t) => t.id === ses.tillSessionId && t.status === 'open')
            if (till && isCash(method)) till.movements.push({ id: uid('cm'), type: 'cash_refund', amount: totals.total, reason: `Refund ${tx.number}`, createdAt: tx.createdAt, userId: tx.cashierId, transactionId: tx.id })
            syncDeviceRecord(s, s.industry)
          })
          scheduleSync()
          return tx
        },

        holdSale: (sale) =>
          set((s) => {
            biz(s).heldSales.unshift({ ...sale, id: uid('held'), createdAt: new Date().toISOString(), cashierId: session(s).cashierId ?? 'unknown' })
          }),
        removeHeld: (id) => set((s) => void (biz(s).heldSales = biz(s).heldSales.filter((h) => h.id !== id))),

        /* ---------------- Restaurant ---------------- */
        createOrder: (input) => {
          const id = uid('ord')
          set((s) => {
            const b = biz(s)
            b.counters.order += 1
            b.orders.unshift({ id, number: b.counters.order, ...input, waiterId: session(s).cashierId ?? 'unknown', items: [], tickets: [], createdAt: new Date().toISOString(), status: 'open' })
            if (input.tableId) {
              const t = b.tables.find((x) => x.id === input.tableId)
              if (t) {
                t.status = 'occupied'
                t.orderId = id
                t.reservation = undefined
              }
            }
          })
          return id
        },
        addOrderItems: (orderId, items) =>
          set((s) => {
            const o = biz(s).orders.find((x) => x.id === orderId)
            if (!o || o.status !== 'open') return
            for (const it of items) o.items.push({ ...it, status: 'draft' })
          }),
        updateOrderItem: (orderId, itemId, patch) =>
          set((s) => {
            const it = biz(s).orders.find((x) => x.id === orderId)?.items.find((i) => i.id === itemId)
            if (it) Object.assign(it, patch)
          }),
        removeOrderItem: (orderId, itemId) =>
          set((s) => {
            const o = biz(s).orders.find((x) => x.id === orderId)
            if (o) o.items = o.items.filter((i) => i.id !== itemId || i.status !== 'draft')
          }),
        updateOrder: (orderId, patch) =>
          set((s) => {
            const o = biz(s).orders.find((x) => x.id === orderId)
            if (o) Object.assign(o, patch)
          }),
        sendToKitchen: (orderId) => {
          let n = 0
          set((s) => {
            const b = biz(s)
            const o = b.orders.find((x) => x.id === orderId)
            if (!o) return
            const drafts = o.items.filter((i) => i.status === 'draft')
            if (!drafts.length) return
            b.counters.ticket += 1
            const tid = uid('kt')
            o.tickets.push({ id: tid, number: b.counters.ticket, orderId, createdAt: new Date().toISOString(), status: 'new', itemIds: drafts.map((d) => d.id) })
            for (const d of drafts) {
              d.status = 'new'
              d.ticketId = tid
            }
            n = b.counters.ticket
          })
          return n
        },
        setTicketStatus: (orderId, ticketId, status) =>
          set((s) => {
            const o = biz(s).orders.find((x) => x.id === orderId)
            const t = o?.tickets.find((x) => x.id === ticketId)
            if (!o || !t) return
            const now = new Date().toISOString()
            t.status = status
            if (status === 'preparing') t.startedAt ??= now
            if (status === 'ready') t.readyAt = now
            if (status === 'completed') t.completedAt = now
            for (const i of o.items) if (i.ticketId === ticketId) i.status = status
          }),
        setTableStatus: (tableId, status) =>
          set((s) => {
            const t = biz(s).tables.find((x) => x.id === tableId)
            if (!t) return
            t.status = status
            if (status !== 'reserved') t.reservation = undefined
            if (status === 'available' || status === 'cleaning') t.orderId = undefined
          }),
        moveOrderToTable: (orderId, tableId) =>
          set((s) => {
            const b = biz(s)
            const o = b.orders.find((x) => x.id === orderId)
            const to = b.tables.find((x) => x.id === tableId)
            if (!o || !to || to.orderId) return
            const from = b.tables.find((x) => x.id === o.tableId)
            if (from) {
              from.orderId = undefined
              from.status = b.business.settings.cleaningStatusEnabled ? 'cleaning' : 'available'
            }
            o.tableId = tableId
            o.type = 'dine_in'
            to.orderId = orderId
            to.status = 'occupied'
          }),
        payOrder: (orderId, payments, cartDiscount) => {
          let tx!: Transaction
          set((s) => {
            const b = biz(s)
            const o = b.orders.find((x) => x.id === orderId)
            if (!o) return
            tx = recordSaleDraft(s, {
              lines: o.items.map(({ status: _s, ticketId: _t, course: _c, ...l }) => l),
              cartDiscount: cartDiscount ?? o.cartDiscount,
              payments,
              customerId: o.customerId,
              orderType: o.type,
              tableId: o.tableId,
              orderId: o.id,
            })
            o.status = 'paid'
            o.transactionId = tx.id
            o.cartDiscount = cartDiscount ?? o.cartDiscount
            for (const t of o.tickets) if (t.status !== 'completed') t.status = t.status === 'ready' ? 'completed' : t.status
            const table = b.tables.find((x) => x.id === o.tableId)
            if (table) {
              table.orderId = undefined
              table.status = b.business.settings.cleaningStatusEnabled ? 'cleaning' : 'available'
            }
          })
          scheduleSync()
          return tx
        },
        cancelOrder: (orderId, reason) =>
          set((s) => {
            const b = biz(s)
            const o = b.orders.find((x) => x.id === orderId)
            if (!o) return
            o.status = 'cancelled'
            o.note = [o.note, `Cancelled: ${reason}`].filter(Boolean).join(' · ')
            const table = b.tables.find((x) => x.id === o.tableId)
            if (table) {
              table.orderId = undefined
              table.status = 'available'
            }
          }),

        /* ---------------- Devices ---------------- */
        createPendingDevice: (name, shopId, kind = 'pos') => {
          const code = `${Math.floor(100 + Math.random() * 900)} ${Math.floor(100 + Math.random() * 900)}`
          const dev: Device = {
            id: uid('dev'),
            name,
            kind,
            hardwareId: `PRS-${Math.random().toString(16).slice(2, 6).toUpperCase()}-${Math.random().toString(16).slice(2, 6).toUpperCase()}`,
            shopId,
            status: 'pending',
            platform: 'Windows',
            appVersion: '2.1.0',
            registeredAt: new Date().toISOString(),
            pendingTransactions: 0,
            pendingStockMovements: 0,
            pairingCode: code,
            online: false,
            lan: 'unavailable',
            localDb: { status: 'healthy', sizeMb: 18, schema: 'v14' },
            syncHistory: [],
          }
          set((s) => void biz(s).devices.unshift(dev))
          return dev
        },
        approveDevice: (deviceId) =>
          set((s) => {
            const b = biz(s)
            const d = b.devices.find((x) => x.id === deviceId)
            if (!d) return
            const now = new Date().toISOString()
            const loc = getShopLocation(b, d.shopId)
            d.status = 'active'
            d.pairingCode = undefined
            d.online = true
            d.lan = !loc?.gateway ? 'not_configured' : loc.gateway.status === 'online' ? 'connected' : 'unavailable'
            d.lastSeenAt = now
            d.lastSyncAt = now
            d.syncHistory.unshift({ id: uid('sh'), at: now, status: 'success', message: 'Device approved in Perus Cloud & initial shop bundle synced' })
          }),
        revokeDevice: (deviceId) =>
          set((s) => {
            const d = biz(s).devices.find((x) => x.id === deviceId)
            if (!d) return
            d.status = 'revoked'
            d.online = false
            d.lan = 'unavailable'
            d.pairingCode = undefined
            d.syncHistory.unshift({ id: uid('sh'), at: new Date().toISOString(), status: 'failed', message: 'Device access revoked in Perus Cloud' })
            if (deviceId === session(s).deviceId) s.connectivity.deviceAuthorised = false
          }),
        renameDevice: (deviceId, name, shopId) =>
          set((s) => {
            const d = biz(s).devices.find((x) => x.id === deviceId)
            if (d) Object.assign(d, { name, shopId })
          }),
        authoriseThisDevice: (code) => {
          const clean = code.replace(/\s/g, '')
          const b = get().data[get().industry]
          const pending = b.devices.find((d) => d.status === 'pending' && d.pairingCode?.replace(/\s/g, '') === clean)
          const ok = !!pending || clean === '000000'
          if (!ok) return false
          set((s) => {
            const bz = biz(s)
            const ses = session(s)
            const now = new Date().toISOString()
            if (pending) {
              const d = bz.devices.find((x) => x.id === pending.id)!
              d.status = 'active'
              d.pairingCode = undefined
              d.online = s.connectivity.online
              d.lastSeenAt = now
              d.lastSyncAt = now
              d.syncHistory.unshift({ id: uid('sh'), at: now, status: 'success', message: 'Paired via 6-digit authorisation code' })
              ses.deviceId = d.id
              ses.shopId = d.shopId
              ses.configSyncedAt = now
            } else {
              const d = bz.devices.find((x) => x.id === ses.deviceId)
              if (d) {
                d.status = 'active'
                d.lastSeenAt = now
                d.lastSyncAt = now
              }
              ses.configSyncedAt = now
            }
            ses.setupComplete = true
            s.connectivity.deviceAuthorised = true
            syncDeviceRecord(s, s.industry)
          })
          return true
        },

        /* ---------------- Connectivity & Local Network ---------------- */
        setOnline: (v) => {
          set((s) => {
            s.connectivity.online = v
            const b = biz(s)
            const loc = getShopLocation(b, session(s).shopId)
            const lanUp = !!(loc?.gateway && loc.gateway.status === 'online' && s.connectivity.lanAvailable)
            s.connectivity.log.unshift({
              id: uid('log'),
              at: new Date().toISOString(),
              status: 'info',
              message: v
                ? 'Internet connection restored — queued records will sync to Perus Cloud'
                : lanUp
                  ? `Internet unavailable — local network active via ${loc!.gateway!.name} (${loc!.gateway!.ip})`
                  : 'Internet unavailable — device operating independently on local database',
            })
            if (!v && s.connectivity.syncStatus === 'syncing') s.connectivity.syncStatus = 'idle'
            ;(Object.keys(s.data) as Industry[]).forEach((i) => syncDeviceRecord(s, i))
          })
          if (v) scheduleSync()
        },
        setLanAvailable: (v) =>
          set((s) => {
            s.connectivity.lanAvailable = v
            const b = biz(s)
            const loc = getShopLocation(b, session(s).shopId)
            s.connectivity.log.unshift({
              id: uid('log'),
              at: new Date().toISOString(),
              status: v ? 'info' : 'failed',
              message: v
                ? `Local branch gateway reachable (${loc?.gateway?.name ?? 'LAN'}) — peer sharing restored`
                : `Local gateway unavailable — device continues standalone offline operation`,
            })
            ;(Object.keys(s.data) as Industry[]).forEach((i) => syncDeviceRecord(s, i))
          }),
        setForceSyncFailure: (v) => set((s) => void (s.connectivity.forceSyncFailure = v)),
        setDeviceAuthorised: (v) =>
          set((s) => {
            s.connectivity.deviceAuthorised = v
            const d = biz(s).devices.find((x) => x.id === session(s).deviceId)
            if (d) d.status = v ? 'active' : 'revoked'
          }),
        setSessionExpired: (v) => set((s) => void (s.connectivity.sessionExpired = v)),
        syncNow: () => {
          const st = get()
          if (!st.connectivity.online || st.connectivity.syncStatus === 'syncing') return
          if (!st.connectivity.deviceAuthorised) {
            set((s) => {
              s.connectivity.syncStatus = 'failed'
              s.connectivity.lastError = 'This device is not authorised. Ask the business owner to re-authorise it in Perus Cloud.'
              s.connectivity.log.unshift({ id: uid('log'), at: new Date().toISOString(), status: 'failed', message: 'Sync rejected — device not authorised' })
            })
            return
          }
          set((s) => void (s.connectivity.syncStatus = 'syncing'))
          clearTimeout(syncTimer)
          syncTimer = setTimeout(() => {
            set((s) => {
              if (!s.connectivity.online) {
                s.connectivity.syncStatus = 'idle'
                return
              }
              const now = new Date().toISOString()
              let txCount = 0
              let mvCount = 0
              const fail = s.connectivity.forceSyncFailure
              ;(Object.keys(s.data) as Industry[]).forEach((i) => {
                const b = s.data[i]
                const ses = s.pos[i]
                const thisDev = b.devices.find((d) => d.id === ses.deviceId)
                let devTx = 0
                let devMv = 0
                for (const t of b.transactions) {
                  if (t.sync === 'synced') continue
                  txCount++
                  devTx++
                  if (fail) {
                    t.sync = 'failed'
                    t.syncError = 'Server unavailable (simulated 503)'
                  } else {
                    t.sync = 'synced'
                    t.syncedAt = now
                    t.syncError = undefined
                  }
                }
                for (const m of b.stockMovements) {
                  if (m.deviceId !== ses.deviceId || !m.sync || m.sync === 'synced') continue
                  mvCount++
                  devMv++
                  m.sync = fail ? 'failed' : 'synced'
                }
                if (!fail) {
                  for (const t of b.tillSessions) if (t.sync !== 'synced') t.sync = 'synced'
                  ses.configSyncedAt = now
                }
                if (thisDev) {
                  thisDev.syncHistory.unshift({
                    id: uid('sh'),
                    at: now,
                    status: fail ? 'failed' : 'success',
                    message: fail
                      ? `Sync failed (503) — ${devTx} tx and ${devMv} stock movements kept locally`
                      : devTx || devMv
                        ? `Uploaded ${devTx} tx, ${devMv} stock movements & refreshed shop credentials`
                        : 'Shop configuration, catalogue & employee credentials refreshed',
                    count: devTx,
                  })
                  if (thisDev.syncHistory.length > 25) thisDev.syncHistory.length = 25
                }
              })
              if (fail) {
                s.connectivity.syncStatus = 'failed'
                s.connectivity.lastError = 'Perus Cloud could not be reached (simulated 503). Transactions and stock movements remain safely stored on this device.'
                s.connectivity.log.unshift({ id: uid('log'), at: now, status: 'failed', message: `Sync failed — ${txCount} tx & ${mvCount} stock movements kept on device`, count: txCount })
              } else {
                s.connectivity.syncStatus = 'completed'
                s.connectivity.lastSyncAt = now
                s.connectivity.lastError = undefined
                s.connectivity.log.unshift({
                  id: uid('log'),
                  at: now,
                  status: 'success',
                  message:
                    txCount || mvCount
                      ? `Uploaded ${txCount} tx, ${mvCount} stock movements & updated local employee credentials`
                      : 'Shop configuration, prices & employee permissions up to date',
                  count: txCount,
                })
              }
              if (s.connectivity.log.length > 60) s.connectivity.log.length = 60
              ;(Object.keys(s.data) as Industry[]).forEach((i) => syncDeviceRecord(s, i))
            })
          }, 1400)
        },
      }
    }),
    {
      name: 'perus-pos-demo-v2',
      version: 2,
      storage: createJSONStorage(() =>
        typeof window !== 'undefined'
          ? window.localStorage
          : { getItem: () => null, setItem: () => {}, removeItem: () => {} },
      ),
      partialize: (s) => ({
        industry: s.industry,
        data: s.data,
        pos: s.pos,
        connectivity: { ...s.connectivity, syncStatus: s.connectivity.syncStatus === 'syncing' ? 'idle' : s.connectivity.syncStatus },
        cloud: s.cloud,
        onboarding: s.onboarding,
        cloudUser: s.cloudUser,
        seededAt: s.seededAt,
      }),
      onRehydrateStorage: () => (state) => {
        if (!state) return
        if (new Date(state.seededAt).toDateString() !== new Date().toDateString()) {
          setTimeout(() => {
            const keep = { onboarding: useApp.getState().onboarding, cloudUser: useApp.getState().cloudUser, industry: useApp.getState().industry }
            useApp.setState({ ...initialState(), ...keep })
          }, 0)
        }
      },
    },
  ),
)

/* ------------------------------------------------------------------ */
/* Hooks                                                                */
/* ------------------------------------------------------------------ */

/** True once persisted demo state has loaded from localStorage */
export function useHydrated() {
  const [h, setH] = useState(false)
  useEffect(() => {
    if (useApp.persist.hasHydrated()) setH(true)
    return useApp.persist.onFinishHydration(() => setH(true))
  }, [])
  return h
}

export const useBiz = () => useApp((s) => s.data[s.industry])
export const useIndustry = () => useApp((s) => INDUSTRIES[s.industry])
export const usePos = () => useApp((s) => s.pos[s.industry])
export const useConnectivity = () => useApp((s) => s.connectivity)

export function useCashier(): Employee | undefined {
  return useApp((s) => {
    const id = s.pos[s.industry].cashierId
    return id ? s.data[s.industry].employees.find((e) => e.id === id) : undefined
  })
}

export function useTill(): TillSession | undefined {
  return useApp((s) => {
    const id = s.pos[s.industry].tillSessionId
    return id ? s.data[s.industry].tillSessions.find((t) => t.id === id) : undefined
  })
}

export function usePendingCount() {
  return useApp((s) => s.data[s.industry].transactions.filter((t) => t.sync !== 'synced').length)
}

export function usePendingStockCount() {
  return useApp((s) => {
    const devId = s.pos[s.industry].deviceId
    return s.data[s.industry].stockMovements.filter((m) => m.deviceId === devId && m.sync && m.sync !== 'synced').length
  })
}

/** Expected cash in drawer for a till session */
export function expectedCash(t: TillSession) {
  let v = 0
  for (const m of t.movements) {
    if (m.type === 'float' || m.type === 'cash_sale' || m.type === 'pay_in') v += m.amount
    else if (m.type === 'pay_out' || m.type === 'cash_refund') v -= m.amount
  }
  if (!t.movements.some((m) => m.type === 'float')) v += t.openingFloat
  return round2(v)
}
