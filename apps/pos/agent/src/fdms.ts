/** ZIMRA Fiscal Device Gateway: what is signed, and the calls. Specification v7.2, sections 4, 11 and 13. */
import { createHash, sign, X509Certificate } from 'node:crypto'
import { request as http } from 'node:http'
import { request as https } from 'node:https'
import { cents, moneyText, scaled } from '../../../../packages/shared/lib/pricing.ts'
import type { Row } from './db.ts'

export const FDMS = { test: 'https://fdmsapitest.zimra.co.zw', production: 'https://fdmsapi.zimra.co.zw' } as Record<string, string>
const COUNTERS = ['SaleByTax', 'SaleTaxByTax', 'CreditNoteByTax', 'CreditNoteTaxByTax', 'DebitNoteByTax', 'DebitNoteTaxByTax', 'BalanceByMoneyType']
export const MONEY = ['Cash', 'Card', 'MobileWallet', 'Coupon', 'Credit', 'BankTransfer', 'Other']

const percent = (v: unknown) => (v === undefined || v === null ? '' : moneyText(scaled(v as string, 2)))

export function receiptString(deviceId: number, r: Row, previous?: string): string {
  const taxes = [...r.receiptTaxes].sort((a, b) => a.taxID - b.taxID || String(a.taxCode ?? '').localeCompare(String(b.taxCode ?? '')))
  return [
    deviceId, r.receiptType.toUpperCase(), r.receiptCurrency.toUpperCase(), r.receiptGlobalNo, r.receiptDate, cents(r.receiptTotal),
    ...taxes.map((t) => `${t.taxCode ?? ''}${percent(t.taxPercent)}${cents(t.taxAmount)}${cents(t.salesAmountWithTax)}`), previous ?? '',
  ].join('')
}
export function dayString(deviceId: number, no: number, date: string, counters: Row[]): string {
  const rank = (c: Row) => (c.fiscalCounterType === 'BalanceByMoneyType' ? MONEY.indexOf(c.fiscalCounterMoneyType) : c.fiscalCounterTaxID)
  const rows = counters.filter((c) => cents(c.fiscalCounterValue) !== 0).sort((a, b) =>
    COUNTERS.indexOf(a.fiscalCounterType) - COUNTERS.indexOf(b.fiscalCounterType) ||
    a.fiscalCounterCurrency.localeCompare(b.fiscalCounterCurrency) || rank(a) - rank(b))
  return `${deviceId}${no}${date}${rows.map((c) =>
    `${c.fiscalCounterType}${c.fiscalCounterCurrency}${c.fiscalCounterType === 'BalanceByMoneyType' ? c.fiscalCounterMoneyType : percent(c.fiscalCounterTaxPercent)}`.toUpperCase() +
    cents(c.fiscalCounterValue)).join('')}`
}
export function signText(privateKey: string, text: string) {
  return { hash: createHash('sha256').update(text).digest('base64'), signature: sign('sha256', Buffer.from(text), privateKey).toString('base64') }
}
export const verificationCode = (signature: string) => createHash('md5').update(Buffer.from(signature, 'base64')).digest('hex').slice(0, 16).toUpperCase()
export function qrUrl(base: string, deviceId: number, date: string, globalNo: number, signature: string) {
  const [y, m, d] = date.slice(0, 10).split('-')
  return `${base.replace(/\/+$/, '')}/${String(deviceId).padStart(10, '0')}${d}${m}${y}${String(globalNo).padStart(10, '0')}${verificationCode(signature)}`
}

export class FdmsError extends Error {
  status: number
  body: any
  constructor(status: number, message: string, body?: unknown) {
    super(message)
    this.status = status
    this.body = body
  }
  /** Not reached, or not able to answer now */
  get temporary() {
    return this.status === 0 || this.status === 408 || this.status === 429 || this.status >= 500
  }
}

export interface FdmsAccess {
  base: string
  deviceId: number
  model: string
  version: string
  key?: string
  certificate?: string
  /** Extra authority to trust. Only for a simulator. */
  ca?: string
}

export function call(a: FdmsAccess, method: string, path: string, body?: unknown): Promise<any> {
  const url = new URL(path, a.base)
  const payload = body === undefined ? undefined : JSON.stringify(body)
  const isPublic = path.startsWith('/Public/')
  return new Promise((ok, fail) => {
    const req = (url.protocol === 'http:' ? http : https)(url, {
      method, timeout: 30_000, ...(!isPublic && { key: a.key, cert: a.certificate }), ...(a.ca && { ca: a.ca }),
      headers: {
        accept: 'application/json', DeviceModelName: a.model, DeviceModelVersion: a.version,
        ...(payload && { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) }),
      },
    }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (c) => chunks.push(c))
      res.on('error', (e) => fail(new FdmsError(0, e.message)))
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString()
        let data: any
        try {
          data = text ? JSON.parse(text) : {}
        } catch {
          return fail(new FdmsError(502, 'ZIMRA’s answer could not be read.'))
        }
        if (res.statusCode! < 300) ok(data)
        else fail(new FdmsError(res.statusCode!, [data.errorCode, data.detail ?? data.title].filter(Boolean).join(': ') || `ZIMRA answered ${res.statusCode}.`, data))
      })
    })
    req.on('timeout', () => req.destroy(new Error('ZIMRA did not answer in 30 seconds.')))
    req.on('error', (e) => fail(new FdmsError(0, e.message)))
    req.end(payload)
  })
}

export const expires = (certificate: string) => Date.parse(new X509Certificate(certificate).validTo)
