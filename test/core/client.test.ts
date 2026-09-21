import { describe, expect, it } from 'vitest'
import { ResponseCache } from '../../src/core/cache.js'
import { createClient } from '../../src/core/client.js'
import { NotFoundError, RateLimitedError, UnauthorizedError } from '../../src/core/errors.js'
import { fakeFetch, jsonResponse, sequence } from '../helpers/fake-fetch.js'
import { testConfig } from '../helpers/config.js'
import { DEFAULTS, type FolderNode } from '../../src/core/types.js'
import document from '../fixtures/document.json' with { type: 'json' }
import listing from '../fixtures/listing.json' with { type: 'json' }

const docFor = (key: string) => ({ ...document, key })

describe('get', () => {
  it('requests the content route with basic auth, locale and refs, and converts assets', async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse(document, { headers: { etag: 'W/"1"' } }))
    const q = createClient(testConfig({ locale: 'en-US', fetch }))
    const doc = await q.get<{ brochure: { url: string; originUrl: string } }>('landing/hero', {
      locale: 'de-DE',
    })
    expect(calls[0].url).toBe(
      'https://cms.test/d/v1/acme/main/content/landing/hero?locale=de-DE&refs=3',
    )
    expect(calls[0].headers.get('authorization')).toBe(
      `Basic ${Buffer.from('app_test:s3cret').toString('base64')}`,
    )
    expect(doc.content.brochure.url).toBe(`/media/${document.content.brochure.id}`)
    expect(doc._meta.version).toBe(4)
  })

  it('refuses a bad key before any request', async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse(document))
    const q = createClient(testConfig({ fetch }))
    await expect(q.get('Bad Key')).rejects.toMatchObject({ code: 'invalid_key' })
    expect(calls).toHaveLength(0)
  })

  it('sends If-None-Match on the second read and answers a 304 from the store', async () => {
    const { fetch, calls } = fakeFetch(
      sequence(
        () => jsonResponse(document, { headers: { etag: 'W/"1"' } }),
        () => new Response(null, { status: 304, headers: { etag: 'W/"1"' } }),
      ),
    )
    const q = createClient(testConfig({ fetch }))
    const first = await q.get('landing/hero')
    const second = await q.get('landing/hero')
    expect(calls[1].headers.get('if-none-match')).toBe('W/"1"')
    expect(second).toEqual(first)
  })

  it('serves from the store without a request inside the ttl', async () => {
    let now = 0
    const { fetch, calls } = fakeFetch(() => jsonResponse(document, { headers: { etag: 'W/"1"' } }))
    const q = createClient(testConfig({ fetch, cache: { ttl: 60 } }), {
      cache: new ResponseCache(1000, () => now),
    })
    await q.get('landing/hero')
    await q.get('landing/hero')
    expect(calls).toHaveLength(1)
    now = 61_000
    await q.get('landing/hero')
    expect(calls).toHaveLength(2)
    expect(calls[1].headers.get('if-none-match')).toBe('W/"1"')
  })

  it('never caches an at= read, in either direction', async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse(document, { headers: { etag: 'W/"1"' } }))
    const q = createClient(testConfig({ fetch, cache: { ttl: 60 } }))
    await q.get('landing/hero', { at: new Date('2026-03-15T00:00:00Z') })
    await q.get('landing/hero', { at: '2026-03-15T00:00:00.000Z' })
    expect(calls).toHaveLength(2)
    expect(calls[0].url).toContain('at=2026-03-15T00%3A00%3A00.000Z')
    expect(calls[1].headers.get('if-none-match')).toBeNull()
  })

  it('never caches a preview read, in either direction, and sends the token', async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse(document, { headers: { etag: 'W/"1"' } }))
    const q = createClient(testConfig({ fetch, cache: { ttl: 60 } }))
    await q.get('landing/hero', { preview: 'qp_abc.def' })
    await q.get('landing/hero', { preview: 'qp_abc.def' })
    expect(calls).toHaveLength(2)
    expect(calls[0].url).toContain('preview=qp_abc.def')
    expect(calls[1].headers.get('if-none-match')).toBeNull()
  })

  it('carries _meta.preview through untouched, once the wire type has it', async () => {
    const previewDoc = { ...document, _meta: { ...document._meta, preview: true } }
    const { fetch } = fakeFetch(() => jsonResponse(previewDoc))
    const q = createClient(testConfig({ fetch }))
    const doc = await q.get('landing/hero', { preview: 'qp_abc.def' })
    expect(doc._meta.preview).toBe(true)
  })

  it('does nothing with the store when it is disabled', async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse(document, { headers: { etag: 'W/"1"' } }))
    const q = createClient(testConfig({ fetch }), { cache: null })
    await q.get('landing/hero')
    await q.get('landing/hero')
    expect(calls).toHaveLength(2)
    expect(calls[1].headers.get('if-none-match')).toBeNull()
  })

  it('maps errors and retries 429 with the secret redacted', async () => {
    const notFound = fakeFetch(() =>
      jsonResponse({ error: 'not_found', message: 'No.' }, { status: 404 }),
    )
    await expect(
      createClient(testConfig({ fetch: notFound.fetch })).get('x'),
    ).rejects.toBeInstanceOf(NotFoundError)

    const denied = fakeFetch(() =>
      jsonResponse({ error: 'unauthorized', message: 'Key s3cret bad' }, { status: 401 }),
    )
    const deniedErr: unknown = await createClient(testConfig({ fetch: denied.fetch }))
      .get('x')
      .catch((e: unknown) => e)
    expect(deniedErr).toBeInstanceOf(UnauthorizedError)
    expect((deniedErr as Error).message).toBe('Key [redacted] bad')

    const limited = fakeFetch(() =>
      jsonResponse(
        { error: 'rate_limited', message: 'Slow.' },
        { status: 429, headers: { 'retry-after': '0' } },
      ),
    )
    await expect(
      createClient(testConfig({ fetch: limited.fetch, retry: { attempts: 1 } })).get('x'),
    ).rejects.toBeInstanceOf(RateLimitedError)
    expect(limited.calls).toHaveLength(2)
  })
})

