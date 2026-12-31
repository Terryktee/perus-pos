/** The branch network: several till processes, the internet down, the host lost and found */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { cloud, free, startCloud, stopAll, TestTill, until } from './harness.ts'
import type { Seed } from './harness.ts'

let cafe: Seed
const line = (s: Seed, key: string, qty = 1, more = {}) => ({ productId: s.variants[key]!.product, qty, unitPrice: 0, ...more })
const cash = (amount: number) => [{ method: 'cash_usd', amount, tendered: amount }]
const code = (c: string) => (e: any) => (assert.equal(e.code, c, e.message), true)
const sales = async (s: Seed) => (await cloud(s, 'transactions?page_size=200')).results as any[]
const stockOf = async (s: Seed, key: string) => Number((await cloud(s, `stock-levels?variant=${s.variants[key]!.variant}`)).results[0].on_hand)

before(async () => {
  ;({ cafe } = await startCloud())
}, { timeout: 180_000 })
after(stopAll)

test('10. a branch of tills: orders, kitchen, payment and stock pass between them without the internet', async () => {
  const lan = { PERUS_LAN_PORT: String(await free()), PERUS_LAN_DISCOVERY: String(await free()) }
  await cloud(cafe, `locations/${cafe.location}`, { gateway: { name: 'Counter', device: cafe.tills[0]!.id } }, 'PATCH')
  const [host, waiter, kitchen] = await Promise.all([0, 1, 2].map((i) => new TestTill(`cafe${i}`, lan).ready(cafe.tills[i]!.code, cafe.staff.cashier)))  as [TestTill, TestTill, TestTill]
  const linked = (t: TestTill) => until(`${t.name} to join the branch`, async () => (await t.state()).branch.state === 'connected')
  await Promise.all([host, waiter, kitchen].map(linked))
  for (const t of [host, waiter, kitchen]) t.line.cut = true

  // An order taken on one till shows in the kitchen, and its progress comes back.
  const burger = { ...line(cafe, 'burger', 2), modifiers: [cafe.cheese] }
  const { id } = await waiter.do('createOrder', { type: 'dine_in', tableId: cafe.tables![0], guests: 2 })
  await waiter.do('addOrderItems', { id, lines: [burger, line(cafe, 'cola', 2)] })
  await waiter.do('sendToKitchen', { id })
  const order = (t: TestTill) => t.state().then((s) => s.orders.find((o: any) => o.id === id))
  const seen = await until('the kitchen to get the ticket', async () => { const o = await order(kitchen); return o?.tickets.length && o })
  await kitchen.do('ticketStatus', { id, ticket: seen.tickets[0].id, status: 'preparing' })
  await until('the waiter to see it', async () => (await order(waiter)).tickets[0].status === 'preparing')
  await assert.rejects(host.do('createOrder', { type: 'dine_in', tableId: cafe.tables![0] }), code('table_occupied'))
  await assert.rejects(waiter.do('changeOrderItem', { id, item: seen.items[0].id, patch: { qty: 5 } }), code('already_sent'))

  // Two tills try to take payment at once: one succeeds.
  const pay = { payments: cash(16), expectedTotal: 16 }
  const tried = await Promise.allSettled([host.do('payOrder', { id, ...pay }), waiter.do('payOrder', { id, ...pay })])
  assert.equal(tried.filter((r) => r.status === 'fulfilled').length, 1)
  await until('everyone to see it paid', async () => (await Promise.all([host, waiter, kitchen].map(order))).every((o) => o.status === 'paid'))
  const table = (await kitchen.state()).tables.find((t: any) => t.id === cafe.tables![0])
  assert.equal(table.status, 'cleaning')
  const beef = cafe.variants.beef!.variant
  for (const t of [host, waiter, kitchen]) assert.equal((await t.state()).stock.local[beef], 99.6)

  // The host goes away: the others carry on, and catch up when it returns.
  await host.kill()
  await until('the loss to be noticed', async () => (await waiter.state()).branch.state === 'unavailable')
  const alone = await waiter.do('createOrder', { type: 'takeaway', customerName: 'Rudo' })
  await waiter.do('addOrderItems', { id: alone.id, lines: [line(cafe, 'cola', 1)] })
  const both = await kitchen.do('createOrder', { type: 'takeaway' })
  await waiter.do('payOrder', { id: alone.id, payments: cash(1.5) })
  await host.start()
  await until('the host to catch up', async () => {
    const o = (await host.state()).orders
    return o.find((x: any) => x.id === alone.id)?.status === 'paid' && o.find((x: any) => x.id === both.id)
  }, 40_000)

  // The internet returns: every sale is in the cloud once, and the stock agrees everywhere.
  for (const t of [host, waiter, kitchen]) t.line.cut = false
  await Promise.all([host, waiter, kitchen].map((t) => t.do('sync')))
  await Promise.all([host, waiter, kitchen].map((t) => t.synced()))
  assert.equal((await sales(cafe)).length, 2)
  assert.equal(await stockOf(cafe, 'cola'), 97)
  const cola = cafe.variants.cola!.variant
  for (const t of [host, waiter, kitchen]) {
    await until(`${t.name} to settle`, async () => { await t.do('sync'); const s = await t.state(); return s.stock.local[cola] === 97 && s.stock.pending[cola] === undefined })
  }

  // A computer without the branch key learns nothing.
  const r = await fetch(`http://127.0.0.1:${lan.PERUS_LAN_PORT}/box`, { method: 'POST', body: JSON.stringify({ session: 'x', n: 1, box: 'AAAA' }) })
  assert.deepEqual([r.status, await r.json()], [403, { error: 'refused' }])
})
