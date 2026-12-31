/** Task 3's scenarios, with real processes and the real backend */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, afterEach, before, test } from 'node:test'
import { cloud, startCloud, stopAll, TestTill, until } from './harness.ts'
import type { Seed } from './harness.ts'

let shop: Seed
let a: TestTill
const line = (s: Seed, key: string, qty = 1, more = {}) => ({ productId: s.variants[key]!.product, qty, unitPrice: 0, ...more })
const cash = (amount: number) => [{ method: 'cash_usd', amount, tendered: amount }]
const code = (c: string) => (e: any) => (assert.equal(e.code, c, e.message), true)
const sales = async (s: Seed) => (await cloud(s, 'transactions?page_size=200')).results as any[]
const stockOf = async (s: Seed, key: string) => Number((await cloud(s, `stock-levels?variant=${s.variants[key]!.variant}`)).results.find((r: any) => r.on_hand !== undefined).on_hand)

before(async () => {
  ;({ shop } = await startCloud())
  a = await new TestTill('a').ready(shop.tills[0]!.code, shop.staff.cashier)
}, { timeout: 180_000 })
after(stopAll)
afterEach(() => {
  if (a?.line) {
    a.line.cut = false
    a.line.loseAnswers = 0
  }
})

test('1. a sale online reaches the cloud, priced the same', async () => {
  const sale = await a.do('sell', { lines: [line(shop, 'mazoe', 2), line(shop, 'sugar', 0.355)], payments: cash(10), expectedTotal: 9.39 })
  assert.equal(sale.total, 9.39)
  assert.equal(sale.change, 0.61)
  await a.synced()
  const t = (await sales(shop)).find((x) => x.client_id === sale.id)
  assert.deepEqual([t.total, t.till_number, t.review_flags], ['9.39', sale.number, []])
})

test('2. sales, refunds, voids and cash with the internet down, then uploaded once', async () => {
  a.line.cut = true
  const before = (await sales(shop)).length
  const s1 = await a.do('sell', { lines: [line(shop, 'mazoe', 3)], payments: cash(13.5) })
  const s2 = await a.do('sell', { lines: [line(shop, 'mazoe', 1)], payments: cash(4.5) })
  await assert.rejects(a.do('refund', { originalId: s1.id, lines: [{ lineId: s1.lines[0].id, qty: 1 }], reason: 'Leaking', method: 'cash_usd' }), code('approval_required'))
  const approver = { employeeId: shop.staff.supervisor, pin: '2222' }
  const back = await a.do('refund', { originalId: s1.id, lines: [{ lineId: s1.lines[0].id, qty: 1 }], reason: 'Leaking', method: 'cash_usd', approver })
  assert.equal(back.total, 4.5)
  await a.do('void', { originalId: s2.id, reason: 'Wrong item', approver })
  await a.do('moveCash', { type: 'pay_in', amount: 20, reason: 'Change' })
  await assert.rejects(a.do('refund', { originalId: s1.id, lines: [{ lineId: s1.lines[0].id, qty: 3 }], reason: 'Again', method: 'cash_usd', approver }), code('return_exceeds_sale'))
  const s = await until('the till to notice', async () => { const x = await a.state(); return !x.connection.online && x })
  assert.equal(s.connection.pendingSales, 4)
  assert.deepEqual(s.sales.filter((x: any) => [s1.id, s2.id].includes(x.id)).map((x: any) => x.status).sort(), ['partially_refunded', 'voided'])
  const variant = shop.variants.mazoe!.variant
  assert.equal(s.stock.local[variant], s.stock.cloud[variant] - 2)
  a.line.cut = false
  await a.do('sync')
  const done = await a.synced()
  assert.equal((await sales(shop)).length, before + 4)
  assert.equal(await stockOf(shop, 'mazoe'), done.stock.local[variant])
  assert.equal(done.stock.pending[variant], undefined)
})

test('3. an answer lost on the way back does not record a sale twice', async () => {
  a.line.loseAnswers = 2
  const before = (await sales(shop)).length
  await a.do('sell', { lines: [line(shop, 'mazoe')], payments: cash(4.5) })
  await until('the answers to be lost', () => a.line.loseAnswers === 0)
  await a.do('sync')
  await a.synced()
  assert.equal((await sales(shop)).length, before + 1)
})

test('4. a power cut keeps what was sold, and the drawer stays open', async () => {
  a.line.cut = true
  const clientId = randomUUID()
  const sale = await a.do('sell', { clientId, lines: [line(shop, 'mazoe')], payments: cash(4.5) })
  await a.kill()
  await a.start()
  const s = await a.state()
  assert.equal(s.sales[0].id, clientId)
  assert.ok(s.shiftId)
  assert.equal(s.session, undefined)
  await assert.rejects(a.do('sell', { lines: [line(shop, 'mazoe')], payments: cash(4.5) }), code('sign_in'))
  await a.do('signIn', { employeeId: shop.staff.cashier, pin: '1111' }) // Argon2, with no connection
  const again = await a.do('sell', { clientId, lines: [line(shop, 'mazoe')], payments: cash(4.5) })
  assert.equal(again.number, sale.number)
  a.line.cut = false
  await a.synced()
})

