/** Puts the parts together and gives them to the screens over 127.0.0.1. */
import { randomUUID } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import { hostname, platform } from 'node:os'
import { extname, join, normalize, resolve, sep } from 'node:path'
import { createHash } from 'node:crypto'
import { Cloud, CloudError } from './cloud.ts'
import { Db } from './db.ts'
import type { Row } from './db.ts'
import { messageOf, Refused } from './errors.ts'
import { Fiscal } from './fiscal.ts'
import { Branch } from './lan.ts'
import type { LanOptions } from './lan.ts'
import { Orders } from './orders.ts'
import { DEFAULTS, installed, kitchenTicket, label, Paper, receipt, send, weigh } from './print.ts'
import type { PrintSettings } from './print.ts'
import { Sync } from './sync.ts'
import { Till } from './till.ts'
import { Vault } from './vault.ts'

export const VERSION = '0.1.0'
export interface Options {
  data: string
  cloud: string
  port: number
  ui?: string
  /** An extra origin allowed to use the agent, for developing the screens */
  devOrigin?: string
  lan?: Partial<LanOptions>
  fdms?: { base: string; ca?: string }
  protect?: 'dpapi' | 'file'
  every?: number
}
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.json': 'application/json', '.txt': 'text/plain',
}

export class Agent {
  opts: Options
  db: Db
  vault: Vault
  cloud: Cloud
  till: Till
  orders: Orders
  sync: Sync
  branch: Branch
  fiscal: Fiscal
  private server?: Server
  private streams = new Set<ServerResponse>()
  private live = 0
  private notify?: NodeJS.Immediate
  private housekeeping?: NodeJS.Timeout

  constructor(opts: Options) {
    this.opts = opts
    this.db = new Db(opts.data)
    this.vault = new Vault(this.db, opts.protect)
    this.cloud = new Cloud(this.db.kv<string>('cloud') ?? opts.cloud, () => this.vault.get<string>('token'))
    this.till = new Till(this.db, this.vault)
    this.orders = new Orders(this.till)
    this.sync = new Sync(this.till, this.cloud)
    this.branch = new Branch(this.till, this.orders, opts.lan)
    this.fiscal = new Fiscal(this.till, opts.fdms)
    this.till.fiscal = this.fiscal
    this.till.skew = () => this.cloud.skew
    this.till.online = () => this.sync.online
    this.till.changed = () => this.changed()
    this.till.pushSoon = () => {
      this.sync.soon()
      this.branch.flush()
      void this.fiscal.tick()
    }
    const changed = this.till.changed
    this.till.changed = () => (changed(), setImmediate(() => this.branch.flush()))
    this.sync.appVersion = VERSION
    this.sync.lanState = () => this.branch.state
    this.sync.after = async () => {
      await this.branch.configure()
      await this.fiscal.tick()
      await this.fiscal.report((body) => this.cloud.call('POST', 'device/fiscal', body))
    }
    this.orders.printTicket = (o, t, items) => void this.printTicket(o, t, items)
  }
  get paired() {
    return !!this.vault.get('token') && !!this.till.cat.business
  }

