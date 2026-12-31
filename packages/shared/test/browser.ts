/** Drives a real browser (Edge or Chrome) over its debugging protocol, so the screens are tested as people use them. */
import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const FOUND = [
  process.env.PERUS_BROWSER,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge',
].find((p) => p && existsSync(p))
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Runs in the page. Finds what a person would mean: in the open dialog if there is one, visible, by label or text. */
const FINDER = `(() => {
  const seen = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden' }
  const scope = () => {
    const open = [...document.querySelectorAll('dialog[open]')]
    return open.find((d) => { const r = d.getBoundingClientRect(); return d.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) }) ?? open.at(-1) ?? document.body
  }
  const flat = (s) => (s ?? '').replace(/\\s+/g, ' ').trim()
  const name = (e) => flat(e.getAttribute('aria-label') || e.innerText || e.value)
  window.__t = {
    text: () => flat(scope().innerText),
    all: () => flat(document.body.innerText),
    button: (label, nth = 0) => {
      const b = [...scope().querySelectorAll('button, a, [role=tab], summary, label')].filter(seen)
      const same = b.filter((e) => name(e) === label)
      return (same.length ? same : b.filter((e) => name(e).startsWith(label) || (label.length > 3 && name(e).includes(label))))[nth]
    },
    words: (text) => [...scope().querySelectorAll('*')].filter((e) => seen(e) && !e.closest('[role=status]') && flat(e.innerText).startsWith(text)).at(-1),
    field: (label) => {
      const f = [...scope().querySelectorAll('input, textarea, select')].filter(seen)
      return f.find((e) => e.id === label) ?? f.find((e) => [e.getAttribute('aria-label'), e.placeholder, e.labels?.[0]?.innerText].some((x) => flat(x).toLowerCase().startsWith(label.toLowerCase())))
    },
  }
})()`

export class Page {
  problems: string[] = []
  private socket: WebSocket
  private waiting = new Map<number, { ok: (v: any) => void; fail: (e: Error) => void }>()
  private id = 0
  private ignore: RegExp[]
  constructor(socket: WebSocket, ignore: RegExp[]) {
    this.socket = socket
    this.ignore = ignore
    socket.addEventListener('message', ({ data }) => {
      const m = JSON.parse(String(data))
      if (m.id) {
        const w = this.waiting.get(m.id)
        this.waiting.delete(m.id)
        return m.error ? w?.fail(new Error(m.error.message)) : w?.ok(m.result)
      }
      const bad =
        m.method === 'Runtime.exceptionThrown' ? (m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text)
        : m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error' ? m.params.args.map((a: any) => a.value ?? a.description).join(' ')
        : m.method === 'Log.entryAdded' && m.params.entry.level === 'error' ? `${m.params.entry.text} ${m.params.entry.url ?? ''}`
        : undefined
      if (bad && !this.ignore.some((r) => r.test(bad))) this.problems.push(bad.slice(0, 600))
      if (m.method === 'Page.javascriptDialogOpening') void this.send('Page.handleJavaScriptDialog', { accept: true })
    })
  }
  send(method: string, params: object = {}): Promise<any> {
    const id = ++this.id
    return new Promise((ok, fail) => {
      const late = setTimeout(() => (this.waiting.delete(id), fail(new Error(`The browser did not answer ${method}`))), 20_000)
      this.waiting.set(id, { ok: (v) => (clearTimeout(late), ok(v)), fail: (e) => (clearTimeout(late), fail(e)) })
      this.socket.send(JSON.stringify({ id, method, params }))
    })
  }
  async run<T = any>(expression: string): Promise<T> {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result.value
  }
  private async until<T>(what: string, check: () => Promise<T>, ms = 30_000): Promise<NonNullable<T>> {
    const end = Date.now() + ms
    let why = ''
    for (;;) {
      try {
        const v = await check()
        if (v) return v as NonNullable<T>
      } catch (e) {
        why = ` (${(e as Error).message})`
      }
      if (Date.now() > end) {
        const shown = await this.run<string>('window.__t?.all() ?? document.body.innerText').catch(() => '')
        await this.shot('failure').catch(() => {})
        throw new Error(`Waited for ${what}${why}. The screen shows: ${shown.slice(0, 1500)}\nProblems: ${this.problems.join('\n')}`)
      }
      await sleep(80)
    }
  }
  async goto(url: string) {
    await this.send('Page.navigate', { url })
    await this.until(`${url} to load`, () => this.run(`document.readyState === 'complete' && !!window.__t`))
  }
  /** Waits until the text is on the screen */
  sees(text: string | RegExp, ms?: number) {
    const test = text instanceof RegExp ? `${text}.test(window.__t.all())` : `window.__t.all().toLowerCase().includes(${JSON.stringify(text.toLowerCase())})`
    return this.until(`“${text}”`, () => this.run(test), ms)
  }
  gone(text: string, ms?: number) {
    return this.until(`“${text}” to go away`, () => this.run(`!window.__t.all().toLowerCase().includes(${JSON.stringify(text.toLowerCase())})`), ms)
  }
  text(): Promise<string> {
    return this.run('window.__t.all()')
  }
  private async at(find: string, what: string) {
    // The point has to belong to the element: something covering a button is a fault people would hit too.
    const p = await this.until(what, () =>
      this.run(`(async () => {
        const e = ${find}
        if (!e || e.disabled) return
        if ([...document.querySelectorAll('[aria-busy=true]')].some((b) => b.offsetHeight)) return // still filling, so things may move
        e.scrollIntoView({ block: 'center', inline: 'center' })
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
        const before = e.getBoundingClientRect()
        await new Promise((r) => setTimeout(r, 60))
        const r = e.getBoundingClientRect()
        if (!e.isConnected || r.y !== before.y || r.x !== before.x) return // still moving: people wait for that too
        const x = r.x + r.width / 2, y = r.y + r.height / 2, hit = document.elementFromPoint(x, y)
        return hit && (e.contains(hit) || hit.contains(e)) ? { x, y } : undefined
      })()`))
    for (const type of ['mousePressed', 'mouseReleased']) await this.send('Input.dispatchMouseEvent', { type, ...p, button: 'left', clickCount: 1 })
  }
  click(label: string, nth = 0) {
    return this.at(`window.__t.button(${JSON.stringify(label)}, ${nth})`, `the button “${label}”`)
  }
  /** For things that are not buttons, such as a row of a table */
  clickText(text: string) {
    return this.at(`window.__t.words(${JSON.stringify(text)})`, `the text “${text}”`)
  }
  clickOn(selector: string) {
    return this.at(`document.querySelector(${JSON.stringify(selector)})`, selector)
  }
  async fill(label: string, value: string) {
    await this.at(`window.__t.field(${JSON.stringify(label)})`, `the field “${label}”`)
    await this.run(`window.__t.field(${JSON.stringify(label)}).select?.()`)
    if (value) await this.send('Input.insertText', { text: value })
    else await this.press('Delete')
  }
  async choose(label: string, option: string) {
    await this.until(`“${option}” in “${label}”`, () =>
      this.run(`(() => {
        const s = window.__t.field(${JSON.stringify(label)}), o = [...(s?.options ?? [])].find((o) => o.text.startsWith(${JSON.stringify(option)}) || o.value === ${JSON.stringify(option)})
        if (!o) return false
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, o.value)
        s.dispatchEvent(new Event('change', { bubbles: true }))
        return true
      })()`))
  }
  async upload(selector: string, file: string) {
    const { root } = await this.send('DOM.getDocument')
    const { nodeId } = await this.send('DOM.querySelector', { nodeId: root.nodeId, selector })
    await this.send('DOM.setFileInputFiles', { nodeId, files: [file] })
  }
  async press(key: string) {
    const codes: Record<string, number> = { Enter: 13, Delete: 46, Escape: 27, F2: 113, F8: 119, F12: 123 }
    const k = { key, code: /^\d$/.test(key) ? `Digit${key}` : key, windowsVirtualKeyCode: codes[key] ?? key.charCodeAt(0), text: key === 'Enter' ? '\r' : key.length === 1 ? key : undefined }
    await this.send('Input.dispatchKeyEvent', { type: k.text ? 'keyDown' : 'rawKeyDown', ...k })
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', ...k, text: undefined })
  }
  async keys(text: string) {
    for (const c of text) await this.press(c)
  }
  /** Saves a picture when PERUS_SHOTS names a folder */
  async shot(name: string) {
    const to = process.env.PERUS_SHOTS
    if (!to) return
    mkdirSync(to, { recursive: true })
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(join(to, `${name}.png`), Buffer.from(data, 'base64'))
  }
  size(width: number, height: number) {
    return this.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
  }
  /** True when nothing sticks out sideways */
  fits(): Promise<boolean> {
    return this.run('document.documentElement.scrollWidth <= innerWidth + 1')
  }
}

