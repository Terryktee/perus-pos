/* ------------------------------------------------------------------ */
/* Perus — domain types shared by the cloud and the till's screens      */
/* ------------------------------------------------------------------ */

export type Industry = 'retail' | 'restaurant' | 'boutique'

export type ID = string
/** ISO 8601 timestamp */
export type ISODate = string

export type PaymentMethod = 'cash_usd' | 'cash_zig' | 'ecocash' | 'innbucks' | 'card' | 'bank' | 'account' | 'loyalty'

export type Unit = 'each' | 'kg' | 'g' | 'litre' | 'ml' | 'pack' | 'dozen' | 'portion' | 'bottle'

export type Role = 'owner' | 'manager' | 'supervisor' | 'cashier' | 'waiter' | 'kitchen' | 'stock_clerk'

export type Permission =
  | 'pos.sell'
  | 'pos.discount'
  | 'pos.refund'
  | 'pos.void'
  | 'pos.cash_out'
  | 'pos.open_till'
  | 'pos.price_override'
  | 'pos.credit_sale'
  | 'pos.approve'
  | 'pos.kitchen'
  | 'cloud.view_reports'
  | 'cloud.manage_products'
  | 'cloud.manage_inventory'
  | 'cloud.manage_employees'
  | 'cloud.manage_devices'
  | 'cloud.manage_settings'
  | 'cloud.manage_customers'
  | 'cloud.manage_purchasing'
  | 'cloud.manage_payments'
  | 'cloud.manage_messaging'
  | 'cloud.manage_integrations'
  | 'cloud.view_audit'
  | 'cloud.manage_fiscalisation'
  | 'cloud.manage_subscription'
  | 'cloud.manage_intelligence'

export interface Business {
  id: ID
  industry: Industry
  name: string
  legalName: string
  /** Short code used in receipt numbers, e.g. KFM */
  code: string
  tagline: string
  email: string
  phone: string
  address: string
  city: string
  country: string
  timezone?: string
  vatNumber: string
  tin: string
  baseCurrency: 'USD'
  /** ZiG per 1 USD, set by the business */
  zigRate: number
  taxRate: number
  pricesIncludeTax: boolean
  enabledPayments: PaymentMethod[]
  receiptFooter: string
  settings: {
    deliveryEnabled: boolean
    cleaningStatusEnabled: boolean
    requireManagerForRefund: boolean
    requireManagerForDiscountAbove: number
    allowNegativeStock: boolean
    autoPrintReceipt: boolean
    lowStockEmailAlerts: boolean
    /** Accept wallet payments on the cashier's word, without a confirmed payment request */
    unverifiedWallets?: boolean
  }
}

/* ---------------- Business hierarchy ----------------
 * BUSINESS → LOCATIONS → SHOPS → POS DEVICES
 * A Location is a physical site (e.g. "Bulawayo — Fife Street").
 * A Shop is an operational unit inside a location that owns stock, tills,
 * transactions and devices (e.g. "Shop 2 — Butchery").
 * A Device is one computer bound to exactly one shop.
 */

/** On-site branch server that lets the computers at one location share data over the LAN */
export interface LocalGateway {
  id: ID
  name: string
  hardwareId: string
  /** LAN address shown to support staff */
  ip: string
  status: 'online' | 'offline'
  lastSeenAt?: ISODate
  version: string
}

export interface Location {
  id: ID
  name: string
  code: string
  city: string
  address: string
  phone: string
  managerId?: ID
  status: 'active' | 'inactive'
  /** Optional local gateway. Without one, every device at the location operates standalone when offline. */
  gateway?: LocalGateway
}

export interface Shop {
  id: ID
  locationId: ID
  name: string
  code: string
  /** Operational type label, e.g. "Supermarket", "Butchery", "Café", "Boutique" */
  kind: string
  city: string
  /** Unit / floor within the location */
  address: string
  phone: string
  managerId?: ID
  isMain: boolean
  openingHours: string
  status: 'active' | 'inactive'
}

export interface Category {
  id: ID
  name: string
  /** Hex tint used for POS tiles */
  color: string
}

export interface ProductVariant {
  id: ID
  size: string
  color: string
  sku: string
  barcode: string
  /** Stock per shop id */
  stock: Record<ID, number>
  /** Optional per-variant price */
  price?: number
}

export interface ModifierOption {
  id: ID
  name: string
  price: number
}

export interface ModifierGroup {
  id: ID
  name: string
  /** single = radio, multiple = checkbox */
  selection: 'single' | 'multiple'
  required: boolean
  options: ModifierOption[]
}

export interface IngredientRef {
  productId: ID
  qty: number
  unit: Unit
}

export interface GlobalProductVariant {
  id: ID
  size: string
  color: string
  sku: string
  barcode?: string
}

