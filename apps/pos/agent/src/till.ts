/** The till: who is signed in, the cash drawer, and every sale, refund and void. Works without any network. */
import { randomUUID } from 'node:crypto'
import { priceCart } from '../../../../packages/shared/lib/cart.ts'
import type { DraftLine } from '../../../../packages/shared/lib/cart.ts'
import { cents, divide, milli, moneyText, portion, qtyText, rateOf } from '../../../../packages/shared/lib/pricing.ts'
import { Catalogue } from './catalogue.ts'
import type { Staff } from './catalogue.ts'
import type { Db, Row } from './db.ts'
import { Refused } from './errors.ts'
import { pinMatches } from './pin.ts'
import type { Vault } from './vault.ts'

const CASH: Record<string, 'USD' | 'ZiG'> = { cash_usd: 'USD', cash_zig: 'ZiG' }
const WALLETS = new Set(['ecocash', 'innbucks'])
const FRACTIONAL = new Set(['kg', 'g', 'litre', 'ml'])
const NEEDED: Record<string, string> = {
  discount: 'pos.discount', refund: 'pos.refund', void: 'pos.void', credit_sale: 'pos.credit_sale', cash_out: 'pos.cash_out',
}

export interface Approver {
  employeeId: string
  pin: string
}
export interface PaymentInput {
  method: string
  amount: number
  tendered?: number
  reference?: string
  intent?: string
}
export interface LineInput extends DraftLine {
  id?: string
  note?: string
  modifiers?: { optionId: string; groupId: string; name: string; price: number }[]
  serials?: string[]
}
export interface SaleInput {
  clientId?: string
  lines: LineInput[]
  cartDiscount?: Row
  payments: PaymentInput[]
  changeMethod?: 'cash_usd' | 'cash_zig'
  customerId?: string
  /** What the cashier saw. The sale is refused if it is not what the till charges. */
  expectedTotal?: number
  confirmStock?: boolean
  approver?: Approver
  note?: string
  orderType?: string
  orderId?: string
  tableId?: string
}
export interface ReturnInput {
  clientId?: string
  originalId: string
  lines: { lineId: string; qty: number; restock?: boolean }[]
  reason: string
  method: string
  reference?: string
  approver?: Approver
  note?: string
}

export interface FiscalHook {
  /** Signs a receipt inside the sale's own transaction, or throws to refuse the sale */
  issue(sale: Row, original?: Row): Row | undefined
}

export class Till {
  db: Db
  vault: Vault
  cat: Catalogue
  session?: { employee: Staff; at: string; tokens?: Row }
  fiscal?: FiscalHook
  /** Cloud time minus this computer's */
  skew: () => number = () => 0
  online: () => boolean = () => false
  changed: () => void = () => {}
  pushSoon: () => void = () => {}

  constructor(db: Db, vault: Vault) {
    this.db = db
    this.vault = vault
    this.cat = new Catalogue(db, vault)
  }

  now() {
    return new Date(Date.now() + this.skew()).toISOString()
  }
  log(level: 'success' | 'failed' | 'info', message: string, count?: number) {
    this.db.run('INSERT INTO log (at,level,message,count) VALUES (?,?,?,?)', this.now(), level, message.slice(0, 500), count ?? null)
    this.db.run('DELETE FROM log WHERE id <= (SELECT max(id) FROM log) - 500')
  }

  // -------------------------------------------------------------- people

  private checkPin(id: string, pin: string): Staff {
    const key = `pin:${id}`
    const tries = this.db.kv<{ n: number; until: number }>(key) ?? { n: 0, until: 0 }
    if (tries.until > Date.now()) {
      throw new Refused('pin_locked', `Too many wrong PINs. Try again in ${Math.ceil((tries.until - Date.now()) / 60_000)} minutes.`, {}, 401)
    }
    const who = this.cat.staff.find((e) => e.id === id)
    if (who && /^\d{4,8}$/.test(pin) && pinMatches(pin, who.pin_hash)) {
      this.db.put(key, null)
      return who
    }
    const n = tries.n + 1
    this.db.put(key, n >= 5 ? { n: 0, until: Date.now() + 15 * 60_000 } : { n, until: 0 })
    throw new Refused('invalid_credentials', 'That PIN is not right.', { left: Math.max(5 - n, 0) }, 401)
  }
  signIn(employeeId: string, pin: string) {
    const employee = this.checkPin(employeeId, pin)
    this.session = { employee, at: this.now() }
    this.changed()
    return employee
  }
  signOut() {
    this.session = undefined
    this.changed()
  }
  me(permission?: string | string[]): Staff {
    // Re-read on every action, so someone suspended in the cloud loses access at the next sync.
    const id = this.session?.employee.id
    const who = id && this.cat.staff.find((e) => e.id === id)
    if (!who) {
      this.session = undefined
      throw new Refused('sign_in', 'Sign in to continue.', {}, 401)
    }
    if (permission && ![permission].flat().some((p) => who.permissions.includes(p))) {
      throw new Refused('permission_denied', 'You are not allowed to do this. Ask a supervisor.', { permission }, 403)
    }
    return who
  }
  private approve(who: Staff, actions: string[], approver?: Approver): string | undefined {
    if (!actions.length) return
    if (!approver) {
      throw new Refused('approval_required', `A supervisor must approve this ${actions[0]!.replace('_', ' ')}.`, { actions }, 403)
    }
    const boss = this.checkPin(approver.employeeId, approver.pin)
    if (boss.id === who.id || !['pos.approve', ...actions.map((a) => NEEDED[a]!)].every((p) => boss.permissions.includes(p))) {
      throw new Refused('approver_not_allowed', `${boss.name} cannot approve this.`, { actions }, 403)
    }
    return boss.id
  }

