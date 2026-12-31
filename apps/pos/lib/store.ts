'use client'

/** What the till's agent knows, kept up to date for the screens, and the actions they can ask for. */
import { create } from 'zustand'
import type { PricingContext } from '@/lib/cart'
import { toast } from '@/components/ui/feedback'
import { act, AGENT, AgentError, Cancelled, read } from './agent'
import { INDUSTRIES } from '@/lib/industry'
import { totalsOf } from '@/lib/pos'
import type {
  BusinessState, CartLine, Connectivity, Device, Discount, Employee, HeldSale, Industry, KitchenStatus, OrderItem, OrderType, Payment,
  PaymentMethod, PosSession, Product, RestaurantOrder, StockMovement, TillSession, Transaction,
} from '@/lib/types'

export type Printer = { kind: 'network'; host: string; port?: number } | { kind: 'windows'; name: string } | { kind: 'none' }
export interface Printing {
  receipt: Printer
  width: number
  copies: number
  openDrawer: boolean
  drawerPin: 0 | 1
  kitchen: Record<string, Printer>
  label: Printer
  labelLanguage: 'zpl' | 'escpos'
}
export interface Branch {
  state: 'connected' | 'unavailable' | 'not_configured'
  name?: string
  isHost: boolean
  host?: string
  waiting: number
  tills: { id: string; name: string; address: string; online: boolean; lastSeenAt: string }[]
}
export interface FiscalState {
  enabled: boolean
  environment?: 'test' | 'production'
  registered?: boolean
  deviceId?: number
  queued?: number
  rejected?: number
  error?: string
  day?: { number: number; status: string; openedAt: string; receipts: number; error?: string; closing: boolean }
}
export interface Refusal {
  id: string
  type: string
  ref?: string
  at: string
  attempts: number
  error: { code?: string; message?: string }
}
export interface PaymentIntent {
  id: string
  status: string
  [key: string]: unknown
}

interface State {
  phase: 'loading' | 'unreachable' | 'unpaired' | 'ready'
  /** Before pairing */
  setup?: { hardwareId: string; computer: string; cloud: string; version: string }
  version: string
  industry: Industry
  biz: BusinessState
  pos: PosSession
  connectivity: Connectivity
  pricing: PricingContext
  pendingSales: number
  pendingStock: number
  refused: Refusal[]
  localDb: Device['localDb']
  /** Signed in with the cloud as well, which payment requests need */
  cloudSession: boolean
  branch: Branch
  fiscal: FiscalState
  printing: Printing
  providers: { method: PaymentMethod; provider: string; ready?: boolean }[]
}