describe('list and tree', () => {
  it('requests the list route with prefix, depth and tags', async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse(listing))
    const q = createClient(testConfig({ fetch }))
    const got = await q.list('docs/', { depth: 2, tags: ['a', 'b'], locale: 'en-US' })
    expect(calls[0].url).toBe(
      'https://cms.test/d/v1/acme/main/list?prefix=docs%2F&locale=en-US&depth=2&tags=a%2Cb',
    )
    expect(got.items).toHaveLength(3)
  })

  it('requests the list route with a preview token and never caches it', async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse(listing))
    const q = createClient(testConfig({ fetch, cache: { ttl: 60 } }))
    await q.list('docs/', { preview: 'qp_abc.def' })
    await q.list('docs/', { preview: 'qp_abc.def' })
    expect(calls).toHaveLength(2)
    expect(calls[0].url).toBe(
      'https://cms.test/d/v1/acme/main/list?prefix=docs%2F&preview=qp_abc.def',
    )
    expect(calls[1].headers.get('if-none-match')).toBeNull()
  })

  it('lists the whole environment with no prefix parameter', async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse({ ...listing, prefix: '' }))
    await createClient(testConfig({ fetch })).list()
    expect(calls[0].url).toBe('https://cms.test/d/v1/acme/main/list')
  })

  it('lists the singletons folder, which delivery serves', async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse({ ...listing, prefix: '_singletons/' }))
    const q = createClient(testConfig({ fetch }))
    await q.list('_singletons/')
    expect(new URL(calls[0].url).searchParams.get('prefix')).toBe('_singletons/')
  })

  it('nests folders and items into a tree ordered by order then path', async () => {
    const { fetch } = fakeFetch(() => jsonResponse(listing))
    const tree = await createClient(testConfig({ fetch })).tree('docs/')
    expect(tree.path).toBe('docs')
    expect(tree.title).toBe('Docs')
    expect(tree.items.map((i) => i.key)).toEqual(['docs/intro'])
    expect(tree.children.map((c) => c.path)).toEqual(['docs/reference', 'docs/guides'])
    expect(tree.children[0].items[0].key).toBe('docs/reference/api')
    expect(tree.children[1].description).toBeNull()
  })

  it('asks for every level below the prefix unless told a depth', async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse(listing))
    const q = createClient(testConfig({ fetch }))
    await q.tree('docs/')
    expect(calls[0].url).toContain('depth=10')
    await q.tree('docs/', { depth: 2 })
    expect(calls[1].url).toContain('depth=2')
  })

  it('lists a folder ten levels down in turn, which one listing cannot see past', async () => {
    const deep = 'docs/a/b/c/d/e/f/g/h/i/j/'
    const { fetch, calls } = fakeFetch((url) =>
      jsonResponse(
        url.searchParams.get('prefix') === deep
          ? {
              ...listing,
              prefix: deep,
              folder: { title: 'J', description: null, order: null },
              folders: [],
              items: [{ ...listing.items[0], key: `${deep}k` }],
            }
          : {
              ...listing,
              folders: [{ title: null, description: null, order: null, path: deep }],
              items: [],
            },
      ),
    )
    const q = createClient(testConfig({ fetch }))
    const tree = await q.tree('docs/')
    const at = (path: string): FolderNode | undefined => {
      const find = (node: FolderNode): FolderNode | undefined =>
        node.path === path ? node : node.children.map(find).find(Boolean)
      return find(tree)
    }
    expect(calls.map((c) => new URL(c.url).searchParams.get('prefix'))).toEqual(['docs/', deep])
    expect(at('docs/a/b/c/d/e/f/g/h/i/j')?.items.map((i) => i.key)).toEqual([`${deep}k`])
    expect(at('docs/a/b/c/d/e/f/g/h/i/j')?.title).toBe('J')
    expect(at('docs/a')?.children.map((c) => c.path)).toEqual(['docs/a/b'])
  })

  it('told a depth, lists once and nests what that listing held', async () => {
    const deep = 'docs/a/b/c/d/e/f/g/h/i/j/'
    const { fetch, calls } = fakeFetch(() =>
      jsonResponse({
        ...listing,
        folders: [{ title: null, description: null, order: null, path: deep }],
        items: [listing.items[0]],
      }),
    )
    const tree = await createClient(testConfig({ fetch })).tree('docs/', { depth: 10 })
    expect(calls).toHaveLength(1)
    expect(tree.items.map((i) => i.key)).toEqual(['docs/intro'])
  })

  it('gives every node a path without a trailing slash, the root included', async () => {
    const { fetch } = fakeFetch(() => jsonResponse(listing))
    const q = createClient(testConfig({ fetch }))
    const tree = await q.tree('docs/')
    const paths = (node: FolderNode): string[] => [node.path, ...node.children.flatMap(paths)]
    for (const path of paths(tree)) expect(path.endsWith('/')).toBe(false)
    expect(paths(tree)).toEqual(['docs', 'docs/reference', 'docs/guides'])
  })

  it('answers the whole environment with an empty root path', async () => {
    const whole = {
      ...listing,
      prefix: '',
      folder: null,
      folders: [{ title: 'Docs', description: null, order: 1, path: 'docs/' }],
      items: [{ ...listing.items[0], key: 'intro' }],
    }
    const { fetch } = fakeFetch(() => jsonResponse(whole))
    const tree = await createClient(testConfig({ fetch })).tree('')
    expect(tree.path).toBe('')
    expect(tree.title).toBeNull()
    expect(tree.items.map((i) => i.key)).toEqual(['intro'])
    expect(tree.children.map((c) => c.path)).toEqual(['docs'])
  })

  it('never makes a node its own child when a folder sits outside the prefix', async () => {
    const stray = {
      ...listing,
      folders: [
        ...listing.folders,
        { title: 'Other', description: null, order: 3, path: 'other/' },
      ],
    }
    const { fetch } = fakeFetch(() => jsonResponse(stray))
    const tree = await createClient(testConfig({ fetch })).tree('docs/')
    const seen = new Set<FolderNode>()
    const walkTree = (node: FolderNode) => {
      expect(seen.has(node)).toBe(false)
      seen.add(node)
      for (const child of node.children) {
        expect(child).not.toBe(node)
        walkTree(child)
      }
    }
    walkTree(tree)
    // The stray folder has no place under `docs/`, so it is simply dropped.
    expect([...seen].map((n) => n.path)).toEqual(['docs', 'docs/reference', 'docs/guides'])
  })
})

