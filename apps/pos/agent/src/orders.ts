/**
 * Restaurant orders, kitchen tickets and tables, shared by the tills of a branch.
 *
 * Every till holds a full copy and may change it while cut off. Copies merge to the same result in any order:
 * order details, items and tickets each keep their latest change, and paid always wins.
 */
import { randomUUID } from 'node:crypto'
import { priceCart } from '../../../../packages/shared/lib/cart.ts'
import type { Row } from './db.ts'
import { Refused } from './errors.ts'
import type { LineInput, SaleInput, Till } from './till.ts'

const TICKET = ['new', 'preparing', 'ready', 'completed']
const ORDER = ['open', 'cancelled', 'paid']
const DETAILS = ['type', 'tableId', 'guests', 'customerId', 'customerName', 'customerPhone', 'deliveryAddress', 'note', 'cartDiscount', 'waiterId']
const later = (a: Row, b: Row) => (a.rev !== b.rev ? a.rev > b.rev : a.by > b.by)

export function mergeOrder(a: Row, b: Row): Row {
  const [first, second] = later(a, b) ? [a, b] : [b, a]
  const items: Record<string, Row> = { ...b.items }
  for (const [id, item] of Object.entries(a.items as Record<string, Row>)) {
    const other = items[id]
    const sent = item.ticketId ?? other?.ticketId
    items[id] = { ...(!other || later(item, other) ? item : other), ...(sent && { ticketId: sent, gone: undefined }) }
  }
  const tickets: Record<string, Row> = { ...b.tickets }
  for (const [id, t] of Object.entries(a.tickets as Record<string, Row>)) {
    const o = tickets[id]
    tickets[id] = !o || later(t, o) ? t : o
  }
  const end = ORDER.indexOf(a.status) > ORDER.indexOf(b.status) ? a : ORDER.indexOf(a.status) < ORDER.indexOf(b.status) ? b : first
  const payments = [...new Set([...(a.paidBy ?? []), ...(b.paidBy ?? [])])].sort()
  return {
    ...second, ...first, items, tickets, status: end.status, cancelReason: end.cancelReason,
    // Two tills that could not see each other may both take payment. Both sales stand; the first id is shown.
    paidBy: payments, transactionId: payments[0],
  }
}

export interface Branch {
  /** Reserve an order for payment on the branch's host. Resolves at once when this till is on its own. */
  claim(order: string): Promise<void>
  release(order: string): Promise<void>
  /** Next order or ticket number shared by the branch, or undefined when on our own */
  number(kind: 'order' | 'ticket'): Promise<number | undefined>
}

export class Orders {
  private till: Till
  branch: Branch = { claim: async () => {}, release: async () => {}, number: async () => undefined }
  printTicket: (order: Row, ticket: Row, items: Row[]) => void = () => {}

  constructor(till: Till) {
    this.till = till
  }

  private read(id: string): Row | undefined {
    const row = this.till.db.get('SELECT data FROM orders WHERE id=?', id)
    return row && JSON.parse(row.data)
  }
  private open(id: string): Row {
    const o = this.read(id)
    if (!o) throw new Refused('unknown_order', 'That order is not on this till.')
    if (o.status !== 'open') throw new Refused('order_closed', `This order is already ${o.status}.`)
    return o
  }
  private stamp() {
    return { rev: this.till.db.next('rev'), by: this.till.cat.device.id as string }
  }
  private saw(rev: number) {
    if (rev > (this.till.db.kv<number>('counter:rev') ?? 0)) this.till.db.put('counter:rev', rev)
  }
  private write(o: Row) {
    this.till.db.run('INSERT INTO orders VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET status=excluded.status, data=excluded.data', o.id, o.status, o.createdAt, JSON.stringify(o))
  }
  private commit(o: Row) {
    this.till.db.tx(() => {
      this.write(o)
      this.till.tell('order', o)
    })
    this.till.changed()
  }

  /** From another till. Safe to repeat and to receive late. */
  receive(remote: Row) {
    const mine = this.read(remote.id)
    const merged = mine ? mergeOrder(mine, remote) : remote
    this.saw(Math.max(merged.rev, ...[...Object.values(merged.items as Row), ...Object.values(merged.tickets as Row)].map((i: any) => i.rev ?? 0)))
    this.write(merged)
    if ((merged.paidBy?.length ?? 0) > 1 && (mine?.paidBy?.length ?? 0) < merged.paidBy.length) {
      this.till.log('failed', `Order ${merged.number} was paid on two tills while they could not reach each other. Check whether one payment must be refunded.`)
    }
  }
  receiveTable(t: Row) {
    const row = this.till.db.get('SELECT data FROM tables WHERE id=?', t.id)
    if (row && !later(t, JSON.parse(row.data))) return
    this.saw(t.rev)
    this.till.db.run('INSERT INTO tables VALUES (?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data', t.id, JSON.stringify(t))
  }

