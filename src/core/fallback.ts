import { ResponseCache } from './cache.js'
import { isQuilletAnswer, NetworkError, QuilletError } from './errors.js'
import type { ClientStatus, FallbackEvent, FallbackSource, Snapshot } from './types.js'

/** `/d/v1/<project>/<env>`, the first one in a path, and what follows it. */
const DELIVERY_ROOT = /\/d\/v1\/[^/]+\/[^/]+(.*)$/

/**
 * Code-unit order, never locale order: the same in every language and on every
 * machine. Snapshot keys and the bytes of a snapshot file both depend on it.
 */
export const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

/** A plain object: not null and not an array. */
export const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

/**
 * The key a read is filed under in a `Snapshot`: the same for the same request
 * whatever the origin, so a snapshot made against one CMS address serves a
 * client configured with another.
 *
 * The rule, exactly:
 *
 * 1. Path. Take the URL's path as it is serialized in the URL, percent-encoded
 *    and never decoded. Find the first occurrence of `/d/v1/` followed by two
 *    non-empty segments (the project and the environment) and keep only what
 *    follows the second of them; if there is no such occurrence, keep the whole
 *    path. A delivery path never needs encoding: keys, prefixes, lake names,
 *    project and environment are lowercase letters, digits, `.`, `_`, `-` and
 *    `/` only. So `/d/v1/acme/main/content/guides/intro` gives
 *    `/content/guides/intro`.
 * 2. Query. Take the query string without its `?` and split it on `&`,
 *    dropping empty pieces. A piece's name is the text before its first `=`
 *    (the whole piece when it has none), its value the text after (empty when
 *    there is none). Name and value are compared in their encoded form, as
 *    the URL holds them, by UTF-16 code unit — which for that ASCII text is the
 *    same as byte order. Sort the pieces by name, then by value, and join them
 *    with `&`, each piece unchanged.
 * 3. Key. The path, then — when at least one piece is left — `?` and the
 *    sorted pieces. There is no `?` when there is none.
 *
 * The encoded form is what this client's URLs carry: each query value is set
 * with `URLSearchParams`, which writes `application/x-www-form-urlencoded` —
 * a space as `+`, every UTF-8 byte other than ASCII letters, digits and
 * `*-._` as `%XX` with upper-case hex (`/` as `%2F`, `,` as `%2C`, `~` as
 * `%7E`, `*` left as it is). Another client must encode its values the same
 * way to read the same keys. `/lake/web?locale=uk-UA` and
 * `/content/guides/intro?refs=3` are two such keys.
 */
export function snapshotKey(url: URL): string {
  const path = DELIVERY_ROOT.exec(url.pathname)?.[1] ?? url.pathname
  const pieces = url.search
    .replace(/^\?/, '')
    .split('&')
    .filter((piece) => piece !== '')
    .map((piece) => {
      const at = piece.indexOf('=')
      return at === -1
        ? { piece, name: piece, value: '' }
        : { piece, name: piece.slice(0, at), value: piece.slice(at + 1) }
    })
    .sort((a, b) => byCodeUnit(a.name, b.name) || byCodeUnit(a.value, b.value))
  return pieces.length ? `${path}?${pieces.map((p) => p.piece).join('&')}` : path
}

/**
 * Whether a failed read means Quillet is down rather than that it answered no:
 * a NetworkError (a TimeoutError among them) or a status of 500 or above, once
 * the retries are spent. A 4xx is an answer.
 */
export function isOutage(error: unknown): error is QuilletError {
  return error instanceof NetworkError || (error instanceof QuilletError && error.status >= 500)
}

/**
 * Answers that say a read is gone for this key: its fallbacks must not bring it
 * back. Only when Quillet itself gave them (`isQuilletAnswer`): the same status
 * from something in front of it, such as an ingress default backend's 404, may
 * come exactly as an outage begins, and withdraws nothing.
 */
const WITHDRAWN = new Set([401, 403, 404, 410])

/** Whether an answer withdraws its read: a 401, 403, 404 or 410 in Quillet's own envelope. */
function withdraws(error: QuilletError): boolean {
  return WITHDRAWN.has(error.status) && isQuilletAnswer(error)
}