test('5. a price changed in the cloud meanwhile: the customer pays what the till showed', async () => {
  a.line.cut = true
  await a.do('sell', { lines: [line(shop, 'bread')], payments: cash(1), expectedTotal: 1 })
  await cloud(shop, `variants/${shop.variants.bread!.variant}`, { price: '1.25' }, 'PATCH')
  a.line.cut = false
  await a.do('sync')
  await a.synced()
  const t = (await sales(shop))[0]
  assert.deepEqual([t.total, t.review_flags], ['1.00', ['price_differs']])
  await until('the new price', () => a.do('sell', { lines: [line(shop, 'bread')], payments: cash(1.25), expectedTotal: 1.25 }))
})

test('6. a record the cloud refuses is set aside, shown, and does not block the rest', async () => {
  await a.synced()
  await cloud(shop, 'business', { enabled_payments: ['cash_usd'] }, 'PATCH')
  const before = (await sales(shop)).length
  await a.do('sell', { lines: [line(shop, 'mazoe')], payments: [{ method: 'card', amount: 4.5, reference: '1234' }] })
  await a.do('sell', { lines: [line(shop, 'mazoe')], payments: cash(4.5) })
  const s = await until('a refusal', async () => { const x = await a.state(); return x.connection.refused.length && !x.connection.pending && x })
  assert.equal(s.connection.refused[0].error.code, 'method_disabled')
  assert.equal((await sales(shop)).length, before + 1)
  await cloud(shop, 'business', { enabled_payments: ['cash_usd', 'cash_zig', 'card', 'ecocash'] }, 'PATCH')
  await a.do('retryRefused')
  await a.synced()
  assert.equal((await a.state()).connection.refused.length, 0)
  assert.equal((await sales(shop)).length, before + 2)
})

test('7. rules at the till: wrong totals, low stock, references, PIN lock', async () => {
  await assert.rejects(a.do('sell', { lines: [line(shop, 'mazoe')], payments: cash(4), expectedTotal: 4.5 }), code('payment_mismatch'))
  await assert.rejects(a.do('sell', { lines: [line(shop, 'mazoe')], payments: cash(4), expectedTotal: 4 }), code('total_changed'))
  await assert.rejects(a.do('sell', { lines: [line(shop, 'scarce', 2)], payments: cash(4) }), code('insufficient_stock'))
  await assert.rejects(a.do('sell', { lines: [line(shop, 'mazoe')], payments: [{ method: 'card', amount: 4.5 }] }), code('reference_required'))
  await assert.rejects(a.do('sell', { lines: [line(shop, 'mazoe', 1, { discount: { type: 'percent', value: 50 } })], payments: cash(2.25) }), code('approval_required'))
  for (let i = 0; i < 5; i++) await assert.rejects(a.do('signIn', { employeeId: shop.staff.supervisor, pin: '9999' }), code('invalid_credentials'))
  await assert.rejects(a.do('signIn', { employeeId: shop.staff.supervisor, pin: '2222' }), code('pin_locked'))
})

test('8. closing the drawer in both currencies matches the cloud', async () => {
  await a.do('sell', { lines: [line(shop, 'mazoe')], payments: [{ method: 'cash_zig', amount: 4.5, tendered: 112.5 }] })
  const shift = (await a.state()).shifts[0]
  await assert.rejects(a.do('closeShift', { counted: { USD: shift.expected.USD } }), code('count_required'))
  await a.do('closeShift', { counted: { USD: shift.expected.USD - 1, ZiG: 112.5 } })
  await a.synced()
  const r = (await cloud(shop, 'shifts?status=closed')).results[0].reconciliation
  assert.deepEqual([r.USD.variance, r.ZiG.variance], ['-1.00', '0.00'])
})

test('9. a revoked till stops talking to the cloud but keeps its sales, and can be paired again', async () => {
  const b = await new TestTill('b').ready(shop.tills[1]!.code, shop.staff.cashier)
  b.line.cut = true
  const sale = await b.do('sell', { lines: [line(shop, 'mazoe')], payments: cash(4.5) })
  await cloud(shop, `devices/${shop.tills[1]!.id}/revoke`, {})
  b.line.cut = false
  await until('the till to learn it', async () => { await b.do('sync'); return (await b.state()).connection.revoked })
  const { pairing_code } = await cloud(shop, `devices/${shop.tills[1]!.id}/pairing-code`, {})
  await b.do('pair', { code: pairing_code })
  await b.synced()
  assert.ok((await sales(shop)).some((t) => t.client_id === sale.id))
  await b.kill()
})
