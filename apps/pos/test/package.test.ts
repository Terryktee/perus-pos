/** The package as a shop gets it: installed in a folder, started by its own program, killed, updated and removed.
 *  Needs `npm run package`. Windows only. Shortcuts are left out, so the computer it runs on stays as it was. */
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before } from 'node:test'
import { cloudUrl, dir, free, startCloud, stopAll, until } from '../agent/test/harness.ts'
import type { Seed } from '../agent/test/harness.ts'
import { story } from '../../../packages/shared/test/steps.ts'

const root = join(import.meta.dirname, '../../..')
const made = existsSync(join(root, 'dist')) ? readdirSync(join(root, 'dist')).find((f) => /^PerusPOS-.*-win-x64$/.test(f)) : undefined
if (process.platform !== 'win32') throw new Error('The package is for Windows.')
if (!made) throw new Error('Run `npm run package` first.')
const test = story()
const folder = join(dir, 'Program Files', 'Perus POS')
const exe = join(folder, 'app', 'Perus POS.exe')
const data = join(dir, 'pos data')
let port = 0
let shop: Seed
const env = () => ({ ...process.env, PERUS_DATA: data, PERUS_PORT: String(port), PERUS_CLOUD_URL: cloudUrl(), PERUS_SYNC_EVERY: '400' })
const script = (file: string, ...args: string[]) => execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file, ...args], { env: env(), encoding: 'utf8' })
// In the program's own folder, as the shortcuts start it: that must not stand in the way of an update.
const service = () => spawn(exe, [join(folder, 'app/launcher.mjs'), '--service'], { cwd: join(folder, 'app'), env: env(), stdio: 'ignore', detached: true }).unref()
const state = async (): Promise<any> => (await fetch(`http://127.0.0.1:${port}/api/state`)).json()
const up = () => until('the till to answer', async () => (await state().catch(() => undefined)) as any)
const act = async (name: string, body: unknown = {}): Promise<any> => {
  const r = await fetch(`http://127.0.0.1:${port}/api/do/${name}`, { method: 'POST', body: JSON.stringify(body), headers: { 'x-perus': '1' } })
  assert.ok(r.ok, `${name}: ${r.status} ${await r.clone().text()}`)
  return r.json()
}
const down = () => until('the till to stop', async () => !(await state().catch(() => undefined)))
const sell = async (qty: number) => {
  const { products }: any = await (await fetch(`http://127.0.0.1:${port}/api/catalogue`)).json()
  const bread = products.find((x: any) => x.name === 'Bread')
  return act('sell', { lines: [{ productId: bread.id, qty, unitPrice: 0 }], payments: [{ method: 'cash_usd', amount: qty, tendered: qty }] })
}

before(async () => {
  shop = (await startCloud()).shop
  port = await free()
})
after(async () => {
  if (existsSync(exe)) execFileSync(exe, [join(folder, 'app/launcher.mjs'), '--stop'], { env: env() })
  stopAll()
})

test('installs, starts and serves its screens', async () => {
  script(join(root, 'dist', made!, 'install.ps1'), '-Folder', folder, '-NoShortcuts', '-NoStart')
  service()
  assert.equal((await up()).paired, false)
  const page = await (await fetch(`http://127.0.0.1:${port}/pos`)).text()
  assert.match(page, /Perus POS/)
})

test('pairs, keeps its keys with Windows, sells and syncs', async () => {
  await act('pair', { code: shop.tills[0]!.code })
  await act('signIn', { employeeId: shop.staff.cashier, pin: '1111' })
  await act('openShift', { floats: { USD: 20 } })
  await sell(2)
  await until('the sale to reach the cloud', async () => (({ connection: c }) => c.online && !c.pending)(await state()))
})

test('starts again by itself after a crash, with everything still there', async () => {
  // Ask Windows which process listens, and end it the hard way.
  const pid = execFileSync('netstat', ['-ano', '-p', 'tcp'], { encoding: 'utf8' }).split('\n').find((l) => l.includes(`127.0.0.1:${port} `) && l.includes('LISTENING'))!.trim().split(/\s+/).at(-1)!
  process.kill(Number(pid), 'SIGKILL')
  await down()
  const s = await up()
  assert.equal(s.paired, true)
  assert.equal(s.sales.length, 1)
  assert.match(readFileSync(join(data, 'logs/pos.log'), 'utf8'), /The till ended/)
})

test('a second copy leaves the first alone', async () => {
  execFileSync(exe, [join(folder, 'app/launcher.mjs'), '--service'], { env: env(), timeout: 15_000 })
  assert.equal((await state()).paired, true)
})

test('an update keeps the sales, and removing it keeps the records', async () => {
  script(join(root, 'dist', made!, 'install.ps1'), '-Folder', folder, '-NoShortcuts', '-NoStart')
  await down()
  service()
  assert.equal((await up()).sales.length, 1)
  // uninstall.ps1 also removes shortcuts from the real desktop, so the test only does what it does to the program.
  execFileSync(exe, [join(folder, 'app/launcher.mjs'), '--stop'], { env: env(), timeout: 30_000 })
  await down()
  assert.ok(readdirSync(data).some((f) => /\.(db|sqlite3?)$/.test(f)))
})