  // -------------------------------------------------------------- outbox

  /** Queue something for the cloud. Call inside the transaction that makes it true. */
  queue(type: string, payload: Row, employee: string, at: string, ref: string | null = null, id: string = randomUUID()) {
    this.db.run('INSERT INTO outbox (id,type,ref,payload,employee,at) VALUES (?,?,?,?,?,?)', id, type, ref, JSON.stringify(payload), employee, at)
    return id
  }
  tell(kind: string, body: Row, id: string = randomUUID()) {
    if (this.vault.get('lan')) this.db.run('INSERT INTO lan_out (id,kind,body) VALUES (?,?,?)', id, kind, JSON.stringify(body))
  }
  private done<T>(value: T): T {
    this.pushSoon()
    this.changed()
    return value
  }

  // -------------------------------------------------------------- cash drawer

  shift(): Row | undefined {
    const row = this.db.get("SELECT data FROM shift WHERE status='open'")
    return row && JSON.parse(row.data)
  }
  private cash(shift: string, type: string, currency: string, amount: number, reason: string, employee: string, at: string, sale: string | null = null) {
    const id = randomUUID()
    this.db.run('INSERT INTO cash VALUES (?,?,?,?,?,?,?,?,?)', id, shift, type, currency, amount, reason, employee, sale, at)
    return id
  }
  expected(shift: string): { USD: number; ZiG: number } {
    const out = { USD: 0, ZiG: 0 }
    for (const r of this.db.all('SELECT currency, sum(amount) AS v FROM cash WHERE shift=? GROUP BY currency', shift)) {
      out[r.currency as 'USD' | 'ZiG'] = r.v
    }
    return out
  }
  openShift(floats: { USD?: number; ZiG?: number }, name?: string) {
    const who = this.me('pos.open_till')
    if (this.shift()) throw new Refused('shift_open', 'This till is already open.')
    const at = this.now()
    const id = randomUUID()
    const till = { id, tillName: name?.trim() || this.cat.device.name, cashierId: who.id, openedAt: at }
    const amounts = (['USD', 'ZiG'] as const).map((c) => [c, cents(floats[c] ?? 0)] as const)
    if (amounts.some(([, v]) => v < 0)) throw new Refused('invalid_amount', 'A float cannot be negative.')
    this.db.tx(() => {
      this.db.run('INSERT INTO shift VALUES (?,?,?,?)', id, 'open', at, JSON.stringify(till))
      for (const [c, v] of amounts) if (v) this.cash(id, 'float', c, v, 'Opening float', who.id, at)
      this.queue('shift.open', {
        client_id: id, till_name: till.tillName, floats: Object.fromEntries(amounts.map(([c, v]) => [c, moneyText(v)])),
      }, who.id, at, id)
    })
    return this.done(till)
  }
  moveCash(input: { type: 'pay_in' | 'pay_out'; currency?: 'USD' | 'ZiG'; amount: number; reason: string; approver?: Approver }) {
    const who = this.me('pos.open_till')
    const shift = this.shift()
    if (!shift) throw new Refused('no_open_shift', 'Open the till first: press “Open till” at the top and enter the cash you start with.')
    const currency = input.currency ?? 'USD'
    const amount = cents(input.amount)
    const reason = input.reason?.trim()
    if (amount <= 0) throw new Refused('invalid_amount', 'Enter an amount.')
    if (!reason) throw new Refused('reason_required', 'Say what the cash is for.')
    const out = input.type === 'pay_out'
    if (out && amount > this.expected(shift.id)[currency]) throw new Refused('insufficient_cash', 'There is not that much cash in the drawer.')
    const boss = this.approve(who, out && !who.permissions.includes('pos.cash_out') ? ['cash_out'] : [], input.approver)
    const at = this.now()
    this.db.tx(() => {
      const id = this.cash(shift.id, input.type, currency, out ? -amount : amount, reason, who.id, at)
      this.queue('cash.move', { client_id: id, type: input.type, currency, amount: moneyText(amount), reason, ...(boss && { approver: boss }) }, who.id, at, shift.id)
    })
    return this.done({ ok: true })
  }
  closeShift(input: { counted: { USD?: number; ZiG?: number }; denominations?: Record<string, number>; note?: string }) {
    const who = this.me('pos.open_till')
    const shift = this.shift()
    if (!shift) throw new Refused('no_open_shift', 'The till is not open.')
    if (shift.cashierId !== who.id && !who.permissions.includes('pos.approve')) {
      throw new Refused('permission_denied', 'Only the cashier who opened the drawer, or a supervisor, can close it.', {}, 403)
    }
    const expected = this.expected(shift.id)
    for (const c of ['USD', 'ZiG'] as const) {
      if (expected[c] && input.counted[c] === undefined) throw new Refused('count_required', `Count the ${c} cash in the drawer.`)
    }
    const at = this.now()
    const counted = { USD: cents(input.counted.USD ?? 0), ZiG: cents(input.counted.ZiG ?? 0) }
    const closed = {
      ...shift, closedAt: at, closedBy: who.id, denominations: input.denominations ?? {}, closingNote: input.note?.trim() || undefined,
      expected, counted, variance: { USD: counted.USD - expected.USD, ZiG: counted.ZiG - expected.ZiG },
    }
    this.db.tx(() => {
      this.db.run("UPDATE shift SET status='closed', data=? WHERE id=?", JSON.stringify(closed), shift.id)
      const whole = Object.fromEntries(Object.entries(input.denominations ?? {}).filter(([, n]) => Number.isInteger(n) && n > 0))
      this.queue('shift.close', {
        shift_client_id: shift.id, counted: { USD: moneyText(counted.USD), ZiG: moneyText(counted.ZiG) }, denominations: whole, note: closed.closingNote ?? '',
      }, who.id, at, shift.id)
    })
    return this.done(closed)
  }

