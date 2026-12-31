/**
 * This till as a ZIMRA fiscal device, online mode: it signs each receipt as it is sold and submits it when it can.
 * The private key is made here and never leaves. Nothing here has been approved by ZIMRA; see docs/FISCALISATION.md.
 */
import { cents } from '../../../../packages/shared/lib/pricing.ts'
import type { Row } from './db.ts'
import { certificateRequest, newKey } from './der.ts'
import { Refused, messageOf } from './errors.ts'
import { call, dayString, expires, FDMS, FdmsError, qrUrl, receiptString, signText, verificationCode } from './fdms.ts'
import type { FdmsAccess } from './fdms.ts'
import type { FiscalHook, Till } from './till.ts'

const MONEY_TYPE: Record<string, string> = {
  cash_usd: 'Cash', cash_zig: 'Cash', card: 'Card', ecocash: 'MobileWallet', innbucks: 'MobileWallet', bank: 'BankTransfer', account: 'Credit', loyalty: 'Coupon',
}
const HOUR = 3_600_000
const num = (c: number) => c / 100
const nextSecond = (local: string) => new Date(Date.parse(`${local}Z`) + 1000).toISOString().slice(0, 19)

export class Fiscal implements FiscalHook {
  private till: Till
  private override?: { base: string; ca?: string }
  private busy = false
  private nextPing = 0
  error?: string

  constructor(till: Till, override?: { base: string; ca?: string }) {
    this.till = till
    this.override = override
  }

