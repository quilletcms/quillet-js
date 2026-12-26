interface ErrorInit {
  status: number
  code: string
  details?: Record<string, unknown>
  cause?: unknown
}

/** Every error this package throws. `code` is the API envelope's `error`, or one of ours. */
export class QuilletError extends Error {
  readonly status: number
  readonly code: string
  readonly details: Record<string, unknown>

  constructor(message: string, init: ErrorInit) {
    super(message, init.cause === undefined ? undefined : { cause: init.cause })
    this.name = new.target.name
    this.status = init.status
    this.code = init.code
    this.details = init.details ?? {}
  }
}

export class NotFoundError extends QuilletError {}
export class UnauthorizedError extends QuilletError {}

export class RateLimitedError extends QuilletError {
  readonly retryAfter: number
  constructor(message: string, init: ErrorInit & { retryAfter: number }) {
    super(message, init)
    this.retryAfter = init.retryAfter
  }
}

/** Quillet could not be reached: the request failed before any answer came back. Code `network`. */
export class NetworkError extends QuilletError {
  constructor(message: string, init: { cause?: unknown; code?: string } = {}) {
    super(message, { status: 0, code: init.code ?? 'network', cause: init.cause })
  }
}

/**
 * An attempt took longer than `timeout` seconds, the answer's body included. Code
 * `timeout`. A NetworkError, so it counts as an outage, and it is not retried.
 */
export class TimeoutError extends NetworkError {
  constructor(message: string, init: { cause?: unknown } = {}) {
    super(message, { cause: init.cause, code: 'timeout' })
  }
}

export class ConfigError extends QuilletError {
  constructor(message: string, details?: Record<string, unknown>) {
    super(message, { status: 0, code: 'config', details })
  }
}

export class MissingVariableError extends QuilletError {
  readonly variable: string
  readonly key?: string
  readonly path?: string
  constructor(variable: string, where: { key?: string; path?: string } = {}) {
    const at = [where.key, where.path].filter(Boolean).join(' at ')
    super(`Variable {{ ${variable} }} is not set${at ? ` (${at})` : ''}`, {
      status: 0,
      code: 'missing_variable',
    })
    this.variable = variable
    this.key = where.key
    this.path = where.path
  }
}

/** Replaces every occurrence of the secret. A missing or empty secret changes nothing. */
export function redact(text: string, secret: string | undefined): string {
  if (!secret) return text
  return text.split(secret).join('[redacted]')
}

function redactDeep(value: unknown, secret: string | undefined): unknown {
  if (typeof value === 'string') return redact(value, secret)
  if (Array.isArray(value)) return value.map((v) => redactDeep(v, secret))
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, redactDeep(v, secret)]),
    )
  }
  return value
}

/** Turns a non-2xx delivery or management answer into the matching error class. */
export async function errorFromResponse(res: Response, secret?: string): Promise<QuilletError> {
  let code = `http_${res.status}`
  let message = `Quillet answered ${res.status}`
  let details: Record<string, unknown> = {}
  const text = await res.text().catch(() => '')
  try {
    const body = JSON.parse(text) as Record<string, unknown>
    if (body && typeof body === 'object' && typeof body.error === 'string') {
      const { error, message: sentence, ...rest } = body
      code = error
      if (typeof sentence === 'string') message = sentence
      details = redactDeep(rest, secret) as Record<string, unknown>
    }
  } catch {
    // not JSON: keep the fallback code and message
  }
  message = redact(message, secret)
  const init = { status: res.status, code, details }
  switch (res.status) {
    case 404:
      return new NotFoundError(message, init)
    case 401:
    case 403:
      return new UnauthorizedError(message, init)
    case 429: {
      const header = Number(res.headers.get('retry-after'))
      return new RateLimitedError(message, {
        ...init,
        retryAfter: Number.isFinite(header) ? header : 0,
      })
    }
    default:
      return new QuilletError(message, init)
  }
}