  async start() {
    const ok = this.db.healthy()
    if (!ok) throw new Error(`The till's database is damaged. Restore the latest copy from ${join(this.opts.data, 'backups')}.`)
    await new Promise<void>((done, fail) => {
      this.server = createServer((q, r) => void this.handle(q, r)).once('error', fail).listen(this.opts.port, '127.0.0.1', done)
    })
    if (this.paired) {
      await this.branch.configure()
      this.sync.start(this.opts.every)
    }
    const tidy = () => this.tidy()
    tidy()
    this.housekeeping = setInterval(tidy, 3_600_000)
    return (this.server!.address() as { port: number }).port
  }
  async stop() {
    clearInterval(this.housekeeping)
    for (const s of this.streams) s.end()
    this.server?.closeAllConnections()
    this.server?.close()
    await this.sync.stop()
    await this.branch.stop()
    clearImmediate(this.notify)
    this.db.close()
  }
  private tidy() {
    if (!this.paired) return
    const today = this.till.localDate(this.till.now())
    if (this.db.kv('backedUp') !== today) {
      this.db.backup(today)
      this.db.put('backedUp', today)
    }
    const old = new Date(Date.now() - 90 * 86_400_000).toISOString()
    this.db.tx(() => {
      // Keep whatever the cloud does not have yet, however old.
      this.db.run("DELETE FROM outbox WHERE status='accepted' AND at<?", old)
      this.db.run("DELETE FROM sale WHERE at<? AND id NOT IN (SELECT ref FROM outbox WHERE status<>'accepted' AND ref IS NOT NULL)", old)
      this.db.run('DELETE FROM movement WHERE settled=1 AND at<?', old)
      this.db.run("UPDATE movement SET settled=1 WHERE settled=0 AND device<>? AND at<?", this.till.cat.device.id, new Date(Date.now() - 7 * 86_400_000).toISOString())
      this.db.run("DELETE FROM orders WHERE status<>'open' AND at<?", old)
      this.db.run("DELETE FROM kv WHERE (key LIKE 'uploaded:%' OR key LIKE 'relayed:%') AND substr(key, instr(key, ':')+1) NOT IN (SELECT id FROM sale)")
      this.db.run('DELETE FROM lan_out WHERE seq <= (SELECT max(seq) FROM lan_out) - 20000')
    })
  }
  private changed() {
    this.live++
    this.notify ??= setImmediate(() => {
      this.notify = undefined
      for (const s of this.streams) s.write(`data: ${JSON.stringify({ live: this.live, catalogue: this.till.cat.version })}\n\n`)
    })
  }

  // -------------------------------------------------------------- set-up

  hardwareId() {
    let id = this.db.kv<string>('hardware')
    if (!id) this.db.put('hardware', (id = `PRS-${createHash('sha256').update(`${hostname()}|${randomUUID()}`).digest('hex').slice(0, 12).toUpperCase()}`))
    return id
  }
  async pair(code: string, cloud?: string) {
    if (cloud) {
      const u = new URL(cloud)
      if (u.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(u.hostname)) throw new Refused('insecure_address', 'The address of Perus Cloud must start with https://')
      this.cloud.base = u.origin
    }
    const os = { win32: 'Windows', darwin: 'macOS' }[platform() as string] ?? 'Linux'
    const r = await this.cloud.call('POST', 'device/pair', { pairing_code: code, hardware_id: this.hardwareId(), platform: os, app_version: VERSION }, '')
    const before = this.db.kv<Row>('device')
    if (before && before.id !== r.device_id && this.db.get("SELECT 1 FROM outbox WHERE status<>'accepted'")) {
      throw new Refused('unsent_sales', 'This till still holds sales made as another device. Pair it with that device’s code first, so they can be uploaded.')
    }
    this.vault.put('token', r.device_token)
    this.db.put('cloud', this.cloud.base)
    this.db.put('cursor', null)
    this.sync.stop()
    await this.sync.run(true)
    if (!this.paired) throw new Refused('first_download_failed', this.sync.lastError ?? 'The first download did not finish. Try again.')
    this.till.log('success', 'This till was paired and its catalogue downloaded.')
    this.tidy()
    this.sync.start(this.opts.every)
    return { ok: true }
  }

  // -------------------------------------------------------------- what the screens see