export interface SaleInput {
  lines: CartLine[]
  cartDiscount?: Discount
  payments: Payment[]
  customerId?: string
}
export interface ReturnLine {
  lineId: string
  qty: number
  restock?: boolean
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

const EMPTY = {
  business: { industry: 'retail', name: '', enabledPayments: [], zigRate: 1, taxRate: 0, settings: {} },
  locations: [], shops: [], categories: [], products: [], modifierGroups: [], customers: [], suppliers: [], employees: [], devices: [], purchaseOrders: [],
  stockMovements: [], transfers: [], expenses: [], transactions: [], heldSales: [], tables: [], orders: [], tillSessions: [],
  counters: { receipt: 0, order: 0, ticket: 0, po: 0, transfer: 0 },
} as unknown as BusinessState

export const useApp = create<State>()(() => ({
  phase: 'loading',
  version: '',
  industry: 'retail',
  biz: EMPTY,
  pos: { setupComplete: false, deviceId: '', shopId: '' },
  connectivity: { online: false, lanAvailable: false, syncStatus: 'idle', deviceAuthorised: true, log: [] },
  pricing: { shop: '', inclusive: true, rules: [], promotions: [], variants: {}, single: {} },
  pendingSales: 0,
  pendingStock: 0,
  refused: [],
  localDb: { status: 'healthy', sizeMb: 0, schema: '' },
  cloudSession: false,
  branch: { state: 'not_configured', isHost: false, waiting: 0, tills: [] },
  fiscal: { enabled: false },
  printing: { receipt: { kind: 'none' }, width: 42, copies: 1, openDrawer: true, drawerPin: 0, kitchen: {}, label: { kind: 'none' }, labelLanguage: 'zpl' },
  providers: [],
}))

/* ------------------------------------------------------------------ */
/* Keeping up with the agent                                            */
/* ------------------------------------------------------------------ */

let catalogue: any
let variants = new Map<string, { productId: string; variantId?: string }>()
let running: Promise<void> | undefined
let again = false

/** Bring the screens up to date. Calls made while one is under way share the next one. */
export function refresh(): Promise<void> {
  if (running) {
    again = true
    return running
  }
  running = (async () => {
    try {
      do {
        again = false
        await load()
      } while (again)
    } finally {
      running = undefined
    }
  })()
  return running
}

async function load() {
  let live
  try {
    live = await read('/api/state')
    if (live.paired && catalogue?.version !== live.catalogue) {
      catalogue = await read('/api/catalogue')
      variants = new Map()
      for (const p of catalogue.products as Product[]) {
        if (p.stockVariant) variants.set(p.stockVariant, { productId: p.id })
        for (const v of p.variants ?? []) variants.set(v.id, { productId: p.id, variantId: v.id })
      }
    }
  } catch (e) {
    if (useApp.getState().phase !== 'ready' || (e as AgentError).code === 'agent_unreachable') useApp.setState({ phase: 'unreachable' })
    return
  }
  if (!live.paired) {
    catalogue = undefined
    useApp.setState({ phase: 'unpaired', setup: live, version: live.version })
    return
  }
  apply(live)
}

function apply(live: any) {
  const c = catalogue
  const before = useApp.getState()
  const { connection: k, branch } = live
  const shopId = c.shop.id as string
  const lan = branch.state === 'connected'
  const own: Device = {
    id: c.device.id, name: c.device.name, kind: c.device.kind, hardwareId: '', shopId, status: k.revoked ? 'revoked' : 'active', platform: 'Windows',
    appVersion: live.version, registeredAt: '', lastSyncAt: k.lastSyncAt, pendingTransactions: k.pendingSales, pendingStockMovements: k.pendingStock,
    online: k.online, lan: branch.state, localDb: { ...k.db, schema: '' }, syncHistory: k.log,
  }
  const biz: BusinessState = {
    ...EMPTY,
    business: c.business,
    locations: [{
      id: c.location.id, name: c.location.name, code: '', city: c.location.city ?? '', address: '', phone: '', status: 'active',
      gateway: branch.state === 'not_configured' ? undefined : {
        id: 'lan', name: branch.name || 'Branch network', hardwareId: '', ip: branch.isHost ? 'this till' : (branch.host ?? 'searching'), status: lan ? 'online' : 'offline', version: '',
      },
    }],
    shops: [{
      id: shopId, locationId: c.location.id, name: c.shop.name, code: c.shop.code, kind: c.shop.kind ?? '', city: c.shop.city ?? '', address: c.shop.address ?? '',
      phone: c.shop.phone ?? '', isMain: false, openingHours: c.shop.opening_hours ?? '', status: 'active',
    }],
    devices: [own, ...branch.tills.map((t: Branch['tills'][number]): Device => ({ ...own, id: t.id, name: t.name, online: t.online, lastSeenAt: t.lastSeenAt, status: 'active', lan: t.online ? 'connected' : 'unavailable', pendingTransactions: 0, pendingStockMovements: 0, syncHistory: [] }))],
    categories: c.categories,
    modifierGroups: c.modifierGroups,
    customers: c.customers,
    employees: c.employees,
    products: withStock(c.products, live.stock.local, shopId, before.biz.products),
    stockMovements: live.movements.map((m: any): StockMovement => ({ ...m, ...(variants.get(m.variant) ?? { productId: '' }), shopId, balanceAfter: 0 })),
    transactions: live.sales,
    heldSales: live.held,
    tables: live.tables,
    orders: live.orders,
    tillSessions: live.shifts,
  }
  const failed = k.refused.length > 0 || (k.online && !!k.lastError)
  useApp.setState({
    phase: 'ready',
    version: live.version,
    industry: c.business.industry,
    biz,
    pos: { setupComplete: true, deviceId: own.id, shopId, configSyncedAt: k.configSyncedAt, cashierId: live.session?.employeeId, tillSessionId: live.shiftId },
    connectivity: {
      online: k.online, lanAvailable: lan, deviceAuthorised: !k.revoked, lastSyncAt: k.lastSyncAt, log: k.log,
      syncStatus: k.syncing ? 'syncing' : failed ? 'failed' : 'completed',
      lastError: k.refused.length ? `Perus Cloud refused ${k.refused.length} record${k.refused.length === 1 ? '' : 's'}. They are kept on this till.` : k.lastError,
    },
    pricing: c.pricing,
    pendingSales: k.pendingSales,
    pendingStock: k.pendingStock,
    refused: k.refused,
    localDb: own.localDb,
    cloudSession: !!live.session?.cloud,
    branch,
    fiscal: live.fiscal,
    printing: live.printing,
    providers: live.paymentProviders,
  })
}

/** Puts stock on products. Keeps the old object when nothing about a product changed, so its tile is not drawn again. */
function withStock(products: Product[], stock: Record<string, number>, shop: string, old: Product[]): Product[] {
  const seen = new Map(old.map((p) => [p.id, p]))
  return products.map((p) => {
    const was = seen.get(p.id) as (Product & { from?: Product }) | undefined
    const on = (id?: string) => (id ? (stock[id] ?? 0) : 0)
    if (was?.from === p && (p.variants ? p.variants.every((v, i) => was.variants![i]!.stock[shop] === on(v.id)) : was.stock[shop] === on(p.stockVariant))) return was
    const next: Product = p.variants
      ? { ...p, variants: p.variants.map((v) => ({ ...v, stock: { [shop]: on(v.id) } })) }
      : { ...p, stock: { [shop]: on(p.stockVariant) } }
    return Object.defineProperty(next, 'from', { value: p })
  })
}

let source: EventSource | undefined
/** Start listening. Called once, by the shell. */
export function connect() {
  if (source) return
  const listen = () => {
    source = new EventSource(`${AGENT}/api/events`)
    source.onmessage = () => void refresh()
    source.onerror = () => void refresh()
    void refresh()
  }
  listen()
  // Browsers keep a page that was left, with its connection. Six of those and the next page cannot load anything.
  addEventListener('pagehide', () => source?.close())
  addEventListener('pageshow', (e) => e.persisted && listen())
}

/* ------------------------------------------------------------------ */
/* Actions                                                              */
/* ------------------------------------------------------------------ */

async function run<T = any>(name: string, body: Record<string, any> = {}): Promise<T> {
  try {
    return await act(name, body)
  } finally {
    await refresh()
  }
}

/** Do something from a button. Shows why it failed, and tells whether it worked. */
export async function attempt(work: () => Promise<unknown>, title = 'That did not work'): Promise<boolean> {
  try {
    await work()
    return true
  } catch (e) {
    if (!(e instanceof Cancelled)) toast(title, e instanceof Error ? e.message : String(e), 'error')
    return false
  }
}

const listOf = (customerId?: string) => useApp.getState().biz.customers.find((c) => c.id === customerId)?.priceList
/** Totals of a cart at the prices of now */
export function cartTotals(lines: CartLine[], cartDiscount?: Discount, customerId?: string) {
  return totalsOf(useApp.getState().pricing, lines, cartDiscount, listOf(customerId))
}
const saleOf = ({ lines, cartDiscount, payments, customerId }: SaleInput) => ({
  clientId: crypto.randomUUID(), lines, cartDiscount, payments, customerId, expectedTotal: cartTotals(lines, cartDiscount, customerId).total,
})

export const pos = {
  pair: (code: string, cloud?: string) => run('pair', { code, cloud }),
  signIn: (employeeId: string, pin: string) => run<{ id: string; name: string }>('signIn', { employeeId, pin }),
  signOut: () => run('signOut'),
  openTill: (floats: { USD?: number; ZiG?: number }) => run('openShift', { floats }),
  moveCash: (type: 'pay_in' | 'pay_out', currency: 'USD' | 'ZiG', amount: number, reason: string) => run('moveCash', { type, currency, amount, reason }),
  closeTill: (counted: { USD?: number; ZiG?: number }, denominations: Record<string, number>, note?: string) => run('closeShift', { counted, denominations, note }),
  sell: (input: SaleInput) => run<Transaction>('sell', saleOf(input)),
  refund: (originalId: string, lines: ReturnLine[], reason: string, method: PaymentMethod, reference?: string) =>
    run<Transaction>('refund', { clientId: crypto.randomUUID(), originalId, lines, reason, method, reference }),
  void: (originalId: string, reason: string) => run<Transaction>('void', { originalId, reason }),
  exchange: (originalId: string, back: ReturnLine[], reason: string, input: SaleInput) =>
    run<{ refund: Transaction; sale: Transaction; toCustomer: number }>('exchange', {
      back: { clientId: crypto.randomUUID(), originalId, lines: back, reason }, sale: saleOf(input),
    }),
  findSale: (number: string) => run<Transaction>('findSale', { number }),
  hold: (sale: Omit<HeldSale, 'id' | 'createdAt' | 'cashierId'>) => run('hold', sale),
  unhold: (id: string) => run('unhold', { id }),
  addCustomer: (input: { name: string; phone: string; email?: string }) => run<{ id: string }>('addCustomer', input),

  createOrder: async (input: NewOrderInput) => (await run<{ id: string }>('createOrder', input)).id,
  addOrderItems: (id: string, lines: CartLine[]) => run('addOrderItems', { id, lines }),
  changeOrderItem: (id: string, item: string, patch: Partial<OrderItem> & { gone?: boolean }) =>
    // JSON drops `undefined`, and an empty value has to arrive.
    run('changeOrderItem', { id, item, patch: Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, v ?? null])) }),
  changeOrder: (id: string, patch: Partial<RestaurantOrder>) => run('changeOrder', { id, patch: Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, v ?? null])) }),
  moveOrder: (id: string, table: string) => run('moveOrder', { id, table }),
  sendToKitchen: async (id: string) => (await run<{ number: number }>('sendToKitchen', { id })).number,
  ticketStatus: (id: string, ticket: string, status: KitchenStatus) => run('ticketStatus', { id, ticket, status }),
  payOrder: (id: string, payments: Payment[], cartDiscount: Discount | undefined, expectedTotal: number) =>
    run<Transaction>('payOrder', { id, clientId: crypto.randomUUID(), payments, cartDiscount, expectedTotal }),
  cancelOrder: (id: string, reason: string) => run('cancelOrder', { id, reason }),
  tableStatus: (id: string, status: 'available' | 'reserved' | 'cleaning', reservation?: { name: string; time: string; guests: number }) => run('tableStatus', { id, status, reservation }),

  requestPayment: (method: PaymentMethod, amount: number, phone?: string, email?: string) =>
    run<PaymentIntent>('requestPayment', { clientId: crypto.randomUUID(), method, amount: amount.toFixed(2), phone, email }),
  checkPayment: (id: string) => run<PaymentIntent>('checkPayment', { id }),
  sync: () => run<{ online: boolean; error?: string }>('sync'),
  retryRefused: () => run('retryRefused'),
  print: (id: string, copy = false) => run('print', { id, copy }),
  openDrawer: () => run('openDrawer'),
  printers: () => run<{ printers: string[] }>('printers'),
  testPrint: () => run('testPrint'),
  printLabels: (labels: { name: string; code: string; price?: string; copies?: number }[]) => run('printLabels', { labels }),
  saveSettings: (printing: Partial<Printing>, scale?: { host: string; port: number } | null) => run('settings', { printing, scale }),
  weigh: () => run<{ kg: number; stable: boolean }>('weigh'),
  closeFiscalDay: () => run('closeFiscalDay'),
  retryFiscal: () => run('retryFiscal'),
}

