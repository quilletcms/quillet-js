import { describe, expect, it } from 'vitest'
import { convertAssets } from '../../src/core/assets.js'
import { createClient } from '../../src/core/client.js'
import { NetworkError, NotFoundError, TimeoutError } from '../../src/core/errors.js'
import { snapshotKey } from '../../src/core/fallback.js'
import type { FallbackEvent, Snapshot } from '../../src/core/types.js'
import { down, fakeFetch, jsonResponse, sequence } from '../helpers/fake-fetch.js'
import { testConfig } from '../helpers/config.js'
import DOC from '../fixtures/document.json' with { type: 'json' }
import lake from '../fixtures/lake.json' with { type: 'json' }

const DOC2 = { ...DOC, content: { ...DOC.content, title: 'Newer' } }
/** A body's content as the client delivers it, its assets converted. */
const delivered = (content: unknown) => convertAssets(content, testConfig().assets)
const stale = { stale: true, backoff: 30 }

describe('outage fallback', () => {
  it('answers the last good copy when Quillet is down', async () => {
    const { fetch } = fakeFetch(
      sequence(() => jsonResponse(DOC, { headers: { etag: 'W/"1"' } }), down),
    )
    const events: FallbackEvent[] = []
    const q = createClient(
      testConfig({ fetch, fallback: stale, onFallback: (e) => events.push(e) }),
    )
    await q.get('guides/intro')
    expect((await q.get('guides/intro')).content).toEqual(delivered(DOC.content))
    expect(events.map((e) => e.source)).toEqual(['stale'])
    expect(q.status().degraded).toBe(true)
  })

  it('stays off the network inside the back-off window, then tries again', async () => {
    let now = 0
    const { fetch, calls } = fakeFetch(
      sequence(
        () => jsonResponse(DOC),
        down,
        () => jsonResponse(DOC),
      ),
    )
    const q = createClient(testConfig({ fetch, fallback: stale }), { now: () => now })
    await q.get('guides/intro')
    await q.get('guides/intro')
    now = 29_000
    await q.get('guides/intro')
    expect(calls).toHaveLength(2)
    now = 31_000
    await q.get('guides/intro')
    expect(calls).toHaveLength(3)
    expect(q.status().degraded).toBe(false)
  })

  it('keeps the last good copy through invalidate()', async () => {
    const { fetch } = fakeFetch(sequence(() => jsonResponse(DOC), down))
    const q = createClient(testConfig({ fetch, fallback: stale }))
    await q.get('guides/intro')
    q.invalidate()
    await expect(q.get('guides/intro')).resolves.toMatchObject({ key: DOC.key })
  })

  it('throws when there is nothing to fall back to', async () => {
    const q = createClient(testConfig({ fetch: fakeFetch(down).fetch, fallback: stale }))
    await expect(q.get('guides/intro')).rejects.toBeInstanceOf(NetworkError)
  })

  it('reads a 500 as an outage and a 404 as an answer', async () => {
    const { fetch } = fakeFetch(
      sequence(
        () => jsonResponse(DOC),
        () => jsonResponse({ error: 'boom' }, { status: 500 }),
        () => jsonResponse({ error: 'not_found' }, { status: 404 }),
      ),
    )
    const q = createClient(
      testConfig({ fetch, retry: { attempts: 0 }, fallback: { stale: true, backoff: 0 } }),
    )
    await q.get('guides/intro')
    await expect(q.get('guides/intro')).resolves.toMatchObject({ key: DOC.key })
    await expect(q.get('guides/intro')).rejects.toBeInstanceOf(NotFoundError)
  })

  it('answers from the snapshot when nothing was ever read, whatever the origin', async () => {
    const snapshot = {
      format: 1,
      project: 'handbook',
      env: 'prod',
      createdAt: '2026-12-26T00:00:00.000Z',
      entries: { '/content/guides/intro?refs=3': DOC },
    } as const
    const events: FallbackEvent[] = []
    const q = createClient(
      testConfig({
        apiUrl: 'http://quillet.internal',
        fetch: fakeFetch(down).fetch,
        onFallback: (e) => events.push(e),
      }),
      { snapshot },
    )
    expect((await q.get('guides/intro')).content).toEqual(delivered(DOC.content))
    expect(events[0].source).toBe('snapshot')
  })

  it('prefers the network to the snapshot', async () => {
    const snapshot: Snapshot = {
      format: 1,
      project: 'acme',
      env: 'main',
      createdAt: '2026-12-26T00:00:00.000Z',
      entries: { '/content/guides/intro?refs=3': DOC },
    }
    const { fetch } = fakeFetch(() => jsonResponse(DOC2))
    const q = createClient(testConfig({ fetch }), { snapshot })
    expect((await q.get('guides/intro')).content).toEqual(delivered(DOC2.content))
  })

  it('prefers the last good copy to the snapshot', async () => {
    const snapshot: Snapshot = {
      format: 1,
      project: 'acme',
      env: 'main',
      createdAt: '2026-12-26T00:00:00.000Z',
      entries: { '/content/guides/intro?refs=3': DOC },
    }
    const events: FallbackEvent[] = []
    const { fetch } = fakeFetch(sequence(() => jsonResponse(DOC2), down))
    const q = createClient(
      testConfig({ fetch, fallback: stale, onFallback: (e) => events.push(e) }),
      { snapshot },
    )
    await q.get('guides/intro')
    expect((await q.get('guides/intro')).content).toEqual(delivered(DOC2.content))
    expect(events.map((e) => e.source)).toEqual(['stale'])
  })

  it('holds no last good copy unless fallback.stale is set', async () => {
    const { fetch } = fakeFetch(sequence(() => jsonResponse(DOC), down))
    const q = createClient(testConfig({ fetch }))
    await q.get('guides/intro')
    await expect(q.get('guides/intro')).rejects.toBeInstanceOf(NetworkError)
  })

  it('works with the response cache off, as the Next entry runs it', async () => {
    const { fetch } = fakeFetch(sequence(() => jsonResponse(lake), down))
    const q = createClient(testConfig({ fetch, fallback: stale }), { cache: null })
    const first = await q.lake('checkout-errors', { locale: 'uk-UA' })
    expect(await q.lake('checkout-errors', { locale: 'uk-UA' })).toEqual(first)
  })

  it('hands every fallback the URL and the error that caused it', async () => {
    const { fetch } = fakeFetch(sequence(() => jsonResponse(DOC), down))
    const events: FallbackEvent[] = []
    const q = createClient(
      testConfig({ fetch, fallback: stale, onFallback: (e) => events.push(e) }),
    )
    await q.get('guides/intro')
    await q.get('guides/intro')
    await q.get('guides/intro')
    expect(events).toHaveLength(2)
    for (const event of events) {
      expect(event.url).toBe('https://cms.test/d/v1/acme/main/content/guides/intro?refs=3')
      expect(event.error).toBeInstanceOf(NetworkError)
    }
  })

  it('still answers when onFallback throws', async () => {
    const { fetch } = fakeFetch(sequence(() => jsonResponse(DOC), down))
    const q = createClient(
      testConfig({
        fetch,
        fallback: stale,
        onFallback: () => {
          throw new Error('listener broke')
        },
      }),
    )
    await q.get('guides/intro')
    await expect(q.get('guides/intro')).resolves.toMatchObject({ key: DOC.key })
  })

  it('never falls back on a preview or an at= read', async () => {
    const { fetch } = fakeFetch(sequence(() => jsonResponse(DOC), down))
    const q = createClient(testConfig({ fetch, fallback: stale }))
    await q.get('guides/intro', { preview: 'qp_abc.def' })
    await expect(q.get('guides/intro', { preview: 'qp_abc.def' })).rejects.toBeInstanceOf(
      NetworkError,
    )
  })

  it('tries the network inside the window for a URL it has no fallback for', async () => {
    let now = 0
    const { fetch, calls } = fakeFetch(
      sequence(
        () => jsonResponse(DOC),
        down,
        () => jsonResponse(DOC2),
      ),
    )
    const q = createClient(testConfig({ fetch, fallback: stale }), { now: () => now })
    await q.get('guides/intro')
    await q.get('guides/intro')
    now = 1_000
    expect((await q.get('guides/other')).content).toEqual(delivered(DOC2.content))
    expect(calls).toHaveLength(3)
    expect(q.status().degraded).toBe(false)
  })

  it('forgets the least recently used last good copy past 1000', async () => {
    let isDown = false
    const { fetch } = fakeFetch(() => (isDown ? down() : jsonResponse(DOC)))
    const q = createClient(testConfig({ fetch, fallback: { stale: true, backoff: 0 } }))
    for (let i = 0; i <= 1000; i++) await q.get(`k${i}`)
    isDown = true
    await expect(q.get('k0')).rejects.toBeInstanceOf(NetworkError)
    await expect(q.get('k1')).resolves.toMatchObject({ key: DOC.key })
    await expect(q.get('k1000')).resolves.toMatchObject({ key: DOC.key })
  })
})

