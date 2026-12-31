/** Receipts, kitchen tickets, labels and the cash drawer. ESC/POS and ZPL, sent as raw bytes. */
import { spawn } from 'node:child_process'
import { connect } from 'node:net'
import { identify } from '../../../../packages/shared/lib/barcode.ts'
import { cents, moneyText } from '../../../../packages/shared/lib/pricing.ts'
import type { Row } from './db.ts'

export type Printer = { kind: 'network'; host: string; port?: number } | { kind: 'windows'; name: string } | { kind: 'none' }
export interface PrintSettings {
  receipt: Printer
  /** 42 or 48 characters for 80 mm paper, 32 for 58 mm */
  width: number
  copies: number
  openDrawer: boolean
  drawerPin: 0 | 1
  kitchen: Record<string, Printer>
  label: Printer
  labelLanguage: 'zpl' | 'escpos'
}
export const DEFAULTS: PrintSettings = {
  receipt: { kind: 'none' }, width: 42, copies: 1, openDrawer: true, drawerPin: 0, kitchen: {}, label: { kind: 'none' }, labelLanguage: 'zpl',
}

const LABELS: Record<string, string> = {
  cash_usd: 'Cash USD', cash_zig: 'Cash ZiG', ecocash: 'EcoCash', innbucks: 'InnBucks', card: 'Card', bank: 'Bank transfer', account: 'Account', loyalty: 'Points',
}

export class Paper {
  private parts: Buffer[] = [Buffer.from([0x1b, 0x40, 0x1b, 0x74, 0x00])]
  width: number
  constructor(width: number) {
    this.width = width
  }
  private raw(...b: number[]) {
    this.parts.push(Buffer.from(b))
    return this
  }
  /** Printers know one byte per letter, so accents become plain letters and anything else a question mark. */
  text(s: string) {
    const plain = s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/×/g, 'x').replace(/·/g, '-')
    this.parts.push(Buffer.from(plain.replace(/[^\x20-\x7e\n]/g, '?'), 'latin1'))
    return this
  }
  line(s = '') {
    for (const part of wrap(s, this.width)) this.text(`${part}\n`)
    return this
  }
  align(a: 'left' | 'center') {
    return this.raw(0x1b, 0x61, a === 'center' ? 1 : 0)
  }
  bold(on: boolean) {
    return this.raw(0x1b, 0x45, on ? 1 : 0)
  }
  big(on: boolean) {
    return this.raw(0x1d, 0x21, on ? 0x11 : 0)
  }
  center(s: string) {
    return s ? this.align('center').line(s).align('left') : this
  }
  rule() {
    return this.line('-'.repeat(this.width))
  }
  row(left: string, right: string) {
    const room = this.width - right.length - 1
    const parts = wrap(left, room)
    parts.slice(0, -1).forEach((p) => this.line(p))
    return this.text(`${parts.at(-1)!.padEnd(room)} ${right}\n`)
  }
  qr(data: string) {
    const bytes = Buffer.from(data)
    const n = bytes.length + 3
    this.align('center').raw(0x1d, 0x28, 0x6b, 4, 0, 0x31, 0x41, 0x32, 0).raw(0x1d, 0x28, 0x6b, 3, 0, 0x31, 0x43, 6).raw(0x1d, 0x28, 0x6b, 3, 0, 0x31, 0x45, 0x31)
    this.raw(0x1d, 0x28, 0x6b, n & 255, n >> 8, 0x31, 0x50, 0x30)
    this.parts.push(bytes)
    return this.raw(0x1d, 0x28, 0x6b, 3, 0, 0x31, 0x51, 0x30).align('left').line()
  }
  barcode(code: string) {
    const as = identify(code)
    const type = { 'EAN-13': 67, 'UPC-A': 65, 'EAN-8': 68, 'UPC-E': 66, 'Code 128': 73 }[as ?? 'Code 128']!
    const data = Buffer.from(type === 73 ? `{B${code.replace(/\{/g, '{{')}` : code)
    this.align('center').raw(0x1d, 0x68, 60).raw(0x1d, 0x77, 2).raw(0x1d, 0x48, 2).raw(0x1d, 0x6b, type, data.length)
    this.parts.push(data)
    return this.line().align('left')
  }
  drawer(pin: 0 | 1 = 0) {
    return this.raw(0x1b, 0x70, pin, 50, 250)
  }
  cut() {
    return this.raw(0x1b, 0x64, 4).raw(0x1d, 0x56, 66, 0)
  }
  bytes() {
    return Buffer.concat(this.parts)
  }
}
export function wrap(s: string, width: number): string[] {
  const out: string[] = []
  for (const para of s.split('\n')) {
    let line = ''
    for (let word of para.split(' ')) {
      while (word.length > width) {
        if (line) out.push(line)
        line = ''
        out.push(word.slice(0, width))
        word = word.slice(width)
      }
      if (line && line.length + 1 + word.length > width) {
        out.push(line)
        line = word
      } else line = line ? `${line} ${word}` : word
    }
    out.push(line)
  }
  return out
}

