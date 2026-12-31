import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { bestPromotion, calculate, cents, milli, moneyText, portion, rateOf, scaled, unitPrice } from '../lib/pricing.ts'

const vectors = JSON.parse(readFileSync(new URL('../fixtures/pricing-vectors.json', import.meta.url), 'utf8'))

test('every cart priced by the server comes out the same, to the cent', () => {
  for (const c of vectors.carts) {
    const r = calculate(
      c.lines.map((l: any) => ({ qty: milli(l.qty), unit: cents(l.price), rate: rateOf(l.rate), discount: l.discount, promotion: cents(l.promotion) })),
      c.cart, c.inclusive,
    )
    const got = {
      subtotal: moneyText(r.subtotal), discount: moneyText(r.discount), tax: moneyText(r.tax), total: moneyText(r.total),
      lines: r.lines.map((l) => ({ gross: moneyText(l.gross), net: moneyText(l.net), tax: moneyText(l.tax), total: moneyText(l.total) })),
    }
    assert.deepEqual(got, c.expected)
  }
  assert.equal(vectors.carts.length, 400)
})

test('partial refunds match the server', () => {
  for (const p of vectors.portions) assert.equal(moneyText(portion(cents(p.value), p.already, p.taking, p.whole)), p.expected)
})

test('decimal text is never read through a float', () => {
  assert.equal(scaled('1.005', 2), 101)
  assert.equal(scaled(1.005, 2), 101)
  assert.equal(scaled('-0.5', 2), -50)
  assert.equal(scaled('.25', 2), 25)
  assert.throws(() => scaled('1,5', 2))
  assert.equal(moneyText(-5), '-0.05')
})

test('the most specific price rule and the best promotion win', () => {
  const base = { variant: 'v', price_list: null, shop: null, min_qty: '0.000', starts_at: null, ends_at: null }
  const rules = [
    { ...base, id: '1', price: '9.00', min_qty: '10' }, { ...base, id: '2', price: '9.50', shop: 's' }, { ...base, id: '3', price: '1.00', shop: 'other' },
    { ...base, id: '4', price: '2.00', ends_at: '2020-01-01T00:00:00Z' },
  ]
  assert.equal(unitPrice(1000, 'v', 1000, [rules[0]!], 's', null), 1000)
  assert.equal(unitPrice(1000, 'v', 10000, rules, 's', null), 950)
  assert.equal(unitPrice(1000, 'v', 10000, [rules[0]!, rules[2]!, rules[3]!], 's', null), 900)
  const p = { id: 'a', name: 'A', kind: 'percent' as const, value: '10', buy_qty: 0, get_qty: 0, products: [], categories: [], shops: [], starts_at: '2020-01-01T00:00:00Z', ends_at: null, is_active: true }
  const three = { ...p, id: 'b', kind: 'buy_x_get_y' as const, buy_qty: 2, get_qty: 1 }
  assert.deepEqual(bestPromotion([p, three], 'x', null, 's', 100, 3000), { id: 'b', name: 'A', amount: 100 })
  assert.equal(bestPromotion([{ ...p, products: ['y'] }], 'x', null, 's', 100, 1000), null)
})