  state() {
    const { till } = this
    const since = new Date(Date.now() - 7 * 86_400_000).toISOString()
    const shift = till.shift()
    const drawer = (s: Row) => ({
      id: s.id, tillName: s.tillName, shopId: till.cat.shop.id, deviceId: till.cat.device.id, cashierId: s.cashierId, openedAt: s.openedAt, closedAt: s.closedAt,
      status: s.closedAt ? 'closed' : 'open', denominations: s.denominations, closingNote: s.closingNote,
      expected: money(s.expected ?? till.expected(s.id)), counted: s.counted && money(s.counted), variance: s.variance && money(s.variance),
      sync: this.db.get("SELECT 1 FROM outbox WHERE ref=? AND status<>'accepted'", s.id) ? 'pending' : 'synced',
      movements: this.db.all('SELECT * FROM cash WHERE shift=? ORDER BY at', s.id).map((c) => ({
        id: c.id, type: c.type, currency: c.currency, amount: c.amount / 100, reason: c.reason, createdAt: c.at, userId: c.employee, transactionId: c.sale ?? undefined,
      })),
    })
    const view = this.orders.view(since)
    const session = till.session && till.cat.staff.find((e) => e.id === till.session!.employee.id)
    return {
      live: this.live, catalogue: till.cat.version, version: VERSION, paired: true,
      session: session && { employeeId: session.id, permissions: session.permissions, cloud: !!till.session!.tokens },
      shiftId: shift?.id,
      shifts: this.db.all('SELECT data FROM shift ORDER BY opened_at DESC LIMIT 30').map((r) => drawer(JSON.parse(r.data))),
      sales: this.db.all('SELECT * FROM sale WHERE at>? ORDER BY at DESC LIMIT 300', since).map((r) => till.present(r)),
      held: this.db.all('SELECT data FROM held ORDER BY at DESC').map((r) => JSON.parse(r.data)),
      movements: this.db.all('SELECT * FROM movement ORDER BY id DESC LIMIT 200').map((m) => ({
        id: String(m.id), variant: m.variant, type: m.type, qty: m.qty / 1000, reference: m.ref, reason: m.reason, userId: m.employee, deviceId: m.device,
        createdAt: m.at, sync: m.accepted_at ? 'synced' : 'pending',
      })),
      stock: till.cat.stock(),
      orders: view.orders,
      tables: (this.db.kv<Row[]>('floor') ?? []).flatMap((a) => a.tables.map((t: Row) => ({
        id: t.id, label: t.label, area: a.name, seats: t.seats, shape: t.shape, x: t.x, y: t.y, w: t.w, h: t.h, ...view.table(t.id),
      }))),
      connection: {
        online: this.sync.online, syncing: this.sync.busy, revoked: this.sync.revoked, lastSyncAt: this.db.kv('lastSync'), configSyncedAt: this.db.kv('configSynced'),
        lastError: this.sync.lastError, skewSeconds: Math.round(this.cloud.skew / 1000), cloud: this.cloud.base,
        pending: this.db.get("SELECT count(*) AS n FROM outbox WHERE status='pending'")!.n,
        pendingSales: this.db.get("SELECT count(*) AS n FROM outbox WHERE status<>'accepted' AND type IN ('sale','void')")!.n,
        pendingStock: this.db.get('SELECT count(*) AS n FROM movement WHERE accepted_at IS NULL AND device=?', till.cat.device.id)!.n,
        refused: this.db.all("SELECT id,type,ref,at,error,attempts FROM outbox WHERE status='dead' ORDER BY seq LIMIT 50").map((r) => ({ ...r, error: JSON.parse(r.error ?? '{}') })),
        log: this.db.all('SELECT * FROM log ORDER BY id DESC LIMIT 40').map((l) => ({ id: String(l.id), at: l.at, status: l.level, message: l.message, count: l.count ?? undefined })),
        db: { status: 'healthy', sizeMb: this.db.sizeMb() },
      },
      branch: this.branch.view(),
      fiscal: this.fiscal.view(),
      printing: this.printing(),
      paymentProviders: this.db.kv('providers') ?? [],
    }
  }

  // -------------------------------------------------------------- printing

  printing(): PrintSettings {
    return { ...DEFAULTS, ...this.db.kv<Partial<PrintSettings>>('printing') }
  }
  private paper(sale: Row, copy: boolean) {
    const p = receipt(sale, this.till.cat.business, this.till.cat.shop, this.printing().width, copy)
    return p.cut()
  }
  async printReceipt(id: string, copy = false) {
    const s = this.printing()
    const sale = this.till.sale(id)
    if (!sale) throw new Refused('unknown_sale', 'That sale is not on this till.')
    const cash = sale.payments.some((p: Row) => p.method.startsWith('cash'))
    const parts = Array.from({ length: Math.max(s.copies, 1) }, () => this.paper(sale, copy).bytes())
    if (s.openDrawer && cash && !copy) parts.unshift(new Paper(s.width).drawer(s.drawerPin).bytes())
    await this.print(() => send(s.receipt, Buffer.concat(parts)))
    return { ok: true }
  }
  private async print(job: () => Promise<void>) {
    try {
      await job()
    } catch (e) {
      throw new Refused('printer', messageOf(e), {}, 503)
    }
  }
  private async printTicket(order: Row, ticket: Row, items: Row[]) {
    const s = this.printing()
    const by = new Map<string, Row[]>()
    for (const i of items) {
      const station = this.till.cat.products.get(i.productId)?.prep_station || 'kitchen'
      by.set(station, [...(by.get(station) ?? []), i])
    }
    const table = (this.db.kv<Row[]>('floor') ?? []).flatMap((a) => a.tables).find((t: Row) => t.id === order.tableId)?.label
    const waiter = this.till.cat.staff.find((e) => e.id === ticket.sentBy)?.name
    for (const [station, list] of by) {
      const printer = s.kitchen[station]
      if (!printer || printer.kind === 'none') continue
      await send(printer, kitchenTicket(order, ticket, list, s.width, table, waiter).bytes()).catch((e) => this.till.log('failed', `Ticket ${ticket.number} did not print at the ${station}: ${messageOf(e)}`))
    }
    this.till.changed()
  }

