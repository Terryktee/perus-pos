/** Real tills (one process each) against the real cloud (Django), with a line between them that tests can cut. */
import { execFileSync, spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { createServer, request } from 'node:http'
import { createServer as tcp } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const BACKEND = resolve(import.meta.dirname, '../../../../backend')
const PYTHON = join(BACKEND, process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python')
export const dir = mkdtempSync(join(tmpdir(), 'perus-till-'))
const env = {
  ...process.env, DJANGO_DEBUG: '1', DATABASE_URL: '', PERUS_DEV_DB: join(dir, 'cloud.sqlite3'), PYTHONUTF8: '1',
  EMAIL_BACKEND: 'django.core.mail.backends.filebased.EmailBackend', EMAIL_FILE_PATH: join(dir, 'mail'),
  THROTTLE_ANON: '100000/min', THROTTLE_USER: '100000/min', THROTTLE_AUTH: '100000/min',
}
const children = new Set<ChildProcess>()

export const free = () => new Promise<number>((ok) => {
  const s = tcp().listen(0, '127.0.0.1', () => {
    const { port } = s.address() as { port: number }
    s.close(() => ok(port))
  })
})
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
export async function until<T>(what: string, check: () => T | Promise<T>, ms = 20_000): Promise<NonNullable<T>> {
  const end = Date.now() + ms
  let last: unknown
  for (;;) {
    try {
      const v = await check()
      if (v) return v as NonNullable<T>
    } catch (e) {
      last = e
    }
    if (Date.now() > end) throw new Error(`Waited ${ms / 1000}s for: ${what}${last ? ` (${last})` : ''}`)
    await sleep(100)
  }
}

export interface Seed {
  token: string; business: string; shop: string; location: string
  staff: { cashier: string; supervisor: string }
  tills: { id: string; code: string }[]
  variants: Record<string, { variant: string; product: string }>
  tables?: string[]; cheese?: any
}
let port = 0
export async function startCloud(): Promise<{ shop: Seed; cafe: Seed; wear: Seed }> {
  const out = execFileSync(PYTHON, ['-m', 'scripts.till_fixture'], { cwd: BACKEND, env, encoding: 'utf8', maxBuffer: 1e7 })
  port = await free()
  children.add(spawn(PYTHON, ['manage.py', 'runserver', `127.0.0.1:${port}`, '--noreload', '--nostatic'].filter((a) => a !== '--nostatic'), { cwd: BACKEND, env, stdio: 'ignore' }))
  await until('the cloud to start', async () => (await fetch(`http://127.0.0.1:${port}/health`)).ok, 60_000)
  return JSON.parse(out.trim().split('\n').at(-1)!)
}
export const cloudUrl = () => `http://127.0.0.1:${port}`
/** The latest mail to an address */
export const mailTo = (address: string) => until(`mail to ${address}`, () => {
  const box = join(dir, 'mail')
  return readdirSync(box).map((f) => readFileSync(join(box, f), 'utf8')).filter((m) => m.includes(`To: ${address}`)).at(-1)
})
/** Perus Cloud as it is served to browsers. Needs `next build` first. */
export async function startSite(): Promise<string> {
  const at = await free()
  const app = resolve(import.meta.dirname, '../../../cloud')
  children.add(spawn(process.execPath, [join(app, '../../node_modules/next/dist/bin/next'), 'start', '-p', String(at), '-H', '127.0.0.1'], { cwd: app, env: { ...process.env, PERUS_API_URL: cloudUrl(), NODE_ENV: 'production' }, stdio: ['ignore', 'ignore', 'inherit'] }))
  const url = `http://127.0.0.1:${at}`
  await until('Perus Cloud to start', async () => (await fetch(`${url}/health`)).ok, 60_000)
  return url
}
export async function cloud(seed: Seed, path: string, body?: unknown, method = body ? 'POST' : 'GET'): Promise<any> {
  const r = await fetch(`http://127.0.0.1:${port}/api/v1/${path}`, {
    method, headers: { authorization: `Bearer ${seed.token}`, 'x-business-id': seed.business, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
  })
  const text = await r.text()
  if (!r.ok) throw new Error(`${path}: ${r.status} ${text}`)
  return text && JSON.parse(text)
}

/** The line from one till to the cloud */
async function line() {
  const s = { url: '', cut: false, loseAnswers: 0, seen: [] as string[] }
  const server = createServer((req, res) => {
    if (s.cut) return void req.socket.destroy()
    s.seen.push(`${req.method} ${req.url}`)
    const out = request({ host: '127.0.0.1', port, path: req.url, method: req.method, headers: req.headers }, (up) => {
      if (s.cut || (s.loseAnswers > 0 && req.url!.includes('sync/push') && s.loseAnswers--)) {
        up.resume() // the cloud did the work; the till never hears
        return void up.on('end', () => req.socket.destroy())
      }
      res.writeHead(up.statusCode!, up.headers)
      up.pipe(res)
    })
    out.on('error', () => req.socket.destroy())
    req.pipe(out)
  })
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  s.url = `http://127.0.0.1:${(server.address() as any).port}`
  server.unref()
  return s
}

export class RefusedByTill extends Error {
  code: string
  details: any
  constructor(e: any) {
    super(e.message)
    this.code = e.code
    this.details = e.details
  }
}
export class TestTill {
  name: string
  line!: Awaited<ReturnType<typeof line>>
  process?: ChildProcess
  url = ''
  extra: Record<string, string>
  constructor(name: string, extra: Record<string, string> = {}) {
    this.name = name
    this.extra = extra
  }
  async start() {
    this.line ??= await line()
    const p = spawn(process.execPath, [join(import.meta.dirname, '../src/main.ts')], {
      stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
      env: {
        ...process.env, PERUS_DATA: join(dir, this.name), PERUS_CLOUD_URL: this.line.url, PERUS_PORT: '0', PERUS_SYNC_EVERY: '400', PERUS_KEY_PROTECTION: 'file',
        PERUS_LAN_SEARCH: '127.0.0.1', NODE_NO_WARNINGS: '1', ...this.extra,
      },
    })
    children.add(p)
    this.process = p
    const m = await new Promise<{ port: number }>((ok, fail) => (p.once('message', ok as any), p.once('exit', (c) => fail(new Error(`till exited ${c}`)))))
    this.url = `http://127.0.0.1:${m.port}`
    return this
  }
  /** As if the power went */
  async kill() {
    const p = this.process!
    await new Promise((r) => (p.once('exit', r), p.kill('SIGKILL')))
    children.delete(p)
  }
  async do(action: string, body: unknown = {}): Promise<any> {
    const r = await fetch(`${this.url}/api/do/${action}`, { method: 'POST', body: JSON.stringify(body), headers: { 'x-perus': '1' } })
    const data: any = await r.json()
    if (!r.ok) throw new RefusedByTill(data.error)
    return data
  }
  async state(): Promise<any> {
    return (await fetch(`${this.url}/api/state`)).json()
  }
  async ready(code: string, who: string, pin = '1111') {
    await this.start()
    await this.do('pair', { code })
    await this.do('signIn', { employeeId: who, pin })
    await this.do('openShift', { floats: { USD: 50 } })
    return this
  }
  async synced() {
    return until(`${this.name} to upload everything`, async () => {
      const s = await this.state()
      return s.connection.online && !s.connection.pending && !s.connection.syncing && s
    })
  }
}
export function stopAll() {
  for (const c of children) c.kill('SIGKILL')
  // Windows lets go of files a moment after a process ends.
  setTimeout(() => {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
    } catch {}
  }, 300)
}