export interface GlobalCatalogueProduct {
  id: ID
  name: string
  brand?: string
  description?: string
  categoryId: ID
  image?: string
  barcode?: string
  manufacturerReference?: string
  unit: Unit
  size?: string
  variants?: GlobalProductVariant[]
  attributes?: Record<string, string>
  status: 'active' | 'archived'
}

export interface BusinessInventoryRecord {
  id: ID
  catalogueProductId?: ID
  productId: ID
  sku: string
  buyingPrice: number
  sellingPrice: number
  openingQuantity: number
  currentStock: number
  reorderLevel: number
  supplierId?: ID
  locationId?: ID
  shopId: ID
  unit: Unit
  taxRate?: number
}

export interface Product {
  id: ID
  /** Shared-catalogue link; commercial values and stock remain business-owned. */
  catalogueProductId?: ID
  productOrigin?: 'catalogue' | 'custom'
  name: string
  categoryId: ID
  sku: string
  barcode?: string
  description?: string
  price: number
  cost: number
  unit: Unit
  /** Stock per shop id (non-variant products) */
  stock: Record<ID, number>
  reorderLevel: number
  reorderQty: number
  supplierId?: ID
  /** Path under /public or undefined (renders generated thumb) */
  image?: string
  trackStock: boolean
  active: boolean
  /** Boutique */
  variants?: ProductVariant[]
  sizes?: string[]
  colors?: string[]
  brand?: string
  /** Restaurant */
  modifierGroupIds?: ID[]
  ingredients?: IngredientRef[]
  /** Restaurant: item is a stock ingredient, not sold on menu */
  isIngredient?: boolean
  prepStation?: 'kitchen' | 'bar' | 'grill'
  /** Retail: sold by weight at the till */
  soldByWeight?: boolean
  trackSerials?: boolean
  /** Set when the product has one variant only */
  stockVariant?: ID
}

export interface Customer {
  id: ID
  name: string
  phone: string
  email?: string
  loyaltyPoints: number
  totalSpent: number
  visits: number
  lastVisit?: ISODate
  notes?: string
  createdAt: ISODate
  priceList?: ID
  creditEnabled?: boolean
  /** Owed on account */
  balance?: number
}

export interface Supplier {
  id: ID
  name: string
  contactName: string
  phone: string
  email: string
  address: string
  paymentTerms: string
  categories: string[]
  balanceOwed: number
}

/** Level at which an employee's role applies */
export type AccessScope = 'business' | 'location' | 'shop' | 'device'

export interface Employee {
  id: ID
  name: string
  role: Role
  email: string
  phone: string
  /** Scope of the role assignment */
  scope: AccessScope
  /** Locations the employee is assigned to (scope = location) */
  locationIds: ID[]
  /** Effective shops the employee can work in — materialised from scope for fast filtering */
  shopIds: ID[]
  /** Specific computers (scope = device), e.g. a kitchen-only screen */
  deviceIds: ID[]
  status: 'active' | 'invited' | 'suspended'
  permissions: Permission[]
  hiredAt: ISODate
  lastActive?: ISODate
  /**
   * When the account, PIN or permissions last changed in Perus Cloud.
   * A device can only authenticate this employee offline once it has
   * synchronised configuration after this timestamp.
   */
  credentialsUpdatedAt: ISODate
}

export type DeviceStatus = 'active' | 'pending' | 'revoked'
export type DeviceKind = 'pos' | 'kds' | 'back_office'
export type LanState = 'connected' | 'unavailable' | 'not_configured'

export interface Device {
  id: ID
  name: string
  kind: DeviceKind
  /** Hardware identifier shown during authorisation */
  hardwareId: string
  shopId: ID
  status: DeviceStatus
  platform: 'Windows' | 'Linux' | 'macOS'
  appVersion: string
  registeredAt: ISODate
  registeredBy?: ID
  lastSeenAt?: ISODate
  lastSyncAt?: ISODate
  pendingTransactions: number
  pendingStockMovements: number
  /** Pairing code while pending */
  pairingCode?: string
  /** Internet reachability as last reported */
  online: boolean
  /** Local gateway reachability as last reported */
  lan: LanState
  localDb: { status: 'healthy' | 'attention'; sizeMb: number; schema: string }
  syncHistory: SyncLogEntry[]
}

export type SyncState = 'synced' | 'pending' | 'failed'

export interface Discount {
  type: 'percent' | 'amount'
  value: number
  reason?: string
}

export interface SelectedModifier {
  groupId: ID
  optionId: ID
  name: string
  price: number
}