  // -------------------------------------------------------------- selling

  private number() {
    const { business, shop, device } = this.cat
    // The device part keeps two offline tills from ever printing the same number.
    return `${business.code}-${shop.code}-${device.id.replace(/-/g, '').slice(0, 4).toUpperCase()}-${String(this.db.next('receipt')).padStart(6, '0')}`
  }

  private tenders(input: PaymentInput[], total: number, changeMethod: 'cash_usd' | 'cash_zig', customer: Row | undefined, who: Staff, need: string[]) {
    const rate = rateOf(this.cat.business.zig_rate)
    const enabled = this.cat.business.enabled_payments as string[]
    const rows = input.map((p) => {
      if (!enabled.includes(p.method)) throw new Refused('method_disabled', `${p.method} payments are not enabled.`)
      const zig = p.method === 'cash_zig'
      const value = cents(CASH[p.method] ? (p.tendered ?? p.amount) : p.amount)
      const base = zig ? divide(BigInt(value) * 10000n, BigInt(rate)) : value
      if (value <= 0) throw new Refused('invalid_tender', 'Enter how much was paid.')
      return { ...p, currency: zig ? 'ZiG' : 'USD', value, base, reference: p.reference?.trim().slice(0, 80) || '' }
    })
    const paid = rows.reduce((s, r) => s + r.base, 0)
    const change = paid - total
    if (change < 0) throw new Refused('payment_mismatch', `$${moneyText(-change)} is still to be paid.`, { short: -change / 100 })
    if (change > rows.reduce((s, r) => s + (CASH[r.method] ? r.base : 0), 0)) {
      throw new Refused('change_without_cash', 'Only cash can be more than the total.')
    }
    for (const r of rows) {
      if (CASH[r.method]) continue
      if (r.method === 'account' || r.method === 'loyalty') {
        if (!customer) throw new Refused('customer_required', 'Choose the customer first.')
        if (r.method === 'account') {
          if (!customer.credit_enabled) throw new Refused('credit_not_enabled', `${customer.name} does not have an account.`)
          if (cents(customer.balance ?? 0) + r.base > cents(customer.credit_limit ?? 0)) throw new Refused('credit_limit', `This would take ${customer.name} over the credit limit.`)
          if (!who.permissions.includes('pos.credit_sale')) need.push('credit_sale')
        } else {
          const worth = Math.floor((customer.loyalty_points ?? 0) * Number(this.cat.business.loyalty_point_value) * 100 + 1e-6)
          if (worth < r.base) throw new Refused('insufficient_points', `The points are worth $${moneyText(worth)}.`)
        }
      } else if (!r.intent) {
        if (WALLETS.has(r.method) && this.online() && !this.cat.business.allow_unverified_wallet_payments) {
          throw new Refused('payment_not_confirmed', 'Send a payment request to the customer’s phone, so the payment can be confirmed.', { method: r.method })
        }
        if (!r.reference) throw new Refused('reference_required', 'Enter the reference from the slip or message.')
      }
    }
    const zigChange = changeMethod === 'cash_zig'
    return { rows, change, changeValue: zigChange ? divide(BigInt(change) * BigInt(rate), 10000n) : change, changeCurrency: zigChange ? 'ZiG' : 'USD' }
  }

