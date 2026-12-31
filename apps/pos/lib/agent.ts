/** Talks to the till's agent on this computer. The screens never talk to the cloud themselves. */
import { ask } from './prompts'

// Only set while developing, when the screens come from `next dev` instead of the agent.
export const AGENT = process.env.NEXT_PUBLIC_AGENT ?? ''

export class AgentError extends Error {
  constructor(
    public code: string,
    message: string,
    public details: Record<string, any> = {},
    public status = 0,
  ) {
    super(message)
  }
}
/** The person closed a question the action depended on. Not a failure. */
export class Cancelled extends Error {}

async function request(path: string, init?: RequestInit): Promise<any> {
  let res: Response
  try {
    res = await fetch(AGENT + path, init)
  } catch {
    throw new AgentError('agent_unreachable', 'The Perus POS service on this computer is not running.')
  }
  const body = await res.json().catch(() => undefined)
  if (res.ok) return body
  const e = body?.error ?? {}
  throw new AgentError(e.code ?? 'internal', e.message ?? 'Something went wrong on this till.', e.details, res.status)
}
export const read = (path: string) => request(path, { signal: AbortSignal.timeout(10_000) })

async function post(name: string, body: any) {
  const send = () => request(`/api/do/${name}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-perus': '1' }, body: JSON.stringify(body) })
  try {
    return await send()
  } catch (e) {
    // The till records a sale once per `clientId`, so asking again after losing the answer is safe.
    const id = body.clientId ?? body.sale?.clientId
    if (!(e instanceof AgentError) || e.code !== 'agent_unreachable' || !id) throw e
    await new Promise((r) => setTimeout(r, 700))
    return send()
  }
}

const APPROVER = new Set(['invalid_credentials', 'pin_locked', 'approver_not_allowed'])

/** Run an action, asking whatever the till needs to know before it accepts it */
export async function act(name: string, input: Record<string, any> = {}): Promise<any> {
  let body = input
  for (;;) {
    try {
      return await post(name, body)
    } catch (e) {
      if (!(e instanceof AgentError)) throw e
      const sale = name === 'exchange' ? body.sale : body
      if (e.code === 'approval_required' || (body.approver && APPROVER.has(e.code))) {
        const approver = await ask({ kind: 'approval', message: e.message, wrong: e.code !== 'approval_required' })
        if (!approver) throw new Cancelled()
        body = { ...body, approver }
      } else if (e.code === 'insufficient_stock') {
        if (!(await ask({ kind: 'confirm', title: 'Sell anyway?', message: `${e.message} Count the shelf, or continue if the goods are in front of you.`, action: 'Sell anyway' }))) throw new Cancelled()
        body = name === 'exchange' ? { ...body, sale: { ...sale, confirmStock: true } } : { ...body, confirmStock: true }
      } else if (e.code === 'serials_required' && sale.lines) {
        const serials = await ask({ kind: 'serials', message: e.message, count: Number(e.details.count) || 1 })
        if (!serials) throw new Cancelled()
        const lines = sale.lines.map((l: any) => (l.id === e.details.lineId ? { ...l, serials } : l))
        body = name === 'exchange' ? { ...body, sale: { ...sale, lines } } : { ...body, lines }
      } else throw e
    }
  }
}