/** Synchronise from a button, and say how it went */
export async function syncNow() {
  await attempt(async () => {
    const r = await pos.sync()
    if (!r.online) toast('Perus Cloud cannot be reached', 'Sales stay on this till and are sent when the connection returns.', 'warning')
    else if (r.error) toast('Synchronisation did not finish', r.error, 'error')
    else toast('Synchronised', 'This till is up to date with Perus Cloud.')
  })
}

/* ------------------------------------------------------------------ */
/* Hooks                                                                */
/* ------------------------------------------------------------------ */

export const useBiz = () => useApp((s) => s.biz)
export const useIndustry = () => useApp((s) => INDUSTRIES[s.industry])
export const usePos = () => useApp((s) => s.pos)
export const useConnectivity = () => useApp((s) => s.connectivity)
export const usePendingCount = () => useApp((s) => s.pendingSales)
export const usePendingStockCount = () => useApp((s) => s.pendingStock)
export const useCashier = (): Employee | undefined => useApp((s) => s.biz.employees.find((e) => e.id === s.pos.cashierId))
export const useTill = (): TillSession | undefined => useApp((s) => s.biz.tillSessions.find((t) => t.id === s.pos.tillSessionId))
export const useCan = (permission: Employee['permissions'][number]) => useCashier()?.permissions.includes(permission) ?? false