  sell(input: SaleInput, also?: (sale: Row) => void): Row {
    const who = this.me('pos.sell')
    const id = input.clientId ?? randomUUID()
    const again = this.sale(id)
    if (again) return again
    if (!input.lines?.length) throw new Refused('empty_sale', 'Add at least one item.')
    const customer = input.customerId ? this.cat.customers.get(input.customerId) : undefined
    const { cat } = this
    for (const l of input.lines) this.checkLine(l)
    const priced = priceCart(cat.pricing, input.lines, input.cartDiscount as any, customer?.price_list ?? null, Date.now() + this.skew())
    if (input.expectedTotal !== undefined && cents(input.expectedTotal) !== priced.total) {
      throw new Refused('total_changed', `The total is now $${moneyText(priced.total)}. Check it with the customer.`, { total: priced.total / 100 })
    }
    const need: string[] = []
    if (priced.manualDiscount > 0) {
      const over = priced.manualDiscount * 100 > Number(cat.business.require_manager_for_discount_above) * priced.subtotal
      if (!who.permissions.includes('pos.discount') || (over && !who.permissions.includes('pos.approve'))) need.push('discount')
    }
    const uses = new Map<string, number>()
    const perLine = priced.lines.map((l, i) => {
      const parts = cat.explode(l.variant, l.qty, input.lines[i]!.modifiers?.map((m) => m.optionId))
      for (const [v, q] of parts) uses.set(v, (uses.get(v) ?? 0) + q)
      return parts
    })
    if (!input.confirmStock && !cat.business.allow_negative_stock) {
      const short = [...uses].filter(([v, q]) => cat.onHand(v) < q).map(([v]) => cat.variants.get(v)!.product.name as string)
      if (short.length) throw new Refused('insufficient_stock', `The system shows too little stock of ${[...new Set(short)].join(', ')}.`, { products: short })
    }
    const paid = this.tenders(input.payments ?? [], priced.total, input.changeMethod ?? 'cash_usd', customer, who, need)
    const shift = this.shift()
    if (!shift && paid.rows.some((r) => CASH[r.method])) throw new Refused('no_open_shift', 'Open the till first: press “Open till” at the top and enter the cash you start with.')
    const boss = this.approve(who, need, input.approver)

    const at = this.now()
    const sale: Row = {
      ...this.header(id, 'sale', who, at, shift), customerId: input.customerId, orderType: input.orderType, orderId: input.orderId,
      tableId: input.tableId, note: input.note, cartDiscount: input.cartDiscount,
      lines: priced.lines.map((l, i) => {
        const src = input.lines[i]!
        const v = cat.variants.get(l.variant)!
        return {
          id: src.id ?? randomUUID(), position: i + 1, productId: v.product.id, variantId: src.variantId, variant: l.variant,
          name: v.product.name, variantLabel: v.row.label || undefined, sku: v.row.sku, unit: v.product.unit, hsCode: v.product.hs_code || undefined,
          unitPrice: l.base / 100, qty: l.qty / 1000, discount: src.discount, modifiers: src.modifiers, note: src.note, serials: src.serials,
          promotion: l.promo?.name,
          c: {
            qty: l.qty, unit: l.unit, gross: l.gross, promo: l.promotion ?? 0, disc: l.lineDiscount + l.cartDiscount, net: l.net, tax: l.tax,
            total: l.total, rate: l.rate, kind: cat.tax(v.product).kind,
          },
        }
      }),
      payments: paid.rows.map((r) => ({
        method: r.method, amount: r.base / 100, tendered: CASH[r.method] ? r.value / 100 : undefined, currency: r.currency,
        reference: r.reference || undefined, intent: r.intent,
      })),
      change: paid.change / 100, changeCurrency: paid.changeCurrency, changeValue: paid.changeValue / 100,
      c: { subtotal: priced.subtotal, discount: priced.discount, tax: priced.tax, total: priced.total },
    }
    const payload = {
      client_id: id, till_number: sale.number, expected_total: moneyText(priced.total), note: input.note?.slice(0, 240) ?? '',
      customer: input.customerId ?? null, cart_discount: discountOf(input.cartDiscount), order_type: input.orderType ?? '',
      change_method: input.changeMethod ?? 'cash_usd', ...(boss && { approver: boss }),
      lines: priced.lines.map((l, i) => {
        const src = input.lines[i]!
        return {
          variant: l.variant, qty: qtyText(l.qty), modifiers: src.modifiers?.map((m) => m.optionId) ?? [], discount: discountOf(src.discount),
          // Always what was charged: the cloud's price may have changed since.
          price_override: moneyText(l.base), note: src.note?.slice(0, 240) ?? '', serials: src.serials ?? [],
          ...(l.promo && { promotion: l.promo.id, promotion_discount: moneyText(l.promotion ?? 0) }),
        }
      }),
      tenders: paid.rows.map((r) => ({ method: r.method, amount: moneyText(r.value), reference: r.reference, ...(r.intent && { intent: r.intent }) })),
    }
    this.db.tx(() => {
      sale.number = payload.till_number = this.number()
      sale.fiscal = this.fiscal?.issue(sale)
      this.save(sale)
      const moves = perLine.flatMap((parts) => [...parts].map(([variant, q]) => ({ variant, qty: -q })))
      this.post(sale, moves, 'sale')
      if (shift) {
        for (const r of paid.rows) if (CASH[r.method]) this.cash(shift.id, 'cash_sale', r.currency, r.value, `Sale ${sale.number}`, who.id, at, id)
        if (paid.change) this.cash(shift.id, 'cash_sale', paid.changeCurrency, -paid.changeValue, `Change ${sale.number}`, who.id, at, id)
      }
      this.queue('sale', payload, who.id, at, id)
      this.tell('sale', { sale, moves }, id)
      also?.(sale)
    })
    return this.done(this.sale(id)!)
  }

