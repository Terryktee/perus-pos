/**
 * The branch network. One till is the host; the others publish what they did to it and wait for news.
 *
 * Only tills given the branch key by Perus Cloud can take part. Every message is encrypted and authenticated with
 * a key derived from it. The host hands each caller a random session, and each message in it carries a number that
 * must rise, so a recorded message cannot be played back. Without a host every till carries on alone, and what it
 * did waits in `lan_out`.
 */
import { createHash, createHmac, hkdfSync, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { createSocket } from 'node:dgram'
import type { Socket } from 'node:dgram'
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import { networkInterfaces } from 'node:os'
import type { Lan } from './catalogue.ts'
import type { Row } from './db.ts'
import { Refused } from './errors.ts'
import type { Orders } from './orders.ts'
import type { Till } from './till.ts'
import { open, seal } from './vault.ts'

const KEEP = 7 * 86_400_000
const LEASE = 90_000

export interface LanOptions {
  /** Where the host listens for tills */
  port: number
  /** Where the host answers discovery */
  discovery: number
  /** Address to search; the broadcast addresses of this computer when empty */
  search?: string
  wait: number
}
interface Keys {
  id: string
  box: Buffer
  mac: Buffer
}

function derive(lan: Lan): Keys {
  const part = (use: string) => Buffer.from(hkdfSync('sha256', lan.key, 'perus-branch', use, 32))
  return { id: createHash('sha256').update(`id:${lan.key}`).digest('hex').slice(0, 16), box: part('box'), mac: part('mac') }
}
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))

export class Branch {
  private till: Till
  private orders: Orders
  private opts: LanOptions
  private stopped = false
  private lan?: Lan
  private keys?: Keys
  state: 'connected' | 'unavailable' | 'not_configured' = 'not_configured'
  /** Tills heard from, and when. On the host only. */
  peers = new Map<string, { name: string; at: number; address: string }>()
  hostAddress?: string
  // host
  private server?: Server
  private udp?: Socket
  private sessions = new Map<string, { device: string; last: number; at: number }>()
  private waiting = new Set<() => void>()
  private claims = new Map<string, { device: string; name: string; until: number }>()
  private epoch = ''
  // member
  private session?: { id: string; n: number; url: string }
  private loop?: Promise<void>
  private wake?: () => void
  private rouse?: () => void

  constructor(till: Till, orders: Orders, opts: Partial<LanOptions> = {}) {
    this.till = till
    this.orders = orders
    this.opts = { port: 47811, discovery: 47810, wait: 20_000, ...opts }
    orders.branch = { claim: (o) => this.claim(o), release: (o) => this.release(o), number: (k) => this.number(k) }
  }

  /** Follow the settings from the cloud. Called at start and after each download. */
  async configure() {
    const lan = this.till.vault.get<Lan>('lan')
    const before = JSON.stringify(this.lan ?? null)
    if (before === JSON.stringify(lan ?? null) && (this.server || this.loop || !lan)) return
    await this.stop()
    this.stopped = false
    this.lan = lan ?? undefined
    this.keys = lan ? derive(lan) : undefined
    if (!lan) this.state = 'not_configured'
    else if (lan.is_host) await this.host()
    else {
      this.state = 'unavailable'
      this.loop = this.follow()
    }
    this.till.changed()
  }
  async stop() {
    this.stopped = true
    this.wake?.()
    this.rouse?.()
    for (const w of this.waiting) w()
    this.server?.closeAllConnections()
    const server = this.server
    if (server) await new Promise((r) => server.close(r))
    try {
      this.udp?.close()
    } catch {}
    this.server = this.udp = undefined
    this.session = undefined
    await this.loop
    this.loop = undefined
    this.sessions.clear()
    this.peers.clear()
  }

  // -------------------------------------------------------------- applying news

