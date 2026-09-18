import { NetworkError } from './errors.js'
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

/**
 * One request, retried on 429 and 503 for GET and HEAD only (spec §4.4). A
 * thrown fetch becomes a NetworkError naming the origin and nothing more, so a
 * key in a URL could never leak through it.
 */
export async function requestWithRetry(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  options: { attempts: number; sleep?: (ms: number) => Promise<void> },
): Promise<Response> {
  const sleep = options.sleep ?? defaultSleep
  const method = (init.method ?? 'GET').toUpperCase()
  const idempotent = method === 'GET' || method === 'HEAD'
  for (let attempt = 0; ; attempt++) {
    let res: Response
    try {
      res = await fetchImpl(url, init)
    } catch (cause) {
      throw new NetworkError(`Could not reach ${new URL(url).origin}`, { cause })
    }
    const retryable = idempotent && (res.status === 429 || res.status === 503)
    if (!retryable || attempt >= options.attempts) return res
    await res.body?.cancel().catch(() => {})
    await sleep(retryDelay(res, attempt))
  }
}
