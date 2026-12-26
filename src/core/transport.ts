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

/** The longest delay a timer takes in every runtime: 2^31 - 1 ms, a little under 25 days. */
const MAX_TIMER_MS = 2 ** 31 - 1

/**
 * `timeout` seconds as a timer delay: rounded up to a whole millisecond, so a
 * value such as `2.01` or `0.0001` is a delay the runtime accepts, and clamped to
 * the longest one it accepts. 0 (no limit) stays 0.
 */
function deadlineMs(seconds: number): number {
  return seconds > 0 ? Math.min(Math.ceil(seconds * 1000), MAX_TIMER_MS) : 0
}

/**
 * One attempt's deadline: a signal that aborts when it passes, and `race`, which
 * makes any work lose to it. The race is what enforces the deadline; the signal
 * only lets a runtime that honours it stop the request early.
 */
function deadline(ms: number) {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const passed = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      const reason = new DOMException('The operation timed out', 'TimeoutError')
      controller.abort(reason)
      reject(reason)
    }, ms)
  })
  // Only ever awaited through `race`; never reported as unhandled on its own.
  passed.catch(() => {})
  return {
    signal: controller.signal,
    get passed() {
      return controller.signal.aborted
    },
    race: <T>(work: Promise<T>): Promise<T> => Promise.race([work, passed]),
    clear: () => clearTimeout(timer),
  }
}

export interface RequestOptions {
  attempts: number
  sleep?: (ms: number) => Promise<void>
  /** Seconds per attempt; 0 or absent means none. */
  timeout?: number
  /**
   * Whether the attempt's abort signal is handed to `fetch`; default true. The
   * deadline holds either way. The Next entry passes false: Next reads a signal
   * as an opt-out of its request memoization.
   */
  signal?: boolean
}

/**
 * One request, retried on 429 and 503 for GET and HEAD only (spec §4.4). A
 * thrown fetch becomes a NetworkError naming the origin and nothing more, so a
 * key in a URL could never leak through it.
 *
 * `timeout` is in seconds, per attempt. The attempt is the request and, when
 * `handle` is given, `handle` reading the answer that is returned: both race
 * the same deadline and lose to it with a TimeoutError, even against a `fetch`
 * that ignores its signal (a request that loses finishes in the background).
 * Without `handle` the answer is returned as soon as its headers arrive, and
 * its body is not bounded. An attempt that runs out is not retried: a CMS that
 * does not answer would otherwise hold a page for several timeouts.
 */
export function requestWithRetry(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  options: RequestOptions,
): Promise<Response>
export function requestWithRetry<T>(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  options: RequestOptions,
  handle: (res: Response) => Promise<T>,
): Promise<T>
export async function requestWithRetry<T>(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  options: RequestOptions,
  handle: (res: Response) => Promise<T> = async (res) => res as T,
): Promise<T> {
  const sleep = options.sleep ?? defaultSleep
  const seconds = options.timeout ?? 0
  const ms = deadlineMs(seconds)
  const method = (init.method ?? 'GET').toUpperCase()
  const idempotent = method === 'GET' || method === 'HEAD'
  for (let attempt = 0; ; attempt++) {
    const limit = ms > 0 ? deadline(ms) : undefined
    const within = <R>(work: Promise<R>): Promise<R> => (limit ? limit.race(work) : work)
    let res: Response
    try {
      try {
        const sent = limit && options.signal !== false ? { ...init, signal: limit.signal } : init
        res = await within(fetchImpl(url, sent))
      } catch (cause) {
        if (limit?.passed) throw timedOut(url, seconds, cause)
        throw new NetworkError(`Could not reach ${new URL(url).origin}`, { cause })
      }
      const retryable = idempotent && (res.status === 429 || res.status === 503)
      if (!retryable || attempt >= options.attempts) {
        try {
          return await within(handle(res))
        } catch (cause) {
          if (limit?.passed) throw timedOut(url, seconds, cause)
          throw cause
        }
      }
      await res.body?.cancel().catch(() => {})
    } finally {
      limit?.clear()
    }
    await sleep(retryDelay(res, attempt))
  }
}

/**
 * The body of an answer as JSON. A body cut short by the network is a
 * NetworkError, as a request that never answered would be; a body that is not
 * JSON throws as `Response.json` does. The deadline is `requestWithRetry`'s.
 */
export async function readJson<T>(res: Response, url: string): Promise<T> {
  try {
    return (await res.json()) as T
  } catch (cause) {
    if (cause instanceof TypeError)
      throw new NetworkError(`Could not reach ${new URL(url).origin}`, { cause })
    throw cause
  }
}
