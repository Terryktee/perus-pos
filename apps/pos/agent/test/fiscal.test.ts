/** The till as a fiscal device, against a SIMULATOR of ZIMRA and the real cloud, which checks every signature again */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { startFdms } from './fdms-simulator.ts'
import { cloud, startCloud, stopAll, TestTill, until } from './harness.ts'
import type { Seed } from './harness.ts'

let shop: Seed
let zimra: Awaited<ReturnType<typeof startFdms>>
let t: TestTill
const line = (key: string, qty = 1, more = {}) => ({ productId: shop.variants[key]!.product, qty, unitPrice: 0, ...more })
const cash = (amount: number) => [{ method: 'cash_usd', amount, tendered: amount }]
const approver = () => ({ employeeId: shop.staff.supervisor, pin: '2222' })
const quiet = () => until('every receipt to be submitted', async () => { const s = await t.state(); return s.fiscal.queued === 0 && !s.fiscal.error && s })

before(async () => {
  ;[{ shop }, zimra] = await Promise.all([startCloud(), startFdms(321, 'ABCD1234')])
  await cloud(shop, 'fiscal-devices', { device: shop.tills[0]!.id, environment: 'test', fdms_device_id: 321, serial_no: 'SIM-1', model_name: 'Perus', model_version: 'v1', activation_key: 'ABCD1234' })
  t = await new TestTill('f', { PERUS_FDMS_URL: zimra.url, PERUS_FDMS_CA: zimra.ca }).ready(shop.tills[0]!.code, shop.staff.cashier)
  await until('registration', async () => (await t.state()).fiscal.registered)
}, { timeout: 180_000 })
after(() => {
  zimra.stop()
  stopAll()
})

test('registers with its own key and the required name', () => {
  assert.match(zimra.subject, /CN=ZIMRA-SIM-1-0000000321/)
})

test('signs while ZIMRA cannot be reached and submits in order later, even when an answer is lost', async () => {
  zimra.down = true
  const first = await t.do('sell', { lines: [line('mazoe', 2, { discount: { type: 'amount', value: 0.33 } }), line('bread')], payments: cash(10), approver: approver() })
  assert.equal(first.fiscal.label, 'FISCAL TAX INVOICE')
  assert.match(first.fiscal.url, /^https:\/\/simulator\.invalid\/0000000321\d{8}0000000001[0-9A-F]{16}$/)
  await t.do('sell', { lines: [line('sugar', 0.355)], payments: [{ method: 'card', amount: 0.39, reference: '77' }] })
  await t.do('refund', { originalId: first.id, lines: [{ lineId: first.lines[0].id, qty: 1 }], reason: 'Leaking', method: 'cash_usd', approver: approver() })
  assert.equal((await t.state()).fiscal.queued, 3)
  zimra.down = false
  zimra.loseAnswers = 2
  await t.do('sync')
  await quiet()
  assert.deepEqual(zimra.receipts.map((r) => [r.receiptType, r.receiptGlobalNo, r.receiptTotal, r.bad]), [
    ['FiscalInvoice', 1, 9.67, []], ['FiscalInvoice', 2, 0.39, []], ['CreditNote', 3, -4.34, []],
  ])
})

test('the cloud holds the same receipts, finds their signatures good, and nothing to reconcile', async () => {
  await t.synced()
  const rows = await until('the reports', async () => { const r = (await cloud(shop, 'fiscal-receipts')).results; return r.length === 3 && r.every((x: any) => x.status === 'submitted') && r })
  assert.deepEqual(rows.map((r: any) => r.signature_valid), [true, true, true])
  const now = Date.now()
  const r = await cloud(shop, 'fiscal/reconcile', { start: new Date(now - 3_600_000).toISOString(), end: new Date(now + 3_600_000).toISOString() })
  assert.deepEqual(r.issues, [])
})

test('an exchange gives a credit note and an invoice', async () => {
  const sale = await t.do('sell', { lines: [line('mazoe')], payments: cash(4.5) })
  const x = await t.do('exchange', { back: { originalId: sale.id, lines: [{ lineId: sale.lines[0].id, qty: 1 }], reason: 'Wrong one' }, sale: { lines: [line('mazoe'), line('bread')], payments: cash(1), expectedTotal: 5.5 }, approver: approver() })
  assert.deepEqual([x.refund.fiscal.label, x.sale.fiscal.label, x.toCustomer], ['CREDIT NOTE', 'FISCAL TAX INVOICE', 0])
  await quiet()
})

test('closes the day with counters ZIMRA agrees with, and opens the next with the next sale', async () => {
  await t.do('signIn', { employeeId: shop.staff.supervisor, pin: '2222' })
  await t.do('closeFiscalDay')
  await until('the day to close', async () => (await t.state()).fiscal.day.status === 'FiscalDayClosed')
  const { fiscalDayCounters: c } = zimra.closed[0]
  const value = (type: string, more: object = {}) => c.find((x: any) => x.fiscalCounterType === type && Object.entries(more).every(([k, v]) => x[k] === v))?.fiscalCounterValue
  assert.equal(value('BalanceByMoneyType', { fiscalCounterMoneyType: 'Cash' }), 10.83)
  assert.equal(value('BalanceByMoneyType', { fiscalCounterMoneyType: 'Card' }), 0.39)
  await until('the cloud to check the day', async () => (await cloud(shop, 'fiscal-days')).results[0]?.signature_valid)
  await t.do('sell', { lines: [line('mazoe')], payments: cash(4.5) })
  await quiet()
  assert.deepEqual([zimra.dayNo, zimra.receipts.at(-1).receiptCounter, zimra.receipts.at(-1).receiptGlobalNo, zimra.receipts.at(-1).bad], [2, 1, 7, []])
})
