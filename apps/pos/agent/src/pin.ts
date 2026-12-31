/** Checks a PIN against the hashes Django stores: Argon2id, or PBKDF2-SHA256 for older ones. */
import * as crypto from 'node:crypto'

export function pinMatches(pin: string, encoded: string): boolean {
  const [scheme, ...rest] = encoded.split('$')
  try {
    if (scheme === 'argon2') {
      const [kind, , settings, salt, hash] = rest as [string, string, string, string, string]
      if (kind !== 'argon2id') return false
      const p = Object.fromEntries(settings.split(',').map((s) => s.split('='))) as Record<string, string>
      const want = Buffer.from(hash, 'base64')
      const got = (crypto as any).argon2Sync('argon2id', {
        message: pin, nonce: Buffer.from(salt, 'base64'), parallelism: Number(p.p), tagLength: want.length,
        memory: Number(p.m), passes: Number(p.t),
      }) as Buffer
      return crypto.timingSafeEqual(got, want)
    }
    if (scheme === 'pbkdf2_sha256') {
      const [rounds, salt, hash] = rest as [string, string, string]
      const want = Buffer.from(hash, 'base64')
      return crypto.timingSafeEqual(crypto.pbkdf2Sync(pin, salt, Number(rounds), want.length, 'sha256'), want)
    }
  } catch {
    return false
  }
  return false
}