describe('walk', () => {
  it('yields every item with its document in listing order, at most `concurrency` in flight', async () => {
    let inFlight = 0
    let peak = 0
    const { fetch } = fakeFetch(async (url) => {
      if (url.pathname.endsWith('/list')) return jsonResponse(listing)
      inFlight++
      peak = Math.max(peak, inFlight)
      await new Promise((r) => setTimeout(r, 5))
      inFlight--
      return jsonResponse(docFor(decodeURIComponent(url.pathname.split('/content/')[1])))
    })
    const q = createClient(testConfig({ fetch }))
    const keys: string[] = []
    for await (const { item, document } of q.walk('docs/', { concurrency: 2 })) {
      expect(document.key).toBe(item.key)
      keys.push(item.key)
    }
    expect(keys).toEqual(['docs/intro', 'docs/guides/start', 'docs/reference/api'])
    expect(peak).toBeLessThanOrEqual(2)
  })

  it('threads a preview token to every listing and read it makes', async () => {
    const { fetch, calls } = fakeFetch((url) =>
      url.pathname.endsWith('/list') ? jsonResponse(listing) : jsonResponse(document),
    )
    const q = createClient(testConfig({ fetch, cache: { ttl: 60 } }))
    for await (const entry of q.walk('docs/', { preview: 'qp_abc.def' })) void entry
    const listCalls = calls.filter((c) => c.url.includes('/list'))
    const contentCalls = calls.filter((c) => c.url.includes('/content/'))
    expect(listCalls.length).toBeGreaterThan(0)
    expect(contentCalls.length).toBeGreaterThan(0)
    for (const call of [...listCalls, ...contentCalls]) {
      expect(call.url).toContain('preview=qp_abc.def')
    }
  })

  it('asks the listing for every level below the prefix unless told a depth', async () => {
    const { fetch, calls } = fakeFetch((url) =>
      url.pathname.endsWith('/list')
        ? jsonResponse({ ...listing, items: [] })
        : jsonResponse(document),
    )
    const q = createClient(testConfig({ fetch }))
    for await (const entry of q.walk('docs/')) void entry
    expect(calls[0].url).toContain('depth=10')
    for await (const entry of q.walk('docs/', { depth: 2 })) void entry
    expect(calls[1].url).toContain('depth=2')
  })

  it('lists a folder ten levels down in turn, which one listing cannot see past', async () => {
    const deep = 'docs/a/b/c/d/e/f/g/h/i/j/'
    const { fetch, calls } = fakeFetch((url) => {
      if (!url.pathname.endsWith('/list')) {
        return jsonResponse(docFor(decodeURIComponent(url.pathname.split('/content/')[1])))
      }
      // The CMS reports a folder at the depth limit and drops the items under it.
      return jsonResponse(
        url.searchParams.get('prefix') === deep
          ? {
              ...listing,
              prefix: deep,
              folders: [],
              items: [{ ...listing.items[0], key: `${deep}k` }],
            }
          : {
              ...listing,
              folders: [{ title: null, description: null, order: null, path: deep }],
              items: [],
            },
      )
    })
    const q = createClient(testConfig({ fetch }))
    const listed = () =>
      calls
        .filter((c) => c.url.includes('/list'))
        .map((c) => new URL(c.url).searchParams.get('prefix'))

    const keys: string[] = []
    for await (const { item } of q.walk('docs/')) keys.push(item.key)
    expect(keys).toEqual([`${deep}k`])
    expect(listed()).toEqual(['docs/', deep])
  })

  it('told a depth, lists once and yields what that listing held', async () => {
    const deep = 'docs/a/b/c/d/e/f/g/h/i/j/'
    const { fetch, calls } = fakeFetch((url) => {
      if (!url.pathname.endsWith('/list')) {
        return jsonResponse(docFor(decodeURIComponent(url.pathname.split('/content/')[1])))
      }
      // The same folder at the boundary, and one item of the listing's own.
      return jsonResponse({
        ...listing,
        folders: [{ title: null, description: null, order: null, path: deep }],
        items: [listing.items[0]],
      })
    })
    const q = createClient(testConfig({ fetch }))
    const keys: string[] = []
    for await (const { item } of q.walk('docs/', { depth: 10 })) keys.push(item.key)
    expect(keys).toEqual(['docs/intro'])
    expect(calls.filter((c) => c.url.includes('/list'))).toHaveLength(1)
  })

  it('keeps at most `concurrency` documents pending, releasing each once yielded', async () => {
    // Every document body is large; with concurrency 1 the generator may hold
    // one at a time. The fake counts bodies handed out minus bodies yielded.
    let outstanding = 0
    let peakOutstanding = 0
    const { fetch } = fakeFetch((url) => {
      if (url.pathname.endsWith('/list')) return jsonResponse(listing)
      outstanding++
      peakOutstanding = Math.max(peakOutstanding, outstanding)
      return jsonResponse(document)
    })
    const q = createClient(testConfig({ fetch }))
    for await (const entry of q.walk('docs/', { concurrency: 1 })) {
      outstanding--
      void entry
    }
    expect(peakOutstanding).toBeLessThanOrEqual(2) // the one yielded plus the one started for it
  })

  it('stops at the first failing document and rethrows it', async () => {
    const { fetch } = fakeFetch((url) => {
      if (url.pathname.endsWith('/list')) return jsonResponse(listing)
      if (url.pathname.includes('guides'))
        return jsonResponse({ error: 'not_found', message: 'gone' }, { status: 404 })
      return jsonResponse(document)
    })
    const q = createClient(testConfig({ fetch }))
    const seen: string[] = []
    await expect(async () => {
      for await (const entry of q.walk('docs/')) seen.push(entry.item.key)
    }).rejects.toBeInstanceOf(NotFoundError)
    expect(seen).toEqual(['docs/intro'])
  })
})

