/** Printing, labels, barcodes, scales and the local server's guard. Printers and scales here are SIMULATED sockets. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createServer } from 'node:net'
import { test } from 'node:test'
import { barcodeSvg, checkDigit, code128Values, equivalents, expandUpcE, identify, internalEan13, modules, scaleLabel } from '../../../../packages/shared/lib/barcode.ts'
import { kitchenTicket, label, Paper, readWeight, receipt, send, weigh, wrap } from '../src/print.ts'
import { receiptString, verificationCode } from '../src/fdms.ts'

test('barcodes: check digits, kinds and equivalents', () => {
  assert.equal(checkDigit('400638133393'), '1')
  assert.deepEqual(['4006381333931', '73513537', '036000291452', '04252614', '4006381333930', 'KFM-01'].map(identify), ['EAN-13', 'EAN-8', 'UPC-A', 'UPC-E', 'Code 128', 'Code 128'])
  assert.equal(expandUpcE('04252614'), '042100005264')
  assert.ok(equivalents('036000291452').includes('0036000291452'))
  assert.equal(identify(internalEan13(42)), 'EAN-13')
  const weighed = '2100123' + '00355'
  assert.deepEqual(scaleLabel(weighed + checkDigit(weighed), { weight: ['21'], price: ['22'] }), { item: '00123', grams: 355 })
  assert.equal(scaleLabel('4006381333931', { weight: ['21'], price: [] }), null)
})

test('barcodes: drawings', () => {
  // The worked example of the EAN-13 standard: 95 modules, first digit carried by parity.
  assert.equal(modules('4006381333931'), '10100011010100111010111101111010001001011001101010100001010000101000010111010010000101100110101')
  assert.deepEqual(code128Values('PJJ123C'), [104, 48, 42, 42, 17, 18, 19, 35, 55, 106])
  assert.deepEqual(code128Values('123456'), [105, 12, 34, 56, 44, 106])
  assert.equal(modules('73513537').length, 67)
  assert.equal(modules('04252614').length, 51)
  assert.match(barcodeSvg('A<B'), /A&#60;B/)
})

const business = { name: 'Café Msasa', timezone: 'Africa/Harare', address: '1 Road', tin: '123', vat_number: '', receipt_footer: 'Thank you' }
const sale = {
  number: 'KFM-1', kind: 'sale', createdAt: '2026-12-30T10:00:00Z', cashierName: 'Cathy', inclusive: true, change: 0.5, changeCurrency: 'USD', changeValue: 0.5,
  lines: [{ name: 'A product with a rather long name that must wrap', qty: 2, c: { unit: 450, gross: 900, net: 850, total: 850 } }],
  payments: [{ method: 'cash_usd', currency: 'USD', amount: 9, tendered: 9 }], c: { subtotal: 900, discount: 50, tax: 111, total: 850 },
}
test('a receipt fits the paper, adds up on paper and reaches a network printer', async () => {
  const bytes = receipt(sale, business, { name: 'Main' }, 32).cut().bytes()
  const text = bytes.toString('latin1').replace(/\x1b[@Eadt].|\x1d[!VhwH].|[\x00-\x09\x0b-\x1f]/g, '')
  assert.ok(text.split('\n').every((l) => l.length <= 34), text)
  assert.match(text, /Cafe Msasa/)
  assert.match(text, /TOTAL USD +8\.50/)
  assert.match(text, /30 Dec 2026, 12:00:00/)
  let got = Buffer.alloc(0)
  const printer = createServer((s) => s.on('data', (d) => (got = Buffer.concat([got, d]))))
  await new Promise<void>((r) => printer.listen(0, '127.0.0.1', r))
  await send({ kind: 'network', host: '127.0.0.1', port: (printer.address() as any).port }, bytes)
  assert.deepEqual(got, bytes)
  printer.close()
  await assert.rejects(send({ kind: 'network', host: '127.0.0.1', port: 9 }, bytes), /could not be reached/)
})

test('drawer pulse, kitchen ticket and labels', () => {
  assert.ok(new Paper(42).drawer(0).bytes().includes(Buffer.from([0x1b, 0x70, 0, 50, 250])))
  const k = kitchenTicket({ type: 'dine_in', number: 12 }, { number: 3, createdAt: sale.createdAt }, [{ qty: 2, name: 'Burger', modifiers: [{ name: 'Cheese' }], note: 'No onion' }], 42, 'P1', 'Tino').bytes().toString('latin1')
  assert.match(k, /Table P1/)
  assert.match(k, /No onion/)
  const zpl = label({ name: 'Mazoe ^XZ', code: '4006381333931', price: '$4.50', copies: 3 }, 'zpl').toString()
  assert.match(zpl, /\^BEN,60,Y,N\^FD400638133393\^FS\^PQ3\^XZ$/)
  assert.equal(zpl.match(/\^XZ/g)!.length, 1)
  assert.deepEqual(wrap('aaa bbb ccccccccc', 5), ['aaa', 'bbb', 'ccccc', 'cccc'])
})

test('scale readings', async () => {
  assert.deepEqual([readWeight('ST,GS,+  1.234kg'), readWeight('US,GS,+  0.500kg'), readWeight('355 g'), readWeight('ERR')], [
    { kg: 1.234, stable: true }, { kg: 0.5, stable: false }, { kg: 0.355, stable: true }, null])
  const scale = createServer((s) => s.on('data', () => (s.write('ST,GS,+  0.'), setTimeout(() => s.write('355kg\r\n'), 20))))
  await new Promise<void>((r) => scale.listen(0, '127.0.0.1', r))
  assert.deepEqual(await weigh('127.0.0.1', (scale.address() as any).port), { kg: 0.355, stable: true })
  scale.close()
})

test('fiscal text matches a published example', () => {
  // ZIMRA specification v7.2, section 13.2.1, second credit note. The backend is held to the same one.
  const text = receiptString(322, {
    receiptType: 'CreditNote', receiptCurrency: 'USD', receiptGlobalNo: 85, receiptDate: '2020-09-19T09:23:07', receiptTotal: -40.35,
    receiptTaxes: [{ taxID: 3, taxPercent: 14.5, taxAmount: -3, salesAmountWithTax: -23 }, { taxID: 1, taxAmount: 0, salesAmountWithTax: -7 }, { taxID: 2, taxPercent: 0, taxAmount: 0, salesAmountWithTax: -10 }],
  }, 'hNVJXP/ACOiE8McD3pKsDlqBXpuaUqQOfPnMyfZWI9k=')
  assert.equal(createHash('sha256').update(text).digest('base64'), 'F9/QB0vhxQlEF2nk+oebwP8V+qBcNlOFvoTeE/1QxPc=')
  assert.equal(verificationCode(Buffer.from('x').toString('base64')).length, 16)
})
