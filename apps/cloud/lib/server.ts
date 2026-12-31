/** Runs on the server only. Passes requests to the Perus API and keeps sign-in tokens out of the browser's reach. */
import type { NextRequest } from 'next/server'

export const API = (process.env.PERUS_API_URL ?? 'http://127.0.0.1:8000').replace(/\/+$/, '')
const ACCESS = 'perus_access'
const REFRESH = 'perus_refresh'

interface Tokens { access_token: string; refresh_token: string; expires_at: string }

/** A refresh token works once, and using it twice ends the session. Requests that arrive together share one exchange. */
const exchanges = new Map<string, Promise<Tokens | undefined>>()
function exchange(refresh: string): Promise<Tokens | undefined> {
  let running = exchanges.get(refresh)
  if (!running) {
    running = fetch(`${API}/api/v1/auth/refresh`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ refresh_token: refresh }), cache: 'no-store',
    }).then(async (r) => {
      if (r.ok) return (await r.json()) as Tokens
      if (r.status < 500 && r.status !== 429) return undefined
      throw new Error(`The API answered ${r.status}`)
    })
    exchanges.set(refresh, running)
    running.catch(() => exchanges.delete(refresh))
    setTimeout(() => exchanges.delete(refresh), 60_000).unref?.()
  }
  return running
}

const secure = (req: NextRequest) => (req.headers.get('x-forwarded-proto') ?? req.nextUrl.protocol.replace(':', '')) === 'https'
function cookie(req: NextRequest, name: string, value: string, seconds: number) {
  return `${name}=${value}; Path=/api; HttpOnly; SameSite=Strict; Max-Age=${Math.max(0, Math.floor(seconds))}${secure(req) ? '; Secure' : ''}`
}
function keep(req: NextRequest, headers: Headers, t: Tokens) {
  // A little early, so a token does not run out on the way.
  headers.append('set-cookie', cookie(req, ACCESS, t.access_token, (Date.parse(t.expires_at) - Date.now()) / 1000 - 30))
  headers.append('set-cookie', cookie(req, REFRESH, t.refresh_token, 14 * 86400))
}
function forget(req: NextRequest, headers: Headers) {
  headers.append('set-cookie', cookie(req, ACCESS, '', 0))
  headers.append('set-cookie', cookie(req, REFRESH, '', 0))
}
const problem = (status: number, code: string, message: string) => Response.json({ error: { code, message, details: null } }, { status, headers: { 'cache-control': 'no-store' } })

export async function forward(req: NextRequest, path: string[]): Promise<Response> {
  const changing = !['GET', 'HEAD'].includes(req.method)
  // Another site can make a browser send a form here, but not with this header.
  if (changing && !req.headers.get('x-perus')) return problem(403, 'not_from_perus', 'This request did not come from Perus.')
  const query = new URLSearchParams(req.nextUrl.search)
  const business = req.headers.get('x-business-id') ?? query.get('_business')
  query.delete('_business')

  const set = new Headers()
  let access = req.cookies.get(ACCESS)?.value
  const refresh = req.cookies.get(REFRESH)?.value
  try {
    if (!access && refresh) {
      const t = await exchange(refresh)
      if (t) {
        access = t.access_token
        keep(req, set, t)
      } else forget(req, set)
    }
    const headers = new Headers({ accept: req.headers.get('accept') ?? 'application/json' })
    for (const name of ['content-type', 'x-forwarded-for', 'user-agent']) {
      const value = req.headers.get(name)
      if (value) headers.set(name, value)
    }
    if (access) headers.set('authorization', `Bearer ${access}`)
    if (business) headers.set('x-business-id', business)
    const up = await fetch(`${API}/api/v1/${path.map(encodeURIComponent).join('/')}${query.size ? `?${query}` : ''}`, {
      method: req.method, headers, body: changing ? await req.arrayBuffer() : undefined, cache: 'no-store', redirect: 'manual',
    })
    for (const name of ['content-type', 'content-disposition', 'x-request-id', 'retry-after']) {
      const value = up.headers.get(name)
      if (value) set.set(name, value)
    }
    set.set('cache-control', 'no-store')
    set.set('x-content-type-options', 'nosniff')
    if (path.join('/') === 'auth/logout') forget(req, set)
    if (up.ok && path[0] === 'auth' && up.headers.get('content-type')?.includes('json')) {
      const { tokens, ...rest } = await up.json()
      if (tokens) keep(req, set, tokens)
      return new Response(JSON.stringify(rest), { status: up.status, headers: set })
    }
    return new Response(up.status === 204 ? null : up.body, { status: up.status, headers: set })
  } catch (e) {
    console.error('Perus API:', e instanceof Error ? e.message : e)
    return problem(503, 'api_unreachable', 'Perus Cloud is not answering. Nothing was changed. Try again in a moment.')
  }
}
