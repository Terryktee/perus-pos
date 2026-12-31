/** An evening at a restaurant on the real screens: table, modifiers, kitchen, split bill, reservation. */
import assert from 'node:assert/strict'
import { after, before } from 'node:test'
import { Browser } from '../../../packages/shared/test/browser.ts'
import { story } from '../../../packages/shared/test/steps.ts'
import type { Page } from '../../../packages/shared/test/browser.ts'
import { cloud, sleep, startCloud, stopAll, TestTill, until } from '../agent/test/harness.ts'
import type { Seed } from '../agent/test/harness.ts'

let cafe: Seed, till: TestTill, browser: Browser, p: Page
const test = story()
before(async () => {
  cafe = (await startCloud()).cafe
  browser = await Browser.start()
  till = await new TestTill('cafe').ready(cafe.tills[0]!.code, cafe.staff.cashier)
  p = await browser.page([/status of 4\d\d .*api.do/])
})
after(async () => {
  await browser?.stop()
  stopAll()
})

test('seat a table and order with extras', async () => {
  await p.goto(`${till.url}/pos/orders`)
  await p.click('New Order')
  await p.click('P1')
  await p.shot('cafe-new-order')
  await p.click('Open Dine-in order')
  await p.sees('Order #')
  await p.click('Burger')
  await p.click('Cheese')
  // News from the cloud must not undo what is chosen.
  const { catalogue } = await till.state()
  await cloud(cafe, 'categories', { name: 'Desserts' })
  await until('the new category', async () => (await till.state()).catalogue !== catalogue)
  await sleep(1000)
  await p.sees('Add to order · $6.50')
  await p.shot('cafe-extras')
  await p.click('Add to order')
  await p.click('Cola')
  await p.sees('$8.00')
  await p.click('Send to Kitchen')
  await p.sees('All items sent to kitchen')
  await p.shot('cafe-order')
})

test('the kitchen prepares it, takes back a slip, and serves', async () => {
  await p.click('Kitchen')
  await p.sees('Cheese')
  await p.shot('cafe-kitchen')
  await p.click('Start preparing')
  await p.click('Mark ready')
  await p.click('Move Ticket')
  await p.click('Mark ready')
  await p.click('Serve / Complete')
  await p.gone('Serve / Complete')
  assert.ok((await till.state()).orders[0].tickets.every((t: any) => t.status === 'completed'))
})

test('split the bill between cash and card', async () => {
  await p.click('Tables')
  await p.sees('Patio')
  await p.shot('cafe-tables')
  await p.click('Order Line')
  await p.click('Pay / Split Bill')
  await p.click('Split payment')
  await p.click('Cash (USD)')
  await p.fill('Cash received (USD)', '3')
  await p.click('Add payment')
  await p.sees('$5.00 still to pay')
  assert.ok(await p.run(`window.__t.button('Complete sale').disabled`), 'half paid is not paid')
  await p.click('Card (Swipe)')
  await p.fill('Reference', '004512')
  await p.shot('cafe-split')
  await p.click('Add payment')
  await p.sees('Paid in full')
  await p.shot('cafe-split-paid')
  await p.click('Complete sale')
  await p.sees('Receipt')
  const [sale] = (await till.state()).sales
  assert.equal(sale.total, 8)
  assert.deepEqual(sale.payments.map((x: any) => [x.method, x.amount]), [['cash_usd', 3], ['card', 5]])
  await p.press('Escape')
})

test('the used table waits for cleaning, another is reserved', async () => {
  await p.click('Tables')
  await p.sees(/cleaning/i)
  await p.click('P2')
  await p.sees('Table P2')
  await p.shot('cafe-table')
  await p.press('Escape')
  await till.synced()
  assert.deepEqual(p.problems, [])
})