  private checkLine(l: LineInput) {
    const p = this.cat.products.get(l.productId)
    const variant = l.variantId ?? this.cat.pricing.single[l.productId]
    const v = variant && this.cat.variants.get(variant)
    if (!p || !v || v.product.id !== p.id || !p.is_active || !v.row.is_active || !p.sellable) {
      throw new Refused('not_sellable', `${p?.name ?? 'This item'} is not for sale.`, { productId: l.productId })
    }
    const q = milli(l.qty)
    if (q <= 0) throw new Refused('invalid_quantity', `Enter how many ${p.name}.`)
    if (q % 1000 && !FRACTIONAL.has(p.unit) && !p.sold_by_weight) throw new Refused('whole_quantity_required', `${p.name} is sold in whole units.`)
    for (const m of l.modifiers ?? []) {
      const option = this.cat.options.get(m.optionId)
      if (!option || !p.modifier_groups.includes(option.group.id)) throw new Refused('invalid_modifier', `${m.name} is not offered on ${p.name}.`)
      if (!l.locked) m.price = cents(option.price) / 100
    }
    for (const id of p.modifier_groups) {
      const g = this.cat.groups.find((x) => x.id === id)
      const n = (l.modifiers ?? []).filter((m) => this.cat.options.get(m.optionId)!.group.id === id).length
      if (g?.required && !n) throw new Refused('modifier_required', `Choose ${g.name} for ${p.name}.`)
      if (g && !g.multiple && n > 1) throw new Refused('too_many_modifiers', `Choose only one ${g.name}.`)
    }
    if (p.track_serials && new Set(l.serials ?? []).size !== q / 1000) {
      throw new Refused('serials_required', `Scan the serial number of each ${p.name}.`, { lineId: l.id, count: q / 1000, name: p.name })
    }
  }

  private header(id: string, kind: string, who: Staff, at: string, shift?: Row): Row {
    const { shop, device, business } = this.cat
    return {
      id, kind, shopId: shop.id, deviceId: device.id, deviceName: device.name, cashierId: who.id, cashierName: who.name,
      tillSessionId: shift?.id, createdAt: at, inclusive: business.prices_include_tax, zigRate: Number(business.zig_rate),
    }
  }
  private save(sale: Row, origin = 'own') {
    this.db.run(
      'INSERT INTO sale (id,number,cloud_number,at,origin,original,data) VALUES (?,?,?,?,?,?,?)',
      sale.id, sale.number, sale.cloudNumber ?? null, sale.createdAt, origin, sale.refOf ?? null, JSON.stringify(sale),
    )
  }
  private post(sale: Row, moves: { variant: string; qty: number }[], type: string, reason: string | null = null) {
    for (const m of moves) {
      this.db.run(
        'INSERT INTO movement (source,variant,qty,type,ref,reason,employee,device,at) VALUES (?,?,?,?,?,?,?,?,?)',
        sale.id, m.variant, m.qty, type, sale.number, reason, sale.cashierId, sale.deviceId, sale.createdAt,
      )
    }
  }

  // -------------------------------------------------------------- giving back

  /** A stored sale as the screens show it, with what has happened to it since */
  sale(id: string): Row | undefined {
    const row = this.db.get('SELECT * FROM sale WHERE id=?', id)
    return row && this.present(row)
  }
  present(row: Row): Row {
    const s = JSON.parse(row.data) as Row
    const op = this.db.get("SELECT status, error, accepted_at FROM outbox WHERE ref=? AND type IN ('sale','void')", row.id)
    const { returned, voided } = this.returned(s)
    const sold = s.lines.reduce((a: number, l: Row) => a + l.c.qty, 0)
    const back = Object.values(returned).reduce((a, b) => a + b, 0)
    const settled = row.origin !== 'own' && (row.origin === 'cloud' || !!this.db.get('SELECT 1 FROM kv WHERE key=?', `uploaded:${row.id}`))
    return {
      ...s, subtotal: s.c.subtotal / 100, discountTotal: s.c.discount / 100, tax: s.c.tax / 100, total: s.c.total / 100, origin: row.origin,
      returned: Object.fromEntries(s.lines.map((l: Row) => [l.id, (returned[l.position] ?? 0) / 1000])),
      status: voided ? 'voided' : !back ? 'completed' : back >= sold ? 'refunded' : 'partially_refunded',
      sync: op ? (op.status === 'accepted' ? 'synced' : op.status === 'dead' ? 'failed' : 'pending') : settled ? 'synced' : 'pending',
      syncedAt: op?.accepted_at ? new Date(op.accepted_at).toISOString() : undefined,
      syncError: op?.error ? JSON.parse(op.error).message : undefined,
      relayedAt: this.db.get('SELECT 1 FROM kv WHERE key=?', `relayed:${row.id}`) ? s.createdAt : undefined,
    }
  }
  /** Thousandths already given back per position: what the cloud told us, plus corrections it had not counted */
  returned(s: Row): { returned: Record<number, number>; voided: boolean } {
    const out: Record<number, number> = { ...(s.cloudReturned ?? {}) }
    let voided = !!s.cloudVoided
    for (const r of this.db.all('SELECT id, data FROM sale WHERE original=?', s.id)) {
      const c = JSON.parse(r.data)
      if (c.kind === 'void') voided = true
      if (s.counted?.includes(r.id)) continue
      for (const l of c.lines) out[l.of] = (out[l.of] ?? 0) + l.c.qty
    }
    return { returned: out, voided }
  }