export interface CartLine {
  id: ID
  productId: ID
  variantId?: ID
  name: string
  /** e.g. "M · Navy" */
  variantLabel?: string
  sku: string
  unit: Unit
  unitPrice: number
  qty: number
  discount?: Discount
  modifiers?: SelectedModifier[]
  note?: string
  /** Keep `unitPrice`, such as the price when a guest ordered */
  locked?: boolean
  serials?: string[]
  /** What was charged, in cents. Only on recorded sales. */
  c?: { qty: number; unit: number; gross: number; net: number; tax: number; total: number; rate: number; kind: string }
  promotion?: string
}

export interface Payment {
  method: PaymentMethod
  /** Amount applied to the sale in USD */
  amount: number
  /** Cash tendered in the payment currency (cash only) */
  tendered?: number
  currency: 'USD' | 'ZiG'
  reference?: string
  /** A payment confirmed by the provider */
  intent?: ID
}

/** What ZIMRA needs on the receipt */
export interface FiscalDetails {
  label: string
  environment: 'test' | 'production'
  deviceId: number
  serialNo: string
  dayNo: number
  counter: number
  globalNo: number
  date: string
  url: string
  code: string
  verifyAt: string
  taxpayer: { name: string; tin: string; vat?: string; branch?: string; address?: Record<string, string> }
  taxes: { taxID: number; taxCode?: string; taxPercent?: number; taxAmount: number; salesAmountWithTax: number }[]
  credits?: { invoiceNo: string; globalNo: number; deviceId: number; date: string }
}

export type OrderType = 'dine_in' | 'takeaway' | 'collection' | 'delivery'

export type TransactionKind = 'sale' | 'refund' | 'void' | 'exchange'

export interface Transaction {
  id: ID
  /** Human receipt number e.g. KFM-HRE-004211 */
  number: string
  kind: TransactionKind
  shopId: ID
  deviceId: ID
  cashierId: ID
  tillSessionId?: ID
  createdAt: ISODate
  lines: CartLine[]
  cartDiscount?: Discount
  subtotal: number
  discountTotal: number
  tax: number
  total: number
  payments: Payment[]
  change: number
  customerId?: ID
  status: 'completed' | 'voided' | 'refunded' | 'partially_refunded'
  /** For refunds / exchanges: original transaction id */
  refOf?: ID
  reason?: string
  orderType?: OrderType
  tableId?: ID
  orderId?: ID
  sync: SyncState
  syncedAt?: ISODate
  syncError?: string
  /** Shared with the other computers at this location through the local gateway (not yet in Cloud) */
  relayedAt?: ISODate
  /** Receipt number of the original sale */
  refNumber?: string
  cashierName?: string
  deviceName?: string
  changeCurrency?: 'USD' | 'ZiG'
  /** Change in `changeCurrency` */
  changeValue?: number
  /** Quantity already given back, by line id */
  returned?: Record<ID, number>
  inclusive?: boolean
  fiscal?: FiscalDetails
}

export interface HeldSale {
  id: ID
  label: string
  lines: CartLine[]
  cartDiscount?: Discount
  customerId?: ID
  cashierId: ID
  createdAt: ISODate
}

/* ---------------- Restaurant ---------------- */

export type TableStatus = 'available' | 'occupied' | 'reserved' | 'cleaning'

export interface RestaurantTable {
  id: ID
  label: string
  area: string
  seats: number
  shape: 'square' | 'round' | 'rect'
  /** Grid position on floor plan (12-col grid) */
  x: number
  y: number
  w: number
  h: number
  status: TableStatus
  orderId?: ID
  reservation?: { name: string; time: string; guests: number }
}

export type KitchenStatus = 'new' | 'preparing' | 'ready' | 'completed'

export interface OrderItem extends CartLine {
  /** Kitchen ticket id this item was sent on. Undefined = not yet sent */
  ticketId?: ID
  status: 'draft' | KitchenStatus
  course?: 'starter' | 'main' | 'dessert' | 'drink'
}

export interface KitchenTicket {
  id: ID
  number: number
  orderId: ID
  createdAt: ISODate
  status: KitchenStatus
  itemIds: ID[]
  startedAt?: ISODate
  readyAt?: ISODate
  completedAt?: ISODate
}

export interface RestaurantOrder {
  id: ID
  number: number
  type: OrderType
  tableId?: ID
  guests?: number
  customerId?: ID
  customerName?: string
  customerPhone?: string
  deliveryAddress?: string
  waiterId: ID
  items: OrderItem[]
  tickets: KitchenTicket[]
  cartDiscount?: Discount
  createdAt: ISODate
  status: 'open' | 'paid' | 'cancelled'
  transactionId?: ID
  note?: string
}

/* ---------------- Inventory & purchasing ---------------- */

export type StockMovementType =
  | 'sale'
  | 'refund'
  | 'adjustment'
  | 'purchase_received'
  | 'transfer_in'
  | 'transfer_out'
  | 'wastage'
  | 'stock_take'

