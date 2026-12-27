import { describe, expect, it } from 'vitest'
import { errorFromResponse, NetworkError, TimeoutError } from '../../src/core/errors.js'
import { createFallback, isOutage, type FallbackOptions } from '../../src/core/fallback.js'
import type { FallbackEvent, Snapshot } from '../../src/core/types.js'

const URL_A = 'https://cms.test/d/v1/acme/main/content/a?refs=3'
const URL_B = 'https://cms.test/d/v1/acme/main/content/b?refs=3'
const down = () => new NetworkError('Could not reach https://cms.test')
/** The error a read throws for an answer: Quillet's own envelope unless another body is given. */
const answered = (
  status: number,
  body = JSON.stringify({ error: status === 404 ? 'not_found' : 'no', message: 'No.' }),
) => errorFromResponse(new Response(body, { status }))
/** Bodies with a withdrawing status that Quillet did not write: a proxy's page, nothing, other JSON. */
const notQuillet = [
  '<html><body>404 Not Found</body></html>',
  '',
  '{"message":"gone"}',
  '{"error":404}',
  '[]',
]
const snapshot: Snapshot = {
  format: 1,
  project: 'acme',
  env: 'main',
  createdAt: '2026-12-26T00:00:00.000Z',
  entries: { '/content/a?refs=3': { from: 'snapshot' } },
}

function ladder(options: Partial<FallbackOptions> = {}) {
  let now = 0
  const events: FallbackEvent[] = []
  const fallback = createFallback({
    stale: true,
    backoff: 30,
    snapshot: null,
    now: () => now,
    onFallback: (e) => events.push(e),
    ...options,
  })
  return { fallback, events, at: (ms: number) => (now = ms) }
}

describe('isOutage', () => {
  it('is a network error, a timeout, or 500 and above', async () => {
    expect(isOutage(down())).toBe(true)
    expect(isOutage(new TimeoutError('slow'))).toBe(true)
    expect(isOutage(await answered(500))).toBe(true)
    expect(isOutage(await answered(503))).toBe(true)
    expect(isOutage(await answered(404))).toBe(false)
    expect(isOutage(await answered(429))).toBe(false)
    expect(isOutage(new Error('x'))).toBe(false)
  })
})