describe('invalidate', () => {
  it('drops one key at every locale and depth, or everything', async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse(document, { headers: { etag: 'W/"1"' } }))
    const q = createClient(testConfig({ fetch, cache: { ttl: 600 } }))
    await q.get('landing/hero')
    await q.get('landing/hero', { locale: 'de-DE' })
    await q.get('landing/hero-2')
    q.invalidate('landing/hero')
    await q.get('landing/hero')
    await q.get('landing/hero-2')
    expect(calls).toHaveLength(4)
    q.invalidate()
    await q.get('landing/hero-2')
    expect(calls).toHaveLength(5)
  })
})

describe('the store hands out copies', () => {
  it('survives a caller mutating a document it was given', async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse(document, { headers: { etag: 'W/"1"' } }))
    const q = createClient(testConfig({ fetch, cache: { ttl: 600 } }))
    const first = await q.get<{ title: string }>('landing/hero')
    first._meta.refs.push({ path: 'extra', key: 'components/extra', missing: true })
    first.content.title = 'mutated'
    const second = await q.get<{ title: string }>('landing/hero')
    expect(calls).toHaveLength(1)
    expect(second._meta.refs).toHaveLength(1)
    expect(second.content.title).toBe(document.content.title)
  })

  it('survives a caller mutating a listing it was given', async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse(listing))
    const q = createClient(testConfig({ fetch, cache: { ttl: 600 } }))
    const first = await q.list('docs/')
    first.items.length = 0
    first.folders[0].title = 'mutated'
    const second = await q.list('docs/')
    expect(calls).toHaveLength(1)
    expect(second.items).toHaveLength(3)
    expect(second.folders[0].title).toBe('Guides')
  })

  it('survives a caller mutating a tree it was given', async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse(listing))
    const q = createClient(testConfig({ fetch, cache: { ttl: 600 } }))
    const tree = await q.tree('docs/')
    tree.items[0].title = 'mutated'
    tree.items.length = 0
    // The same listing the tree was built from: a tree asks for `WALK_DEPTH`.
    const after = await q.list('docs/', { depth: 10 })
    expect(calls).toHaveLength(1)
    expect(after.items).toHaveLength(3)
    expect(after.items[0].title).toBe('Intro')
  })

  it('does not share a document across a 304 either', async () => {
    const { fetch } = fakeFetch(
      sequence(
        () => jsonResponse(document, { headers: { etag: 'W/"1"' } }),
        () => new Response(null, { status: 304, headers: { etag: 'W/"1"' } }),
      ),
    )
    const q = createClient(testConfig({ fetch }))
    const first = await q.get('landing/hero')
    first._meta.fallbacks.push('mutated')
    const second = await q.get('landing/hero')
    expect(second._meta.fallbacks).toEqual(document._meta.fallbacks)
  })
})

