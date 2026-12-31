import { API } from '@/lib/server'

/** Product pictures. In production the web server in front can answer these itself. */
export async function GET(_: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params
  const up = await fetch(`${API}/media/${path.map(encodeURIComponent).join('/')}`).catch(() => undefined)
  const type = up?.headers.get('content-type') ?? ''
  if (!up?.ok || !type.startsWith('image/') || type.includes('svg')) return new Response(null, { status: 404 })
  return new Response(up.body, { headers: { 'content-type': type, 'cache-control': 'public, max-age=86400', 'x-content-type-options': 'nosniff' } })
}
