import { describe, expect, it } from 'vitest'
import { createAssetHandler } from '../../src/core/asset-handler.js'
import type { Transport } from '../../src/core/types.js'
import { fakeFetch } from '../helpers/fake-fetch.js'
import { testConfig } from '../helpers/config.js'

const ID = 'prv7bbbbbbbbbbbbbbbbbbbbbb'
const PUBLIC_CACHE = 'public, max-age=31536000, immutable'

function bytes(body: string, init: { status?: number; headers?: Record<string, string> } = {}) {
  return new Response(body, {
    status: init.status ?? 200,
    headers: {
      'content-type': 'image/png',
      'content-length': String(body.length),
      etag: '"sha"',
      'accept-ranges': 'bytes',
      'content-disposition': 'inline; filename="hero.png"',
      'x-content-type-options': 'nosniff',
      'cache-control': 'private, max-age=3600',
      'x-upstream-only': 'never forwarded',
      ...init.headers,
    },
  })
}

function setup(upstream: (url: URL, init: RequestInit) => Response, overrides = {}) {
  const { fetch, calls } = fakeFetch(upstream)
  const source: Transport = { config: testConfig(overrides), fetch }
  const logs: string[] = []
  const handle = createAssetHandler(source, { log: (m) => logs.push(m) })
  return { handle, calls, logs }
}

