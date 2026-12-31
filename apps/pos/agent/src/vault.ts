/**
 * Encrypts what must not be readable from a copied disk: device token, PIN hashes, branch key, fiscal private key.
 * On Windows the key is wrapped by DPAPI for the current user; elsewhere it is a file only the user can read.
 */
import { spawnSync } from 'node:child_process'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Db } from './db.ts'

export function seal(key: Buffer, plain: string, aad = ''): string {
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', key, iv).setAAD(Buffer.from(aad))
  const body = Buffer.concat([c.update(plain, 'utf8'), c.final()])
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64')
}

export function open(key: Buffer, sealed: string, aad = ''): string {
  const raw = Buffer.from(sealed, 'base64')
  const d = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12)).setAAD(Buffer.from(aad))
  d.setAuthTag(raw.subarray(12, 28))
  return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8')
}

function dpapi(verb: 'Protect' | 'Unprotect', data: Buffer): Buffer {
  const script =
    `Add-Type -AssemblyName System.Security; $in=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim());` +
    `[Console]::Out.Write([Convert]::ToBase64String([Security.Cryptography.ProtectedData]::${verb}($in,$null,'CurrentUser')))`
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    input: data.toString('base64'), encoding: 'utf8', windowsHide: true, timeout: 60_000,
  })
  if (r.status !== 0 || !r.stdout) throw new Error('Windows could not unlock this till’s protected data for this user.')
  return Buffer.from(r.stdout, 'base64')
}

export class Vault {
  private db: Db
  private key: Buffer
  private cache = new Map<string, unknown>()

  constructor(db: Db, protect: 'dpapi' | 'file' = process.platform === 'win32' ? 'dpapi' : 'file') {
    this.db = db
    const file = join(db.dir, `key.${protect}`)
    if (existsSync(file)) {
      const stored = readFileSync(file)
      this.key = protect === 'dpapi' ? dpapi('Unprotect', stored) : stored
    } else {
      this.key = randomBytes(32)
      writeFileSync(file, protect === 'dpapi' ? dpapi('Protect', this.key) : this.key, { mode: 0o600, flag: 'wx' })
    }
  }
  get<T>(name: string): T | undefined {
    if (this.cache.has(name)) return this.cache.get(name) as T
    const row = this.db.kv<string>(`secret:${name}`)
    const value = row === undefined ? undefined : (JSON.parse(open(this.key, row, name)) as T)
    this.cache.set(name, value)
    return value
  }
  put(name: string, value: unknown) {
    this.db.put(`secret:${name}`, value === undefined || value === null ? undefined : seal(this.key, JSON.stringify(value), name))
    this.cache.delete(name)
  }
}
