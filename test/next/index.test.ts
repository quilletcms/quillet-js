import { describe, expect, it } from 'vitest'
import { assetRoute, quilletNext, tagsFor, withNextCache } from '../../src/next/index.js'
import { down, fakeFetch, jsonResponse, sequence } from '../helpers/fake-fetch.js'
import { testConfig } from '../helpers/config.js'
import { TimeoutError } from '../../src/core/errors.js'
import type { FallbackEvent } from '../../src/core/types.js'
import document from '../fixtures/document.json' with { type: 'json' }
import lake from '../fixtures/lake.json' with { type: 'json' }

const env = {
  QUILLET_API_URL: 'https://cms.test',
  QUILLET_PROJECT: 'acme',
  QUILLET_ENV: 'main',
  QUILLET_KEY_ID: 'a',
  QUILLET_KEY_SECRET: 'b',
}

describe('tagsFor', () => {
  it('tags content by key and listings by prefix', () => {
    expect(
      tagsFor(
        new URL('https://cms.test/d/v1/acme/main/content/docs/intro?locale=en'),
        'acme',
        'main',
      ),
    ).toEqual(['quillet', 'quillet:acme/main', 'quillet:docs/intro'])
    expect(
      tagsFor(new URL('https://cms.test/d/v1/acme/main/list?prefix=docs%2F'), 'acme', 'main'),
    ).toEqual(['quillet', 'quillet:acme/main', 'quillet:list:docs/'])
    expect(tagsFor(new URL('https://cms.test/d/v1/acme/main/list'), 'acme', 'main')).toEqual([
      'quillet',
      'quillet:acme/main',
      'quillet:list:',
    ])
  })

  it('matches the whole route, so a project named content is not mistaken for one', () => {
    expect(
      tagsFor(
        new URL('https://cms.test/d/v1/content/assets/pub7aaaaaaaaaaaaaaaaaaaaaa'),
        'content',
        'list',
      ),
    ).toEqual(['quillet', 'quillet:content/list'])
    expect(
      tagsFor(new URL('https://cms.test/d/v1/content/list/content/docs/intro'), 'content', 'list'),
    ).toEqual(['quillet', 'quillet:content/list', 'quillet:docs/intro'])
    expect(
      tagsFor(new URL('https://cms.test/d/v1/content/list/list?prefix=docs%2F'), 'content', 'list'),
    ).toEqual(['quillet', 'quillet:content/list', 'quillet:list:docs/'])
  })
})

describe('withNextCache', () => {
  it('adds next.tags and revalidate to every read and no-store to a pinned one', async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse(document))
    const wrapped = withNextCache(fetch, 'acme', 'main')
    await wrapped('https://cms.test/d/v1/acme/main/content/docs/intro')
    await wrapped('https://cms.test/d/v1/acme/main/content/docs/intro?at=2026-01-01T00:00:00.000Z')
    const first = calls[0].init as { next?: { tags: string[]; revalidate: number | false } }
    expect(first.next?.tags).toEqual(['quillet', 'quillet:acme/main', 'quillet:docs/intro'])
    expect(first.next?.revalidate).toBe(60)
    expect(calls[1].init.cache).toBe('no-store')
    expect((calls[1].init as { next?: unknown }).next).toBeUndefined()
    const forever = fakeFetch(() => jsonResponse(document))
    await withNextCache(
      forever.fetch,
      'acme',
      'main',
      false,
    )('https://cms.test/d/v1/acme/main/list')
    expect(
      (forever.calls[0].init as { next?: { revalidate: number | false } }).next?.revalidate,
    ).toBe(false)
  })

  it('fetches a preview read no-store, with no tags — the same branch as at=', async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse(document))
    const wrapped = withNextCache(fetch, 'acme', 'main')
    await wrapped('https://cms.test/d/v1/acme/main/content/docs/intro?preview=qp_abc.def')
    expect(calls[0].init.cache).toBe('no-store')
    expect((calls[0].init as { next?: unknown }).next).toBeUndefined()
  })
})