describe('createAssetHandler', () => {
  it('fetches the bytes route with the key, forwarding w, f, Range and If-None-Match', async () => {
    const { handle, calls } = setup(() => bytes('png'))
    const res = await handle(
      new Request(`https://site.test/media/${ID}?w=640&f=webp&other=1`, {
        headers: { range: 'bytes=0-1', 'if-none-match': '"sha"' },
      }),
    )
    expect(res.status).toBe(200)
    expect(calls[0].url).toBe(`https://cms.test/d/v1/acme/assets/${ID}?w=640&f=webp`)
    expect(calls[0].headers.get('authorization')).toBe(
      `Basic ${Buffer.from('app_test:s3cret').toString('base64')}`,
    )
    expect(calls[0].headers.get('range')).toBe('bytes=0-1')
    expect(calls[0].headers.get('if-none-match')).toBe('"sha"')
  })

  it('forwards If-Range, which a resumed download sends with its Range', async () => {
    const { handle, calls } = setup(() =>
      bytes('ng', { status: 206, headers: { 'content-range': 'bytes 1-2/3' } }),
    )
    const res = await handle(
      new Request(`https://site.test/media/${ID}`, {
        headers: { range: 'bytes=1-2', 'if-range': '"sha"' },
      }),
    )
    expect(res.status).toBe(206)
    expect(calls[0].headers.get('if-range')).toBe('"sha"')
    expect(calls[0].headers.get('range')).toBe('bytes=1-2')
  })

  it('answers a 304 without a Content-Length, since it carries no body', async () => {
    const { handle } = setup(
      () =>
        new Response(null, {
          status: 304,
          headers: { etag: '"sha"', 'content-length': '9', 'content-type': 'image/png' },
        }),
    )
    const res = await handle(
      new Request(`https://site.test/media/${ID}`, { headers: { 'if-none-match': '"sha"' } }),
    )
    expect(res.status).toBe(304)
    expect(res.headers.get('etag')).toBe('"sha"')
    expect(res.headers.get('content-length')).toBeNull()
    expect(res.body).toBeNull()
  })

  it('forwards the serving headers, rewrites Cache-Control to private, and streams the body', async () => {
    const { handle } = setup(() => bytes('png-bytes'))
    const res = await handle(new Request(`https://site.test/media/${ID}`))
    expect(res.headers.get('content-type')).toBe('image/png')
    expect(res.headers.get('content-length')).toBe('9')
    expect(res.headers.get('etag')).toBe('"sha"')
    expect(res.headers.get('accept-ranges')).toBe('bytes')
    expect(res.headers.get('content-disposition')).toBe('inline; filename="hero.png"')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(res.headers.get('cache-control')).toBe('private, max-age=300')
    expect(res.headers.get('x-upstream-only')).toBeNull()
    expect(await res.text()).toBe('png-bytes')
  })

  it('forwards the Content-Security-Policy the CMS puts on an SVG', async () => {
    const csp = "default-src 'none'; style-src 'unsafe-inline'; sandbox"
    const { handle } = setup(() =>
      bytes('<svg/>', {
        headers: { 'content-type': 'image/svg+xml', 'content-security-policy': csp },
      }),
    )
    const res = await handle(new Request(`https://site.test/media/${ID}`))
    expect(res.headers.get('content-security-policy')).toBe(csp)
  })

  it('uses the configured maxAge, and forwards a public upstream Cache-Control as it is', async () => {
    const a = setup(() => bytes('x'), {
      assets: { mode: 'proxy', path: '/media', proxyPublic: true, maxAge: 60 },
    })
    expect(
      (await a.handle(new Request(`https://site.test/media/${ID}`))).headers.get('cache-control'),
    ).toBe('private, max-age=60')
    const b = setup(() => bytes('x', { headers: { 'cache-control': PUBLIC_CACHE } }))
    expect(
      (await b.handle(new Request(`https://site.test/media/${ID}`))).headers.get('cache-control'),
    ).toBe(PUBLIC_CACHE)
  })

  it('passes 206, 304 and 416 through with their headers', async () => {
    const partial = setup(() =>
      bytes('ab', { status: 206, headers: { 'content-range': 'bytes 0-1/9' } }),
    )
    const res206 = await partial.handle(
      new Request(`https://site.test/media/${ID}`, { headers: { range: 'bytes=0-1' } }),
    )
    expect(res206.status).toBe(206)
    expect(res206.headers.get('content-range')).toBe('bytes 0-1/9')
    const same = setup(() => new Response(null, { status: 304, headers: { etag: '"sha"' } }))
    const res304 = await same.handle(
      new Request(`https://site.test/media/${ID}`, { headers: { 'if-none-match': '"sha"' } }),
    )
    expect(res304.status).toBe(304)
    expect(res304.headers.get('etag')).toBe('"sha"')
    const bad = setup(
      () => new Response(null, { status: 416, headers: { 'content-range': 'bytes */9' } }),
    )
    expect((await bad.handle(new Request(`https://site.test/media/${ID}`))).status).toBe(416)
  })

  it('answers HEAD with headers and no body', async () => {
    const { handle, calls } = setup(() => bytes('png'))
    const res = await handle(new Request(`https://site.test/media/${ID}`, { method: 'HEAD' }))
    expect(calls[0].method).toBe('HEAD')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/png')
    expect(res.body).toBeNull()
  })

  it('hides 401, 403 and 404 behind a bare 404', async () => {
    for (const status of [401, 403, 404]) {
      const { handle } = setup(() => new Response('{"error":"x","message":"y"}', { status }))
      const res = await handle(new Request(`https://site.test/media/${ID}`))
      expect(res.status).toBe(404)
      expect(res.headers.get('cache-control')).toBe('no-store')
      expect(await res.text()).toBe('')
    }
  })

  it('answers 502 for any other upstream status and logs each status once', async () => {
    const { handle, logs } = setup(() => new Response('boom', { status: 503 }))
    expect((await handle(new Request(`https://site.test/media/${ID}`))).status).toBe(502)
    expect((await handle(new Request(`https://site.test/media/${ID}`))).status).toBe(502)
    expect(logs).toHaveLength(1)
    expect(logs[0]).toContain('503')
  })

  it('answers 502 when the upstream fetch throws', async () => {
    const { handle } = setup(() => {
      throw new TypeError('fetch failed')
    })
    expect((await handle(new Request(`https://site.test/media/${ID}`))).status).toBe(502)
  })

  it('refuses a malformed id, another path, or another method without calling upstream', async () => {
    const { handle, calls } = setup(() => bytes('x'))
    expect((await handle(new Request('https://site.test/media/not-an-id'))).status).toBe(404)
    expect((await handle(new Request(`https://site.test/other/${ID}`))).status).toBe(404)
    expect((await handle(new Request(`https://site.test/media/${ID}/extra`))).status).toBe(404)
    expect(
      (await handle(new Request(`https://site.test/media/${ID}`, { method: 'POST' }))).status,
    ).toBe(405)
    expect(calls).toHaveLength(0)
  })

  it('mounts at the configured path', async () => {
    const { handle, calls } = setup(() => bytes('x'), {
      assets: { mode: 'proxy', path: '/files', proxyPublic: false, maxAge: 300 },
    })
    expect((await handle(new Request(`https://site.test/files/${ID}`))).status).toBe(200)
    expect(calls).toHaveLength(1)
  })
})