/** Also what the cloud, email and the screen show, so there is one receipt. */
export function receipt(sale: Row, business: Row, shop: Row, width: number, copy = false): Paper {
  const p = new Paper(width)
  const f = sale.fiscal
  const usd = (c: number) => moneyText(c)
  const sign = sale.kind === 'sale' ? 1 : -1
  p.align('center').bold(true).line(f?.taxpayer.name ?? business.name).bold(false)
  if (f && f.taxpayer.name !== business.name) p.line(business.name)
  const address = f ? [f.taxpayer.branch, ...Object.values(f.taxpayer.address ?? {})].filter(Boolean).join(', ') : [shop.name, shop.address || business.address].filter(Boolean).join(', ')
  p.line(address)
  if (f?.taxpayer.tin ?? business.tin) p.line(`TIN ${f?.taxpayer.tin ?? business.tin}`)
  if (f?.taxpayer.vat ?? business.vat_number) p.line(`VAT ${f?.taxpayer.vat ?? business.vat_number}`)
  if (shop.phone || business.phone) p.line(shop.phone || business.phone)
  p.line()
  if (copy) p.bold(true).line('*** COPY ***').bold(false)
  p.bold(true).line(f?.label ?? { sale: 'RECEIPT', refund: 'REFUND', void: 'VOID' }[sale.kind as string]!).bold(false)
  if (f?.environment === 'test') p.line('ZIMRA TEST SYSTEM - NOT A FISCAL RECEIPT')
  p.align('left').rule()
  p.row(`No. ${sale.number}`, '')
  p.line(new Intl.DateTimeFormat('en-GB', { timeZone: business.timezone, dateStyle: 'medium', timeStyle: 'medium' }).format(new Date(sale.createdAt)))
  if (sale.cashierName) p.line(`Served by ${sale.cashierName}`)
  if (f) p.line(`Receipt ${f.counter}/${f.globalNo}   Fiscal day ${f.dayNo}`).line(`Device ${f.deviceId}   Serial ${f.serialNo}`)
  if (f?.credits) p.line(`Credits ${f.credits.invoiceNo} (${f.credits.globalNo}) of ${f.credits.date.replace('T', ' ')}, device ${f.credits.deviceId}`)
  else if (sale.refNumber) p.line(`For receipt ${sale.refNumber}`)
  if (sale.reason) p.line(`Reason: ${sale.reason}`)
  p.rule()
  for (const l of sale.lines) {
    p.line(l.variantLabel ? `${l.name} (${l.variantLabel})` : l.name)
    for (const m of l.modifiers ?? []) p.line(`  + ${m.name}`)
    p.row(`  ${l.qty} x ${usd(l.c.unit)}`, usd(sign * l.c.gross))
    const off = l.c.gross - l.c.net
    if (off) p.row(`  ${l.promotion ?? 'Discount'}`, usd(-sign * off))
  }
  p.rule()
  if (sale.c.discount) p.row('Subtotal', usd(sign * sale.c.subtotal)).row('Discount', usd(-sign * sale.c.discount))
  p.bold(true).row('TOTAL USD', usd(sign * sale.c.total)).bold(false)
  if (f) for (const t of f.taxes) p.row(`${t.taxPercent === undefined ? 'Exempt' : `VAT ${moneyText(cents(t.taxPercent))}%`} on ${moneyText(cents(t.salesAmountWithTax))}`, moneyText(cents(t.taxAmount)))
  else p.row(sale.inclusive ? 'Tax included' : 'Tax', usd(sign * sale.c.tax))
  for (const x of sale.payments) {
    p.row(LABELS[x.method] ?? x.method, `${x.currency} ${moneyText(sign * cents(x.tendered ?? x.amount))}`)
    if (x.reference) p.line(`  Ref ${x.reference}`)
  }
  if (sale.change && sale.kind === 'sale') p.row('Change', `${sale.changeCurrency} ${moneyText(cents(sale.changeValue))}`)
  p.row('Number of items', String(sale.lines.length))
  if (f) {
    p.line().qr(f.url)
    p.align('center').line('Verification code').bold(true).line(f.code).bold(false).line(`You can verify this receipt at ${f.verifyAt}`).align('left')
  }
  if (business.receipt_footer) p.line().center(business.receipt_footer)
  return p
}