describe('withNextCache keeps everything but reads out of the data cache', () => {
  it('never caches asset bytes', async () => {
    const { fetch, calls } = fakeFetch(() => new Response('png'))
    const wrapped = withNextCache(fetch, 'acme', 'main')
    await wrapped('https://cms.test/d/v1/acme/assets/pub7aaaaaaaaaaaaaaaaaaaaaa?w=320')
    expect(calls[0].init.cache).toBe('no-store')
    expect((calls[0].init as { next?: unknown }).next).toBeUndefined()
  })

  it('never caches asset bytes even when the project is named content', async () => {
    const { fetch, calls } = fakeFetch(() => new Response('png'))
    const wrapped = withNextCache(fetch, 'content', 'list')
    await wrapped('https://cms.test/d/v1/content/assets/pub7aaaaaaaaaaaaaaaaaaaaaa')
    expect(calls[0].init.cache).toBe('no-store')
    expect((calls[0].init as { next?: unknown }).next).toBeUndefined()
    await wrapped('https://cms.test/d/v1/content/list/content/docs/intro')
    expect((calls[1].init as { next?: { tags: string[] } }).next?.tags).toContain(
      'quillet:docs/intro',
    )
    await wrapped('https://cms.test/d/v1/content/list/list?prefix=docs%2F')
    expect((calls[2].init as { next?: { tags: string[] } }).next?.tags).toContain(
      'quillet:list:docs/',
    )
  })

  it('merges a caller-supplied next on a read, and its own tags win', async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse(document))
    const wrapped = withNextCache(fetch, 'acme', 'main')
    await wrapped('https://cms.test/d/v1/acme/main/content/docs/intro', {
      next: { tags: ['mine'] },
    } as RequestInit)
    const init = calls[0].init as { next?: { tags: string[]; revalidate: number | false } }
    expect(init.next?.tags).toEqual(['quillet', 'quillet:acme/main', 'quillet:docs/intro'])
    expect(init.next?.revalidate).toBe(60)
  })
})

describe('assetRoute over a quilletNext client', () => {
  it('fetches the bytes with no-store, so no private byte lands in the data cache', async () => {
    const { fetch, calls } = fakeFetch(
      () => new Response('png', { headers: { 'content-type': 'image/png' } }),
    )
    const q = quilletNext({ fetch }, { cwd: '/', env })
    const { GET } = assetRoute(q)
    const res = await GET(new Request('https://site.test/media/prv7bbbbbbbbbbbbbbbbbbbbbb'))
    expect(res.status).toBe(200)
    expect(calls[0].url).toBe('https://cms.test/d/v1/acme/assets/prv7bbbbbbbbbbbbbbbbbbbbbb')
    expect(calls[0].init.cache).toBe('no-store')
    expect((calls[0].init as { next?: unknown }).next).toBeUndefined()
  })
})

describe('quilletNext', () => {
  it('turns the in-memory store off and tags requests', async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse(document, { headers: { etag: 'W/"1"' } }))
    const q = quilletNext({ fetch, cache: { ttl: 600 } }, { cwd: '/', env, revalidate: 300 })
    await q.get('landing/hero')
    await q.get('landing/hero')
    expect(calls).toHaveLength(2)
    expect(calls[1].headers.get('if-none-match')).toBeNull()
    const init = calls[1].init as { next?: { tags: string[]; revalidate: number | false } }
    expect(init.next?.tags).toContain('quillet:landing/hero')
    expect(init.next?.revalidate).toBe(300)
  })

  it('answers the last good copy when Quillet is down', async () => {
    const { fetch } = fakeFetch(
      sequence(() => jsonResponse(document, { headers: { etag: 'W/"1"' } }), down),
    )
    const events: FallbackEvent[] = []
    const q = quilletNext(
      { fetch, fallback: { stale: true, backoff: 30 }, onFallback: (e) => events.push(e) },
      { cwd: '/', env },
    )
    const first = await q.get('guides/intro')
    expect((await q.get('guides/intro')).content).toEqual(first.content)
    expect(events.map((e) => e.source)).toEqual(['stale'])
    expect(q.status().degraded).toBe(true)
  })

  it('hands Next no signal, so its request memoization is untouched, and still times out', async () => {
    const { fetch, calls } = fakeFetch(() => new Promise<Response>(() => {}))
    const q = quilletNext({ fetch, timeout: 0.05 }, { cwd: '/', env })
    await expect(q.get('guides/intro')).rejects.toBeInstanceOf(TimeoutError)
    expect(calls).toHaveLength(1)
    expect(calls[0].init.signal).toBeUndefined()
    expect('signal' in calls[0].init).toBe(false)
  })

  it('tags a lake read made through the client', async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse(lake))
    const q = quilletNext({ fetch }, { cwd: '/', env })
    await q.lake('checkout-errors', { locale: 'uk-UA' })
    expect((calls[0].init as { next?: { tags: string[] } }).next?.tags).toEqual([
      'quillet',
      'quillet:acme/main',
      'quillet:lake:checkout-errors',
      'quillet:lakes:acme/main',
    ])
  })
})

