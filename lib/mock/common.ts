import type { Customer, Device, Employee, LocalGateway, Permission, Role } from '../types'
import { seededRandom } from '../utils'

export const DAY = 86400000

export function ago(days: number, hour = 10, minute = 0): string {
  const d = new Date()
  d.setDate(d.getDate() - days)
  d.setHours(hour, minute, 0, 0)
  return d.toISOString()
}

export function minutesAgo(m: number): string {
  return new Date(Date.now() - m * 60000).toISOString()
}

/** Valid EAN-13 from a 12-digit stem */
export function ean13(stem12: string): string {
  const digits = stem12.padStart(12, '0').slice(0, 12)
  let s = 0
  for (let i = 0; i < 12; i++) s += Number(digits[i]) * (i % 2 === 0 ? 1 : 3)
  return digits + ((10 - (s % 10)) % 10)
}

export function makeRng(seed: number) {
  const r = seededRandom(seed)
  return {
    next: r,
    int: (min: number, max: number) => Math.floor(r() * (max - min + 1)) + min,
    pick: <T>(arr: T[]) => arr[Math.floor(r() * arr.length)]!,
    chance: (p: number) => r() < p,
  }
}

export const ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  owner: [
    'pos.sell',
    'pos.discount',
    'pos.refund',
    'pos.void',
    'pos.cash_out',
    'pos.open_till',
    'cloud.view_reports',
    'cloud.manage_products',
    'cloud.manage_inventory',
    'cloud.manage_employees',
    'cloud.manage_devices',
    'cloud.manage_settings',
  ],
  manager: [
    'pos.sell',
    'pos.discount',
    'pos.refund',
    'pos.void',
    'pos.cash_out',
    'pos.open_till',
    'cloud.view_reports',
    'cloud.manage_products',
    'cloud.manage_inventory',
    'cloud.manage_employees',
  ],
  supervisor: ['pos.sell', 'pos.discount', 'pos.refund', 'pos.void', 'pos.cash_out', 'pos.open_till', 'cloud.view_reports'],
  cashier: ['pos.sell', 'pos.open_till'],
  waiter: ['pos.sell'],
  kitchen: [],
  stock_clerk: ['cloud.manage_inventory'],
}

export const ROLE_LABELS: Record<Role, string> = {
  owner: 'Owner',
  manager: 'Shop manager',
  supervisor: 'Supervisor',
  cashier: 'Cashier',
  waiter: 'Waiter',
  kitchen: 'Kitchen staff',
  stock_clerk: 'Stock clerk',
}

export function employee(
  id: string,
  name: string,
  role: Role,
  shopIds: string[],
  pin: string,
  extra: Partial<Employee> = {},
): Employee {
  const handle = name.toLowerCase().split(' ')[0]
  return {
    id,
    name,
    role,
    email: `${handle}@${extra.email ?? 'example.co.zw'}`,
    phone: `+263 77 ${String(Math.abs(hashInt(id)) % 900 + 100)} ${String(Math.abs(hashInt(name)) % 9000 + 1000)}`,
    scope: role === 'owner' ? 'business' : 'shop',
    locationIds: [],
    shopIds,
    deviceIds: [],
    pin,
    status: 'active',
    permissions: ROLE_PERMISSIONS[role],
    hiredAt: ago(200 + (hashInt(id) % 400)),
    lastActive: ago(hashInt(name) % 3, 9 + (hashInt(id) % 8)),
    credentialsUpdatedAt: ago(20 + (hashInt(id) % 30)),
    ...extra,
  }
}

/** Seed a POS computer with realistic sync telemetry */
export function device(d: Pick<Device, 'id' | 'name' | 'hardwareId' | 'shopId'> & Partial<Device>): Device {
  const online = d.online ?? true
  const lastSyncAt = d.lastSyncAt ?? minutesAgo(3)
  const pendingTx = d.pendingTransactions ?? 0
  const history: Device['syncHistory'] = d.syncHistory ?? [
    ...(online
      ? []
      : [
          { id: `${d.id}_h0`, at: minutesAgo(Math.max(1, Math.round((Date.now() - new Date(lastSyncAt).getTime()) / 60000) - 2)), status: 'failed' as const, message: 'Perus Cloud unreachable — transactions kept on device', count: pendingTx },
        ]),
    { id: `${d.id}_h1`, at: lastSyncAt, status: 'success', message: 'Uploaded transactions and stock movements', count: (hashInt(d.id) % 14) + 1 },
    { id: `${d.id}_h2`, at: new Date(new Date(lastSyncAt).getTime() - 15 * 60000).toISOString(), status: 'success', message: 'Configuration and prices up to date' },
    { id: `${d.id}_h3`, at: new Date(new Date(lastSyncAt).getTime() - 47 * 60000).toISOString(), status: 'success', message: 'Uploaded transactions and stock movements', count: (hashInt(d.name) % 20) + 2 },
  ]
  return {
    kind: 'pos',
    status: 'active',
    platform: 'Windows',
    appVersion: '2.1.0',
    registeredAt: ago(90),
    lastSeenAt: online ? minutesAgo(1) : lastSyncAt,
    pendingStockMovements: Math.round(pendingTx * 2.6),
    lan: 'connected',
    localDb: { status: 'healthy', sizeMb: 38 + (hashInt(d.id) % 90), schema: 'v14' },
    ...d,
    online,
    lastSyncAt,
    pendingTransactions: pendingTx,
    syncHistory: history,
  }
}

export function gateway(id: string, name: string, ip: string, status: LocalGateway['status'] = 'online'): LocalGateway {
  return {
    id,
    name,
    hardwareId: `GW-${(hashInt(id) % 0xffff).toString(16).toUpperCase().padStart(4, '0')}`,
    ip,
    status,
    lastSeenAt: status === 'online' ? minutesAgo(0) : minutesAgo(64),
    version: '2.1.0',
  }
}

function hashInt(s: string) {
  let h = 0
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0
  return Math.abs(h)
}

const CUSTOMER_NAMES = [
  'Tendai Moyo',
  'Rutendo Chikore',
  'Farai Ncube',
  'Nyasha Mutasa',
  'Tatenda Sibanda',
  'Chipo Dube',
  'Kudakwashe Mhlanga',
  'Blessing Ndlovu',
  'Rumbidzai Zhou',
  'Takudzwa Banda',
  'Vimbai Makoni',
  'Tinashe Gumbo',
]

export function seedCustomers(seed: number, domain: string): Customer[] {
  const rng = makeRng(seed)
  return CUSTOMER_NAMES.map((name, i) => {
    const visits = rng.int(2, 48)
    return {
      id: `cus_${i + 1}`,
      name,
      phone: `+263 7${rng.pick(['7', '8', '1'])} ${rng.int(100, 999)} ${rng.int(1000, 9999)}`,
      email: i % 3 === 0 ? undefined : `${name.split(' ')[0]!.toLowerCase()}.${name.split(' ')[1]!.toLowerCase()}@${domain}`,
      loyaltyPoints: visits * rng.int(5, 25),
      totalSpent: Math.round(visits * rng.int(12, 60) * 100) / 100,
      visits,
      lastVisit: ago(rng.int(0, 40), rng.int(9, 18)),
      createdAt: ago(rng.int(60, 500)),
    }
  })
}

/** Distribute stock across shops deterministically */
export function stockFor(shopIds: string[], rng: ReturnType<typeof makeRng>, min: number, max: number) {
  const out: Record<string, number> = {}
  for (const b of shopIds) out[b] = rng.int(min, max)
  return out
}
