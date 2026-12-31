/**
 * Exchange with Perus Cloud. Uploads first, oldest first, then downloads. Uploads carry ids, so sending one twice
 * is harmless; nothing leaves the queue until the cloud has confirmed it.
 */
import { CloudError } from './cloud.ts'
import type { Cloud } from './cloud.ts'
import type { Row } from './db.ts'
import { messageOf } from './errors.ts'
import type { Till } from './till.ts'

const BATCH = 100
/** Refusals that may pass once something else has been uploaded, or once a clock is corrected */
const MAY_PASS = new Set(['unknown_sale', 'unknown_shift', 'no_open_shift', 'shift_open', 'clock_skew', 'unknown_employee', 'error'])

export class Sync {
  private till: Till
  private cloud: Cloud
  online = false
  busy = false
  revoked = false
  lastError?: string
  lastPull = 0
  private running?: Promise<void>
  private again = false
  private fresh = false
  private failures = 0
  private notBefore = 0
  private timers: NodeJS.Timeout[] = []
  /** Runs after a successful exchange: fiscal reports, receipts */
  after: () => Promise<void> = async () => {}
  lanState: () => string = () => 'not_configured'
  appVersion = '0.0.0'
  private checked = 0
  private every = 5000

  constructor(till: Till, cloud: Cloud) {
    this.till = till
    this.cloud = cloud
  }

  start(every = 5000) {
    this.every = every
    this.timers.push(setInterval(() => void this.tick(), every))
    void this.tick()
  }
  stop() {
    for (const t of this.timers) clearInterval(t)
    this.timers = []
    return this.running
  }
  private async tick() {
    if (Date.now() < this.notBefore) return
    const due = this.till.db.get("SELECT 1 FROM outbox WHERE status='pending' AND next_at<=? LIMIT 1", Date.now())
    if (due || !this.online || Date.now() - this.lastPull > this.every * 12) return this.run()
    // Between downloads (one a minute) the line is checked every 15 seconds, so the till does not claim a connection it lost.
    if (this.busy || Date.now() - Math.max(this.checked, this.lastPull) < this.every * 3) return
    this.checked = Date.now()
    if (!(await this.cloud.reachable())) await this.run()
  }
  /** Ask for an upload soon. Sales do not wait for it. */
  soon() {
    if (Date.now() >= this.notBefore) setTimeout(() => void this.run(), 200)
  }

  /** Requests while a run is under way share one more run after it */
  run(force = false): Promise<void> {
    if (force) {
      this.fresh = true
      this.notBefore = 0
      this.till.db.run("UPDATE outbox SET next_at=0 WHERE status='pending'")
    }
    if (this.running) {
      this.again = true
      return this.running
    }
    this.running = (async () => {
      do {
        this.again = false
        await this.once()
      } while (this.again && this.online)
    })().finally(() => (this.running = undefined))
    return this.running
  }

  private async once() {
    if (!this.cloud.token()) return
    this.busy = true
    this.till.changed()
    const was = this.online
    try {
      const sent = await this.push()
      const changes = await this.pull(sent > 0)
      await this.heartbeat()
      if (!was) this.till.log('info', 'Connected to Perus Cloud.')
      if (sent) this.till.log('success', `Uploaded ${sent} record${sent === 1 ? '' : 's'}.`, sent)
      this.online = true
      this.revoked = false
      this.failures = 0
      this.notBefore = 0
      this.lastError = undefined
      this.till.db.put('lastSync', this.till.now())
      if (changes) this.till.db.put('configSynced', this.till.now())
      await this.after()
    } catch (e) {
      const reached = e instanceof CloudError && e.status !== 0
      this.online = reached && !(e as CloudError).temporary && (e as CloudError).status !== 401
      this.lastError = messageOf(e)
      if (e instanceof CloudError && e.status === 401) {
        if (!this.revoked) this.till.log('failed', 'This till is no longer authorised. Sales already made are kept and can be uploaded once it is paired again.')
        this.revoked = true
      } else if (was || reached) this.till.log('failed', this.lastError)
      // Wait 2, 4, 8 … up to 120 seconds, with some spread so a branch does not retry in step.
      this.failures = Math.min(this.failures + 1, 6)
      this.notBefore = Date.now() + Math.min(2 ** this.failures * 1000, 120_000) * (0.75 + Math.random() / 2)
    } finally {
      this.busy = false
      this.till.changed()
    }
  }