  // -------------------------------------------------------------- actions

  private async asCashier(method: string, path: string, body?: unknown): Promise<any> {
    const s = this.till.session
    if (!s?.tokens) throw new Refused('sign_in_online', 'Sign in again while connected to use this.')
    try {
      return await this.cloud.call(method, path, body, `Bearer ${s.tokens.access_token}`)
    } catch (e) {
      if (!(e instanceof CloudError) || e.status !== 401 || !s.tokens.refresh_token) throw e
      s.tokens = await this.cloud.call('POST', 'auth/refresh', { refresh_token: s.tokens.refresh_token }, '').then((r) => r.tokens ?? r)
      return this.cloud.call(method, path, body, `Bearer ${s.tokens!.access_token}`)
    }
  }

  private actions: Record<string, (b: any) => unknown> = {
    signIn: async ({ employeeId, pin }) => {
      const e = this.till.signIn(employeeId, pin)
      if (this.sync.online) {
        // Lets this cashier ask for wallet and card payments. Selling does not depend on it.
        const session = this.till.session!
        void this.cloud.call('POST', 'pos/login', { employee_id: employeeId, pin }, undefined, 8000).then((r) => {
          session.tokens = r.tokens
          this.till.changed()
        }, () => {})
      }
      return { id: e.id, name: e.name }
    },
    signOut: () => (this.till.signOut(), { ok: true }),
    openShift: (b) => this.till.openShift(b.floats, b.name),
    moveCash: (b) => this.till.moveCash(b),
    closeShift: (b) => this.till.closeShift(b),
    sell: (b) => this.till.sell(b),
    refund: (b) => this.till.refund(b),
    void: (b) => this.till.void(b),
    exchange: (b) => this.till.exchange(b),
    hold: (b) => this.till.hold(b),
    unhold: (b) => this.till.unhold(b.id),
    addCustomer: (b) => this.till.addCustomer(b),
    findSale: async ({ number }) => {
      this.till.me('pos.sell')
      const n = String(number ?? '').trim()
      const here = () => this.db.get('SELECT id FROM sale WHERE number=? OR cloud_number=?', n, n)
      if (this.sync.online) {
        try {
          return this.till.adopt(await this.cloud.call('GET', `sync/lookup?number=${encodeURIComponent(n)}`))
        } catch (e) {
          if (!(e instanceof CloudError) || (e.status !== 404 && !e.temporary)) throw e
        }
      }
      if (!here()) {
        const found = await this.branch.findSale(n)
        if (found && !this.db.get('SELECT 1 FROM sale WHERE id=?', found.id)) this.till.peerSale({ sale: found, moves: [] })
      }
      const row = here()
      if (!row) throw new Refused('unknown_sale', this.sync.online ? 'No sale has this number.' : 'This sale is not on this till, and the cloud cannot be reached.', {}, 404)
      return this.till.sale(row.id)
    },
    createOrder: (b) => this.orders.create(b),
    addOrderItems: (b) => this.orders.addItems(b.id, b.lines),
    changeOrderItem: (b) => this.orders.changeItem(b.id, b.item, b.patch),
    changeOrder: (b) => this.orders.change(b.id, b.patch),
    moveOrder: (b) => this.orders.move(b.id, b.table),
    sendToKitchen: (b) => this.orders.send(b.id),
    ticketStatus: (b) => this.orders.ticket(b.id, b.ticket, b.status),
    payOrder: ({ id, ...b }) => this.orders.pay(id, b),
    cancelOrder: (b) => this.orders.cancel(b.id, b.reason),
    tableStatus: (b) => this.orders.tableStatus(b.id, b.status, b.reservation),
    sync: async () => (await this.sync.run(true), { online: this.sync.online, error: this.sync.lastError }),
    retryRefused: async () => (this.till.me(), await this.sync.retryDead(), { ok: true }),
    requestPayment: (b) => this.asCashier('POST', 'payment-intents', { client_id: b.clientId, shop: this.till.cat.shop.id, method: b.method, amount: b.amount, phone: b.phone, email: b.email }),
    checkPayment: (b) => this.asCashier('POST', `payment-intents/${encodeURIComponent(b.id)}/refresh`),
    print: async (b) => (this.till.me(), this.printReceipt(b.id, !!b.copy)),
    openDrawer: async () => {
      const who = this.till.me('pos.open_till')
      const s = this.printing()
      await this.print(() => send(s.receipt, new Paper(s.width).drawer(s.drawerPin).bytes()))
      this.till.log('info', `${who.name} opened the drawer without a sale.`)
      return { ok: true }
    },
    printers: async () => ({ printers: await installed() }),
    testPrint: async () => {
      const s = this.printing()
      await this.print(() => send(s.receipt, new Paper(s.width).center('Perus POS').center('Printer test').rule().row('Left', 'Right').barcode('PERUS-128').qr('https://perus.example').cut().bytes()))
      return { ok: true }
    },
    printLabels: async (b) => {
      this.till.me()
      const s = this.printing()
      await this.print(() => send(s.label, Buffer.concat(b.labels.map((l: any) => label(l, s.labelLanguage)))))
      return { ok: true }
    },
    settings: (b) => {
      this.till.me('pos.approve')
      this.db.put('printing', { ...this.printing(), ...b.printing })
      if (b.scale !== undefined) this.db.put('scale', b.scale)
      this.till.changed()
      return { ok: true }
    },
    weigh: async () => {
      const s = this.db.kv<{ host: string; port: number; ask?: string }>('scale')
      if (!s) throw new Refused('no_scale', 'No scale is set up.')
      return weigh(s.host, s.port, s.ask).catch((e) => {
        throw new Refused('scale', messageOf(e), {}, 503)
      })
    },
    closeFiscalDay: () => this.fiscal.requestClose(),
    retryFiscal: () => this.fiscal.retryRejected(),
  }