  private async number(kind: 'order' | 'ticket') {
    const shared = await this.branch.number(kind)
    if (shared) return shared
    // On our own: a range that depends on the device, so tills cut off from each other do not hand out the same numbers.
    const range = ((parseInt(this.till.cat.device.id.slice(0, 4), 16) % 8) + 1) * 1000
    const lan = !!this.till.vault.get('lan')
    return (lan ? range : 0) + this.till.db.next(kind)
  }

  async create(input: Row) {
    const who = this.till.me('pos.sell')
    if (!['dine_in', 'takeaway', 'collection', 'delivery'].includes(input.type)) throw new Refused('invalid_type', 'Choose the kind of order.')
    const number = await this.number('order')
    if (input.tableId && this.atTable(input.tableId)) throw new Refused('table_occupied', 'This table already has an open order.')
    const o: Row = { id: randomUUID(), number, ...pick(input), waiterId: who.id, status: 'open', createdAt: this.till.now(), items: {}, tickets: {}, ...this.stamp() }
    this.till.db.tx(() => {
      this.commit(o)
      if (input.tableId) this.setTable(input.tableId, { status: 'available' })
    })
    return { id: o.id }
  }
  private atTable(table: string): Row | undefined {
    return this.till.db.all("SELECT data FROM orders WHERE status='open' ORDER BY at").map((r) => JSON.parse(r.data)).find((o) => o.tableId === table)
  }

  addItems(id: string, lines: LineInput[]) {
    this.till.me('pos.sell')
    const o = this.open(id)
    const priced = priceCart(this.till.cat.pricing, lines, null)
    lines.forEach((l, i) => {
      const p = this.till.cat.products.get(l.productId)
      if (!p?.is_active || !p.sellable || l.qty <= 0) throw new Refused('not_sellable', `${p?.name ?? 'This item'} is not on the menu.`)
      const item = l.id && !o.items[l.id] ? l.id : randomUUID()
      // The guest pays the price that applied when they ordered.
      o.items[item] = { ...l, id: item, name: p.name, unitPrice: priced.lines[i]!.base / 100, locked: true, ticketId: undefined, ...this.stamp() }
    })
    this.commit(o)
    return { ok: true }
  }
  changeItem(id: string, item: string, patch: Row) {
    this.till.me('pos.sell')
    const o = this.open(id)
    const it = o.items[item]
    if (!it || it.gone) throw new Refused('unknown_item', 'That item is no longer on the order.')
    const sent = it.ticketId && (['qty', 'modifiers', 'variantId'].some((k) => k in patch) || patch.gone)
    if (sent) throw new Refused('already_sent', 'The kitchen already has this item.')
    const { qty, note, discount, modifiers, course, gone } = patch
    if (qty !== undefined && !(qty > 0)) throw new Refused('invalid_quantity', 'Enter a quantity.')
    o.items[item] = { ...it, ...defined({ qty, note, discount, modifiers, course, gone }), ...('discount' in patch && { discount: discount ?? undefined }), ...this.stamp() }
    this.commit(o)
    return { ok: true }
  }
  change(id: string, patch: Row) {
    this.till.me('pos.sell')
    const o = this.open(id)
    if (patch.tableId && patch.tableId !== o.tableId && this.atTable(patch.tableId)) throw new Refused('table_occupied', 'This table already has an open order.')
    this.commit({ ...o, ...pick(patch), ...this.stamp() })
    return { ok: true }
  }
  move(id: string, table: string) {
    const from = this.open(id).tableId
    this.till.db.tx(() => {
      this.change(id, { tableId: table, type: 'dine_in' })
      if (from) this.clearTable(from)
    })
    return { ok: true }
  }

  async send(id: string) {
    const who = this.till.me('pos.sell')
    const number = await this.number('ticket')
    const o = this.open(id)
    const drafts = Object.values(o.items as Record<string, Row>).filter((i) => !i.ticketId && !i.gone)
    if (!drafts.length) return { number: 0 }
    const ticket = { id: randomUUID(), number, status: 'new', createdAt: this.till.now(), sentBy: who.id, itemIds: drafts.map((d) => d.id), ...this.stamp() }
    o.tickets[ticket.id] = ticket
    for (const d of drafts) o.items[d.id] = { ...d, ticketId: ticket.id, ...this.stamp() }
    this.commit(o)
    this.printTicket(o, ticket, drafts)
    return { number }
  }
  ticket(id: string, ticket: string, status: string) {
    this.till.me(['pos.kitchen', 'pos.sell'])
    const o = this.read(id)
    const t = o?.tickets[ticket]
    if (!o || !t || !TICKET.includes(status)) throw new Refused('unknown_ticket', 'That ticket is not on this till.')
    const step = TICKET.indexOf(status) - TICKET.indexOf(t.status)
    // One step back undoes a slip of the finger. More than that is a screen that is out of date.
    if (step < -1) throw new Refused('ticket_moved_on', `This ticket is already ${t.status}.`)
    const at = (s: string) => ({ preparing: 'startedAt', ready: 'readyAt', completed: 'completedAt' })[s]
    const next: Row = { ...t, status, ...this.stamp() }
    if (step < 0) delete next[at(t.status)!]
    else if (step > 0) next[at(status)!] = this.till.now()
    o.tickets[ticket] = next
    this.commit(o)
    return { ok: true }
  }