  /** Remember a sale made elsewhere, found in the cloud by its number */
  adopt(t: Row): Row {
    const known = this.db.all("SELECT s.id FROM sale s LEFT JOIN outbox o ON o.ref=s.id WHERE s.original=? AND (o.status='accepted' OR s.origin='cloud')", t.client_id).map((r) => r.id)
    const old = this.db.get('SELECT data FROM sale WHERE id=?', t.client_id)
    const fresh = {
      cloudNumber: t.number, cloudReturned: Object.fromEntries(Object.entries(t.returned as Row).map(([k, v]) => [k, milli(v)])),
      cloudVoided: t.status === 'voided', counted: known,
    }
    const s: Row = old ? { ...JSON.parse(old.data), ...fresh } : {
      id: t.client_id, number: t.till_number || t.number, kind: t.kind, shopId: t.shop, deviceId: t.device, cashierId: t.cashier, createdAt: t.occurred_at,
      inclusive: t.prices_include_tax, zigRate: Number(t.zig_rate), customerId: t.customer ?? undefined, ...fresh,
      lines: t.lines.filter((l: Row) => Number(l.qty) > 0).map((l: Row) => ({
        id: l.id, position: l.position, productId: this.cat.variants.get(l.variant)?.product.id ?? '', variant: l.variant, name: l.name,
        variantLabel: l.variant_label || undefined, sku: l.sku, unit: l.unit, qty: Number(l.qty),
        unitPrice: (cents(l.unit_price) - l.modifiers.reduce((a: number, m: Row) => a + cents(m.price), 0)) / 100,
        modifiers: l.modifiers.map((m: Row) => ({ groupId: '', optionId: m.id, name: m.name, price: Number(m.price) })),
        c: {
          qty: milli(l.qty), unit: cents(l.unit_price), gross: cents(l.gross), promo: cents(l.promotion_discount),
          disc: cents(l.line_discount) + cents(l.cart_discount), net: cents(l.net), tax: cents(l.tax), total: cents(l.total), rate: rateOf(l.tax_rate), kind: l.tax_kind,
        },
      })),
      payments: t.tenders.filter((x: Row) => !x.is_change).map((x: Row) => ({
        method: x.method, amount: Number(x.amount), currency: x.currency, reference: x.reference || undefined, intent: x.intent ?? undefined,
        tendered: CASH[x.method] ? Number(x.currency_amount) : undefined,
      })),
      change: t.tenders.filter((x: Row) => x.is_change).reduce((a: number, x: Row) => a - Number(x.amount), 0),
      c: { subtotal: cents(t.subtotal), discount: cents(t.discount_total), tax: cents(t.tax_total), total: cents(t.total) },
    }
    if (old) this.db.run('UPDATE sale SET data=?, cloud_number=? WHERE id=?', JSON.stringify(s), t.number, s.id)
    else this.save(s, 'cloud')
    return this.sale(s.id)!
  }

  private reversal(original: Row, kind: 'refund' | 'void', takes: { line: Row; qty: number; restock: boolean }[], who: Staff, at: string, reason: string) {
    const already = this.returned(original).returned
    const lines = takes.map(({ line, qty, restock }, i) => {
      const done = already[line.position] ?? 0
      if (qty <= 0 || done + qty > line.c.qty) {
        throw new Refused('return_exceeds_sale', `Only ${qtyText(line.c.qty - done).replace(/\.?0+$/, '') || 0} of ${line.name} can still be returned.`)
      }
      const part = (v: number) => portion(v, done, qty, line.c.qty)
      const net = part(line.c.net)
      const tax = part(line.c.tax)
      const gross = part(line.c.gross)
      return {
        ...line, id: randomUUID(), position: i + 1, of: line.position, qty: qty / 1000, restock, discount: undefined,
        c: { ...line.c, qty, gross, promo: 0, disc: gross - net, net, tax, total: original.inclusive ? net : net + tax },
      }
    })
    const add = (f: (l: Row) => number) => lines.reduce((s, l) => s + f(l), 0)
    return {
      ...this.header(randomUUID(), kind, who, at, this.shift()), refOf: original.id, refNumber: original.number, reason, customerId: original.customerId,
      inclusive: original.inclusive, zigRate: original.zigRate, lines, change: 0,
      c: { subtotal: add((l) => l.c.gross), discount: add((l) => l.c.disc), tax: add((l) => l.c.tax), total: add((l) => l.c.total) },
    } as Row
  }
  private takeBack(back: Row, original: Row) {
    const kitchen = this.cat.business.industry === 'restaurant'
    const moves: { variant: string; qty: number }[] = []
    for (const l of back.lines) {
      if (!l.restock) continue
      for (const [variant, q] of this.cat.explode(l.variant, l.c.qty, l.modifiers?.map((m: Row) => m.optionId))) {
        if (kitchen && variant !== l.variant) continue // cooked food does not become ingredients again
        moves.push({ variant, qty: q })
      }
    }
    back.number = this.number()
    back.fiscal = this.fiscal?.issue(back, original)
    this.save(back)
    this.post(back, moves, 'refund', back.reason)
    this.tell('sale', { sale: back, moves }, back.id)
  }