describe('createFallback', () => {
  it('answers an outage with the last good copy, a copy of it, and says so', () => {
    const { fallback, events } = ladder()
    const body = { n: 1 }
    fallback.succeeded(URL_A, body, true)
    body.n = 2
    const error = down()
    expect(fallback.failed(URL_A, error, true)).toEqual({ body: { n: 1 } })
    expect(events).toEqual([{ source: 'stale', url: URL_A, error }])
  })

  it('keeps nothing for a read that is not cacheable, and serves it nothing', () => {
    const { fallback } = ladder({ snapshot })
    fallback.succeeded(URL_B, { n: 1 }, false)
    expect(fallback.failed(URL_B, down(), true)).toBeUndefined()
    expect(fallback.failed(URL_A, down(), false)).toBeUndefined()
  })

  it('keeps nothing without stale, but still serves the snapshot', () => {
    const { fallback, events } = ladder({ stale: false, snapshot })
    fallback.succeeded(URL_B, { n: 1 }, true)
    expect(fallback.failed(URL_B, down(), true)).toBeUndefined()
    expect(fallback.failed(URL_A, down(), true)).toEqual({ body: { from: 'snapshot' } })
    expect(events.map((e) => e.source)).toEqual(['snapshot'])
  })

  it('serves inside the back-off window only, measured from the last failure', () => {
    const { fallback, at } = ladder()
    fallback.succeeded(URL_A, { n: 1 }, true)
    expect(fallback.duringBackoff(URL_A)).toBeUndefined()
    at(1_000)
    fallback.failed(URL_A, down(), true)
    at(30_999)
    expect(fallback.duringBackoff(URL_A)).toEqual({ body: { n: 1 } })
    expect(fallback.duringBackoff(URL_B)).toBeUndefined()
    at(31_000)
    expect(fallback.duringBackoff(URL_A)).toBeUndefined()
  })

  it('never opens a window with backoff 0', () => {
    const { fallback } = ladder({ backoff: 0 })
    fallback.succeeded(URL_A, { n: 1 }, true)
    fallback.failed(URL_A, down(), true)
    expect(fallback.duringBackoff(URL_A)).toBeUndefined()
  })

  it('reports the outage from its first failure to the next answer', async () => {
    const { fallback, at } = ladder()
    expect(fallback.status()).toEqual({ degraded: false, since: null, lastError: null })
    at(5_000)
    fallback.failed(URL_A, down(), true)
    at(6_000)
    const later = await answered(502)
    fallback.failed(URL_A, later, true)
    expect(fallback.status()).toEqual({ degraded: true, since: 5_000, lastError: later })
    fallback.succeeded(URL_A, {}, true)
    expect(fallback.status()).toEqual({ degraded: false, since: null, lastError: null })
  })

  it('closes the outage and the window on any answer below 500, keeping nothing', async () => {
    const { fallback } = ladder()
    fallback.succeeded(URL_A, { n: 1 }, true)
    fallback.failed(URL_A, down(), true)
    expect(fallback.failed(URL_B, await answered(400), true)).toBeUndefined()
    expect(fallback.status()).toEqual({ degraded: false, since: null, lastError: null })
    expect(fallback.duringBackoff(URL_A)).toBeUndefined()
    // 400 does not withdraw: the copy is still there for the next outage.
    expect(fallback.failed(URL_A, down(), true)).toEqual({ body: { n: 1 } })
  })

  it('withdraws a read on 401, 403, 404 and 410: neither its copy nor its snapshot entry', async () => {
    for (const status of [401, 403, 404, 410]) {
      const { fallback, events } = ladder({ snapshot })
      fallback.succeeded(URL_A, { n: 1 }, true)
      fallback.failed(URL_A, await answered(status), true)
      expect(fallback.failed(URL_A, down(), true), String(status)).toBeUndefined()
      expect(fallback.duringBackoff(URL_A)).toBeUndefined()
      expect(events).toEqual([])
    }
  })

  it("keeps the last good copy when the withdrawing answer is not Quillet's own", async () => {
    for (const status of [401, 403, 404, 410]) {
      for (const body of notQuillet) {
        const { fallback, events } = ladder()
        fallback.succeeded(URL_A, { n: 1 }, true)
        fallback.failed(URL_A, down(), true)
        expect(fallback.failed(URL_A, await answered(status, body), true)).toBeUndefined()
        // Still an answer below 500: the outage is over.
        expect(fallback.status().degraded).toBe(false)
        expect(fallback.failed(URL_A, down(), true), `${status} ${body}`).toEqual({
          body: { n: 1 },
        })
        expect(events.map((e) => e.source)).toEqual(['stale', 'stale'])
      }
    }
  })

  it("keeps the snapshot entry when the withdrawing answer is not Quillet's own", async () => {
    for (const status of [401, 403, 404, 410]) {
      for (const body of notQuillet) {
        const { fallback } = ladder({ stale: false, snapshot })
        fallback.failed(URL_A, await answered(status, body), true)
        expect(fallback.failed(URL_A, down(), true), `${status} ${body}`).toEqual({
          body: { from: 'snapshot' },
        })
      }
    }
  })

  it('leaves both alone on 400, 422 and 429', async () => {
    for (const status of [400, 422, 429]) {
      const { fallback } = ladder({ stale: false, snapshot })
      fallback.failed(URL_A, await answered(status), true)
      expect(fallback.failed(URL_A, down(), true)).toEqual({ body: { from: 'snapshot' } })
    }
  })

  it('serves a withdrawn read again once it has a good answer', async () => {
    const { fallback } = ladder({ stale: false, snapshot })
    fallback.failed(URL_A, await answered(404), true)
    expect(fallback.failed(URL_A, down(), true)).toBeUndefined()
    fallback.succeeded(URL_A, { fresh: true }, true)
    expect(fallback.failed(URL_A, down(), true)).toEqual({ body: { from: 'snapshot' } })
  })

  it('answers a non-outage, non-answer error with nothing and changes nothing', () => {
    const { fallback } = ladder()
    fallback.succeeded(URL_A, { n: 1 }, true)
    fallback.failed(URL_A, down(), true)
    expect(fallback.failed(URL_A, new SyntaxError('not JSON'), true)).toBeUndefined()
    expect(fallback.status().degraded).toBe(true)
  })

  it('drops the least recently used copy past 1000, a touch counting as a use', () => {
    const { fallback } = ladder({ backoff: 0 })
    const url = (i: number) => `https://cms.test/d/v1/acme/main/content/k${i}`
    for (let i = 0; i < 1000; i++) fallback.succeeded(url(i), { i }, true)
    fallback.touch(url(0))
    fallback.succeeded(url(1000), { i: 1000 }, true)
    expect(fallback.failed(url(0), down(), true)).toEqual({ body: { i: 0 } })
    expect(fallback.failed(url(1), down(), true)).toBeUndefined()
    expect(fallback.failed(url(1000), down(), true)).toEqual({ body: { i: 1000 } })
  })

  it('swallows what onFallback throws', () => {
    const { fallback } = ladder({
      onFallback: () => {
        throw new Error('listener broke')
      },
    })
    fallback.succeeded(URL_A, { n: 1 }, true)
    expect(fallback.failed(URL_A, down(), true)).toEqual({ body: { n: 1 } })
  })

  it('reads a snapshot without entries, or with entries that are not an object, as empty', async () => {
    const bare: Partial<Snapshot> = { ...snapshot }
    delete bare.entries
    for (const broken of [bare, { ...snapshot, entries: null }, { ...snapshot, entries: 'x' }]) {
      const { fallback } = ladder({ stale: false, snapshot: broken as unknown as Snapshot })
      expect(fallback.failed(URL_A, down(), true)).toBeUndefined()
      expect(fallback.failed(URL_A, await answered(404), true)).toBeUndefined()
    }
  })
})