export interface StockMovement {
  id: ID
  productId: ID
  variantId?: ID
  shopId: ID
  type: StockMovementType
  /** Signed quantity change */
  qty: number
  balanceAfter: number
  reference?: string
  reason?: string
  userId: ID
  createdAt: ISODate
  /** Computer that recorded the movement. Undefined = recorded directly in Perus Cloud. */
  deviceId?: ID
  /**
   * Device-recorded movements stay 'pending' until uploaded. The Cloud stock
   * balance only includes synced movements; a device's local projection
   * includes its own pending movements on top. Undefined = synced.
   */
  sync?: SyncState
}

export interface PurchaseOrderLine {
  productId: ID
  variantId?: ID
  qtyOrdered: number
  qtyReceived: number
  unitCost: number
}

export interface PurchaseOrder {
  id: ID
  number: string
  supplierId: ID
  shopId: ID
  status: 'draft' | 'sent' | 'partially_received' | 'received' | 'cancelled'
  lines: PurchaseOrderLine[]
  createdAt: ISODate
  expectedAt?: ISODate
  receivedAt?: ISODate
  createdBy: ID
  notes?: string
}

export interface StockTransfer {
  id: ID
  number: string
  fromShopId: ID
  toShopId: ID
  status: 'draft' | 'in_transit' | 'received' | 'cancelled'
  lines: { productId: ID; variantId?: ID; qty: number }[]
  createdAt: ISODate
  receivedAt?: ISODate
  createdBy: ID
}

export interface Expense {
  id: ID
  date: ISODate
  shopId: ID
  category: string
  description: string
  amount: number
  method: PaymentMethod
  supplierId?: ID
  recordedBy: ID
}

/* ---------------- Cash management ---------------- */

export interface CashMovement {
  id: ID
  type: 'pay_in' | 'pay_out' | 'cash_refund' | 'cash_sale' | 'float'
  currency: 'USD' | 'ZiG'
  /** Signed: money leaving the drawer is negative */
  amount: number
  reason: string
  createdAt: ISODate
  userId: ID
  transactionId?: ID
}

export interface Cash {
  USD: number
  ZiG: number
}

export interface TillSession {
  id: ID
  tillName: string
  shopId: ID
  deviceId: ID
  cashierId: ID
  openedAt: ISODate
  closedAt?: ISODate
  movements: CashMovement[]
  expected: Cash
  /** Counted at close */
  counted?: Cash
  variance?: Cash
  denominations?: Record<string, number>
  status: 'open' | 'closed'
  closingNote?: string
  sync: SyncState
}

/* ---------------- Analytics ---------------- */

export type DatePreset = 'today' | 'yesterday' | '7d' | '30d' | 'custom'

export interface DateRange {
  preset: DatePreset
  /** yyyy-mm-dd inclusive */
  from: string
  to: string
}

/* ---------------- Connectivity ---------------- */

export type SyncStatus = 'idle' | 'syncing' | 'completed' | 'failed'

export interface SyncLogEntry {
  id: ID
  at: ISODate
  status: 'success' | 'failed' | 'info'
  message: string
  count?: number
}

export interface Connectivity {
  /** Internet / Perus Cloud reachability for this computer */
  online: boolean
  /** Local location gateway reachable over the LAN */
  lanAvailable: boolean
  syncStatus: SyncStatus
  lastSyncAt?: ISODate
  lastError?: string
  /** False once Perus Cloud has revoked this device */
  deviceAuthorised: boolean
  log: SyncLogEntry[]
}

/* ---------------- Aggregate state ---------------- */

export interface BusinessState {
  business: Business
  locations: Location[]
  shops: Shop[]
  categories: Category[]
  products: Product[]
  modifierGroups: ModifierGroup[]
  customers: Customer[]
  suppliers: Supplier[]
  employees: Employee[]
  devices: Device[]
  purchaseOrders: PurchaseOrder[]
  stockMovements: StockMovement[]
  transfers: StockTransfer[]
  expenses: Expense[]
  transactions: Transaction[]
  heldSales: HeldSale[]
  tables: RestaurantTable[]
  orders: RestaurantOrder[]
  tillSessions: TillSession[]
  /** Counters for human-readable numbers */
  counters: { receipt: number; order: number; ticket: number; po: number; transfer: number }
}

export interface PosSession {
  /** False until first-launch device setup + initial sync completes on this computer */
  setupComplete: boolean
  /** Device id of "this" desktop POS */
  deviceId: ID
  shopId: ID
  /** Last successful configuration download (employees, permissions, catalogue, prices) */
  configSyncedAt?: ISODate
  cashierId?: ID
  tillSessionId?: ID
}