  refund(input: ReturnInput, also?: (sale: Row) => void): Row {
    const who = this.me('pos.sell')
    const again = input.clientId && this.sale(input.clientId)
    if (again) return again
    const original = this.sale(input.originalId)
    if (!original || original.kind !== 'sale') throw new Refused('unknown_sale', 'That sale is not on this till. Look it up by its number.')
    if (original.status === 'voided') throw new Refused('already_corrected', 'This sale was voided.')
    const reason = input.reason?.trim().slice(0, 240)
    if (!reason) throw new Refused('reason_required', 'Say why the goods are being returned.')
    const takes = input.lines.filter((l) => milli(l.qty) > 0).map((l) => {
      const line = original.lines.find((x: Row) => x.id === l.lineId)
      if (!line) throw new Refused('unknown_line', 'That item is not on this receipt.')
      return { line, qty: milli(l.qty), restock: l.restock ?? true }
    })
    if (!takes.length) throw new Refused('empty_sale', 'Choose what is being returned.')
    const { method } = input
    if (!this.cat.business.enabled_payments.includes(method) || method === 'loyalty') throw new Refused('method_disabled', 'Refund it another way.')
    if (method === 'account' && !original.customerId) throw new Refused('customer_required', 'This sale has no customer account to credit.')
    if (CASH[method] && !this.shift()) throw new Refused('no_open_shift', 'Open the till first: press “Open till” at the top and enter the cash you start with.')
    const intent = original.payments.find((p: Row) => p.method === method)?.intent
    const reference = input.reference?.trim() || original.payments.find((p: Row) => p.method === method)?.reference || ''
    if (!CASH[method] && method !== 'account' && !intent && !reference) throw new Refused('reference_required', 'Enter the reference of the refund.')
    const at = this.now()
    const back = this.reversal(original, 'refund', takes, who, at, reason)
    if (input.clientId) back.id = input.clientId
    const strict = this.cat.business.require_manager_for_refund && !who.permissions.includes('pos.approve')
    const boss = this.approve(who, !who.permissions.includes('pos.refund') || strict ? ['refund'] : [], input.approver)
    const zig = method === 'cash_zig'
    // The server converts at today's rate.
    const value = zig ? divide(BigInt(back.c.total) * BigInt(rateOf(this.cat.business.zig_rate)), 10000n) : back.c.total
    back.note = input.note
    back.payments = [{ method, amount: back.c.total / 100, currency: zig ? 'ZiG' : 'USD', tendered: CASH[method] ? value / 100 : undefined, reference: reference || undefined, intent }]
    this.db.tx(() => {
      this.takeBack(back, original)
      if (CASH[method]) this.cash(this.shift()!.id, 'cash_refund', CASH[method]!, -value, `Refund ${back.number}`, who.id, at, back.id)
      this.queue('sale', {
        client_id: back.id, till_number: back.number, reason, note: input.note ?? '', ...(boss && { approver: boss }),
        returns: back.lines.map((l: Row) => ({ original_client_id: original.id, position: l.of, qty: qtyText(l.c.qty), restock: l.restock })),
        tenders: value ? [{ method, amount: moneyText(-value), reference, ...(intent && { intent }) }] : [],
      }, who.id, at, back.id)
      also?.(back)
    })
    return this.done(this.sale(back.id)!)
  }

  void(input: { originalId: string; reason: string; approver?: Approver }): Row {
    const who = this.me('pos.sell')
    const original = this.sale(input.originalId)
    if (!original || original.kind !== 'sale') throw new Refused('not_voidable', 'Only sales can be voided.')
    if (original.status !== 'completed') throw new Refused('already_corrected', 'This sale has already been refunded or voided.')
    const reason = input.reason?.trim().slice(0, 240)
    if (!reason) throw new Refused('reason_required', 'Say why the sale is being voided.')
    const at = this.now()
    if (this.localDate(at) !== this.localDate(original.createdAt)) throw new Refused('too_late_to_void', 'Sales can only be voided on the same day. Refund it instead.')
    if (original.payments.some((p: Row) => p.method === 'loyalty')) throw new Refused('not_voidable', 'Sales paid with points cannot be voided. Refund it instead.')
    // The same sums the cloud works out: each currency given back, or the net in USD when change crossed currencies.
    const drawer: Record<'USD' | 'ZiG', number> = { USD: 0, ZiG: 0 }
    for (const p of original.payments) if (CASH[p.method]) drawer[CASH[p.method]!] += cents(p.tendered)
    if (original.change) drawer[(original.changeCurrency ?? 'USD') as 'USD' | 'ZiG'] -= cents(original.changeValue ?? original.change)
    if (drawer.USD < 0 || drawer.ZiG < 0) {
      const net = original.payments.reduce((s: number, p: Row) => s + (CASH[p.method] ? cents(p.amount) : 0), 0) - cents(original.change)
      drawer.USD = net
      drawer.ZiG = 0
    }
    const shift = this.shift()
    if (!shift && (drawer.USD || drawer.ZiG)) throw new Refused('no_open_shift', 'Open the till first: press “Open till” at the top and enter the cash you start with.')
    const back = this.reversal(original, 'void', original.lines.map((line: Row) => ({ line, qty: line.c.qty, restock: true })), who, at, reason)
    back.payments = original.payments
    back.change = original.change
    const boss = this.approve(who, who.permissions.includes('pos.void') ? [] : ['void'], input.approver)
    this.db.tx(() => {
      this.takeBack(back, original)
      for (const c of ['USD', 'ZiG'] as const) if (drawer[c]) this.cash(shift!.id, 'cash_refund', c, -drawer[c], `Void ${original.number}`, who.id, at, back.id)
      this.queue('void', { client_id: back.id, original_client_id: original.id, reason, till_number: back.number, ...(boss && { approver: boss }) }, who.id, at, back.id)
    })
    return this.done(this.sale(back.id)!)
  }

