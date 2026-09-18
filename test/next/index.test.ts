import { describe, expect, it } from 'vitest'
import { assetRoute, quilletNext, tagsFor, withNextCache } from '../../src/next/index.js'
import { fakeFetch, jsonResponse } from '../helpers/fake-fetch.js'
import { testConfig } from '../helpers/config.js'
import document from '../fixtures/document.json' with { type: 'json' }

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
