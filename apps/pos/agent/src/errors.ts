/** A refusal the cashier should read. `code` is stable; the screens act on it. */
export class Refused extends Error {
  code: string
  status: number
  details: Record<string, unknown>
  constructor(code: string, message: string, details: Record<string, unknown> = {}, status = 409) {
    super(message)
    this.code = code
    this.details = details
    this.status = status
  }
}

export const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e))
