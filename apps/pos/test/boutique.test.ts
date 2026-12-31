/** A boutique on the real screens: choose a size and colour, then swap it for another. */
import assert from 'node:assert/strict'
import { after, before } from 'node:test'
import { Browser } from '../../../packages/shared/test/browser.ts'
import { story } from '../../../packages/shared/test/steps.ts'
import type { Page } from '../../../packages/shared/test/browser.ts'
import { startCloud, stopAll, TestTill } from '../agent/test/harness.ts'

let till: TestTill, browser: Browser, p: Page
const test = story()
before(async () => {
  const { wear } = await startCloud()
  browser = await Browser.start()
  till = await new TestTill('wear').ready(wear.tills[0]!.code, wear.staff.cashier)
  p = await browser.page([/status of 4\d\d .*api.do/])
})
after(async () => {
  await browser?.stop()
  stopAll()
})

test('choose size and colour and sell', async () => {
  await p.goto(`${till.url}/pos/sale`)
  await p.sees('Wrap dress')
  await p.shot('wear-shop')
  await p.clickText('Wrap dress')
  await p.click('Red')
  await p.click('M')
  await p.shot('wear-variant')
  await p.click('Add to bag')
  await p.press('F12')
  await p.click('Cash (USD)')
  await p.click('Complete sale')
  await p.sees('Receipt')
  const [sale] = (await till.state()).sales
  assert.match(sale.lines[0].name + JSON.stringify(sale.lines[0]), /Red/)
  await p.press('Escape')
})

test('swap it for another size on one exchange', async () => {
  await p.click('Exchanges & Returns')
  const [sale] = (await till.state()).sales
  await p.clickText(sale.number)
  await p.shot('wear-exchange')
  await p.click('Swap size')
  await p.sees('Wrap dress')
  await p.click('Black')
  await p.click('S')
  await p.shot('wear-swap')
  await p.click('Select S')
  await p.shot('wear-swap-chosen')
  await p.click('Complete even exchange')
  await p.fill('PIN', '2222')
  await p.click('Approve')
  await p.sees('Exchange recorded')
  const s = await till.state()
  assert.deepEqual(s.sales.slice(0, 2).map((x: any) => x.total).sort((a: number, b: number) => a - b), [40, 40])
  await till.synced()
  assert.deepEqual(p.problems, [])
})
