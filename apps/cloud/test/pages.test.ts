/** Opens every page and tab of Perus Cloud as an owner, on a desktop and on a phone, with real data behind it. */
import assert from 'node:assert/strict'
import { after, before } from 'node:test'
import { Browser } from '../../../packages/shared/test/browser.ts'
import { story } from '../../../packages/shared/test/steps.ts'
import type { Page } from '../../../packages/shared/test/browser.ts'
import { startCloud, startSite, stopAll, TestTill } from '../../pos/agent/test/harness.ts'

export const PASSWORD = 'correct-horse-battery'
let browser: Browser, p: Page, site: string
const test = story()
before(async () => {
  const { cafe } = await startCloud()
  const till = await new TestTill('cafe').ready(cafe.tills[0]!.code, cafe.staff.cashier)
  const { product, variant } = cafe.variants.cola!
  await till.do('sell', { lines: [{ productId: product, variantId: variant, qty: 2 }], payments: [{ method: 'cash_usd', amount: 5, tendered: 5 }] })
  await till.synced()
  site = await startSite()
  browser = await Browser.start()
  p = await browser.page([/status of 401/])
})
after(async () => {
  await browser?.stop()
  stopAll()
})

const PAGES: Record<string, string[]> = {
  '': [], sales: ['carts', 'approvals'], reports: ['by', 'tax'], cash: [], intelligence: ['stock', 'customers', 'suppliers', 'data', 'schedules'], 'intelligence/import': [],
  products: ['categories', 'brands', 'options', 'tax', 'shared'], pricing: ['rules', 'lists'], inventory: ['advice', 'transfers', 'counts', 'movements', 'batches', 'reserved'],
  purchases: ['receipts', 'returns'], suppliers: [], customers: [], messages: ['templates', 'channels'], employees: [], expenses: [], payments: ['check', 'unverified', 'refunds', 'providers'],
  fiscal: ['receipts', 'days', 'check'], locations: ['locations', 'stock'], floor: ['areas'], devices: [], sync: [], integrations: ['webhooks', 'deliveries'], audit: [], subscription: [],
  settings: ['money', 'selling', 'you'], support: ['help', 'status'],
}
const BAD = /this could not be loaded|went wrong|undefined|NaN|\[object|Invalid Date/

test('sign in', async () => {
  await p.goto(site)
  await p.fill('Email', 'owner@msasa.test')
  await p.fill('Password', 'wrong password 1')
  await p.click('Sign in')
  await p.sees(/not (correct|right|match)|incorrect|wrong/i)
  await p.fill('Password', PASSWORD)
  await p.click('Sign in')
  await p.sees('Net sales')
  await p.sees('$3.00')
  await p.shot('cloud-overview')
})

for (const [width, height, name] of [[1366, 768, 'desktop'], [390, 844, 'phone']] as const)
  test(`every page on a ${name}`, async () => {
    await p.size(width, height)
    const faults: string[] = []
    for (const [page, tabs] of Object.entries(PAGES)) {
      for (const tab of ['', ...tabs]) {
        const at = `${page.replace('/', '-') || 'overview'}${tab && `-${tab}`}`
        await p.goto(`${site}/cloud${page && `/${page}`}${tab && `?tab=${tab}`}`)
        await p.gone('Loading…')
        await p.run(`(async () => { for (let i = 0; i < 100 && (document.querySelector('[class*=animate-pulse]') || !document.querySelector('main h1')); i++) await new Promise((r) => setTimeout(r, 100)) })()`)
        const text = await p.text()
        if (BAD.test(text)) faults.push(`${at}: ${BAD.exec(text)![0]} … ${text.slice(0, 300)}`)
        if (!(await p.fits())) faults.push(`${at}: wider than the ${name}`)
        await p.shot(`cloud-${name}-${at}`)
      }
    }
    assert.deepEqual([...faults, ...p.problems], [])
  })
