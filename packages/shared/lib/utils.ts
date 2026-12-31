import clsx, { type ClassValue } from 'clsx'

export function cn(...inputs: ClassValue[]) {
  return clsx(inputs)
}

let _seq = 0
/** Short unique id for locally created records */
export function uid(prefix = 'id'): string {
  _seq = (_seq + 1) % 1_000_000
  return `${prefix}_${Date.now().toString(36)}${_seq.toString(36)}${Math.random().toString(36).slice(2, 6)}`
}

export function round2(n: number) {
  return Math.round((n + Number.EPSILON) * 100) / 100
}

/** Weights and volumes: to the gram or millilitre */
export function round3(n: number) {
  return Math.round((n + Number.EPSILON) * 1000) / 1000
}

export function sum<T>(items: T[], fn: (i: T) => number) {
  let t = 0
  for (const i of items) t += fn(i)
  return t
}

export function groupBy<T, K extends string | number>(items: T[], fn: (i: T) => K): Record<K, T[]> {
  const out = {} as Record<K, T[]>
  for (const i of items) {
    const k = fn(i)
    ;(out[k] ||= []).push(i)
  }
  return out
}

export function clamp(n: number, min: number, max: number) {
  return Math.min(max, Math.max(min, n))
}

/** Deterministic PRNG (mulberry32) for stable demo data */
export function seededRandom(seed: number) {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function hashString(s: string) {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

export function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join('')
}

/** Download rows as CSV (client-side only) */
export function downloadCsv(filename: string, rows: (string | number)[][]) {
  const csv = rows
    .map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(','))
    .join('\n')
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}