/** How many last good answers `fallback.stale` keeps; a constant, like the response cache's bound. */
const LAST_GOOD_MAX = 1000

export interface FallbackOptions {
  stale: boolean
  /** Seconds; see `QuilletConfig.fallback`. */
  backoff: number
  snapshot: Snapshot | null
  /** Milliseconds since the epoch. */
  now: () => number
  onFallback?: (event: FallbackEvent) => void
}

/** An answer served from a fallback, wrapped so that a `null` body is still an answer. */
export interface Served<T> {
  body: T
}

/**
 * The outage ladder of one client: its last good answers, its withdrawn reads,
 * its back-off window and its status. The client tells it what each read did
 * and asks it what to answer; it never touches the network.
 */
export interface Fallback {
  /** A fresh response-cache hit: the read's last good copy becomes the most recently used. */
  touch(url: string): void
  /** Inside the back-off window, the read's fallback (`onFallback` is told); else undefined. */
  duringBackoff<T>(url: string): Served<T> | undefined
  /** A good answer: kept as the last good copy when `cacheable`, and the outage is over. */
  succeeded(url: string, body: unknown, cacheable: boolean): void
  /**
   * A failed read. On an outage, the fallback to answer with (for a cacheable
   * read), or undefined to throw. An answer below 500 ends the outage, and a
   * 401, 403, 404 or 410 that Quillet itself answered (its body a JSON object
   * with a string `error`) withdraws the read; the same status with any other
   * body withdraws nothing. Anything else changes nothing.
   */
  failed<T>(url: string, error: unknown, cacheable: boolean): Served<T> | undefined
  status(): ClientStatus
}

export function createFallback(options: FallbackOptions): Fallback {
  const { now } = options
  // A snapshot whose `entries` is missing or not a plain object holds nothing.
  const given: unknown = options.snapshot?.entries
  const entries = isObject(given) ? given : null
  // Kept only when it can be used: a client without `fallback.stale` holds nothing extra.
  const lastGood = options.stale ? new ResponseCache(LAST_GOOD_MAX, now) : null
  /**
   * Snapshot keys of reads that were withdrawn, until they answer again. Only a
   * key the snapshot holds is marked, so the set is never larger than the
   * snapshot; a last good copy is dropped outright instead.
   */
  const withdrawn = new Set<string>()
  let since: number | null = null
  let lastError: QuilletError | null = null
  let windowEnds = 0

  const inSnapshot = (key: string): boolean => entries !== null && Object.hasOwn(entries, key)

  function find(url: string): { source: FallbackSource; body: unknown } | undefined {
    const kept = lastGood?.get(url)
    if (kept) return { source: 'stale', body: kept.body }
    const key = snapshotKey(new URL(url))
    if (inSnapshot(key) && !withdrawn.has(key)) return { source: 'snapshot', body: entries![key] }
    return undefined
  }

  function serve<T>(url: string): Served<T> | undefined {
    const found = find(url)
    if (!found) return undefined
    try {
      options.onFallback?.({ source: found.source, url, error: lastError! })
    } catch {
      // A listener's own failure must not turn a served page into a failed one.
    }
    return { body: structuredClone(found.body) as T }
  }

  function recover(): void {
    since = null
    lastError = null
    windowEnds = 0
  }

  return {
    touch(url) {
      lastGood?.get(url)
    },
    duringBackoff(url) {
      return now() < windowEnds ? serve(url) : undefined
    },
    succeeded(url, body, cacheable) {
      if (cacheable) lastGood?.set(url, structuredClone(body), null)
      if (withdrawn.size) withdrawn.delete(snapshotKey(new URL(url)))
      recover()
    },
    failed(url, error, cacheable) {
      if (isOutage(error)) {
        const at = now()
        since ??= at
        lastError = error
        windowEnds = at + options.backoff * 1000
        return cacheable ? serve(url) : undefined
      }
      if (error instanceof QuilletError && error.status > 0 && error.status < 500) {
        recover()
        if (withdraws(error)) {
          lastGood?.delete(url)
          const key = snapshotKey(new URL(url))
          if (inSnapshot(key)) withdrawn.add(key)
        }
      }
      return undefined
    },
    status: () => ({ degraded: since !== null, since, lastError }),
  }
}
