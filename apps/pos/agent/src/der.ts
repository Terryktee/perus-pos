/** Just enough ASN.1 DER to write a certificate request with an EC key */
import { createPrivateKey, generateKeyPairSync, sign } from 'node:crypto'

export function tlv(tag: number, ...parts: (Buffer | string)[]): Buffer {
  const body = Buffer.concat(parts.map((p) => (typeof p === 'string' ? Buffer.from(p, 'utf8') : p)))
  let length: number[]
  if (body.length < 128) length = [body.length]
  else {
    const bytes: number[] = []
    for (let n = body.length; n; n >>= 8) bytes.unshift(n & 255)
    length = [128 | bytes.length, ...bytes]
  }
  return Buffer.concat([Buffer.from([tag, ...length]), body])
}
export const seq = (...p: Buffer[]) => tlv(0x30, ...p)
export const set = (...p: Buffer[]) => tlv(0x31, ...p)
export const bits = (b: Buffer) => tlv(0x03, Buffer.from([0]), b)
export function oid(text: string): Buffer {
  const [a, b, ...rest] = text.split('.').map(Number) as [number, number, ...number[]]
  const out = [a * 40 + b]
  for (const n of rest) {
    const part = [n & 127]
    for (let v = n >> 7; v; v >>= 7) part.unshift((v & 127) | 128)
    out.push(...part)
  }
  return tlv(0x06, Buffer.from(out))
}
export const ECDSA_SHA256 = seq(oid('1.2.840.10045.4.3.2'))
export function name(fields: Record<'C' | 'O' | 'ST' | 'CN', string> | { CN: string }): Buffer {
  const ids: Record<string, string> = { C: '2.5.4.6', O: '2.5.4.10', ST: '2.5.4.8', CN: '2.5.4.3' }
  return seq(...Object.entries(fields).map(([k, v]) => set(seq(oid(ids[k]!), tlv(k === 'C' ? 0x13 : 0x0c, v)))))
}
export function pem(label: string, der: Buffer): string {
  return `-----BEGIN ${label}-----\n${der.toString('base64').replace(/(.{64})(?!$)/g, '$1\n')}\n-----END ${label}-----\n`
}

export function newKey(): string {
  return generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' }) as string
}
/** The request ZIMRA signs. CN is ZIMRA-<serial>-<device id, ten digits>. */
export function certificateRequest(privateKey: string, serial: string, deviceId: number): string {
  const key = createPrivateKey(privateKey)
  const jwk = key.export({ format: 'jwk' })
  const point = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x!, 'base64url'), Buffer.from(jwk.y!, 'base64url')])
  const spki = seq(seq(oid('1.2.840.10045.2.1'), oid('1.2.840.10045.3.1.7')), bits(point))
  const subject = name({ C: 'ZW', O: 'Zimbabwe Revenue Authority', ST: 'Zimbabwe', CN: `ZIMRA-${serial}-${String(deviceId).padStart(10, '0')}` })
  const info = seq(tlv(0x02, Buffer.from([0])), subject, spki, tlv(0xa0))
  return pem('CERTIFICATE REQUEST', seq(info, ECDSA_SHA256, bits(sign('sha256', info, key))))
}
