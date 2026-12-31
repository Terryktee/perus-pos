/** Talks to Perus Cloud as this device. */
export class CloudError extends Error {
  /** 0 when the cloud could not be reached */
  status: number
  code: string
  details: any
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message)
    this.status = status
    this.code = code
    this.details = details
  }
  get temporary() {
    return this.status === 0 || this.status === 429 || this.status >= 500
  }
}

export class Cloud {
  base: string
  token: () => string | undefined
  /** Cloud time minus this computer's, in ms */
  skew = 0
  constructor(base: string, token: () => string | undefined) {
    this.base = base.replace(/\/+$/, '')
    this.token = token
  }

  /** A light question, to notice a lost connection while there is nothing to send */
  async reachable() {
    try {
      const r = await fetch(`${this.base}/health`, { signal: AbortSignal.timeout(8000), redirect: 'error' })
      return typeof ((await r.json()) as any)?.status === 'string'
    } catch {
      return false
    }
  }

  async call<T = any>(method: string, path: string, body?: unknown, auth?: string, timeout = 20_000): Promise<T> {
    const token = this.token()
    const authorization = auth ?? (token ? `Device ${token}` : undefined)
    let r: Response
    let text: string
    const sent = Date.now()
    try {
      r = await fetch(`${this.base}/api/v1/${path}`, {
        method, signal: AbortSignal.timeout(timeout), redirect: 'error',
        headers: { accept: 'application/json', ...(body !== undefined && { 'content-type': 'application/json' }), ...(authorization && { authorization }) },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      text = await r.text()
    } catch {
      throw new CloudError(0, 'unreachable', 'Perus Cloud cannot be reached.')
    }
    const date = Date.parse(r.headers.get('date') ?? '')
    // The header has whole seconds, so ignore small differences.
    if (date) this.skew = Math.abs(date - sent) > 5000 ? date - Math.round((sent + Date.now()) / 2) : 0
    let data: any
    try {
      data = text ? JSON.parse(text) : undefined
    } catch {
      // A captive portal or proxy page is not the cloud, whatever its status says.
      throw new CloudError(r.ok ? 0 : r.status, 'unexpected_answer', 'The answer did not come from Perus Cloud.')
    }
    if (r.ok) return data as T
    const e = data?.error ?? data ?? {}
    throw new CloudError(r.status, e.code ?? 'error', e.message ?? e.detail ?? `Perus Cloud answered ${r.status}.`, e.details ?? e.fields)
  }
}