  // -------------------------------------------------------------- HTTP

  private async handle(req: IncomingMessage, res: ServerResponse) {
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      res.end(JSON.stringify(body))
    }
    try {
      // Other web pages open on this computer must not reach the till: refuse foreign hosts (DNS rebinding) and origins.
      const port = (this.server!.address() as { port: number }).port
      const own = [`127.0.0.1:${port}`, `localhost:${port}`]
      const origin = req.headers.origin
      const dev = this.opts.devOrigin
      if (!own.includes(req.headers.host ?? '')) return json(403, { error: { code: 'forbidden', message: 'Forbidden.' } })
      if (origin && !own.includes(origin.replace(/^http:\/\//, '')) && origin !== dev) return json(403, { error: { code: 'forbidden', message: 'Forbidden.' } })
      if (!origin && req.headers['sec-fetch-site'] === 'cross-site') return json(403, { error: { code: 'forbidden', message: 'Forbidden.' } })
      res.setHeader('x-content-type-options', 'nosniff')
      res.setHeader('x-frame-options', 'DENY')
      res.setHeader('referrer-policy', 'no-referrer')
      if (origin && origin === dev) {
        res.setHeader('access-control-allow-origin', dev)
        res.setHeader('access-control-allow-headers', 'content-type,x-perus')
        if (req.method === 'OPTIONS') return void res.writeHead(204).end()
      }
      const url = new URL(req.url ?? '/', 'http://till')
      const path = url.pathname
      if (path === '/api/events') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' })
        res.write(`retry: 1000\ndata: ${JSON.stringify({ live: this.live, catalogue: this.till.cat.version ?? 0 })}\n\n`)
        this.streams.add(res)
        req.on('close', () => this.streams.delete(res))
        return
      }
      if (path === '/api/state') {
        if (!this.paired) return json(200, { paired: false, version: VERSION, hardwareId: this.hardwareId(), computer: hostname(), cloud: this.cloud.base })
        return json(200, this.state())
      }
      if (path === '/api/catalogue') return this.paired ? json(200, this.till.cat.view()) : json(409, { error: { code: 'not_paired', message: 'This till is not paired.' } })
      if (path === '/api/receipt') {
        const sale = this.till.sale(url.searchParams.get('id') ?? '')
        return sale ? json(200, sale) : json(404, { error: { code: 'unknown_sale', message: 'That sale is not on this till.' } })
      }
      if (path === '/media-cache') return await this.media(url.searchParams.get('path') ?? '', res)
      if (path.startsWith('/api/do/') && req.method === 'POST') {
        // A form on another page cannot send this header.
        if (!req.headers['x-perus']) return json(403, { error: { code: 'forbidden', message: 'Forbidden.' } })
        const name = path.slice(8)
        const body = JSON.parse((await read(req)) || '{}')
        if (name === 'pair') return json(200, await this.pair(String(body.code ?? ''), body.cloud))
        if (!this.paired) throw new Refused('not_paired', 'This till is not paired.')
        const action = Object.hasOwn(this.actions, name) && this.actions[name]
        if (!action) return json(404, { error: { code: 'unknown_action', message: 'Unknown action.' } })
        return json(200, (await action(body)) ?? { ok: true })
      }
      if (path.startsWith('/api/')) return json(404, { error: { code: 'not_found', message: 'Not found.' } })
      this.file(path, res)
    } catch (e) {
      if (res.headersSent) return void res.end()
      if (e instanceof Refused) return json(e.status, { error: { code: e.code, message: e.message, details: e.details } })
      if (e instanceof CloudError) return json(e.status || 503, { error: { code: e.code, message: e.message, details: e.details } })
      console.error(e)
      json(500, { error: { code: 'internal', message: 'Something went wrong on this till. Nothing was recorded.' } })
    }
  }

  /** Product pictures, kept so they show without a connection */
  private async media(path: string, res: ServerResponse) {
    const type = TYPES[extname(path).toLowerCase()]
    const dir = join(this.opts.data, 'media')
    const file = join(dir, createHash('sha256').update(path).digest('hex'))
    if (!type?.startsWith('image/') || type === 'image/svg+xml') return void res.writeHead(404).end()
    if (!existsSync(file)) {
      const url = new URL(path, this.cloud.base)
      const known = [...this.till.cat.products.values()].some((p) => p.image === path)
      const r = known && (await fetch(url, { signal: AbortSignal.timeout(10_000) }).catch(() => undefined))
      if (!r || !r.ok) return void res.writeHead(404).end()
      mkdirSync(dir, { recursive: true })
      writeFileSync(`${file}.part`, Buffer.from(await r.arrayBuffer()))
      renameSync(`${file}.part`, file)
    }
    res.writeHead(200, { 'content-type': type, 'cache-control': 'private, max-age=86400' })
    res.end(readFileSync(file))
  }
  private file(path: string, res: ServerResponse) {
    if (!this.opts.ui) return void res.writeHead(404).end()
    const root = resolve(this.opts.ui)
    const at = resolve(root, `.${normalize(decodeURIComponent(path))}`)
    if (at !== root && !at.startsWith(root + sep)) return void res.writeHead(404).end()
    const isFile = (f: string) => existsSync(f) && statSync(f).isFile()
    // The screens ask for __next.a.b.txt; a static export holds __next.a/b.txt.
    const nested = at.replace(/__next\.(.+)\.txt$/, (_, parts: string) => `__next.${parts.replaceAll('.', sep)}.txt`)
    const file = [at, `${at}.html`, join(at, 'index.html'), nested].find(isFile)
    if (!file) return void res.writeHead(404, { 'content-type': 'text/html' }).end(isFile(join(root, '404.html')) ? readFileSync(join(root, '404.html')) : '')
    res.setHeader('content-security-policy', "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'")
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': path.startsWith('/_next/static/') ? 'public, max-age=31536000, immutable' : 'no-cache' })
    createReadStream(file).pipe(res)
  }
}

const money = (v: Row) => ({ USD: v.USD / 100, ZiG: v.ZiG / 100 })
async function read(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const c of req) {
    if ((size += c.length) > 5_000_000) throw new Refused('too_large', 'Too much at once.', {}, 413)
    chunks.push(c)
  }
  return Buffer.concat(chunks).toString('utf8')
}
