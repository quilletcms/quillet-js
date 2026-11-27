import { describe, expect, it } from 'vitest'
import { ResponseCache } from '../../src/core/cache.js'
import { createClient } from '../../src/core/client.js'
import { NotFoundError, RateLimitedError } from '../../src/core/errors.js'
import { DEFAULTS, type Asset } from '../../src/core/types.js'
import { fakeFetch, jsonResponse, sequence } from '../helpers/fake-fetch.js'
import { testConfig } from '../helpers/config.js'
import document from '../fixtures/document.json' with { type: 'json' }
import lake from '../fixtures/lake.json' with { type: 'json' }

interface CheckoutErrors {
  done: string
  cardDeclined: string
  banner: { title: string; image: Asset }
  expired: string | null
}

/** The fixture's image is public, so only `proxyPublic` puts it under `/media`. */
const proxyPublic = { ...DEFAULTS.assets, proxyPublic: true }

/** `lake` for a `/lake/` path, `document` for anything else. */
const answer = (url: URL) =>
  jsonResponse(url.pathname.includes('/lake/') ? lake : document, {
    headers: { etag: 'W/"7"' },
  })

describe('lake', () => {
  it('requests the lake route with basic auth and the locale, and nothing else', async () => {
    const { fetch, calls } = fakeFetch(answer)
    const q = createClient(testConfig({ locale: 'en-US', fetch }))
    await q.lake('checkout-errors', { locale: 'uk-UA' })
    expect(calls[0].url).toBe('https://cms.test/d/v1/acme/main/lake/checkout-errors?locale=uk-UA')
    expect(calls[0].headers.get('authorization')).toBe(
      `Basic ${Buffer.from('app_test:s3cret').toString('base64')}`,
    )
    await q.lake('checkout-errors')
    expect(calls[1].url).toBe('https://cms.test/d/v1/acme/main/lake/checkout-errors?locale=en-US')
    await createClient(testConfig({ fetch })).lake('checkout.v2')
    expect(calls[2].url).toBe('https://cms.test/d/v1/acme/main/lake/checkout.v2')
  })

  it('refuses a bad name before any request', async () => {
    const { fetch, calls } = fakeFetch(answer)
    const q = createClient(testConfig({ fetch }))
    await expect(q.lake('checkout/errors')).rejects.toMatchObject({ code: 'invalid_lake_name' })
    await expect(q.lake('_lakes/checkout-errors')).rejects.toMatchObject({
      code: 'invalid_lake_name',
    })
    expect(calls).toHaveLength(0)
  })

  it('converts assets inside fields and hands _meta back as answered', async () => {
    const { fetch } = fakeFetch(answer)
    const q = createClient(testConfig({ fetch, assets: proxyPublic }))
    const l = await q.lake<CheckoutErrors>('checkout-errors')
    expect(l.fields.banner.image.url).toBe('/media/pub7aaaaaaaaaaaaaaaaaaaaaa')
    expect(l.fields.banner.image.originUrl).toBe(lake.fields.banner.image.url)
    expect(l.fields.expired).toBeNull()
    expect(l._meta).toEqual(lake._meta)
    expect(Object.keys(l.fields)).toEqual(['done', 'cardDeclined', 'banner', 'expired'])
  })

  it('sends If-None-Match on the second read and answers a 304 from the store', async () => {
    const { fetch, calls } = fakeFetch(
      sequence(
        () => jsonResponse(lake, { headers: { etag: 'W/"7"' } }),
        () => new Response(null, { status: 304, headers: { etag: 'W/"7"' } }),
      ),
    )
    const q = createClient(testConfig({ fetch }))
    const first = await q.lake('checkout-errors')
    const second = await q.lake('checkout-errors')
    expect(calls[1].headers.get('if-none-match')).toBe('W/"7"')
    expect(second).toEqual(first)
  })

  it('serves from the store without a request inside the ttl', async () => {
    let now = 0
    const { fetch, calls } = fakeFetch(answer)
    const q = createClient(testConfig({ fetch, cache: { ttl: 60 } }), {
      cache: new ResponseCache(1000, () => now),
    })
    await q.lake('checkout-errors')
    await q.lake('checkout-errors')
    expect(calls).toHaveLength(1)
    now = 61_000
    await q.lake('checkout-errors')
    expect(calls).toHaveLength(2)
    expect(calls[1].headers.get('if-none-match')).toBe('W/"7"')
  })

  it('maps a 404 to NotFoundError and retries a 429', async () => {
    const notFound = fakeFetch(() =>
      jsonResponse({ error: 'not_found', message: 'No.' }, { status: 404 }),
    )
    await expect(
      createClient(testConfig({ fetch: notFound.fetch })).lake('checkout-errors'),
    ).rejects.toBeInstanceOf(NotFoundError)

    const limited = fakeFetch(() =>
      jsonResponse(
        { error: 'rate_limited', message: 'Slow.' },
        { status: 429, headers: { 'retry-after': '0' } },
      ),
    )
    await expect(
      createClient(testConfig({ fetch: limited.fetch, retry: { attempts: 1 } })).lake(
        'checkout-errors',
      ),
    ).rejects.toBeInstanceOf(RateLimitedError)
    expect(limited.calls).toHaveLength(2)
  })

  it('interpolates every string of every field, leaves null null, and leaves the store untouched', async () => {
    const { fetch, calls } = fakeFetch(answer)
    const q = createClient(testConfig({ fetch, cache: { ttl: 60 }, assets: proxyPublic }))
    const a = await q.lake<CheckoutErrors>('checkout-errors', { vars: { user: { name: 'Iegor' } } })
    expect(a.fields.done).toBe('Готово, Iegor')
    expect(a.fields.banner.title).toBe('Hi Iegor')
    expect(a.fields.expired).toBeNull()
    expect(a.fields.banner.image.url).toBe('/media/pub7aaaaaaaaaaaaaaaaaaaaaa')
    const b = await q.lake<CheckoutErrors>('checkout-errors')
    expect(calls).toHaveLength(1)
    expect(b.fields.done).toBe('Готово, {{ user.name }}')
  })

  it('honours missing, naming the lake and the path in fields', async () => {
    const { fetch } = fakeFetch(answer)
    const q = createClient(testConfig({ fetch }))
    await expect(q.lake('checkout-errors', { vars: {}, missing: 'throw' })).rejects.toMatchObject({
      variable: 'user.name',
      key: '_lakes/checkout-errors',
      path: 'done',
    })
    expect(
      (await q.lake<{ done: string }>('checkout-errors', { vars: {}, missing: 'empty' })).fields
        .done,
    ).toBe('Готово, ')
  })

  it('survives a caller mutating a lake it was given', async () => {
    const { fetch, calls } = fakeFetch(answer)
    const q = createClient(testConfig({ fetch, cache: { ttl: 600 } }))
    const first = await q.lake<CheckoutErrors>('checkout-errors')
    first.fields.done = 'mutated'
    // Typed, the field's meta is always there; a caller who removes it anyway does it untyped.
    delete (first._meta.fields as Record<string, unknown>).done
    const second = await q.lake<CheckoutErrors>('checkout-errors')
    expect(calls).toHaveLength(1)
    expect(second.fields.done).toBe(lake.fields.done)
    expect(second._meta.fields.done).toEqual(lake._meta.fields.done)
  })
})

describe('invalidate and lakes', () => {
  it('drops every cached lake on any key, since any copy may sit in any lake', async () => {
    const { fetch, calls } = fakeFetch(answer)
    const q = createClient(testConfig({ fetch, cache: { ttl: 600 } }))
    await q.lake('checkout-errors')
    await q.lake('checkout-errors', { locale: 'de-DE' })
    await q.get('landing/hero')
    expect(calls).toHaveLength(3)
    q.invalidate('common/done')
    await q.lake('checkout-errors')
    await q.lake('checkout-errors', { locale: 'de-DE' })
    await q.get('landing/hero')
    expect(calls).toHaveLength(5)
    q.invalidate()
    await q.lake('checkout-errors')
    expect(calls).toHaveLength(6)
  })

  it('drops the cached lake on the webhook key _lakes/<name> too, as any key does', async () => {
    const { fetch, calls } = fakeFetch(answer)
    const q = createClient(testConfig({ fetch, cache: { ttl: 600 } }))
    await q.lake('checkout-errors')
    await q.lake('checkout-errors')
    expect(calls).toHaveLength(1)
    q.invalidate('_lakes/checkout-errors')
    await q.lake('checkout-errors')
    expect(calls).toHaveLength(2)
  })
})
