/** What the till downloaded from the cloud, and the shapes the screens show it in. */
import { cents, divide, milli, rateOf, scaled } from '../../../../packages/shared/lib/pricing.ts'
import type { PriceRule, PromotionRule } from '../../../../packages/shared/lib/pricing.ts'
import type { PricingContext } from '../../../../packages/shared/lib/cart.ts'
import type { Db, Row } from './db.ts'
import type { Vault } from './vault.ts'

const LISTS = ['categories', 'tax_classes', 'modifier_groups', 'price_rules', 'promotions', 'customers', 'brands', 'products'] as const
const SINGLES = ['business', 'shop', 'location', 'device', 'components', 'floor', 'providers'] as const

export interface Staff {
  id: string
  name: string
  role: string
  permissions: string[]
  pin_hash: string
  credentials_updated_at: string
}

export interface Lan {
  key: string
  name: string
  host_device: string
  is_host: boolean
  ip: string | null
}

export class Catalogue {
  private db: Db
  private vault: Vault
  version = Date.now()
  business!: Row
  shop!: Row
  location!: Row
  device!: Row
  staff: Staff[] = []
  products = new Map<string, Row>()
  variants = new Map<string, { row: Row; product: Row }>()
  customers = new Map<string, Row>()
  options = new Map<string, Row>()
  categories: Row[] = []
  taxClasses = new Map<string, Row>()
  groups: Row[] = []
  brands = new Map<string, string>()
  components = new Map<string, { component: string; qty: string }[]>()
  pricing!: PricingContext

  constructor(db: Db, vault: Vault) {
    this.db = db
    this.vault = vault
    if (db.kv('business')) this.load()
  }

  /** Store a download. Returns the ids of sales the cloud balance now includes. */
  apply(pull: Row) {
    this.db.tx(() => {
      if (pull.full) this.db.run('DELETE FROM entity')
      for (const kind of LISTS) {
        const part = pull[kind]
        for (const row of part.changed) this.save(kind, row)
        if (part.ids) {
          const keep = new Set<string>(part.ids)
          for (const { id } of this.db.all('SELECT id FROM entity WHERE kind=?', kind)) {
            if (!keep.has(id)) this.db.run('DELETE FROM entity WHERE kind=? AND id=?', kind, id)
          }
        }
      }
      if (pull.full) this.db.run('DELETE FROM stock')
      // A shop can hold a product in several places; the till sells from their sum.
      if (pull.stock_levels.changed.length) {
        const levels = this.db.kv<Record<string, [string, number]>>('levels') ?? {}
        if (pull.full) for (const k of Object.keys(levels)) delete levels[k]
        const touched = new Set<string>()
        for (const l of pull.stock_levels.changed) {
          levels[l.id] = [l.variant, milli(l.on_hand)]
          touched.add(l.variant)
        }
        const sums = new Map<string, number>()
        for (const [variant, n] of Object.values(levels)) if (touched.has(variant)) sums.set(variant, (sums.get(variant) ?? 0) + n)
        for (const [variant, n] of sums) {
          this.db.run('INSERT INTO stock VALUES (?,?) ON CONFLICT(variant) DO UPDATE SET on_hand=excluded.on_hand', variant, n)
        }
        this.db.put('levels', levels)
      }
      for (const k of SINGLES) this.db.put(k, pull[k])
      this.vault.put('staff', pull.employees)
      this.vault.put('lan', pull.lan)
      this.vault.put('fiscal', pull.fiscal)
      this.db.put('cursor', pull.cursor)
    })
    this.load()
  }

  save(kind: (typeof LISTS)[number], row: Row) {
    this.db.run('INSERT INTO entity VALUES (?,?,?) ON CONFLICT DO UPDATE SET data=excluded.data', kind, row.id, JSON.stringify(row))
  }
  private list(kind: string): Row[] {
    return this.db.all('SELECT data FROM entity WHERE kind=?', kind).map((r) => JSON.parse(r.data))
  }

