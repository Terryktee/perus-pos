/**
 * Opens Perus POS on this computer.
 *   (nothing)   starts the till service when it is not running, then opens its window
 *   --service   keeps the till service running: used at sign-in to Windows, so syncing goes on with the window closed
 *   --stop      lets the service finish what it is doing and stops it
 */
import { spawn } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const here = import.meta.dirname
const config = existsSync(join(here, 'config.json')) ? JSON.parse(readFileSync(join(here, 'config.json'), 'utf8')) : {}
const data = process.env.PERUS_DATA ?? join(process.env.LOCALAPPDATA ?? join(homedir(), '.local', 'share'), 'PerusPOS')
const port = Number(process.env.PERUS_PORT ?? 47800)
const address = `http://127.0.0.1:${port}`
const stopFile = join(data, 'stop')
const log = join(data, 'logs', 'pos.log')
// Windows does not let a folder be renamed while a program works in it. The shortcut starts this file in the
// program's own folder, and the till and its window would inherit that, so an open window would block every update.
process.chdir(homedir())
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** True when a till answers. Something else on the port is not a till. */
async function running() {
  try {
    const r = await fetch(`${address}/api/state`, { signal: AbortSignal.timeout(3000) })
    return typeof (await r.json())?.paired === 'boolean'
  } catch {
    return false
  }
}
const until = async (check, seconds) => {
  for (let i = 0; i < seconds * 4; i++) {
    if (await check()) return true
    await sleep(250)
  }
  return false
}

function output() {
  mkdirSync(join(data, 'logs'), { recursive: true })
  if (existsSync(log) && statSync(log).size > 5_000_000) {
    rmSync(`${log}.1`, { force: true })
    renameSync(log, `${log}.1`)
  }
  return openSync(log, 'a')
}
const note = (text) => writeFileSync(log, `${new Date().toISOString()} ${text}\n`, { flag: 'a' })

async function service() {
  mkdirSync(data, { recursive: true })
  if (await running()) return
  rmSync(stopFile, { force: true })
  let wait = 1000
  for (;;) {
    const out = output()
    note('Starting the till.')
    const began = Date.now()
    const child = spawn(process.execPath, [join(here, 'apps/pos/agent/src/main.ts')], {
      stdio: ['ignore', out, out, 'ipc'], windowsHide: true,
      env: { NODE_NO_WARNINGS: '1', PERUS_CLOUD_URL: config.cloud, ...process.env, PERUS_DATA: data, PERUS_PORT: String(port) },
    })
    closeSync(out)
    let over
    const ended = new Promise((r) => child.once('exit', (code) => r((over = code ?? -1))))
    while (over === undefined) {
      await Promise.race([ended, sleep(500)])
      if (over === undefined && existsSync(stopFile)) {
        child.send('stop')
        await Promise.race([ended, sleep(15_000)])
        child.kill()
        rmSync(stopFile, { force: true })
        return note('Stopped on request.')
      }
    }
    // It may have ended because another copy holds the port.
    if (await running()) return note('Another copy is running.')
    if (Date.now() - began > 60_000) wait = 1000
    note(`The till ended (${over}). Starting again in ${wait / 1000} s.`)
    await sleep(wait)
    wait = Math.min(wait * 2, 30_000)
  }
}

async function stop() {
  if (!(await running())) return
  writeFileSync(stopFile, '')
  if (!(await until(async () => !existsSync(stopFile) && !(await running()), 20))) process.exitCode = 1
}

function window() {
  const roots = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean)
  const browser = ['Microsoft/Edge/Application/msedge.exe', 'Google/Chrome/Application/chrome.exe']
    .flatMap((b) => roots.map((r) => join(r, b))).find((p) => existsSync(p))
  const page = `${address}/pos`
  // A profile of its own: no address bar, no extensions, no history shared with whoever browses on this computer.
  const [program, ...args] = browser
    ? [browser, `--app=${page}`, `--user-data-dir=${join(data, 'window')}`, '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--hide-crash-restore-bubble', config.fullscreen ? '--start-fullscreen' : '--start-maximized']
    : ['explorer.exe', page]
  spawn(program, args, { detached: true, stdio: 'ignore' }).unref()
}
const tell = (text) =>
  spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Add-Type -AssemblyName PresentationFramework; [void][Windows.MessageBox]::Show($env:TEXT, "Perus POS", "OK", "Error")'], { windowsHide: true, stdio: 'ignore', env: { ...process.env, TEXT: text } })

const how = process.argv[2]
if (how === '--service') {
  await service()
  process.exit() // at once: timers left behind would hold the program file during an update
}
if (how === '--stop') await stop()
else {
  if (!(await running())) spawn(process.execPath, [import.meta.filename, '--service'], { detached: true, stdio: 'ignore', windowsHide: true }).unref()
  if (await until(running, 40)) window()
  else tell(`The till did not start. The reason is in ${log}`)
}