describe('status', () => {
  it('reports a healthy client before anything happens', () => {
    const q = createClient(testConfig())
    expect(q.status()).toEqual({ degraded: false, since: null, lastError: null })
  })

  it('names when the outage began and its latest error, and resets on a good answer', async () => {
    let now = 5_000
    const { fetch } = fakeFetch(
      sequence(
        () => jsonResponse(DOC),
        down,
        () => jsonResponse({ error: 'boom' }, { status: 502 }),
        () => jsonResponse(DOC),
      ),
    )
    const q = createClient(
      testConfig({ fetch, retry: { attempts: 0 }, fallback: { stale: true, backoff: 0 } }),
      { now: () => now },
    )
    await q.get('guides/intro')
    now = 6_000
    await q.get('guides/intro')
    expect(q.status()).toMatchObject({ degraded: true, since: 6_000 })
    expect(q.status().lastError).toBeInstanceOf(NetworkError)
    now = 7_000
    await q.get('guides/intro')
    expect(q.status()).toMatchObject({ degraded: true, since: 6_000 })
    expect(q.status().lastError?.status).toBe(502)
    await q.get('guides/intro')
    expect(q.status()).toEqual({ degraded: false, since: null, lastError: null })
  })

  it('counts an outage with nothing to fall back to as degraded too', async () => {
    const q = createClient(testConfig({ fetch: fakeFetch(down).fetch }))
    await expect(q.get('guides/intro')).rejects.toBeInstanceOf(NetworkError)
    expect(q.status().degraded).toBe(true)
  })
})