describe('config on the client', () => {
  it('keeps the key readable but out of every serialisation', () => {
    const q = createClient(testConfig())
    expect(q.config.key.secret).toBe('s3cret')
    expect(q.config.key.id).toBe('app_test')
    expect(JSON.stringify(q.config)).not.toContain('s3cret')
    expect(Object.keys(q.config)).not.toContain('key')
    expect(JSON.stringify(q.config)).toContain('https://cms.test')
  })
})

describe('renderMarkdown and assets.resolveMarkdownUrl', () => {
  const id = 'a2b3c4d5e6f7g2h3i4j5k6l7m2'
  const path = `/d/v1/acme-main/assets/${id}`

  it('answers the site’s own proxy path when public files are proxied', () => {
    const q = createClient(testConfig({ assets: { ...DEFAULTS.assets, proxyPublic: true } }))
    expect(q.assets.resolveMarkdownUrl({ id, path })).toBe(`/media/${id}`)
  })

  it('answers the CMS this client reads from otherwise, trailing slash and all', () => {
    const q = createClient(testConfig())
    expect(q.assets.resolveMarkdownUrl({ id, path })).toBe(`https://cms.test${path}`)
    const trailing = createClient(testConfig({ apiUrl: 'https://cms.test/' }))
    expect(trailing.assets.resolveMarkdownUrl({ id, path })).toBe(`https://cms.test${path}`)
  })

  it('answers the CMS in signed mode, where there is no proxy to send a public file through', () => {
    const q = createClient(
      testConfig({ assets: { ...DEFAULTS.assets, mode: 'signed', proxyPublic: true } }),
    )
    expect(q.assets.resolveMarkdownUrl({ id, path })).toBe(`https://cms.test${path}`)
  })

  it('renders a body with that resolver already filled in', async () => {
    const q = createClient(testConfig({ assets: { ...DEFAULTS.assets, proxyPublic: true } }))
    expect(await q.renderMarkdown(`![Hero](${path})`)).toContain(`src="/media/${id}"`)
    const origin = createClient(testConfig())
    expect(await origin.renderMarkdown(`![Hero](${path})`)).toContain(
      `src="https://cms.test${path}"`,
    )
  })

  it('takes the caller’s options, which override the resolver it filled in', async () => {
    const q = createClient(testConfig())
    const html = await q.renderMarkdown(`## Heading\n\n![Hero](${path})`, {
      headingIds: true,
      resolveAssetUrl: ({ id }) => `/cdn/${id}`,
    })
    expect(html).toContain('<h2 id="heading">')
    expect(html).toContain(`src="/cdn/${id}"`)
  })
})