export class Browser {
  private process: ChildProcess
  private profile: string
  private base = ''
  private last?: Page
  private constructor() {
    if (!FOUND) throw new Error('No Edge or Chrome found. Set PERUS_BROWSER to its path.')
    this.profile = mkdtempSync(join(tmpdir(), 'perus-browser-'))
    this.process = spawn(FOUND, [
      '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${this.profile}`, '--no-first-run', '--no-default-browser-check', '--disable-gpu',
      '--disable-extensions', '--disable-background-networking', '--disable-sync', '--force-prefers-reduced-motion', ...(process.env.CI ? ['--no-sandbox'] : []), 'about:blank',
    ], { stdio: 'ignore' })
  }
  static async start() {
    const b = new Browser()
    for (let i = 0; i < 300 && !b.base; i++) {
      await sleep(100)
      try {
        b.base = `http://127.0.0.1:${readFileSync(join(b.profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]}`
      } catch {}
    }
    if (!b.base) throw new Error('The browser did not start')
    return b
  }
  async page(ignore: RegExp[] = []): Promise<Page> {
    const t: any = await (await fetch(`${this.base}/json/new?about:blank`, { method: 'PUT' })).json()
    const socket = new WebSocket(t.webSocketDebuggerUrl)
    await new Promise((ok, fail) => (socket.addEventListener('open', ok), socket.addEventListener('error', fail)))
    const p = new Page(socket, ignore)
    for (const d of ['Page', 'Runtime', 'Log', 'DOM']) await p.send(`${d}.enable`)
    await p.send('Page.addScriptToEvaluateOnNewDocument', { source: FINDER })
    await p.size(1366, 768)
    this.last = p
    return p
  }
  async stop() {
    const gone = new Promise((r) => this.process.once('exit', r))
    void this.last?.send('Browser.close').catch(() => {})
    await Promise.race([gone, sleep(this.last ? 4000 : 0)])
    this.process.kill()
    await Promise.race([gone, sleep(3000)])
    await sleep(300)
    try {
      rmSync(this.profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
    } catch {}
  }
}