describe('timeout', () => {
  it('gives a read that hangs a TimeoutError', async () => {
    const { fetch } = fakeFetch(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(init.signal!.reason))
        }),
    )
    const q = createClient(testConfig({ fetch, timeout: 0.05 }))
    await expect(q.get('guides/intro')).rejects.toMatchObject({
      name: 'TimeoutError',
      code: 'timeout',
    })
    await expect(q.get('guides/intro')).rejects.toBeInstanceOf(TimeoutError)
  })

  it('also bounds reading the body', async () => {
    const { fetch } = fakeFetch((_url, init) => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('{"key":'))
          init.signal?.addEventListener('abort', () => controller.error(init.signal!.reason))
        },
      })
      return new Response(body, { headers: { 'content-type': 'application/json' } })
    })
    const q = createClient(testConfig({ fetch, timeout: 0.05 }))
    await expect(q.get('guides/intro')).rejects.toBeInstanceOf(TimeoutError)
  })

  it('sends no signal when the timeout is 0', async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse(DOC))
    const q = createClient(testConfig({ fetch, timeout: 0 }))
    await q.get('guides/intro')
    expect(calls[0].init.signal).toBeUndefined()
  })
})

describe('snapshotKey', () => {
  const key = (href: string) => snapshotKey(new URL(href))

  it('is the path after the environment, then the sorted query', () => {
    expect(key('https://cms.test/d/v1/acme/main/content/guides/intro?refs=3')).toBe(
      '/content/guides/intro?refs=3',
    )
    expect(key('https://cms.test/d/v1/acme/main/lake/web?locale=uk-UA')).toBe(
      '/lake/web?locale=uk-UA',
    )
    expect(key('https://cms.test/d/v1/acme/main/list?tags=a%2Cb&prefix=docs%2F&depth=10')).toBe(
      '/list?depth=10&prefix=docs%2F&tags=a%2Cb',
    )
  })

  it('has no ? without a query, and ignores the origin', () => {
    expect(key('http://quillet.internal:8080/d/v1/handbook/prod/list')).toBe('/list')
    expect(key('https://cms.test/d/v1/acme/main/list?')).toBe('/list')
  })

  it('keeps the encoded form and orders a repeated name by value', () => {
    expect(key('https://cms.test/d/v1/acme/main/search?q=caf%C3%A9+au+lait&b=2&a=z&a=y')).toBe(
      '/search?a=y&a=z&b=2&q=caf%C3%A9+au+lait',
    )
  })
})
