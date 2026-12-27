import { describe, expect, it } from 'vitest'
import { convertAssets } from '../../src/core/assets.js'
import { createClient } from '../../src/core/client.js'
import { NetworkError, NotFoundError, TimeoutError } from '../../src/core/errors.js'
import { snapshotKey } from '../../src/core/fallback.js'
import type { FallbackEvent, QuilletConfig, Snapshot } from '../../src/core/types.js'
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

  it('never falls back on a preview read', async () => {
    const { fetch } = fakeFetch(sequence(() => jsonResponse(DOC), down))
    const q = createClient(testConfig({ fetch, fallback: stale }))
    await q.get('guides/intro', { preview: 'qp_abc.def' })
    await expect(q.get('guides/intro', { preview: 'qp_abc.def' })).rejects.toBeInstanceOf(
      NetworkError,
    )
  })

  it('never falls back on an at= read', async () => {
    const at = '2026-01-01T00:00:00.000Z'
    const { fetch } = fakeFetch(sequence(() => jsonResponse(DOC), down))
    const q = createClient(testConfig({ fetch, fallback: stale }), {
      snapshot: {
        format: 1,
        project: 'acme',
        env: 'main',
        createdAt: '2026-12-26T00:00:00.000Z',
        entries: { [`/content/guides/intro?at=${encodeURIComponent(at)}&refs=3`]: DOC },
      },
    })
    await q.get('guides/intro', { at })
    await expect(q.get('guides/intro', { at })).rejects.toBeInstanceOf(NetworkError)
  })

  it('keeps the most read copies: a fresh cache hit counts as a use', async () => {
    let now = 0
    let isDown = false
    const { fetch } = fakeFetch(() => (isDown ? down() : jsonResponse(DOC)))
    const q = createClient(
      testConfig({ fetch, cache: { ttl: 60 }, fallback: { stale: true, backoff: 0 } }),
      { now: () => now },
    )
    for (let i = 0; i < 1000; i++) await q.get(`k${i}`)
    await q.get('k0')
    await q.get('k1000')
    now = 61_000
    isDown = true
    await expect(q.get('k0')).resolves.toMatchObject({ key: DOC.key })
    await expect(q.get('k1')).rejects.toBeInstanceOf(NetworkError)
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

describe('a withdrawn read', () => {
  const notFound = () => jsonResponse({ error: 'not_found' }, { status: 404 })
  const snapshot: Snapshot = {
    format: 1,
    project: 'acme',
    env: 'main',
    createdAt: '2026-12-26T00:00:00.000Z',
    entries: { '/content/guides/intro?refs=3': DOC },
  }

  it('is not answered from its last good copy once it has answered 404', async () => {
    const events: FallbackEvent[] = []
    const { fetch } = fakeFetch(sequence(() => jsonResponse(DOC), notFound, down))
    const q = createClient(
      testConfig({
        fetch,
        retry: { attempts: 0 },
        fallback: { stale: true, backoff: 0 },
        onFallback: (e) => events.push(e),
      }),
    )
    await q.get('guides/intro')
    await expect(q.get('guides/intro')).rejects.toBeInstanceOf(NotFoundError)
    await expect(q.get('guides/intro')).rejects.toBeInstanceOf(NetworkError)
    expect(events).toEqual([])
  })

  it('is not answered from the snapshot once it has answered 404', async () => {
    const events: FallbackEvent[] = []
    const { fetch } = fakeFetch(sequence(notFound, down))
    const q = createClient(
      testConfig({
        fetch,
        fallback: { stale: false, backoff: 0 },
        onFallback: (e) => events.push(e),
      }),
      { snapshot },
    )
    await expect(q.get('guides/intro')).rejects.toBeInstanceOf(NotFoundError)
    await expect(q.get('guides/intro')).rejects.toBeInstanceOf(NetworkError)
    expect(events).toEqual([])
  })

  /** A 404 written by something in front of Quillet, such as an ingress default backend. */
  const proxyNotFound = () =>
    new Response('<html><body>404 Not Found</body></html>', {
      status: 404,
      headers: { 'content-type': 'text/html' },
    })

  it('is still answered from its last good copy after a 404 Quillet did not write', async () => {
    const events: FallbackEvent[] = []
    const { fetch } = fakeFetch(sequence(() => jsonResponse(DOC), proxyNotFound, down))
    const q = createClient(
      testConfig({
        fetch,
        retry: { attempts: 0 },
        fallback: { stale: true, backoff: 0 },
        onFallback: (e) => events.push(e),
      }),
    )
    await q.get('guides/intro')
    await expect(q.get('guides/intro')).rejects.toBeInstanceOf(NotFoundError)
    await expect(q.get('guides/intro')).resolves.toMatchObject({ key: DOC.key })
    expect(events.map((e) => e.source)).toEqual(['stale'])
  })

  it('is still answered from the snapshot after a 404 Quillet did not write', async () => {
    const events: FallbackEvent[] = []
    const { fetch } = fakeFetch(sequence(proxyNotFound, down))
    const q = createClient(
      testConfig({
        fetch,
        fallback: { stale: false, backoff: 0 },
        onFallback: (e) => events.push(e),
      }),
      { snapshot },
    )
    await expect(q.get('guides/intro')).rejects.toBeInstanceOf(NotFoundError)
    await expect(q.get('guides/intro')).resolves.toMatchObject({ key: DOC.key })
    expect(events.map((e) => e.source)).toEqual(['snapshot'])
  })

  it('is withdrawn by 401, 403 and 410 too, and not by 400, 422 or 429', async () => {
    for (const status of [401, 403, 410]) {
      const { fetch } = fakeFetch(
        sequence(
          () => jsonResponse(DOC),
          () => jsonResponse({ error: 'no' }, { status }),
          down,
        ),
      )
      const q = createClient(
        testConfig({ fetch, retry: { attempts: 0 }, fallback: { stale: true, backoff: 0 } }),
        { snapshot },
      )
      await q.get('guides/intro')
      await expect(q.get('guides/intro')).rejects.toMatchObject({ status })
      await expect(q.get('guides/intro')).rejects.toBeInstanceOf(NetworkError)
    }
    for (const status of [400, 422, 429]) {
      const { fetch } = fakeFetch(
        sequence(
          () => jsonResponse(DOC),
          () => jsonResponse({ error: 'no' }, { status }),
          down,
        ),
      )
      const q = createClient(
        testConfig({ fetch, retry: { attempts: 0 }, fallback: { stale: true, backoff: 0 } }),
      )
      await q.get('guides/intro')
      await expect(q.get('guides/intro')).rejects.toMatchObject({ status })
      await expect(q.get('guides/intro')).resolves.toMatchObject({ key: DOC.key })
    }
  })

  it('falls back again after a later good answer', async () => {
    const events: FallbackEvent[] = []
    const { fetch } = fakeFetch(
      sequence(
        () => jsonResponse(DOC),
        notFound,
        () => jsonResponse(DOC2),
        down,
      ),
    )
    const q = createClient(
      testConfig({
        fetch,
        retry: { attempts: 0 },
        fallback: { stale: true, backoff: 0 },
        onFallback: (e) => events.push(e),
      }),
    )
    await q.get('guides/intro')
    await expect(q.get('guides/intro')).rejects.toBeInstanceOf(NotFoundError)
    await q.get('guides/intro')
    expect((await q.get('guides/intro')).content).toEqual(delivered(DOC2.content))
    expect(events.map((e) => e.source)).toEqual(['stale'])
  })

  it('answers from the snapshot again after a later good answer', async () => {
    const events: FallbackEvent[] = []
    const { fetch } = fakeFetch(sequence(notFound, () => jsonResponse(DOC2), down))
    const q = createClient(
      testConfig({
        fetch,
        fallback: { stale: false, backoff: 0 },
        onFallback: (e) => events.push(e),
      }),
      { snapshot },
    )
    await expect(q.get('guides/intro')).rejects.toBeInstanceOf(NotFoundError)
    await q.get('guides/intro')
    expect((await q.get('guides/intro')).content).toEqual(delivered(DOC.content))
    expect(events.map((e) => e.source)).toEqual(['snapshot'])
  })

  it('ends an outage: any answer below 500 resets status() and closes the window', async () => {
    let now = 0
    const { fetch, calls } = fakeFetch(
      sequence(
        () => jsonResponse(DOC),
        down,
        () => jsonResponse({ error: 'bad' }, { status: 400 }),
        () => jsonResponse(DOC2),
      ),
    )
    const q = createClient(testConfig({ fetch, fallback: stale }), { now: () => now })
    await q.get('guides/intro')
    await q.get('guides/intro')
    expect(q.status().degraded).toBe(true)
    now = 1_000
    await expect(q.get('guides/other')).rejects.toMatchObject({ status: 400 })
    expect(q.status()).toEqual({ degraded: false, since: null, lastError: null })
    // The window is shut: the read that has a fallback goes to the network again.
    expect((await q.get('guides/intro')).content).toEqual(delivered(DOC2.content))
    expect(calls).toHaveLength(4)
  })

  it('resets status() when a 404 comes during an outage', async () => {
    const { fetch } = fakeFetch(sequence(down, notFound))
    const q = createClient(testConfig({ fetch, fallback: stale }))
    await expect(q.get('guides/intro')).rejects.toBeInstanceOf(NetworkError)
    expect(q.status().degraded).toBe(true)
    await expect(q.get('guides/intro')).rejects.toBeInstanceOf(NotFoundError)
    expect(q.status()).toEqual({ degraded: false, since: null, lastError: null })
  })
})

describe('a configuration written before 1.3.0', () => {
  const base: QuilletConfig = {
    apiUrl: 'https://cms.test',
    project: 'acme',
    env: 'main',
    key: { id: 'app_test', secret: 's3cret' },
    refs: 3,
    cache: { ttl: 0 },
    assets: { mode: 'proxy', path: '/media', proxyPublic: false, maxAge: 300 },
    retry: { attempts: 2 },
  }

  it('reads without timeout or fallback', async () => {
    const { fetch } = fakeFetch(sequence(() => jsonResponse(DOC), down))
    const q = createClient({ ...base, fetch })
    await q.get('guides/intro')
    await expect(q.get('guides/intro')).rejects.toBeInstanceOf(NetworkError)
  })

  it('reads an explicit undefined in fallback as absent, so its default applies', async () => {
    let now = 0
    const { fetch, calls } = fakeFetch(sequence(() => jsonResponse(DOC), down))
    const q = createClient(
      { ...base, fetch, fallback: { stale: true, backoff: undefined } },
      { now: () => now },
    )
    await q.get('guides/intro')
    await q.get('guides/intro')
    now = 29_000
    await expect(q.get('guides/intro')).resolves.toMatchObject({ key: DOC.key })
    expect(calls).toHaveLength(2)
    const off = createClient({
      ...base,
      fetch: fakeFetch(down).fetch,
      fallback: { stale: undefined },
    })
    await expect(off.get('guides/intro')).rejects.toBeInstanceOf(NetworkError)
  })

  it('turns the stale fallback on with fallback: { stale: true } alone', async () => {
    const { fetch } = fakeFetch(sequence(() => jsonResponse(DOC), down))
    const q = createClient({ ...base, fetch, fallback: { stale: true } })
    await q.get('guides/intro')
    await expect(q.get('guides/intro')).resolves.toMatchObject({ key: DOC.key })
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

  it('times out a fetch that ignores its signal and never settles', async () => {
    const { fetch } = fakeFetch(() => new Promise<Response>(() => {}))
    const q = createClient(testConfig({ fetch, timeout: 0.05 }))
    await expect(q.get('guides/intro')).rejects.toBeInstanceOf(TimeoutError)
  })

  it('times out a body that never ends, whatever the fetch does with the signal', async () => {
    const { fetch } = fakeFetch(
      () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(new TextEncoder().encode('{"key":'))
            },
          }),
          { headers: { 'content-type': 'application/json' } },
        ),
    )
    const q = createClient(testConfig({ fetch, timeout: 0.05 }))
    await expect(q.get('guides/intro')).rejects.toBeInstanceOf(TimeoutError)
  })

  it('reads with a timeout that is not a whole number of milliseconds', async () => {
    const { fetch } = fakeFetch(() => jsonResponse(DOC))
    for (const timeout of [2.01, 1.005]) {
      const q = createClient(testConfig({ fetch, timeout }))
      await expect(q.get('guides/intro')).resolves.toMatchObject({ key: DOC.key })
    }
  })

  it('hands fetch a signal that aborts at the deadline', async () => {
    const { fetch, calls } = fakeFetch(() => new Promise<Response>(() => {}))
    const q = createClient(testConfig({ fetch, timeout: 0.05 }))
    await expect(q.get('guides/intro')).rejects.toBeInstanceOf(TimeoutError)
    const { signal } = calls[0].init
    expect(signal).toBeInstanceOf(AbortSignal)
    expect(signal!.aborted).toBe(true)
    expect(signal!.reason).toMatchObject({ name: 'TimeoutError' })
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
