import type {
  AccessScope,
  BusinessState,
  Connectivity,
  Device,
  Employee,
  ID,
  ISODate,
  Location,
  PosSession,
  Product,
  Shop,
} from './types'
import { round2 } from './utils'

/* ------------------------------------------------------------------ */
/* Business → Locations → Shops → POS Devices hierarchy helpers        */
/* ------------------------------------------------------------------ */

export function getShopLocation(biz: BusinessState, shopId?: ID): Location | undefined {
  if (!shopId) return undefined
  const shop = biz.shops.find((s) => s.id === shopId)
  if (!shop) return undefined
  return biz.locations.find((l) => l.id === shop.locationId)
}

export function shopsInLocation(biz: BusinessState, locationId: ID): Shop[] {
  return biz.shops.filter((s) => s.locationId === locationId)
}

export function devicesInShop(biz: BusinessState, shopId: ID): Device[] {
  return biz.devices.filter((d) => d.shopId === shopId)
}

export function devicesInLocation(biz: BusinessState, locationId: ID): Device[] {
  const sIds = new Set(shopsInLocation(biz, locationId).map((s) => s.id))
  return biz.devices.filter((d) => sIds.has(d.shopId))
}

export function getDeviceContext(biz: BusinessState, deviceId?: ID) {
  const device = deviceId ? biz.devices.find((d) => d.id === deviceId) : undefined
  const shop = device ? biz.shops.find((s) => s.id === device.shopId) : undefined
  const location = shop ? biz.locations.find((l) => l.id === shop.locationId) : undefined
  const shopPeers = shop
    ? biz.devices.filter((d) => d.shopId === shop.id && d.id !== device?.id && d.status === 'active')
    : []
  const locationPeers = location
    ? devicesInLocation(biz, location.id).filter((d) => d.id !== device?.id && d.status === 'active')
    : []
  return { device, shop, location, shopPeers, locationPeers }
}

/** Resolve all shop IDs covered by a Cloud filter (locationId + shopId) */
export function resolveScopeShopIds(
  biz: BusinessState,
  locationId: ID | 'all',
  shopId: ID | 'all',
): Set<ID> {
  if (shopId !== 'all') return new Set([shopId])
  if (locationId !== 'all') return new Set(shopsInLocation(biz, locationId).map((s) => s.id))
  return new Set(biz.shops.map((s) => s.id))
}

/* ------------------------------------------------------------------ */
/* Employee Access Scope & Offline Credential Provisioning             */
/* ------------------------------------------------------------------ */

export const ACCESS_SCOPE_LABELS: Record<AccessScope, string> = {
  business: 'Business-wide',
  location: 'Location',
  shop: 'Shop',
  device: 'Specific device',
}

export function effectiveShopIdsForEmployee(biz: BusinessState, emp: Employee): ID[] {
  if (emp.scope === 'business') return biz.shops.map((s) => s.id)
  if (emp.scope === 'location') {
    const locSet = new Set(emp.locationIds)
    return biz.shops.filter((s) => locSet.has(s.locationId)).map((s) => s.id)
  }
  if (emp.scope === 'device') {
    const devSet = new Set(emp.deviceIds)
    return [...new Set(biz.devices.filter((d) => devSet.has(d.id)).map((d) => d.shopId))]
  }
  return emp.shopIds
}

/** Whether the employee's scope grants them access to a specific POS computer */
export function canEmployeeUseDevice(biz: BusinessState, emp: Employee, deviceId: ID): boolean {
  const dev = biz.devices.find((d) => d.id === deviceId)
  if (!dev) return false
  if (emp.scope === 'business') return true
  if (emp.scope === 'location') {
    const shop = biz.shops.find((s) => s.id === dev.shopId)
    return !!shop && emp.locationIds.includes(shop.locationId)
  }
  if (emp.scope === 'device') return emp.deviceIds.includes(deviceId)
  return emp.shopIds.includes(dev.shopId)
}

/**
 * Offline login requires that the device has synchronised employee credentials
 * AFTER the employee account or permissions were last created/updated in Cloud.
 */
export function isEmployeeProvisionedOnDevice(emp: Employee, syncedAt?: ISODate): boolean {
  if (!syncedAt) return false
  return new Date(syncedAt).getTime() >= new Date(emp.credentialsUpdatedAt).getTime()
}

export interface EmployeeSyncStatus {
  syncedDevices: number
  totalDevices: number
  pendingDevices: Device[]
  state: 'synced' | 'partial' | 'pending' | 'no_devices'
}

