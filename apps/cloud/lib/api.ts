'use client'

/** The browser's side of the Perus API: requests, errors, and answers shared between the parts of a page. */
import { useCallback, useEffect, useSyncExternalStore } from 'react'

export type Row = Record<string, any>
export interface Paged<T = Row> { count: number; next: string | null; previous: string | null; results: T[] }
export type Query = Record<string, string | number | boolean | null | undefined>

export class ApiError extends Error {
  status: number
  code: string
  details: any
  constructor(status: number, code: string, message: string, details: unknown) {
    super(message)
    this.status = status
    this.code = code
    this.details = details
  }
  /** Messages per field, with nested fields as `lines.0.qty` */
  get fields(): Record<string, string> {
    const out: Record<string, string> = {}
    const walk = (value: unknown, at: string) => {
      if (Array.isArray(value) && value.every((v) => typeof v === 'string')) out[at] = value.join(' ')
      else if (typeof value === 'string') out[at] = value
      else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) walk(v, at ? `${at}.${k}` : k)
    }
    if (this.code === 'validation_error') walk(this.details, '')
    return out
  }
}

let business: string | undefined
export const setBusiness = (id: string | undefined) => {
  if (id === business) return
  business = id
  cache.clear()
}
const search = (query?: Query) => {
  const q = new URLSearchParams()
  for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined && v !== null && v !== '') q.set(k, String(v))
  return q.size ? `?${q}` : ''
}
export const url = (path: string, query?: Query) => `${path}${search(query)}`
/** Address of a file, for a link the browser follows itself */
export const fileUrl = (path: string, query?: Query) => `/api/v1/${url(path, { ...query, _business: business })}`
/** Uploaded pictures are served from this site, wherever the API runs */
export const pictureUrl = (address?: string | null) => (address ? new URL(address, 'http://x').pathname : undefined)

let signedOut = () => {}
export const onSignedOut = (f: () => void) => void (signedOut = f)

export async function api<T = any>(path: string, { method, body, query }: { method?: string; body?: unknown; query?: Query } = {}): Promise<T> {
  const form = body instanceof FormData
  let r: Response
  try {
    r = await fetch(`/api/v1/${url(path, query)}`, {
      method: method ?? (body === undefined ? 'GET' : 'POST'),
      headers: { 'x-perus': '1', ...(business && { 'x-business-id': business }), ...(body !== undefined && !form && { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : form ? body : JSON.stringify(body),
    })
  } catch {
    throw new ApiError(0, 'offline', 'No connection. Check your internet and try again.', null)
  }
  const text = await r.text()
  const data = text && r.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text
  if (r.ok) return data as T
  const e = (data as any)?.error
  if (r.status === 401 && !path.startsWith('auth/')) signedOut()
  throw new ApiError(r.status, e?.code ?? 'error', e?.message ?? `Something went wrong (${r.status}).`, e?.details)
}

/* ---------------- shared answers ---------------- */

interface Entry { data?: any; error?: ApiError; at: number; running?: Promise<void>; seen: Set<() => void>; view: { data?: any; error?: ApiError; loading: boolean } }
const cache = new Map<string, Entry>()
const FRESH = 15_000

function entry(key: string): Entry {
  let e = cache.get(key)
  if (!e) cache.set(key, (e = { at: 0, seen: new Set(), view: { loading: true } }))
  return e
}
function load(key: string, e = entry(key)): Promise<void> {
  return (e.running ??= api(key)
    .then((data) => Object.assign(e, { data, error: undefined }), (error) => Object.assign(e, { error }))
    .then(() => {
      e.running = undefined
      e.at = Date.now()
      e.view = { data: e.data, error: e.error, loading: false }
      for (const f of e.seen) f()
    }))
}

/** What the API answers for a path. `null` asks for nothing. */
export function useData<T = any>(path: string | null | undefined): { data?: T; error?: ApiError; loading: boolean; reload: () => Promise<void> } {
  const subscribe = useCallback(
    (changed: () => void) => {
      if (!path) return () => {}
      const e = entry(path)
      e.seen.add(changed)
      return () => void e.seen.delete(changed)
    },
    [path],
  )
  const view = useSyncExternalStore(subscribe, () => (path ? entry(path).view : NOTHING), () => WAITING)
  useEffect(() => {
    if (path && Date.now() - entry(path).at > FRESH) void load(path)
  }, [path])
  const reload = useCallback(async () => void (path && (await load(path))), [path])
  return { ...view, reload }
}
const NOTHING = { loading: false } as Entry['view']
const WAITING = { loading: true } as Entry['view']

/** After a change: ask again for everything on the screen that starts with one of these, and forget the rest. */
export async function changed(...prefixes: string[]) {
  const again: Promise<void>[] = []
  for (const [key, e] of cache) {
    if (prefixes.length && !prefixes.some((p) => key.startsWith(p))) continue
    // A request already under way may have been answered before the change, so it does not count.
    if (e.seen.size) again.push(e.running ? e.running.then(() => load(key, e)) : load(key, e))
    else cache.delete(key)
  }
  await Promise.all(again)
}