export function kitchenTicket(order: Row, ticket: Row, items: Row[], width: number, table?: string, waiter?: string): Paper {
  const p = new Paper(Math.min(width, 48))
  p.align('center').big(true).text(`#${ticket.number}\n`).big(false).align('left')
  p.bold(true).line([order.type.replace('_', ' ').toUpperCase(), table && `Table ${table}`, `Order ${order.number}`].filter(Boolean).join('  ')).bold(false)
  p.line([new Date(ticket.createdAt).toLocaleTimeString('en-GB', { timeZone: 'Africa/Harare', hour: '2-digit', minute: '2-digit' }), waiter].filter(Boolean).join('  ')).rule()
  for (const i of items) {
    p.bold(true).line(`${i.qty} x ${i.name}`).bold(false)
    for (const m of i.modifiers ?? []) p.line(`    ${m.name}`)
    if (i.note) p.line(`    ** ${i.note} **`)
  }
  if (order.note) p.rule().line(order.note)
  return p.cut()
}

export function label(l: { name: string; code: string; price?: string; copies?: number }, language: 'zpl' | 'escpos'): Buffer {
  const copies = Math.min(Math.max(Math.trunc(l.copies ?? 1), 1), 500)
  if (language === 'escpos') {
    const one = new Paper(32).center(l.name.slice(0, 60)).bold(true).center(l.price ?? '').bold(false).barcode(l.code).bytes()
    return Buffer.concat(Array.from({ length: copies }, () => one))
  }
  const safe = (s: string) => s.replace(/[\^~\\]/g, ' ')
  const draw = { 'EAN-13': '^BEN,60,Y,N', 'UPC-A': '^BUN,60,Y,N,Y', 'EAN-8': '^B8N,60,Y,N', 'UPC-E': '^B9N,60,Y,N,Y', 'Code 128': '^BCN,60,Y,N,N' }[identify(l.code) ?? 'Code 128']!
  // ZPL adds the EAN-13 and UPC check digit itself.
  const data = /^\^B[EU8]/.test(draw) ? l.code.slice(0, -1) : /^\^B9/.test(draw) ? l.code.slice(0, 7) : safe(l.code)
  return Buffer.from(`^XA^CI28^PW400^LL240^FO20,15^A0N,26,26^FB360,2,0,L^FD${safe(l.name)}^FS${l.price ? `^FO20,75^A0N,36,36^FD${safe(l.price)}^FS` : ''}^FO40,120^BY2${draw}^FD${data}^FS^PQ${copies}^XZ`)
}

