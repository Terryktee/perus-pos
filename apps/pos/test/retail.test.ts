/** A cashier's day on the retail screens, in a real browser, against a real till and the real cloud. */
import assert from 'node:assert/strict'
import { after, before } from 'node:test'
import { Browser } from '../../../packages/shared/test/browser.ts'
import { story } from '../../../packages/shared/test/steps.ts'
import type { Page } from '../../../packages/shared/test/browser.ts'
import { startCloud, stopAll, TestTill } from '../agent/test/harness.ts'
import type { Seed } from '../agent/test/harness.ts'

let shop: Seed, till: TestTill, browser: Browser, p: Page
before(async () => {
  shop = (await startCloud()).shop
  browser = await Browser.start()
  till = await new TestTill('screens').start()
  p = await browser.page([/status of 4\d\d .*api.do/])
})
after(async () => {
  await browser?.stop()
  stopAll()
})
const test = story()
const total = async () => (await till.state()).sales[0].total as number

test('pair, sign in and open the till', async () => {
  await p.goto(`${till.url}/pos`)
  await p.sees('Set up this till')
  await p.fill('Pairing code', 'WRONG-CODE')
  await p.click('Pair this till')
  await p.run(`new Promise((ok, no) => { const t = setInterval(() => document.querySelector('form [role=alert]') && (clearInterval(t), ok()), 50); setTimeout(() => no(new Error('no message for a wrong code')), 9000) })`)
  await p.fill('Pairing code', shop.tills[0]!.code)
  await p.click('Pair this till')
  await p.sees('Who is selling?', 30_000)
  await p.shot('retail-sign-in')
  await p.click('Cathy')
  await p.keys('9999')
  await p.click('Sign in')
  await p.sees('That PIN is not right')
  await p.keys('1111')
  await p.press('Enter')
  await p.sees('Current Sale')
  await p.click('Open till')
  await p.fill('Cash in the drawer now (USD)', '50')
  await p.fill('Cash in the drawer now (ZiG)', '100')
  await p.click('Open till')
  await p.sees('Till open · $50.00')
})

test('scan, pay cash and print the receipt on screen', async () => {
  for (let i = 0; i < 2; i++) {
    await p.fill('Scan barcode', '6001234567895')
    await p.press('Enter')
  }
  await p.sees('2 items')
  await p.shot('retail-sale')
  await p.press('F12')
  await p.sees('Choose how the customer pays')
  assert.ok(await p.run(`window.__t.button('Complete sale').disabled`), 'nothing is chosen, so nothing can be completed')
  await p.shot('retail-payment-choose')
  await p.click('Cash (USD)')
  await p.fill('Cash received (USD)', '5')
  await p.sees('$4.00 short')
  assert.ok(await p.run(`window.__t.button('Complete sale').disabled`), 'too little cash completes nothing')
  await p.fill('Cash received (USD)', '10')
  await p.sees('Give $1.00 change')
  await p.shot('retail-payment')
  await p.click('Complete sale')
  await p.sees('Change')
  await p.shot('retail-receipt')
  assert.equal(await total(), 9)
  await p.click('New sale').catch(() => p.press('Escape'))
  await p.sees('Till open · $59.00')
})

test('weighed goods, a big discount needs a supervisor, and ZiG cash', async () => {
  await p.click('Sugar')
  await p.fill('Weight', '1.5')
  await p.press('Enter')
  await p.sees('1.5')
  await p.click('Mazoe Orange 2L')
  await p.sees('2 items')
  await p.click('Add cart discount')
  await p.fill('Discount percentage', '50')
  await p.shot('retail-discount')
  await p.click('Apply')
  await p.press('F12')
  await p.click('Cash (ZiG)')
  await p.click('Complete sale')
  await p.sees('Supervisor approval')
  await p.fill('PIN', '1234')
  await p.click('Approve')
  await p.fill('PIN', '2222')
  await p.click('Approve')
  await p.gone('Supervisor approval')
  await p.sees('Receipt')
  const [sale] = (await till.state()).sales
  assert.equal(sale.payments[0].method, 'cash_zig')
  await p.press('Escape')
})

test('hold a sale and take it back', async () => {
  await p.click('Bread')
  await p.press('F8')
  await p.fill('e.g. Lady', 'Blue jacket')
  await p.press('Enter')
  await p.sees('0 items')
  await p.click('Held Sales')
  await p.sees('Blue jacket')
  await p.shot('retail-held')
  await p.click('Resume')
  await p.sees('1 item')
})

test('sell without the internet, then everything reaches the cloud', async () => {
  till.line.cut = true
  await p.sees(/offline|no connection/i, 30_000)
  await p.press('F12')
  await p.click('Cash (USD)')
  await p.click('Complete sale')
  await p.sees('Receipt')
  await p.press('Escape')
  await p.click('Sync')
  await p.sees('On this till only')
  await p.shot('sync-offline')
  till.line.cut = false
  await p.click('Synchronise now')
  await till.synced()
  await p.sees('Nothing is waiting')
})

test('refund from the history', async () => {
  await p.click('Transactions')
  await p.shot('retail-transactions')
  const [bread] = (await till.state()).sales
  await p.clickText(bread.number)
  await p.click('Refund items')
  await p.shot('retail-refund')
  await p.click('Refund $1.00')
  await p.sees(/Supervisor approval|Refund recorded/)
  if ((await p.text()).includes('Supervisor approval')) {
    await p.fill('PIN', '2222')
    await p.click('Approve')
  }
  await p.sees('Refund recorded')
  const [back] = (await till.state()).sales
  assert.deepEqual([back.kind, back.total], ['refund', 1])
})

test('settings and the other screens draw without errors', async () => {
  for (const [path, words] of [['settings', 'Receipt printer'], ['cash', 'Cash'], ['sync', 'Synchronisation'], ['held', 'Held'], ['transactions', 'Transactions'], ['tables', 'Restaurant-only']] as const) {
    await p.goto(`${till.url}/pos/${path}`)
    await p.sees(words)
    await p.shot(`retail-${path}`)
    assert.ok(await p.fits(), `${path} is wider than the window`)
  }
})

test('the window can be reloaded again and again', async () => {
  // A browser allows six connections to one place, and may keep the pages someone left: none may hold on to its own.
  for (let i = 0; i < 14; i++) {
    await p.goto(`${till.url}/pos/${i % 2 ? 'cash' : 'sync'}`)
    await p.sees(i % 2 ? 'Cash' : 'Synchronisation', 8000)
  }
})

test('count the drawer and close the till', async () => {
  await p.goto(`${till.url}/pos/cash`)
  const s = await till.state()
  const { USD, ZiG } = s.shifts.find((x: any) => x.id === s.shiftId).expected
  await p.click('End-of-shift cash-up')
  await p.fill('Coins', String(USD))
  await p.fill('ZiG counted', String(ZiG))
  await p.shot('retail-close')
  await p.click('Close till session')
  await p.sees('Balanced')
  await p.shot('retail-closed')
  await till.synced()
  assert.deepEqual(p.problems, [])
})