  async pay(id: string, input: Omit<SaleInput, 'lines'>) {
    this.till.me('pos.sell')
    this.open(id)
    await this.branch.claim(id)
    try {
      // Read again: the claim may have brought news from another till.
      const o = this.open(id)
      const lines = Object.values(o.items as Record<string, Row>).filter((i) => !i.gone) as LineInput[]
      return this.till.sell(
        { ...input, lines, cartDiscount: input.cartDiscount ?? o.cartDiscount, customerId: input.customerId ?? o.customerId, orderType: o.type, orderId: id, tableId: o.tableId },
        (sale) => {
          this.commit({ ...o, status: 'paid', transactionId: sale.id, paidBy: [sale.id], ...this.stamp() })
          if (o.tableId) this.clearTable(o.tableId)
        },
      )
    } finally {
      await this.branch.release(id)
    }
  }
  cancel(id: string, reason: string) {
    const who = this.till.me('pos.sell')
    const o = this.open(id)
    if (!reason?.trim()) throw new Refused('reason_required', 'Say why the order is being cancelled.')
    if (Object.keys(o.tickets).length && !who.permissions.includes('pos.void')) {
      throw new Refused('permission_denied', 'The kitchen already has this order. Ask a supervisor to cancel it.', {}, 403)
    }
    this.till.db.tx(() => {
      this.commit({ ...o, status: 'cancelled', cancelReason: reason.trim(), ...this.stamp() })
      if (o.tableId) this.clearTable(o.tableId)
    })
    return { ok: true }
  }

  private clearTable(id: string) {
    this.setTable(id, { status: this.till.cat.business.cleaning_status_enabled ? 'cleaning' : 'available' })
  }
  private setTable(id: string, state: Row) {
    const t = { id, ...state, ...this.stamp() }
    this.till.db.tx(() => {
      this.till.db.run('INSERT INTO tables VALUES (?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data', id, JSON.stringify(t))
      this.till.tell('table', t)
    })
    this.till.changed()
  }
  tableStatus(id: string, status: string, reservation?: Row) {
    this.till.me('pos.sell')
    if (!['available', 'reserved', 'cleaning'].includes(status)) throw new Refused('invalid_status', 'A table is occupied by opening an order.')
    if (this.atTable(id)) throw new Refused('table_occupied', 'Settle or move the open order first.')
    if (status === 'reserved' && !reservation?.name) throw new Refused('name_required', 'Who is the reservation for?')
    this.setTable(id, { status, ...(status === 'reserved' && { reservation }) })
    return { ok: true }
  }

  view(since: string) {
    const orders = this.till.db.all("SELECT data FROM orders WHERE status='open' OR at>? ORDER BY at DESC LIMIT 300", since).map((r) => {
      const o = JSON.parse(r.data)
      const tickets = Object.values(o.tickets as Record<string, Row>).sort((a, b) => a.number - b.number).map((t) => ({ ...t, orderId: o.id }))
      return {
        ...o, tickets,
        items: Object.values(o.items as Record<string, Row>).filter((i) => !i.gone).sort((a, b) => a.rev - b.rev)
          .map((i) => ({ ...i, status: i.ticketId ? (o.tickets[i.ticketId]?.status ?? 'new') : 'draft' })),
        note: [o.note, o.cancelReason && `Cancelled: ${o.cancelReason}`].filter(Boolean).join(' · ') || undefined,
      }
    })
    const state = new Map(this.till.db.all('SELECT id, data FROM tables').map((r) => [r.id, JSON.parse(r.data)]))
    const busy = new Map(orders.filter((o) => o.status === 'open' && o.tableId).map((o) => [o.tableId, o.id]))
    return { orders, table: (id: string) => ({ status: busy.has(id) ? 'occupied' : (state.get(id)?.status ?? 'available'), orderId: busy.get(id), reservation: busy.has(id) ? undefined : state.get(id)?.reservation }) }
  }
}

const defined = (o: Row) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined))
const pick = (o: Row) => Object.fromEntries(DETAILS.filter((k) => k in o).map((k) => [k, o[k] ?? undefined]))