  private get setup(): Row | undefined {
    const f = this.till.vault.get<Row>('fiscal')
    return f?.enabled ? f : undefined
  }
  private get certificate() {
    const c = this.till.db.kv<{ device: number; pem: string }>('fiscalCertificate')
    return c && c.device === this.setup?.fdms_device_id ? c.pem : undefined
  }
  private get config() {
    return this.till.db.kv<Row>('fiscalConfig')
  }
  private access(): FdmsAccess {
    const f = this.setup!
    return {
      base: this.override?.base ?? FDMS[f.environment]!, ca: this.override?.ca, deviceId: f.fdms_device_id, model: f.model_name, version: f.model_version,
      key: this.till.vault.get<string>('fiscalKey'), certificate: this.certificate,
    }
  }
  private ask(method: string, action: string, body?: unknown) {
    const a = this.access()
    return call(a, method, `/Device/v1/${a.deviceId}/${action}`, body)
  }
  day(): Row | undefined {
    const row = this.till.db.get('SELECT data FROM fiscal_day ORDER BY no DESC LIMIT 1')
    return row && JSON.parse(row.data)
  }
  private saveDay(d: Row) {
    this.till.db.run('INSERT INTO fiscal_day VALUES (?,?,0) ON CONFLICT(no) DO UPDATE SET data=excluded.data, reported=0', d.number, JSON.stringify(d))
  }
  private localTime(ms = Date.now() + this.till.skew()) {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
      timeZone: this.till.cat.business.timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    }).formatToParts(ms).map((x) => [x.type, x.value]))
    return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}`
  }
  private queued() {
    return this.till.db.get("SELECT count(*) AS n FROM fiscal_receipt WHERE status='queued'")!.n as number
  }

  // -------------------------------------------------------------- signing

  private tax(rate: number, kind: string, on: string): Row {
    const taxes = (this.config!.applicableTaxes as Row[]).filter((t) => t.validFrom <= on && (!t.validTill || t.validTill >= on.slice(0, 10)))
    const found = taxes.find((t) => (kind === 'exempt' ? t.taxPercent === undefined || t.taxPercent === null : t.taxPercent !== undefined && t.taxPercent !== null && cents(t.taxPercent) === rate))
    if (!found) throw new Refused('no_fiscal_tax', kind === 'exempt' ? 'ZIMRA has no exempt tax for this device.' : `ZIMRA has no ${rate / 100}% tax for this device. Correct the product’s tax in Perus Cloud.`)
    return found
  }

  issue(sale: Row, original?: Row): Row | undefined {
    if (!this.setup || !this.certificate || !this.config || !sale.c.total) return undefined
    const { db } = this.till
    const credit = sale.kind !== 'sale'
    // Something sold without a fiscal receipt cannot be credited with one.
    if (credit && !original?.fiscal) return undefined
    const f = this.setup
    let day = this.day()
    if (day?.status === 'FiscalDayCloseInitiated') throw new Refused('fiscal_day_closing', 'ZIMRA is closing the fiscal day. Try again in a moment.')
    let now = this.localTime()
    // ZIMRA wants every receipt later than the one before, to the second, whatever the clock does.
    const last = day?.last ?? day?.opened
    if (last && now <= last) now = nextSecond(last)
    if (!day || day.status === 'FiscalDayClosed') {
      day = {
        number: (day?.number ?? this.till.db.kv<number>('fiscalLastDay') ?? 0) + 1, opened_at: this.till.now(), opened: now, local_date: now.slice(0, 10),
        status: 'FiscalDayOpened', sent: false, counters: [], receipt_count: 0,
      }
      now = nextSecond(now)
    }
    const max = Number(this.config.taxPayerDayMaxHrs ?? 24)
    if (Date.now() + this.till.skew() - Date.parse(day.opened_at) > max * HOUR) {
      throw new Refused('fiscal_day_expired', `The fiscal day has been open for more than ${max} hours. Connect to the internet so it can be closed with ZIMRA.`)
    }
    const sign = credit ? -1 : 1
    const inclusive = sale.inclusive as boolean
    const lines: Row[] = []
    const taxes = new Map<number, Row>()
    for (const l of sale.lines) {
      const t = this.tax(l.c.rate, l.c.kind, now)
      const mark = { ...(t.taxCode && { taxCode: t.taxCode }), ...(t.taxPercent !== undefined && t.taxPercent !== null && { taxPercent: Number(t.taxPercent) }), taxID: t.taxID }
      const line = (type: string, label: string, total: number, price: number, qty: number) => lines.push({
        receiptLineType: type, receiptLineNo: lines.length + 1, ...(l.hsCode && { receiptLineHSCode: l.hsCode }), receiptLineName: label.slice(0, 200),
        receiptLinePrice: num(price), receiptLineQuantity: qty, receiptLineTotal: num(total), ...mark,
      })
      line('Sale', l.variantLabel ? `${l.name} (${l.variantLabel})` : l.name, sign * l.c.gross, sign * l.c.unit, l.c.qty / 1000)
      const off = l.c.gross - l.c.net
      if (off) line('Discount', `Discount on ${l.name}`, -sign * off, -sign * off, 1)
      const sum = taxes.get(t.taxID) ?? { ...mark, tax: 0, sales: 0 }
      sum.tax += sign * l.c.tax
      sum.sales += sign * l.c.total
      taxes.set(t.taxID, sum)
    }
    const total = sign * sale.c.total
    const paid = new Map<string, number>()
    for (const p of sale.payments) {
      const type = MONEY_TYPE[p.method] ?? 'Other'
      paid.set(type, (paid.get(type) ?? 0) + sign * cents(p.amount))
    }
    if (sale.change) paid.set('Cash', (paid.get('Cash') ?? 0) - sign * cents(sale.change))
    const globalNo = (this.till.db.kv<number>('fiscalLastGlobal') ?? 0) + 1
    const customer = sale.customerId ? this.till.cat.customers.get(sale.customerId) : undefined
    const receipt: Row = {
      receiptType: credit ? 'CreditNote' : 'FiscalInvoice', receiptCurrency: 'USD', receiptCounter: day.receipt_count + 1, receiptGlobalNo: globalNo,
      invoiceNo: sale.number, receiptDate: now, receiptLinesTaxInclusive: inclusive, receiptLines: lines,
      receiptTaxes: [...taxes.values()].map(({ tax, sales, ...m }) => ({ ...m, taxAmount: num(tax), salesAmountWithTax: num(sales) })),
      receiptPayments: [...paid].filter(([, v]) => v).map(([moneyTypeCode, v]) => ({ moneyTypeCode, paymentAmount: num(v) })),
      receiptTotal: num(total), receiptPrintForm: 'Receipt48',
      userInfo: { username: sale.cashierId.slice(0, 8), userFullName: sale.cashierName },
      ...(/^\d{10}$/.test(customer?.tax_number ?? '') && { buyerData: { buyerRegisterName: customer!.name, buyerTIN: customer!.tax_number } }),
      ...(credit && {
        receiptNotes: sale.reason,
        creditDebitNote: { deviceID: original!.fiscal.deviceId, receiptGlobalNo: original!.fiscal.globalNo, fiscalDayNo: original!.fiscal.dayNo },
      }),
    }
    const previous = day.receipt_count ? day.last_hash : undefined
    const signed = signText(this.till.vault.get<string>('fiscalKey')!, receiptString(f.fdms_device_id, receipt, previous))
    receipt.receiptDeviceSignature = signed
    this.count(day, credit ? 'CreditNote' : 'Sale', receipt)
    Object.assign(day, { receipt_count: receipt.receiptCounter, last_hash: signed.hash, last: now })
    this.saveDay(day)
    db.put('fiscalLastGlobal', globalNo)
    const url = qrUrl(this.config.qrUrl, f.fdms_device_id, now, globalNo, signed.signature)
    db.run(
      "INSERT INTO fiscal_receipt (global_no,client_id,day,status,data) VALUES (?,?,?,'queued',?)", globalNo, sale.id, day.number,
      JSON.stringify({ receipt, previous, original: original?.id, issued_at: sale.createdAt, url, ...signed }),
    )
    return {
      label: credit ? 'CREDIT NOTE' : this.config.vatNumber ? 'FISCAL TAX INVOICE' : 'FISCAL INVOICE', environment: f.environment, deviceId: f.fdms_device_id,
      serialNo: this.config.deviceSerialNo ?? f.serial_no, dayNo: day.number, counter: receipt.receiptCounter, globalNo, date: now, url,
      code: verificationCode(signed.signature).match(/.{4}/g)!.join('-'), verifyAt: this.config.qrUrl,
      taxpayer: { name: this.config.taxPayerName, tin: this.config.taxPayerTIN, vat: this.config.vatNumber, branch: this.config.deviceBranchName, address: this.config.deviceBranchAddress },
      taxes: receipt.receiptTaxes, ...(credit && { credits: { invoiceNo: original!.number, globalNo: original!.fiscal.globalNo, deviceId: original!.fiscal.deviceId, date: original!.fiscal.date } }),
    }
  }
  private count(day: Row, kind: string, r: Row) {
    const add = (type: string, key: Row, value: number) => {
      if (!value) return
      const same = (day.counters as Row[]).find((c) => c.fiscalCounterType === type && c.fiscalCounterCurrency === r.receiptCurrency &&
        c.fiscalCounterTaxID === key.fiscalCounterTaxID && c.fiscalCounterMoneyType === key.fiscalCounterMoneyType)
      if (same) same.fiscalCounterValue = num(cents(same.fiscalCounterValue) + cents(value))
      else day.counters.push({ fiscalCounterType: type, fiscalCounterCurrency: r.receiptCurrency, ...key, fiscalCounterValue: value })
    }
    for (const t of r.receiptTaxes) {
      const key = { ...(t.taxPercent !== undefined && { fiscalCounterTaxPercent: t.taxPercent }), fiscalCounterTaxID: t.taxID }
      add(`${kind}ByTax`, key, t.salesAmountWithTax)
      add(`${kind}TaxByTax`, key, t.taxAmount)
    }
    for (const p of r.receiptPayments) add('BalanceByMoneyType', { fiscalCounterMoneyType: p.moneyTypeCode }, p.paymentAmount)
  }

  // -------------------------------------------------------------- talking to ZIMRA

  /** Do whatever is due. Called every few seconds; does nothing while offline. */
  async tick() {
    if (this.busy || !this.setup) return
    this.busy = true
    try {
      if (!this.certificate) await this.register()
      if (!this.config || Date.now() - (this.config.at ?? 0) > 12 * HOUR) await this.configure()
      await this.submit()
      await this.closing()
      await this.renew()
      await this.ping()
      this.error = undefined
    } catch (e) {
      const text = messageOf(e)
      if (text !== this.error) this.till.log(e instanceof FdmsError && e.status === 0 ? 'info' : 'failed', `ZIMRA: ${text}`)
      this.error = text
    } finally {
      this.busy = false
      this.till.changed()
    }
  }
  private async register() {
    const f = this.setup!
    if (!f.activation_key) throw new Error('This till has no fiscal certificate and its activation key was already used. Ask ZIMRA for a new key and enter it in Perus Cloud.')
    let key = this.till.vault.get<string>('fiscalKey')
    if (!key) this.till.vault.put('fiscalKey', (key = newKey()))
    const a = this.access()
    const r = await call(a, 'POST', `/Public/v1/${a.deviceId}/RegisterDevice`, { certificateRequest: certificateRequest(key, f.serial_no, a.deviceId), activationKey: f.activation_key })
    this.till.db.tx(() => {
      this.till.db.put('fiscalCertificate', { device: a.deviceId, pem: r.certificate })
      this.till.db.put('fiscalConfig', null)
      this.till.db.put('fiscalChanged', 1)
    })
    // Continue ZIMRA's numbering if this device was used before.
    const s = await this.ask('GET', 'GetStatus')
    this.till.db.tx(() => {
      if (s.lastReceiptGlobalNo > (this.till.db.kv<number>('fiscalLastGlobal') ?? 0)) this.till.db.put('fiscalLastGlobal', s.lastReceiptGlobalNo)
      if (s.lastFiscalDayNo > (this.till.db.kv<number>('fiscalLastDay') ?? 0)) this.till.db.put('fiscalLastDay', s.lastFiscalDayNo)
    })
    this.till.log('success', 'Registered with ZIMRA as a fiscal device.')
  }
  private async configure() {
    const c = await this.ask('GET', 'GetConfig')
    this.till.db.put('fiscalConfig', { ...c, at: Date.now() })
    this.till.db.put('fiscalChanged', 1)
  }
  private async submit() {
    const { db } = this.till
    const day = this.day()
    if (day && !day.sent) {
      try {
        const r = await this.ask('POST', 'OpenDay', { fiscalDayNo: day.number, fiscalDayOpened: day.opened })
        if (r.fiscalDayNo !== day.number) throw new Error(`ZIMRA opened day ${r.fiscalDayNo}, not ${day.number}. Contact support before selling more.`)
      } catch (e) {
        // The answer to an earlier try may have been lost: ask whether the day is open.
        if (!(e instanceof FdmsError) || e.temporary) throw e
        const s = await this.ask('GET', 'GetStatus')
        if (s.fiscalDayStatus !== 'FiscalDayOpened' || s.lastFiscalDayNo !== day.number) throw e
      }
      this.saveDay({ ...this.day()!, sent: true })
    }
    for (const row of db.all("SELECT * FROM fiscal_receipt WHERE status='queued' ORDER BY global_no")) {
      const data = JSON.parse(row.data)
      try {
        const r = await this.ask('POST', 'SubmitReceipt', { receipt: data.receipt })
        const blocking = (r.validationErrors ?? []).some((v: Row) => v.validationErrorColor !== 'Yellow')
        Object.assign(data, { response: r, submitted_at: this.till.now(), fdms_receipt_id: r.receiptID, error: r.validationErrors?.length ? { validationErrors: r.validationErrors } : undefined })
        db.run("UPDATE fiscal_receipt SET status='submitted', data=?, attempts=attempts+1, reported=0 WHERE global_no=?", JSON.stringify(data), row.global_no)
        if (r.validationErrors?.length) this.till.log(blocking ? 'failed' : 'info', `ZIMRA accepted receipt ${data.receipt.invoiceNo} with ${r.validationErrors.map((v: Row) => `${v.validationErrorCode} (${v.validationErrorColor})`).join(', ')}.`)
      } catch (e) {
        if (!(e instanceof FdmsError) || e.temporary || e.status === 401 || e.status === 403) throw e
        Object.assign(data, { error: { status: e.status, message: e.message, body: e.body } })
        db.run("UPDATE fiscal_receipt SET status='rejected', data=?, attempts=attempts+1, reported=0 WHERE global_no=?", JSON.stringify(data), row.global_no)
        this.till.log('failed', `ZIMRA refused receipt ${data.receipt.invoiceNo}: ${e.message}`)
      }
    }
  }
  /** Close the fiscal day at the next chance */
  requestClose() {
    this.till.me('pos.approve')
    const day = this.day()
    if (!day || day.status === 'FiscalDayClosed') throw new Refused('no_fiscal_day', 'No fiscal day is open.')
    this.saveDay({ ...day, want_close: true })
    this.till.pushSoon()
    this.till.changed()
    return { ok: true }
  }
  private async closing() {
    const day = this.day()
    if (!day || day.status === 'FiscalDayClosed') return
    if (day.status !== 'FiscalDayCloseInitiated') {
      const open = Date.now() + this.till.skew() - Date.parse(day.opened_at)
      const limit = Number(this.config!.taxPayerDayMaxHrs ?? 24) - Number(this.config!.taxpayerDayEndNotificationHrs ?? 1)
      const newDate = this.till.localDate(this.till.now()) !== day.local_date
      if (!(day.want_close || newDate || open > limit * HOUR) || this.queued() || (day.failed_at && !day.want_close)) return
      const text = dayString(this.setup!.fdms_device_id, day.number, day.local_date, day.counters)
      const signed = signText(this.till.vault.get<string>('fiscalKey')!, text)
      // From here no receipt may join this day.
      Object.assign(day, { status: 'FiscalDayCloseInitiated', ...signed, before: day.status })
      this.saveDay(day)
      try {
        await this.ask('POST', 'CloseDay', {
          fiscalDayNo: day.number, fiscalDayCounters: day.counters.filter((c: Row) => cents(c.fiscalCounterValue)), fiscalDayDeviceSignature: signed, receiptCounter: day.receipt_count,
        })
      } catch (e) {
        // If the answer was lost the status below tells; if it was refused, the day is still open.
        if (e instanceof FdmsError && !e.temporary) {
          this.saveDay({ ...day, status: 'FiscalDayCloseFailed', want_close: false, failed_at: this.till.now(), error: e.message.slice(0, 60) })
          throw e
        }
      }
    }
    const s = await this.ask('GET', 'GetStatus')
    if (s.fiscalDayStatus === 'FiscalDayClosed') {
      this.saveDay({ ...day, status: 'FiscalDayClosed', closed_at: this.till.now(), error: '' })
      this.till.log('success', `Fiscal day ${day.number} was closed with ${day.receipt_count} receipts.`)
    } else if (s.fiscalDayStatus !== 'FiscalDayCloseInitiated') {
      const error = String(s.fiscalDayClosingErrorCode ?? 'not closed')
      this.saveDay({ ...day, status: 'FiscalDayCloseFailed', want_close: false, failed_at: this.till.now(), error: error.slice(0, 60) })
      this.till.log('failed', `ZIMRA could not close fiscal day ${day.number}: ${error}. A supervisor can try again.`)
    }
  }
  private async renew() {
    const pem = this.certificate!
    if (expires(pem) - Date.now() > 30 * 24 * HOUR) return
    const key = newKey()
    const f = this.setup!
    const r = await this.ask('POST', 'IssueCertificate', { certificateRequest: certificateRequest(key, f.serial_no, f.fdms_device_id) })
    this.till.db.tx(() => {
      this.till.vault.put('fiscalKey', key)
      this.till.db.put('fiscalCertificate', { device: f.fdms_device_id, pem: r.certificate })
      this.till.db.put('fiscalChanged', 1)
    })
  }
  private async ping() {
    if (Date.now() < this.nextPing) return
    const r = await this.ask('POST', 'Ping')
    this.nextPing = Date.now() + Math.max(Number(r.reportingFrequency) || 5, 1) * 60_000
  }

  // -------------------------------------------------------------- reporting to Perus Cloud

  /** Send the cloud what it has not seen. `send` posts to device/fiscal. */
  async report(send: (body: Row) => Promise<unknown>) {
    if (!this.setup || !this.certificate) return
    const { db } = this.till
    for (;;) {
      const days = db.all('SELECT no, data FROM fiscal_day WHERE reported=0 ORDER BY no')
      const receipts = db.all('SELECT * FROM fiscal_receipt WHERE reported=0 ORDER BY global_no LIMIT 50')
      const error = this.error ?? null
      if (!days.length && !receipts.length && !db.kv('fiscalChanged') && db.kv('fiscalReportedError') === (error ?? undefined)) return
      const { at: _, ...config } = this.config ?? {}
      await send({
        certificate: this.certificate, config, day_status: this.day()?.status ?? '', queued: this.queued(), last_error: error ? { message: error } : null,
        days: days.map((d) => {
          const x = JSON.parse(d.data)
          const done = x.status === 'FiscalDayClosed'
          return {
            number: x.number, opened_at: x.opened_at, local_date: x.local_date, closed_at: x.closed_at ?? null, status: x.status, counters: x.counters,
            receipt_count: x.receipt_count, hash: done ? x.hash : '', signature: done ? x.signature : '', error: x.error ?? '',
          }
        }),
        receipts: receipts.map((r) => {
          const x = JSON.parse(r.data)
          return {
            client_id: r.client_id, original_client_id: x.original ?? null, day_number: r.day, global_no: r.global_no, issued_at: x.issued_at, payload: x.receipt,
            previous_hash: x.previous ?? null, hash: x.hash, signature: x.signature, qr_url: x.url, status: r.status, fdms_receipt_id: x.fdms_receipt_id ?? null,
            fdms_response: x.response ?? null, submitted_at: x.submitted_at ?? null, error: x.error ?? null,
          }
        }),
      })
      db.tx(() => {
        // Only what was sent as it still stands: a receipt accepted meanwhile must be reported again.
        for (const d of days) db.run('UPDATE fiscal_day SET reported=1 WHERE no=? AND data=?', d.no, d.data)
        for (const r of receipts) db.run('UPDATE fiscal_receipt SET reported=1 WHERE global_no=? AND status=? AND data=?', r.global_no, r.status, r.data)
        db.put('fiscalChanged', null)
        db.put('fiscalReportedError', error)
      })
      if (receipts.length < 50) return
    }
  }
  retryRejected() {
    this.till.me('pos.approve')
    this.till.db.run("UPDATE fiscal_receipt SET status='queued', reported=0 WHERE status='rejected'")
    this.till.pushSoon()
    return { ok: true }
  }
  view() {
    const f = this.till.vault.get<Row>('fiscal')
    if (!f?.enabled) return { enabled: false }
    const day = this.day()
    return {
      enabled: true, environment: f.environment, registered: !!this.certificate, deviceId: f.fdms_device_id, queued: this.queued(),
      rejected: this.till.db.get("SELECT count(*) AS n FROM fiscal_receipt WHERE status='rejected'")!.n, error: this.error,
      day: day && { number: day.number, status: day.status, openedAt: day.opened_at, receipts: day.receipt_count, error: day.error, closing: !!day.want_close },
    }
  }
}