export function employeeSyncSummary(biz: BusinessState, emp: Employee, activePos?: PosSession): EmployeeSyncStatus {
  const activeDevices = biz.devices.filter((d) => d.status === 'active' && canEmployeeUseDevice(biz, emp, d.id))
  if (!activeDevices.length) {
    return { syncedDevices: 0, totalDevices: 0, pendingDevices: [], state: 'no_devices' }
  }
  const pendingDevices: Device[] = []
  let syncedDevices = 0
  for (const d of activeDevices) {
    const refSync = activePos && d.id === activePos.deviceId ? activePos.configSyncedAt ?? d.lastSyncAt : d.lastSyncAt
    if (isEmployeeProvisionedOnDevice(emp, refSync)) syncedDevices++
    else pendingDevices.push(d)
  }
  const state =
    syncedDevices === activeDevices.length ? 'synced' : syncedDevices > 0 ? 'partial' : 'pending'
  return { syncedDevices, totalDevices: activeDevices.length, pendingDevices, state }
}

/* ------------------------------------------------------------------ */
/* Local Location Network (LAN Gateway) & Connectivity State           */
/* ------------------------------------------------------------------ */

export type NetworkOperatingMode =
  | 'setup_required'
  | 'revoked'
  | 'syncing'
  | 'sync_failed'
  | 'cloud_and_lan'
  | 'cloud_gateway_down'
  | 'cloud_standalone'
  | 'lan_only'
  | 'independent_gateway_down'
  | 'independent'

export interface NetworkStatusSummary {
  mode: NetworkOperatingMode
  /** Short badge label for compact headers */
  shortLabel: string
  /** Clear operational state matching Perus offline-first states */
  headline: string
  detail: string
  tone: 'success' | 'warning' | 'danger' | 'info' | 'neutral'
  internetLabel: 'Connected to cloud' | 'Internet unavailable'
  lanLabel: 'Connected to local network' | 'Local gateway unavailable' | 'No local gateway'
  lanActive: boolean
}

export function resolveNetworkStatus(params: {
  conn: Connectivity
  location?: Location
  setupComplete: boolean
  pendingTx: number
  pendingMovements: number
}): NetworkStatusSummary {
  const { conn, location, setupComplete, pendingTx, pendingMovements } = params
  const hasGateway = !!location?.gateway
  const gatewayConfiguredOnline = hasGateway && location.gateway!.status === 'online'
  const lanActive = hasGateway && gatewayConfiguredOnline && conn.lanAvailable
  const totalPending = pendingTx + pendingMovements

  const internetLabel = conn.online ? 'Connected to cloud' : 'Internet unavailable'
  const lanLabel = !hasGateway
    ? 'No local gateway'
    : lanActive
      ? 'Connected to local network'
      : 'Local gateway unavailable'

  if (!setupComplete) {
    return {
      mode: 'setup_required',
      shortLabel: 'Initial setup required',
      headline: 'Initial setup required',
      detail: 'Connect to Perus Cloud to bind this computer to a business, location and shop.',
      tone: 'info',
      internetLabel,
      lanLabel,
      lanActive: false,
    }
  }
  if (!conn.deviceAuthorised) {
    return {
      mode: 'revoked',
      shortLabel: 'Device not authorised',
      headline: 'Device not authorised',
      detail: 'This computer has been revoked or awaits authorisation in Perus Cloud.',
      tone: 'danger',
      internetLabel,
      lanLabel,
      lanActive: false,
    }
  }
  if (conn.syncStatus === 'syncing') {
    return {
      mode: 'syncing',
      shortLabel: 'Synchronising…',
      headline: 'Synchronising with Perus Cloud',
      detail: 'Uploading queued sales, stock movements and pulling updated shop configuration.',
      tone: 'info',
      internetLabel,
      lanLabel,
      lanActive,
    }
  }
  if (conn.syncStatus === 'failed') {
    return {
      mode: 'sync_failed',
      shortLabel: `Sync failed · ${totalPending} pending`,
      headline: 'Synchronisation failed',
      detail: conn.lastError ?? 'Could not reach Perus Cloud. Local records remain safe on this computer.',
      tone: 'danger',
      internetLabel,
      lanLabel,
      lanActive,
    }
  }
  if (conn.online) {
    if (hasGateway && !lanActive) {
      return {
        mode: 'cloud_gateway_down',
        shortLabel: totalPending > 0 ? `Cloud · ${totalPending} pending · Gateway down` : 'Cloud · Local gateway unavailable',
        headline: 'Connected to cloud · Local gateway unavailable',
        detail: `Cloud sync is online, but ${location.gateway!.name} (${location.gateway!.ip}) cannot be reached on the LAN. Peer sharing is paused.`,
        tone: 'warning',
        internetLabel,
        lanLabel,
        lanActive: false,
      }
    }
    if (lanActive) {
      return {
        mode: 'cloud_and_lan',
        shortLabel: totalPending > 0 ? `Pending sync (${totalPending})` : 'Cloud & Local LAN',
        headline: totalPending > 0 ? 'Connected to cloud · Synchronisation pending' : 'Connected to cloud & local network',
        detail: `Synced with Perus Cloud and sharing live updates via ${location.gateway!.name} (${location.gateway!.ip}).`,
        tone: totalPending > 0 ? 'warning' : 'success',
        internetLabel,
        lanLabel,
        lanActive: true,
      }
    }
    return {
      mode: 'cloud_standalone',
      shortLabel: totalPending > 0 ? `Pending sync (${totalPending})` : 'Connected to cloud',
      headline: totalPending > 0 ? 'Connected to cloud · Synchronisation pending' : 'Connected to cloud',
      detail: 'Direct cloud sync active. No local branch gateway is configured at this location.',
      tone: totalPending > 0 ? 'warning' : 'success',
      internetLabel,
      lanLabel,
      lanActive: false,
    }
  }

  // Internet is unavailable
  if (lanActive) {
    return {
      mode: 'lan_only',
      shortLabel: totalPending > 0 ? `Local LAN · ${totalPending} pending` : 'Local network only',
      headline: 'Local network available, internet unavailable',
      detail: `Connected to ${location.gateway!.name} (${location.gateway!.ip}). Kitchen tickets, orders and local stock projections are shared across this location while Cloud uploads queue safely.`,
      tone: 'warning',
      internetLabel,
      lanLabel,
      lanActive: true,
    }
  }
  if (hasGateway && !lanActive) {
    return {
      mode: 'independent_gateway_down',
      shortLabel: totalPending > 0 ? `Standalone · ${totalPending} queued` : 'Standalone · Gateway unavailable',
      headline: 'Device operating independently · Local gateway unavailable',
      detail: `Neither Perus Cloud nor ${location.gateway!.name} can be reached. This computer continues selling offline using its local database.`,
      tone: 'warning',
      internetLabel,
      lanLabel,
      lanActive: false,
    }
  }
  return {
    mode: 'independent',
    shortLabel: totalPending > 0 ? `Offline · ${totalPending} queued` : 'Operating independently',
    headline: 'Device operating independently',
    detail: 'Internet unavailable. Transactions and stock movements are stored in this computer’s local database and will sync automatically when reconnected.',
    tone: 'warning',
    internetLabel,
    lanLabel,
    lanActive: false,
  }
}

