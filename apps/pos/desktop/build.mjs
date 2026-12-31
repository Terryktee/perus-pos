/**
 * Makes the Windows package of the till: dist/PerusPOS-<version>-win-x64 and the same as a zip.
 *   npm run package -w @perus/pos -- --cloud https://api.example.com
 * Needs a finished `next build`. Runs on Windows with the Node version the till should carry.
 */
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { parseArgs } from 'node:util'

const { values } = parseArgs({ options: { cloud: { type: 'string', default: 'http://127.0.0.1:8000' }, zip: { type: 'boolean', default: true }, fullscreen: { type: 'boolean', default: false } }, allowNegative: true })
if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('Make the package on 64-bit Windows: it carries the Node program that is running now.')
const cloud = new URL(values.cloud)
if (cloud.protocol !== 'https:' && !['127.0.0.1', 'localhost'].includes(cloud.hostname)) throw new Error('A till talks to the cloud over https only.')

const root = join(import.meta.dirname, '../../..')
const { version } = JSON.parse(readFileSync(join(root, 'apps/pos/package.json'), 'utf8'))
if (!readFileSync(join(root, 'apps/pos/agent/src/agent.ts'), 'utf8').includes(`VERSION = '${version}'`)) throw new Error(`Set VERSION in agent.ts to ${version} as well.`)
const name = `PerusPOS-${version}-win-x64`
const to = join(root, 'dist', name)
const app = join(to, 'app')
if (!existsSync(join(root, 'apps/pos/out/pos.html')) && !existsSync(join(root, 'apps/pos/out/pos/index.html'))) throw new Error('Run `npm run build -w @perus/pos` first.')
rmSync(to, { recursive: true, force: true })
mkdirSync(app, { recursive: true })
cpSync(join(root, 'apps/pos/agent/src'), join(app, 'apps/pos/agent/src'), { recursive: true })
cpSync(join(root, 'apps/pos/out'), join(app, 'apps/pos/out'), { recursive: true })
cpSync(join(root, 'packages/shared/lib'), join(app, 'packages/shared/lib'), { recursive: true })
for (const f of ['launcher.mjs', 'icon.ico']) cpSync(join(import.meta.dirname, f), join(app, f))
for (const f of ['install.ps1', 'Install.cmd', 'uninstall.ps1']) cpSync(join(import.meta.dirname, f), join(to, f))
writeFileSync(join(app, 'package.json'), JSON.stringify({ name: 'perus-pos', version, type: 'module' }))
writeFileSync(join(app, 'config.json'), JSON.stringify({ cloud: cloud.href.replace(/\/$/, ''), fullscreen: values.fullscreen }))

// Node as a window program, so no black console opens. Changing it voids Node's signature, so that is taken off:
// sign the result with your own certificate (docs/POS_DESKTOP.md).
let exe = readFileSync(process.execPath)
const header = exe.readUInt32LE(0x3c) + 24
if (exe.readUInt32LE(header - 24) !== 0x4550 || exe.readUInt16LE(header) !== 0x20b) throw new Error('This Node program is not a 64-bit Windows program.')
exe.writeUInt16LE(2, header + 68)
const signature = header + 112 + 4 * 8
const at = exe.readUInt32LE(signature)
if (at) {
  exe.writeBigUInt64LE(0n, signature)
  exe = exe.subarray(0, at)
}
writeFileSync(join(app, 'Perus POS.exe'), exe)

const check = spawnSync(join(app, 'Perus POS.exe'), ['-p', 'process.version'], { encoding: 'utf8' })
if (check.stdout.trim() !== process.version) throw new Error(`The packaged program does not run: ${check.stderr || check.error}`)
console.log(`Made dist/${name} with Node ${process.version}, for ${cloud.origin}`)
if (values.zip) {
  const zip = `${to}.zip`
  rmSync(zip, { force: true })
  // Windows brings tar, which also writes zip files.
  const r = spawnSync(join(process.env.SystemRoot, 'System32/tar.exe'), ['-a', '-c', '-f', zip, '-C', join(root, 'dist'), name], { stdio: 'inherit' })
  if (r.status) throw new Error('The zip was not made.')
  const sum = createHash('sha256').update(readFileSync(zip)).digest('hex')
  writeFileSync(`${zip}.sha256`, `${sum}  ${name}.zip\n`)
  console.log(`Made dist/${name}.zip\nSHA-256 ${sum}`)
}