describe('assetRoute', () => {
  it('exports GET and HEAD handlers over the proxy', async () => {
    const { fetch } = fakeFetch(
      () => new Response('png', { headers: { 'content-type': 'image/png' } }),
    )
    const { GET, HEAD } = assetRoute({ config: testConfig(), fetch })
    const res = await GET(new Request('https://site.test/media/prv7bbbbbbbbbbbbbbbbbbbbbb'))
    expect(res.status).toBe(200)
    expect(await res.text()).toBe('png')
    const head = await HEAD(
      new Request('https://site.test/media/prv7bbbbbbbbbbbbbbbbbbbbbb', { method: 'HEAD' }),
    )
    expect(head.body).toBeNull()
  })
})

describe('tagsFor on a search URL', () => {
  it('answers one tag for every query, because the queries are unbounded', () => {
    const tags = tagsFor(
      new URL('https://cms.test/d/v1/acme/main/search?q=anything&prefix=docs%2F'),
      'acme',
      'main',
    )
    expect(tags).toEqual(['quillet', 'quillet:acme/main', 'quillet:search:acme/main'])
    // Two different questions share the tag: a site cannot enumerate its
    // queries to revalidate them, and what invalidates all of them is one
    // event.
    expect(
      tagsFor(new URL('https://cms.test/d/v1/acme/main/search?q=other'), 'acme', 'main'),
    ).toEqual(tags)
  })

  it('is a read Next stores, and a project named search is still not one', async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse({ hits: [], total: 0 }))
    const wrapped = withNextCache(fetch, 'search', 'main')
    await wrapped('https://cms.test/d/v1/search/main/search?q=anything')
    // The asset bytes route of a project named `search` must never look like a
    // search read: the whole prefix is anchored, not the last segment, and a
    // private file's bytes must not reach the data cache.
    await wrapped('https://cms.test/d/v1/search/assets/aaaaaaaaaaaaaaaaaaaaaaaaaa')

    const read = calls[0].init as { next?: { tags: string[] } }
    expect(read.next?.tags).toEqual([
      'quillet',
      'quillet:search/main',
      'quillet:search:search/main',
    ])
    expect(calls[1].init.cache).toBe('no-store')
    expect((calls[1].init as { next?: unknown }).next).toBeUndefined()
  })
})

describe('tagsFor on a lake URL', () => {
  it('tags a lake by name and with the one tag every lake shares', () => {
    const tags = tagsFor(
      new URL('https://cms.test/d/v1/acme/main/lake/checkout-errors?locale=uk-UA'),
      'acme',
      'main',
    )
    expect(tags).toEqual([
      'quillet',
      'quillet:acme/main',
      'quillet:lake:checkout-errors',
      'quillet:lakes:acme/main',
    ])
    expect(
      tagsFor(new URL('https://cms.test/d/v1/acme/main/lake/checkout-errors'), 'acme', 'main'),
    ).toEqual(tags)
  })

  it('is a read Next stores, and a project named lake is still not one', async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse(lake))
    const wrapped = withNextCache(fetch, 'lake', 'main')
    await wrapped('https://cms.test/d/v1/lake/main/lake/checkout-errors?locale=uk-UA')
    // The asset bytes route of a project named `lake` must never look like a
    // lake read: the whole prefix is anchored, and a private file's bytes must
    // not reach the data cache.
    await wrapped('https://cms.test/d/v1/lake/assets/aaaaaaaaaaaaaaaaaaaaaaaaaa')
    expect(
      (calls[0].init as { next?: { tags: string[]; revalidate: number | false } }).next,
    ).toEqual({
      tags: [
        'quillet',
        'quillet:lake/main',
        'quillet:lake:checkout-errors',
        'quillet:lakes:lake/main',
      ],
      revalidate: 60,
    })
    expect(calls[1].init.cache).toBe('no-store')
    expect((calls[1].init as { next?: unknown }).next).toBeUndefined()
  })
})