/* ------------------------------------------------------------------ */
/* Inventory Ledger: Cloud Confirmed vs Device Local Projection        */
/* ------------------------------------------------------------------ */

/**
 * Sum of unsynced stock movement deltas for a product (optionally variant)
 * across a set of shop IDs (and optionally restricted to one POS device).
 */
export function pendingMovementDelta(
  biz: BusinessState,
  productId: ID,
  shopIds: Set<ID>,
  variantId?: ID,
  deviceId?: ID,
): number {
  let d = 0
  for (const m of biz.stockMovements) {
    if (!m.sync || m.sync === 'synced') continue
    if (m.productId !== productId) continue
    if (variantId !== undefined && m.variantId !== variantId) continue
    if (!shopIds.has(m.shopId)) continue
    if (deviceId && m.deviceId !== deviceId) continue
    d += m.qty
  }
  return round2(d)
}

/** Local projected balance (includes unsynced local POS movements) */
export function projectedStockForScope(product: Product, shopIds: Set<ID>, variantId?: ID): number {
  if (variantId && product.variants?.length) {
    const v = product.variants.find((x) => x.id === variantId)
    if (!v) return 0
    let s = 0
    for (const id of shopIds) s += v.stock[id] ?? 0
    return round2(s)
  }
  if (product.variants?.length) {
    let s = 0
    for (const v of product.variants) {
      for (const id of shopIds) s += v.stock[id] ?? 0
    }
    return round2(s)
  }
  let s = 0
  for (const id of shopIds) s += product.stock[id] ?? 0
  return round2(s)
}

/**
 * Confirmed Cloud balance = projected balance minus unsynced local device movements.
 * Ensures Cloud never pretends offline device sales have already reconciled centrally.
 */
export function confirmedCloudStockForScope(
  biz: BusinessState,
  product: Product,
  shopIds: Set<ID>,
  variantId?: ID,
): { confirmed: number; pendingDelta: number; projected: number } {
  const projected = projectedStockForScope(product, shopIds, variantId)
  const pendingDelta = pendingMovementDelta(biz, product.id, shopIds, variantId)
  const confirmed = round2(projected - pendingDelta)
  return { confirmed, pendingDelta, projected }
}