  private apply(kind: string, body: Row) {
    const { till, orders } = this
    if (kind === 'sale') till.peerSale(body)
    else if (kind === 'uploaded') till.peerUploaded(body.ids)
    else if (kind === 'order') orders.receive(body)
    else if (kind === 'table') orders.receiveTable(body)
    else if (kind === 'customer' && !till.cat.customers.has(body.id)) {
      till.cat.save('customers', body)
      till.cat.load()
    }
  }
  /** Put our own news in the host's log, or send it there */
  flush() {
    if (this.server) this.absorb()
    else if (this.wake && this.till.db.get('SELECT 1 FROM lan_out LIMIT 1')) this.wake()
  }

  // -------------------------------------------------------------- host

  private async host() {
    const { db } = this.till
    this.epoch = db.kv<string>('lanEpoch') ?? randomUUID()
    db.put('lanEpoch', this.epoch)
    const server = createServer((req, res) => {
      const chunks: Buffer[] = []
      let size = 0
      req.on('data', (c: Buffer) => {
        if ((size += c.length) > 16_000_000) req.destroy()
        else chunks.push(c)
      })
      req.on('end', async () => {
        const answer = (status: number, body: unknown) => {
          res.writeHead(status, { 'content-type': 'application/json' })
          res.end(JSON.stringify(body))
        }
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString() || '{}')
          if (req.url === '/hello') return answer(200, this.hello(body))
          if (req.url === '/box') return answer(200, await this.unbox(body, req.socket.remoteAddress ?? ''))
          answer(404, {})
        } catch {
          answer(403, { error: 'refused' }) // say nothing about why
        }
      })
    })
    server.requestTimeout = 0
    await new Promise<void>((ok, fail) => server.once('error', fail).listen(this.opts.port, '0.0.0.0', ok)).then(
      () => {
        this.server = server
        this.state = 'connected'
      },
      (e) => {
        this.state = 'unavailable'
        this.till.log('failed', `The branch network could not start: ${e.message}`)
      },
    )
    if (!this.server) return
    const udp = createSocket({ type: 'udp4', reuseAddr: true })
    udp.on('error', () => {})
    udp.on('message', (m, from) => {
      try {
        const q = JSON.parse(m.toString())
        if (q.perus !== 1 || q.key !== this.keys!.id || typeof q.nonce !== 'string' || q.nonce.length > 64) return
        const mac = createHmac('sha256', this.keys!.mac).update(`found|${q.nonce}|${this.opts.port}`).digest('hex')
        udp.send(JSON.stringify({ port: this.opts.port, mac }), from.port, from.address)
      } catch {}
    })
    udp.bind(this.opts.discovery)
    this.udp = udp
    this.absorb()
  }
  private hello({ device, nonce }: Row) {
    const now = Date.now()
    for (const [id, s] of this.sessions) if (now - s.at > 600_000) this.sessions.delete(id)
    if (typeof device !== 'string' || typeof nonce !== 'string' || nonce.length > 64 || this.sessions.size > 500) throw new Error()
    const session = randomBytes(18).toString('base64url')
    this.sessions.set(session, { device, last: 0, at: now })
    return { session, mac: createHmac('sha256', this.keys!.mac).update(`hello|${nonce}|${session}|${device}`).digest('hex') }
  }
  private async unbox({ session, n, box }: Row, address: string) {
    const s = this.sessions.get(session)
    if (!s || !Number.isInteger(n) || n <= s.last) throw new Error()
    const request = JSON.parse(open(this.keys!.box, box, `ask|${session}|${n}`)) as Row
    // Only count the number once the message has proved genuine.
    if (n <= s.last) throw new Error()
    s.last = n
    s.at = Date.now()
    let reply: Row
    try {
      reply = { ok: await this.answer(s.device, request, address) }
    } catch (e) {
      if (!(e instanceof Refused)) throw e
      reply = { error: { code: e.code, message: e.message, details: e.details } }
    }
    return { box: seal(this.keys!.box, JSON.stringify(reply), `reply|${session}|${n}`) }
  }
  private async answer(device: string, q: Row, address: string): Promise<unknown> {
    const { db } = this.till
    const fresh = !this.peers.has(device)
    this.peers.set(device, { name: String(q.name ?? '').slice(0, 80), at: Date.now(), address })
    if (fresh) this.till.changed()
    switch (q.do) {
      case 'news': {
        this.take(device, q.events ?? [])
        // A member that knew another host, or our database before it was replaced, starts from the beginning.
        const after = q.epoch === this.epoch ? Number(q.after) : 0
        const read = () => db.all('SELECT seq,device,kind,body FROM lan_log WHERE seq>? ORDER BY seq LIMIT 500', after)
        let rows = read()
        if (!rows.length && q.wait) {
          await new Promise<void>((done) => {
            const finish = () => {
              clearTimeout(t)
              this.waiting.delete(finish)
              done()
            }
            const t = setTimeout(finish, Math.min(q.wait, 30_000))
            this.waiting.add(finish)
          })
          if (this.stopped) throw new Error()
          rows = read()
        }
        return {
          epoch: this.epoch, seq: rows.at(-1)?.seq ?? after, online: this.till.online(),
          events: rows.filter((r) => r.device !== device).map((r) => ({ kind: r.kind, body: JSON.parse(r.body) })),
        }
      }
      case 'claim':
        this.reserve(q.order, device, String(q.name ?? 'another till'))
        return true
      case 'release':
        if (this.claims.get(q.order)?.device === device) this.claims.delete(q.order)
        return true
      case 'number':
        if (q.kind !== 'order' && q.kind !== 'ticket') throw new Error()
        return db.next(q.kind)
      case 'sale': {
        const row = db.get('SELECT * FROM sale WHERE number=? OR cloud_number=?', q.number, q.number)
        return row ? JSON.parse(row.data) : null
      }
    }
    throw new Error()
  }
  private take(device: string, events: Row[]) {
    if (!events.length) return
    this.till.db.tx(() => {
      for (const e of events) {
        const r = this.till.db.run('INSERT INTO lan_log (id,device,kind,body,at) VALUES (?,?,?,?,?) ON CONFLICT DO NOTHING', e.id, device, e.kind, JSON.stringify(e.body), Date.now())
        if (r.changes) this.apply(e.kind, e.body)
      }
    })
    this.till.changed()
    this.ring()
  }
  private absorb() {
    const { db } = this.till
    const me = this.till.cat.device.id
    const rows = db.all('SELECT * FROM lan_out ORDER BY seq')
    if (!rows.length) return
    db.tx(() => {
      for (const r of rows) {
        db.run('INSERT INTO lan_log (id,device,kind,body,at) VALUES (?,?,?,?,?) ON CONFLICT DO NOTHING', `${r.id}:${r.seq}:${me}`, me, r.kind, r.body, Date.now())
        if (r.kind === 'sale' && this.peers.size) db.put(`relayed:${r.id}`, 1)
      }
      db.run('DELETE FROM lan_out WHERE seq<=?', rows.at(-1)!.seq)
      db.run('DELETE FROM lan_log WHERE at<?', Date.now() - KEEP)
    })
    this.ring()
  }
  private ring() {
    for (const w of [...this.waiting]) w()
  }
  private reserve(order: string, device: string, name: string) {
    const held = this.claims.get(order)
    if (held && held.device !== device && held.until > Date.now()) throw new Refused('order_being_paid', `${held.name} is taking payment for this order.`)
    const row = this.till.db.get('SELECT status FROM orders WHERE id=?', order)
    if (row && row.status !== 'open') throw new Refused('order_closed', `This order is already ${row.status}.`)
    this.claims.set(order, { device, name, until: Date.now() + LEASE })
  }

  // -------------------------------------------------------------- member

  private async discover(): Promise<string | undefined> {
    const nonce = randomBytes(12).toString('hex')
    const found = await new Promise<string | undefined>((done) => {
      const udp = createSocket('udp4')
      const finish = (v?: string) => {
        clearTimeout(t)
        udp.removeAllListeners('message')
        try {
          udp.close()
        } catch {}
        done(v)
      }
      const t = setTimeout(finish, 1500)
      udp.on('error', () => finish())
      udp.on('message', (m, from) => {
        try {
          const a = JSON.parse(m.toString())
          const want = createHmac('sha256', this.keys!.mac).update(`found|${nonce}|${a.port}`).digest('hex')
          if (same(String(a.mac), want)) finish(`http://${from.address}:${a.port}`)
        } catch {}
      })
      udp.bind(0, () => {
        const ask = JSON.stringify({ perus: 1, key: this.keys!.id, nonce })
        if (!this.opts.search) udp.setBroadcast(true)
        for (const to of this.opts.search ? [this.opts.search] : broadcasts()) udp.send(ask, this.opts.discovery, to, () => {})
      })
    })
    return found ?? (this.lan?.ip ? `http://${this.lan.ip}:${this.opts.port}` : undefined)
  }
  private async post(url: string, body: Row, timeout: number): Promise<Row> {
    const r = await fetch(url, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(timeout) })
    if (!r.ok) throw new Error(`refused ${r.status}`)
    return (await r.json()) as Row
  }
  private async connect() {
    const url = await this.discover()
    if (!url) throw new Error('not found')
    const nonce = randomBytes(12).toString('hex')
    const device = this.till.cat.device.id as string
    const a = await this.post(`${url}/hello`, { device, nonce }, 3000)
    const want = createHmac('sha256', this.keys!.mac).update(`hello|${nonce}|${a.session}|${device}`).digest('hex')
    if (!same(String(a.mac), want)) throw new Error('an unknown computer answered')
    this.session = { id: a.session, n: 0, url }
    this.hostAddress = new URL(url).hostname
  }
  private async ask(q: Row, timeout = 4000): Promise<any> {
    const s = this.session
    if (!s) throw new Error('not connected')
    // Each message needs its own number and they must arrive in order, so they go one at a time.
    const n = ++s.n
    const box = seal(this.keys!.box, JSON.stringify({ ...q, name: this.till.cat.device.name }), `ask|${s.id}|${n}`)
    const r = await this.post(`${s.url}/box`, { session: s.id, n, box }, timeout)
    const reply = JSON.parse(open(this.keys!.box, r.box, `reply|${s.id}|${n}`))
    if (reply.error) throw new Refused(reply.error.code, reply.error.message, reply.error.details)
    return reply.ok
  }
  /** Quick questions use their own session, so they do not wait behind the long one */
  private async quick(q: Row) {
    const main = this.session
    if (!main || this.state !== 'connected') throw new Error('not connected')
    const nonce = randomBytes(12).toString('hex')
    const device = this.till.cat.device.id as string
    const a = await this.post(`${main.url}/hello`, { device, nonce }, 2500)
    if (!same(String(a.mac), createHmac('sha256', this.keys!.mac).update(`hello|${nonce}|${a.session}|${device}`).digest('hex'))) throw new Error('unknown host')
    const box = seal(this.keys!.box, JSON.stringify({ ...q, name: this.till.cat.device.name }), `ask|${a.session}|1`)
    const r = await this.post(`${main.url}/box`, { session: a.session, n: 1, box }, 2500)
    const reply = JSON.parse(open(this.keys!.box, r.box, `reply|${a.session}|1`))
    if (reply.error) throw new Refused(reply.error.code, reply.error.message, reply.error.details)
    return reply.ok
  }

  private async follow() {
    const { db } = this.till
    let failures = 0
    while (!this.stopped) {
      try {
        if (!this.session) await this.connect()
        const out = db.all('SELECT * FROM lan_out ORDER BY seq LIMIT 200')
        const at = db.kv<{ epoch: string; seq: number }>('lanAt')
        const me = this.till.cat.device.id
        const waiting = !out.length && this.state === 'connected'
        const news = this.ask({
          do: 'news', epoch: at?.epoch, after: at?.seq ?? 0, wait: waiting ? this.opts.wait : 0,
          events: out.map((r) => ({ id: `${r.id}:${r.seq}:${me}`, kind: r.kind, body: JSON.parse(r.body) })),
        }, waiting ? this.opts.wait + 5000 : 10_000)
        // Something to send while we wait for news: leave this question unanswered and ask a new one.
        const woken = waiting ? new Promise<'woken'>((r) => (this.wake = () => r('woken'))) : new Promise<never>(() => {})
        const got = await Promise.race([news, woken])
        this.wake = undefined
        if (got === 'woken') {
          news.catch(() => {})
          this.session = undefined
          continue
        }
        db.tx(() => {
          for (const e of got.events) this.apply(e.kind, e.body)
          db.put('lanAt', { epoch: got.epoch, seq: got.seq })
          for (const r of out) if (r.kind === 'sale') db.put(`relayed:${r.id}`, 1)
          if (out.length) db.run('DELETE FROM lan_out WHERE seq<=?', out.at(-1)!.seq)
        })
        if (this.state !== 'connected') {
          this.state = 'connected'
          this.till.log('info', 'Connected to the branch network.')
        }
        failures = 0
        if (got.events.length || out.length) this.till.changed()
      } catch {
        this.session = undefined
        // A single lost answer is normal when a session is replaced, so look twice before saying so.
        if (++failures === 2 && this.state === 'connected') {
          this.state = 'unavailable'
          this.till.log('info', 'The branch network cannot be reached. This till is working on its own.')
        }
        if (failures >= 2) this.till.changed()
        await new Promise<void>((r) => {
          const t = setTimeout(r, Math.min(250 * 2 ** failures, 15_000))
          this.rouse = () => (clearTimeout(t), r()) // only to stop; news must not turn this into a busy loop
        })
        this.rouse = undefined
      }
    }
  }

  // -------------------------------------------------------------- questions

  private async claim(order: string) {
    if (this.server) return this.reserve(order, this.till.cat.device.id, this.till.cat.device.name)
    try {
      await this.quick({ do: 'claim', order })
    } catch (e) {
      if (e instanceof Refused) throw e // someone else has it; being cut off is not a reason to stop
    }
  }
  private async release(order: string) {
    if (this.server) this.claims.delete(order)
    else await this.quick({ do: 'release', order }).catch(() => {})
  }
  private async number(kind: 'order' | 'ticket') {
    if (this.server) return this.till.db.next(kind)
    return (await this.quick({ do: 'number', kind }).catch(() => undefined)) as number | undefined
  }
  /** Look for a sale made on another till of the branch */
  async findSale(number: string): Promise<Row | undefined> {
    return (await this.quick({ do: 'sale', number }).catch(() => undefined)) ?? undefined
  }
  view() {
    const now = Date.now()
    return {
      state: this.state, name: this.lan?.name, isHost: !!this.lan?.is_host, host: this.lan?.is_host ? undefined : this.hostAddress,
      waiting: this.till.db.get('SELECT count(*) AS n FROM lan_out')!.n,
      tills: [...this.peers].map(([id, p]) => ({ id, name: p.name, address: p.address, online: now - p.at < 60_000, lastSeenAt: new Date(p.at).toISOString() })),
    }
  }
}

function broadcasts(): string[] {
  const out = new Set(['255.255.255.255'])
  for (const list of Object.values(networkInterfaces())) {
    for (const i of list ?? []) {
      if (i.family !== 'IPv4' || i.internal) continue
      const ip = i.address.split('.').map(Number)
      const mask = i.netmask.split('.').map(Number)
      out.add(ip.map((b, k) => (b & mask[k]!) | (~mask[k]! & 255)).join('.'))
    }
  }
  return [...out]
}
