import { NetworkError, TimeoutError } from './errors.js'
import type { QuilletConfig } from './types.js'

export { basicAuth } from './auth.js'

export type Query = Record<string, string | number | boolean | undefined>

/** `{apiUrl}/d/v1/{project}/{env}{path}?…`, with undefined and empty values left out. */
export function deliveryUrl(
  config: Pick<QuilletConfig, 'apiUrl' | 'project' | 'env'>,
  path: string,
  query: Query = {},
): string {
  const base = config.apiUrl.replace(/\/+$/, '')
  const url = new URL(`${base}/d/v1/${config.project}/${config.env}${path}`)
  for (const [name, value] of Object.entries(query)) {
    if (value === undefined || value === '') continue
    url.searchParams.set(name, String(value))
  }
  return url.href
}

const MAX_DELAY_MS = 5000

/** `Retry-After` when the server says so, else 250 ms doubling; both capped at five seconds. */
export function retryDelay(res: Response, attempt: number): number {
  const header = Number(res.headers.get('retry-after'))
  if (Number.isFinite(header) && header > 0) return Math.min(header * 1000, MAX_DELAY_MS)
  return Math.min(250 * 2 ** attempt, MAX_DELAY_MS)
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

const timedOut = (url: string, seconds: number, cause: unknown): TimeoutError =>
  new TimeoutError(`${new URL(url).origin} did not answer within ${seconds} s`, { cause })

/**
 * One request, retried on 429 and 503 for GET and HEAD only (spec §4.4). A
 * thrown fetch becomes a NetworkError naming the origin and nothing more, so a
 * key in a URL could never leak through it.
 *
 * `timeout` is in seconds, per attempt, and 0 or absent means none. It bounds
 * the whole attempt, so the signal it sets keeps running while the caller reads
 * the body (see `readJson`). An attempt that runs out becomes a TimeoutError and
 * is not retried: a CMS that does not answer would otherwise hold a page for
 * several timeouts.
 */
export async function requestWithRetry(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  options: { attempts: number; sleep?: (ms: number) => Promise<void>; timeout?: number },
): Promise<Response> {
  const sleep = options.sleep ?? defaultSleep
  const seconds = options.timeout ?? 0
  const method = (init.method ?? 'GET').toUpperCase()
  const idempotent = method === 'GET' || method === 'HEAD'
  for (let attempt = 0; ; attempt++) {
    const timer = seconds > 0 ? AbortSignal.timeout(seconds * 1000) : undefined
    const signal =
      timer && init.signal ? AbortSignal.any([init.signal, timer]) : (timer ?? init.signal)
    let res: Response
    try {
      res = await fetchImpl(url, signal ? { ...init, signal } : init)
    } catch (cause) {
      if (timer?.aborted) throw timedOut(url, seconds, cause)
      throw new NetworkError(`Could not reach ${new URL(url).origin}`, { cause })
    }
    const retryable = idempotent && (res.status === 429 || res.status === 503)
    if (!retryable || attempt >= options.attempts) return res
    await res.body?.cancel().catch(() => {})
    await sleep(retryDelay(res, attempt))
  }
}

/**
 * The body of an answer `requestWithRetry` returned, as JSON. A body cut short
 * by the attempt's timeout is a TimeoutError and one cut short by the network a
 * NetworkError, as a request that never answered would be; a body that is not
 * JSON throws as `Response.json` does.
 */
export async function readJson<T>(res: Response, url: string, timeout: number): Promise<T> {
  try {
    return (await res.json()) as T
  } catch (cause) {
    if ((cause as { name?: unknown } | null)?.name === 'TimeoutError')
      throw timedOut(url, timeout, cause)
    if (cause instanceof TypeError)
      throw new NetworkError(`Could not reach ${new URL(url).origin}`, { cause })
    throw cause
  }
}