  /**
   * Take goods back and sell others in one step. Recorded as a refund and a sale, because a fiscal credit note
   * and a fiscal invoice cannot share a receipt. The value returned moves through the drawer and nets to nothing.
   */
  exchange(input: { back: Omit<ReturnInput, 'method'>; sale: SaleInput; refundMethod?: string; approver?: Approver }) {
    let refund!: Row
    let sale!: Row
    const approver = input.approver
    this.db.tx(() => {
      const original = this.sale(input.back.originalId)
      const note = `Exchange for ${original?.number ?? ''}`
      refund = this.refund({ ...input.back, method: 'cash_usd', approver, note })
      const credit = refund.c.total as number
      const priced = priceCart(this.cat.pricing, input.sale.lines, input.sale.cartDiscount as any, this.cat.customers.get(input.sale.customerId ?? '')?.price_list ?? null, Date.now() + this.skew())
      const used = Math.min(credit, priced.total)
      const payments = [...(used ? [{ method: 'cash_usd', amount: used / 100, tendered: used / 100 }] : []), ...(input.sale.payments ?? [])]
      sale = this.sell({ ...input.sale, payments, approver: input.sale.approver ?? approver, note })
    })
    return { refund, sale, toCustomer: Math.max(refund.c.total - sale.c.total, 0) / 100 }
  }

  localDate(iso: string) {
    return new Intl.DateTimeFormat('en-CA', { timeZone: this.cat.business.timezone }).format(new Date(iso))
  }

  // -------------------------------------------------------------- held sales and customers

  hold(input: Row) {
    const who = this.me('pos.sell')
    const row = { ...input, id: randomUUID(), createdAt: this.now(), cashierId: who.id }
    this.db.run('INSERT INTO held VALUES (?,?,?)', row.id, row.createdAt, JSON.stringify(row))
    this.changed()
    return row
  }
  unhold(id: string) {
    this.me('pos.sell')
    this.db.run('DELETE FROM held WHERE id=?', id)
    this.changed()
    return { ok: true }
  }
  addCustomer(input: { name: string; phone?: string; email?: string }) {
    const who = this.me('pos.sell')
    const name = input.name?.trim()
    if (!name) throw new Refused('name_required', 'Enter the customer’s name.')
    if (input.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email.trim())) throw new Refused('invalid_email', 'That email address is not complete.')
    const at = this.now()
    const c = { id: randomUUID(), name: name.slice(0, 160), phone: input.phone?.trim().slice(0, 32) ?? '', email: input.email?.trim() ?? '' }
    this.db.tx(() => {
      this.cat.save('customers', { ...c, is_active: true, created_at: at, loyalty_points: 0, balance: '0' })
      this.queue('customer.create', c, who.id, at, c.id)
      this.tell('customer', { ...c, is_active: true, created_at: at }, c.id)
    })
    this.cat.load()
    return this.done(c)
  }

  // -------------------------------------------------------------- what other tills of the branch did

  /** Apply a sale made on another till. Safe to repeat. */
  peerSale({ sale, moves }: Row) {
    if (this.db.get('SELECT 1 FROM sale WHERE id=?', sale.id)) return
    this.save(sale, 'peer')
    // Only this shop's stock is on this till.
    if (sale.shopId === this.cat.shop.id) this.post(sale, moves as any, sale.kind === 'sale' ? 'sale' : 'refund', sale.reason ?? null)
  }
  /** Another till's sales reached the cloud, so a later download includes them */
  peerUploaded(ids: string[]) {
    for (const id of ids) {
      this.db.put(`uploaded:${id}`, 1)
      this.db.run('UPDATE movement SET accepted_at=? WHERE source=? AND accepted_at IS NULL', Date.now(), id)
    }
  }
}

function discountOf(d: Row | undefined | null) {
  if (!d || !Number(d.value)) return null
  return { type: d.type, value: moneyText(cents(d.value)), ...(d.reason && { reason: String(d.reason).slice(0, 160) }) }
}
