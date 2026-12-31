/**
 * Everything for development without Docker, on SQLite: npm run dev
 *   Perus Cloud http://localhost:3000   API http://localhost:8000/api/docs   till http://localhost:3100/pos
 * Sign in with owner@perus.test / perus-dev-only. Ctrl+C stops all of it. `npm run dev -- --no-till` leaves the till out.
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..')
const backend = join(root, 'backend')
const python = [join(backend, '.venv/Scripts/python.exe'), join(backend, '.venv/bin/python')].find(existsSync)
if (!python) throw new Error('Set up Python first: cd backend && uv sync')
const env = { ...process.env, DJANGO_DEBUG: '1', NODE_NO_WARNINGS: '1' }
const django = (...args) => {
  if (spawnSync(python, ['manage.py', ...args], { cwd: backend, env, stdio: 'inherit' }).status) process.exit(1)
}
django('migrate', '--verbosity', '0')
django('seed_dev', '--if-empty')
django('publish_help')

const next = join(root, 'node_modules/next/dist/bin/next')
const parts = [
  ['api', python, ['manage.py', 'runserver', '8000'], backend],
  ['worker', python, ['manage.py', 'run_worker'], backend],
  ['cloud', process.execPath, [next, 'dev', '-p', '3000'], join(root, 'apps/cloud')],
  ...(process.argv.includes('--no-till') ? [] : [
    ['agent', process.execPath, ['agent/src/main.ts'], join(root, 'apps/pos'), { PERUS_DEV_ORIGIN: 'http://localhost:3100', PERUS_DATA: join(root, '.tools/dev-till') }],
    ['till', process.execPath, [next, 'dev', '-p', '3100'], join(root, 'apps/pos'), { NEXT_PUBLIC_AGENT: 'http://127.0.0.1:47800' }],
  ]),
]
const running = parts.map(([name, program, args, cwd, extra]) => {
  const child = spawn(program, args, { cwd, env: { ...env, ...extra }, stdio: ['ignore', 'pipe', 'pipe'] })
  for (const stream of [child.stdout, child.stderr]) {
    let rest = ''
    stream.setEncoding('utf8').on('data', (text) => {
      const lines = (rest + text).split(/\r?\n/)
      rest = lines.pop()
      for (const line of lines) console.log(`${name.padEnd(7)}| ${line}`)
    })
  }
  child.on('exit', (code) => stopping || (console.log(`${name.padEnd(7)}| ended (${code})`), stop()))
  return child
})
let stopping = false
function stop() {
  stopping = true
  for (const c of running) {
    // On Windows a child of a child (Django's reloader, Next's workers) outlives its parent unless the whole tree is ended.
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(c.pid), '/t', '/f'], { stdio: 'ignore' })
    else c.kill()
  }
  process.exit()
}
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, stop)