  load() {
    const db = this.db
    for (const k of ['business', 'shop', 'location', 'device'] as const) this[k] = db.kv<Row>(k)!
    this.staff = this.vault.get<Staff[]>('staff') ?? []
    this.products = new Map(this.list('products').map((p) => [p.id, p]))
    this.variants = new Map()
    for (const p of this.products.values()) for (const v of p.variants) this.variants.set(v.id, { row: v, product: p })
    this.customers = new Map(this.list('customers').map((c) => [c.id, c]))
    this.categories = this.list('categories').sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name))
    this.taxClasses = new Map(this.list('tax_classes').map((t) => [t.id, t]))
    this.groups = this.list('modifier_groups')
    this.options = new Map(this.groups.flatMap((g) => g.options.map((o: Row) => [o.id, { ...o, group: g }] as const)))
    this.brands = new Map(this.list('brands').map((b) => [b.id, b.name]))
    this.components = new Map()
    for (const c of db.kv<Row[]>('components') ?? []) {
      this.components.set(c.parent, [...(this.components.get(c.parent) ?? []), { component: c.component, qty: c.qty }])
    }
    const variants: PricingContext['variants'] = {}
    const single: PricingContext['single'] = {}
    for (const p of this.products.values()) {
      const live = p.variants.filter((v: Row) => v.is_active)
      for (const v of p.variants) {
        variants[v.id] = { product: p.id, category: p.category, price: cents(v.price), rate: this.tax(p).rate }
      }
      if (live.length === 1) single[p.id] = live[0].id
    }
    this.pricing = {
      shop: this.shop.id, inclusive: this.business.prices_include_tax, variants, single,
      rules: this.list('price_rules') as PriceRule[], promotions: this.list('promotions') as PromotionRule[],
    }
    this.version++
  }

  tax(product: Row): { kind: string; rate: number } {
    const t = product.tax_class && this.taxClasses.get(product.tax_class)
    return t ? { kind: t.kind, rate: rateOf(t.rate) } : { kind: 'standard', rate: rateOf(this.business.tax_rate) }
  }

  /** Stock-holding variants used up by selling `qty` (thousandths), as on the server */
  explode(variant: string, qty: number, options: string[] = []): Map<string, number> {
    const needs = new Map<string, number>()
    const times = (q: number, factor: string) => divide(BigInt(q) * BigInt(scaled(factor, 6)), 1_000_000n)
    const walk = (id: string, q: number, depth = 0) => {
      const v = this.variants.get(id)
      if (!v || depth > 8) return
      if (v.product.kind === 'composite') for (const c of this.components.get(id) ?? []) walk(c.component, times(q, c.qty), depth + 1)
      else if (v.product.track_stock) needs.set(id, (needs.get(id) ?? 0) + q)
    }
    walk(variant, qty)
    for (const id of options) {
      const o = this.options.get(id)
      if (o?.variant) walk(o.variant, times(qty, String(o.variant_qty)))
    }
    return needs
  }

  /** Cloud balance, plus what the cloud does not know yet */
  stock() {
    const cloud: Record<string, number> = {}
    const local: Record<string, number> = {}
    const pending: Record<string, number> = {}
    for (const r of this.db.all('SELECT variant, on_hand FROM stock')) cloud[r.variant] = local[r.variant] = r.on_hand / 1000
    for (const r of this.db.all('SELECT variant, sum(qty) AS q FROM movement WHERE settled=0 GROUP BY variant')) {
      pending[r.variant] = r.q / 1000
      local[r.variant] = Math.round(((local[r.variant] ?? 0) + r.q / 1000) * 1000) / 1000
    }
    return { cloud, local, pending }
  }
  onHand(variant: string): number {
    const c = this.db.get('SELECT on_hand FROM stock WHERE variant=?', variant)?.on_hand ?? 0
    return c + (this.db.get('SELECT sum(qty) AS q FROM movement WHERE settled=0 AND variant=?', variant)?.q ?? 0)
  }

  /** The slow-changing half of what the screens show, in their shapes */
  view() {
    const b = this.business
    const shopId = this.shop.id
    const money = (v: unknown) => cents(v as string) / 100
    return {
      version: this.version,
      pricing: this.pricing,
      business: {
        id: b.id, industry: b.industry, name: b.name, legalName: b.legal_name || b.name, code: b.code, tagline: b.tagline,
        email: b.email, phone: b.phone, address: b.address, city: b.city, country: b.country, timezone: b.timezone,
        vatNumber: b.vat_number, tin: b.tin, baseCurrency: 'USD', zigRate: Number(b.zig_rate), taxRate: Number(b.tax_rate),
        pricesIncludeTax: b.prices_include_tax, enabledPayments: b.enabled_payments, receiptFooter: b.receipt_footer,
        settings: {
          deliveryEnabled: b.delivery_enabled, cleaningStatusEnabled: b.cleaning_status_enabled,
          requireManagerForRefund: b.require_manager_for_refund,
          requireManagerForDiscountAbove: Number(b.require_manager_for_discount_above),
          allowNegativeStock: b.allow_negative_stock, autoPrintReceipt: b.auto_print_receipt,
          lowStockEmailAlerts: b.low_stock_email_alerts, unverifiedWallets: b.allow_unverified_wallet_payments,
        },
      },
      location: this.location,
      shop: this.shop,
      device: this.device,
      employees: this.staff.map((e) => ({ id: e.id, name: e.name, role: e.role, permissions: e.permissions })),
      categories: this.categories.map((c) => ({ id: c.id, name: c.name, color: c.color || '#64748b' })),
      modifierGroups: this.groups.map((g) => ({
        id: g.id, name: g.name, selection: g.multiple ? 'multiple' : 'single', required: g.required,
        options: g.options.map((o: Row) => ({ id: o.id, name: o.name, price: money(o.price) })),
      })),
      products: [...this.products.values()].map((p) => {
        const live = p.variants.filter((v: Row) => v.is_active)
        const first = live[0] ?? p.variants[0]
        const many = live.length > 1 || !!(first?.size || first?.color)
        return {
          id: p.id, name: p.name, categoryId: p.category ?? '', sku: first?.sku ?? '', barcode: first?.barcode || undefined,
          description: p.description || undefined, price: money(first?.price), cost: 0, unit: p.unit, stock: {},
          reorderLevel: Number(first?.reorder_level ?? 0), reorderQty: Number(first?.reorder_qty ?? 0),
          image: p.image ? `/media-cache?path=${encodeURIComponent(p.image)}` : undefined, trackStock: p.track_stock && p.kind !== 'composite', trackSerials: p.track_serials,
          active: p.is_active && live.length > 0, brand: p.brand ? this.brands.get(p.brand) : undefined,
          modifierGroupIds: p.modifier_groups, isIngredient: !p.sellable, prepStation: p.prep_station || undefined,
          soldByWeight: p.sold_by_weight, productOrigin: p.origin, stockVariant: many ? undefined : first?.id,
          ...(many && {
            variants: live.map((v: Row) => ({
              id: v.id, size: v.size, color: v.color, sku: v.sku, barcode: v.barcode ?? '', price: money(v.price), stock: {},
            })),
            sizes: [...new Set(live.map((v: Row) => v.size).filter(Boolean))],
            colors: [...new Set(live.map((v: Row) => v.color).filter(Boolean))],
          }),
        }
      }),
      customers: [...this.customers.values()].filter((c) => c.is_active !== false).map((c) => ({
        id: c.id, name: c.name, phone: c.phone ?? '', email: c.email || undefined, loyaltyPoints: c.loyalty_points ?? 0,
        priceList: c.price_list ?? undefined, creditEnabled: !!c.credit_enabled, balance: money(c.balance ?? 0),
        totalSpent: 0, visits: 0, createdAt: c.created_at ?? '', notes: c.notes || undefined,
      })),
      floor: (this.db.kv<Row[]>('floor') ?? []).map((a) => ({
        area: a.name,
        tables: a.tables.map((t: Row) => ({ id: t.id, label: t.label, seats: t.seats, shape: t.shape, x: t.x, y: t.y, w: t.w, h: t.h })),
        shopId,
      })),
    }
  }
}