const RAW = `
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class Raw {
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] public class Doc { public string Name; public string Output; public string Type; }
  [DllImport("winspool.drv", CharSet=CharSet.Unicode, SetLastError=true)] static extern bool OpenPrinter(string n, out IntPtr h, IntPtr d);
  [DllImport("winspool.drv", CharSet=CharSet.Unicode, SetLastError=true)] static extern int StartDocPrinter(IntPtr h, int l, [In] Doc d);
  [DllImport("winspool.drv", SetLastError=true)] static extern bool StartPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError=true)] static extern bool WritePrinter(IntPtr h, byte[] b, int n, out int w);
  [DllImport("winspool.drv")] static extern bool EndPagePrinter(IntPtr h);
  [DllImport("winspool.drv")] static extern bool EndDocPrinter(IntPtr h);
  [DllImport("winspool.drv")] static extern bool ClosePrinter(IntPtr h);
  public static bool Send(string name, byte[] data) {
    IntPtr h; if (!OpenPrinter(name, out h, IntPtr.Zero)) return false;
    try { if (StartDocPrinter(h, 1, new Doc { Name = "Perus POS", Type = "RAW" }) == 0) return false;
      int w; bool ok = StartPagePrinter(h) && WritePrinter(h, data, data.Length, out w) && w == data.Length; EndPagePrinter(h); EndDocPrinter(h); return ok;
    } finally { ClosePrinter(h); } } }
'@
$job = [Console]::In.ReadToEnd() | ConvertFrom-Json
if (-not [Raw]::Send($job.name, [Convert]::FromBase64String($job.data))) { exit 3 }`

export async function send(printer: Printer, data: Buffer): Promise<void> {
  if (printer.kind === 'none') throw new Error('No printer is set up.')
  if (printer.kind === 'network') {
    await new Promise<void>((ok, fail) => {
      const s = connect({ host: printer.host, port: printer.port ?? 9100, timeout: 5000 })
      s.on('timeout', () => s.destroy(new Error('it did not answer')))
      s.on('error', (e) => fail(new Error(`The printer at ${printer.host} could not be reached: ${e.message}`)))
      s.on('connect', () => s.end(data))
      s.on('close', (bad) => !bad && ok())
      s.resume()
    })
    return
  }
  if (process.platform !== 'win32') throw new Error('Named printers work on Windows only. Use the printer’s network address.')
  await new Promise<void>((ok, fail) => {
    const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(RAW, 'utf16le').toString('base64')], { windowsHide: true, timeout: 30_000, stdio: ['pipe', 'ignore', 'ignore'] })
    p.on('error', fail)
    p.on('exit', (code) => (code === 0 ? ok() : fail(new Error(`Windows could not print to “${printer.name}”.`))))
    p.stdin.end(JSON.stringify({ name: printer.name, data: data.toString('base64') }))
  })
}
export async function installed(): Promise<string[]> {
  if (process.platform !== 'win32') return []
  return new Promise((ok) => {
    const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'ConvertTo-Json @(Get-CimInstance Win32_Printer | ForEach-Object Name)'], { windowsHide: true, timeout: 20_000 })
    let out = ''
    p.stdout.on('data', (d) => (out += d))
    p.on('error', () => ok([]))
    p.on('exit', () => {
      try {
        ok([JSON.parse(out)].flat())
      } catch {
        ok([])
      }
    })
  })
}

/** One weight from what common counter scales send, such as "ST,GS,+  1.234kg" */
export function readWeight(frame: string): { kg: number; stable: boolean } | null {
  const m = /([+-]?)\s*(\d+(?:\.\d+)?)\s*(kg|g|lb)\b/i.exec(frame)
  if (!m) return null
  const unit = m[3]!.toLowerCase()
  const kg = Number(m[2]) * (unit === 'kg' ? 1 : unit === 'g' ? 0.001 : 0.45359237) * (m[1] === '-' ? -1 : 1)
  return { kg: Math.round(kg * 1000) / 1000, stable: !/\b(US|UN|MO)\b/i.test(frame) }
}
/** Ask a scale on a network or a serial-to-network adapter for its weight */
export async function weigh(host: string, port: number, ask = 'W\r\n'): Promise<{ kg: number; stable: boolean }> {
  return new Promise((ok, fail) => {
    let seen = ''
    const s = connect({ host, port, timeout: 3000 }, () => s.write(ask))
    s.on('timeout', () => s.destroy(new Error('The scale did not answer.')))
    s.on('error', fail)
    s.on('data', (d) => {
      seen += d.toString('latin1')
      const w = /[\r\n]/.test(seen) ? readWeight(seen) : null
      if (w) {
        s.removeAllListeners('timeout')
        s.destroy()
        ok(w)
      }
    })
  })
}
