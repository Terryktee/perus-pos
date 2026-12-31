/** The till's own database. Everything a sale needs is committed here, in one transaction, before anything else. */
import { mkdirSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

type Param = string | number | bigint | null | Uint8Array
export type Row = Record<string, any>

const MIGRATIONS = [
  `CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
   CREATE TABLE entity (kind TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (kind, id)) STRICT, WITHOUT ROWID;
   CREATE TABLE stock (variant TEXT PRIMARY KEY, on_hand INTEGER NOT NULL) STRICT;
   -- Quantities are thousandths, money is cents.
   CREATE TABLE movement (
     id INTEGER PRIMARY KEY, source TEXT NOT NULL, variant TEXT NOT NULL, qty INTEGER NOT NULL, type TEXT NOT NULL,
     ref TEXT, reason TEXT, employee TEXT, device TEXT, at TEXT NOT NULL,
     accepted_at INTEGER,          -- when the cloud confirmed it
     settled INTEGER NOT NULL DEFAULT 0 -- 1 once the cloud balance we hold includes it
   ) STRICT;
   CREATE INDEX movement_open ON movement (variant) WHERE settled = 0;
   CREATE INDEX movement_source ON movement (source);
   CREATE TABLE sale (
     id TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE, cloud_number TEXT, at TEXT NOT NULL, origin TEXT NOT NULL,
     original TEXT, data TEXT NOT NULL
   ) STRICT;
   CREATE INDEX sale_at ON sale (at);
   CREATE INDEX sale_original ON sale (original);
   CREATE TABLE shift (id TEXT PRIMARY KEY, status TEXT NOT NULL, opened_at TEXT NOT NULL, data TEXT NOT NULL) STRICT;
   CREATE UNIQUE INDEX one_open_shift ON shift (status) WHERE status = 'open';
   CREATE TABLE cash (
     id TEXT PRIMARY KEY, shift TEXT NOT NULL REFERENCES shift, type TEXT NOT NULL, currency TEXT NOT NULL,
     amount INTEGER NOT NULL, reason TEXT NOT NULL, employee TEXT NOT NULL, sale TEXT, at TEXT NOT NULL
   ) STRICT;
   CREATE TABLE held (id TEXT PRIMARY KEY, at TEXT NOT NULL, data TEXT NOT NULL) STRICT;
   CREATE TABLE orders (id TEXT PRIMARY KEY, status TEXT NOT NULL, at TEXT NOT NULL, data TEXT NOT NULL) STRICT;
   CREATE TABLE tables (id TEXT PRIMARY KEY, data TEXT NOT NULL) STRICT;
   CREATE TABLE outbox (
     seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, type TEXT NOT NULL, ref TEXT, payload TEXT NOT NULL,
     employee TEXT NOT NULL, at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', -- pending, accepted, dead
     attempts INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL DEFAULT 0, error TEXT, accepted_at INTEGER
   ) STRICT;
   CREATE INDEX outbox_status ON outbox (status, seq);
   CREATE TABLE lan_out (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL, kind TEXT NOT NULL, body TEXT NOT NULL) STRICT;
   CREATE TABLE lan_log (
     seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, device TEXT NOT NULL, kind TEXT NOT NULL,
     body TEXT NOT NULL, at INTEGER NOT NULL
   ) STRICT;
   CREATE TABLE fiscal_day (no INTEGER PRIMARY KEY, data TEXT NOT NULL, reported INTEGER NOT NULL DEFAULT 0) STRICT;
   CREATE TABLE fiscal_receipt (
     global_no INTEGER PRIMARY KEY, client_id TEXT NOT NULL UNIQUE, day INTEGER NOT NULL REFERENCES fiscal_day,
     status TEXT NOT NULL, data TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, reported INTEGER NOT NULL DEFAULT 0
   ) STRICT;
   CREATE TABLE log (id INTEGER PRIMARY KEY, at TEXT NOT NULL, level TEXT NOT NULL, message TEXT NOT NULL, count INTEGER) STRICT;`,
]

export class Db {
  raw: DatabaseSync
  dir: string
  private depth = 0
  private prepared = new Map<string, ReturnType<DatabaseSync['prepare']>>()

  constructor(dir: string) {
    mkdirSync(dir, { recursive: true })
    this.dir = dir
    this.raw = new DatabaseSync(join(dir, 'till.sqlite3'))
    // FULL: a sale the cashier saw completed survives a power cut.
    this.raw.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;')
    const at = this.get('PRAGMA user_version')!.user_version as number
    if (at > MIGRATIONS.length) throw new Error('This data was written by a newer version of Perus POS.')
    for (let v = at; v < MIGRATIONS.length; v++) {
      this.tx(() => {
        this.raw.exec(MIGRATIONS[v]!)
        this.raw.exec(`PRAGMA user_version=${v + 1}`)
      })
    }
  }

  private statement(sql: string) {
    let s = this.prepared.get(sql)
    if (!s) this.prepared.set(sql, (s = this.raw.prepare(sql)))
    return s
  }
  get(sql: string, ...p: Param[]): Row | undefined {
    return this.statement(sql).get(...p) as Row | undefined
  }
  all(sql: string, ...p: Param[]): Row[] {
    return this.statement(sql).all(...p) as Row[]
  }
  run(sql: string, ...p: Param[]) {
    return this.statement(sql).run(...p)
  }

  /** All or nothing. Nested calls join the outer transaction. */
  tx<T>(fn: () => T): T {
    if (this.depth) return fn()
    this.raw.exec('BEGIN IMMEDIATE')
    this.depth++
    try {
      const out = fn()
      this.raw.exec('COMMIT')
      return out
    } catch (e) {
      this.raw.exec('ROLLBACK')
      throw e
    } finally {
      this.depth--
    }
  }

  kv<T>(key: string): T | undefined {
    const row = this.get('SELECT value FROM kv WHERE key=?', key)
    return row && (JSON.parse(row.value) as T)
  }
  put(key: string, value: unknown) {
    if (value === undefined || value === null) this.run('DELETE FROM kv WHERE key=?', key)
    else this.run('INSERT INTO kv VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', key, JSON.stringify(value))
  }
  /** Next number of a counter kept on this till */
  next(name: string): number {
    const n = (this.kv<number>(`counter:${name}`) ?? 0) + 1
    this.put(`counter:${name}`, n)
    return n
  }

  healthy() {
    return this.get('PRAGMA quick_check')!.quick_check === 'ok'
  }
  sizeMb() {
    const pages = this.get('PRAGMA page_count')!.page_count as number
    return Math.round((pages * (this.get('PRAGMA page_size')!.page_size as number)) / 10485.76) / 100
  }
  /** A consistent copy for each of the last seven days the till was used */
  backup(day: string) {
    const dir = join(this.dir, 'backups')
    mkdirSync(dir, { recursive: true })
    const file = join(dir, `till-${day}.sqlite3`)
    rmSync(file, { force: true })
    this.raw.prepare('VACUUM INTO ?').run(file)
    const old = readdirSync(dir).filter((f) => /^till-[\d-]+\.sqlite3$/.test(f)).sort().slice(0, -7)
    for (const f of old) rmSync(join(dir, f))
    return file
  }
  close() {
    this.prepared.clear()
    this.raw.close()
  }
}