  private async push() {
    const { db } = this.till
    let size = BATCH
    let sent = 0
    for (;;) {
      const rows = db.all("SELECT * FROM outbox WHERE status='pending' AND next_at<=? ORDER BY seq LIMIT ?", Date.now(), size)
      if (!rows.length) return sent
      let results: Row[]
      try {
        const operations = rows.map((r) => ({ id: r.id, type: r.type, employee_id: r.employee, occurred_at: r.at, payload: JSON.parse(r.payload) }))
        results = (await this.cloud.call('POST', 'sync/push', { operations })).results
      } catch (e) {
        if (!(e instanceof CloudError) || e.status !== 400) throw e
        // One record makes the whole batch unreadable: find it, set it aside, and carry on.
        if (rows.length > 1) {
          size = Math.ceil(rows.length / 2)
          continue
        }
        this.refuse(rows[0]!, { code: e.code, message: e.message, details: e.details })
        size = BATCH
        continue
      }
      const byId = new Map(results.map((r) => [r.operation_id, r]))
      const uploaded: string[] = []
      db.tx(() => {
        for (const row of rows) {
          const r = byId.get(row.id)
          if (r?.status === 'accepted' || r?.status === 'resolved') {
            db.run("UPDATE outbox SET status='accepted', accepted_at=?, error=NULL WHERE id=?", Date.now(), row.id)
            db.run('UPDATE movement SET accepted_at=? WHERE source=?', Date.now(), row.ref)
            if (row.type === 'sale' || row.type === 'void') uploaded.push(row.ref)
            sent++
          } else this.refuse(row, r?.error ?? { code: 'error', message: 'Perus Cloud gave no answer for this record.' })
        }
        if (uploaded.length) this.till.tell('uploaded', { ids: uploaded })
      })
      this.till.changed()
    }
  }
  private refuse(row: Row, error: Row) {
    const attempts = row.attempts + 1
    const retry = MAY_PASS.has(error.code) && attempts < 8
    this.till.db.run(
      'UPDATE outbox SET status=?, attempts=?, next_at=?, error=? WHERE id=?',
      retry ? 'pending' : 'dead', attempts, Date.now() + Math.min(2 ** attempts * 5000, 3_600_000), JSON.stringify(error), row.id,
    )
    if (!retry) this.till.log('failed', `Perus Cloud refused a ${row.type}: ${error.message}`)
  }
  /** A person asks for refused records to be sent again */
  retryDead() {
    this.till.db.run("UPDATE outbox SET status='pending', attempts=0, next_at=0 WHERE status='dead'")
    return this.run(true)
  }

  private async pull(afterPush = false) {
    const { db } = this.till
    const started = Date.now()
    const unsettled = !!db.get('SELECT 1 FROM movement WHERE settled=0 AND accepted_at IS NOT NULL LIMIT 1')
    // Skip redundant back-to-back downloads unless forced or settling accepted work.
    if (!this.fresh && !afterPush && !unsettled && started - this.lastPull < 1000) return false
    this.fresh = false
    const cursor = db.kv<string>('cursor')
    const data = await this.cloud.call('GET', `sync/pull${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`, undefined, undefined, 60_000)
    db.tx(() => {
      this.till.cat.apply(data)
      // These balances were read after the cloud accepted the movement, so they include it.
      db.run('UPDATE movement SET settled=1 WHERE settled=0 AND accepted_at<=?', started)
    })
    this.lastPull = started
    return true
  }

  private async heartbeat() {
    const { db } = this.till
    await this.cloud.call('POST', 'sync/heartbeat', {
      app_version: this.appVersion, lan: this.lanState(),
      pending_transactions: db.get("SELECT count(*) AS n FROM outbox WHERE status<>'accepted' AND type IN ('sale','void')")!.n,
      pending_stock_movements: db.get("SELECT count(*) AS n FROM movement WHERE accepted_at IS NULL AND device=?", this.till.cat.device.id)!.n,
      local_db: { status: 'healthy', size_mb: db.sizeMb(), dead: db.get("SELECT count(*) AS n FROM outbox WHERE status='dead'")!.n },
    })
  }
}