const results = {
  hits: [
    {
      key: 'docs/cms/publishing',
      title: 'Publishing',
      heading: 'Promoting an environment',
      anchor: 'promoting-an-environment',
      snippet: '…before a promotion…',
      score: 3.75,
      locale: 'en-US',
    },
  ],
  total: 1,
  _meta: { q: 'promotion', locale: 'en-US', limit: 10, offset: 0 },
}

describe('search', () => {
  it('builds the URL with every parameter that changes the answer', async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse(results))
    const q = createClient(testConfig({ locale: 'en-US', fetch }))
    const answer = await q.search('promotion', {
      locale: 'de-DE',
      prefix: 'docs/',
      tags: ['guide', 'beta'],
      limit: 5,
      offset: 5,
    })
    expect(calls[0].url).toBe(
      'https://cms.test/d/v1/acme/main/search?q=promotion&locale=de-DE&prefix=docs%2F&tags=guide%2Cbeta&limit=5&offset=5',
    )
    expect(answer.hits[0].anchor).toBe('promoting-an-environment')
  })

  it('falls back to the configured locale and sends nothing it was not given', async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse(results))
    const q = createClient(testConfig({ locale: 'en-US', fetch }))
    await q.search('promotion')
    expect(calls[0].url).toBe('https://cms.test/d/v1/acme/main/search?q=promotion&locale=en-US')
  })

  it('refuses a bad prefix before any request', async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse(results))
    const q = createClient(testConfig({ fetch }))
    await expect(q.search('promotion', { prefix: 'docs' })).rejects.toMatchObject({
      code: 'invalid_prefix',
    })
    expect(calls).toHaveLength(0)
  })

  it('caches an answer under its URL, so a repeated question does not fetch', async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse(results))
    // A ttl, because a store with none revalidates every read: what is asserted
    // here is that the URL is the key, not that the default caches anything.
    const q = createClient(testConfig({ fetch, cache: { ttl: 600 } }), {
      cache: new ResponseCache(),
    })
    await q.search('promotion')
    await q.search('promotion')
    expect(calls).toHaveLength(1)
  })

  it('answers a fresh copy each time, so a caller sorting hits cannot corrupt the store', async () => {
    const { fetch } = fakeFetch(() => jsonResponse(results))
    const q = createClient(testConfig({ fetch, cache: { ttl: 600 } }), {
      cache: new ResponseCache(),
    })
    const first = await q.search('promotion')
    first.hits.length = 0
    expect((await q.search('promotion')).hits).toHaveLength(1)
  })
})
