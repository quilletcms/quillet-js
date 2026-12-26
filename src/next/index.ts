import { createAssetHandler, type AssetHandler } from '../core/asset-handler.js'
import { createClient, type QuilletClient } from '../core/client.js'
import type { Transport } from '../core/types.js'
import { loadConfig, type ConfigOverrides, type LoadOptions } from '../node/config.js'
import { configuredSnapshot } from '../node/snapshot.js'

type NextInit = RequestInit & { next?: { tags?: string[]; revalidate?: number | false } }

export interface NextOptions extends LoadOptions {
  /**
   * Seconds Next keeps a read in its data cache before fetching again; `false`
   * keeps it until `revalidateTag`. Next 15 caches nothing unless told, so this
   * is what makes the data cache the cache. Default 60.
   */
  revalidate?: number | false
}

interface Routes {
  content: string
  list: string
  search: string
  lake: string
}

/**
 * The four cacheable routes, spelled out in full.
 *
 * Anchoring on the whole prefix rather than on `/content/` or `/lake/` anywhere
 * in the path is what keeps a project named `content` or `lake` from making the
 * asset bytes route, `/d/v1/<project>/assets/<id>`, look like a read — which
 * would put a private file's bytes in Next's data cache under a nonsense tag.
 */
function routesFor(project: string, env: string): Routes {
  const root = `/d/v1/${project}/${env}`
  return {
    content: `${root}/content/`,
    list: `${root}/list`,
    search: `${root}/search`,
    lake: `${root}/lake/`,
  }
}

/** A document read, a listing, a search or a lake — the four answers worth storing, and the four that are JSON. */
function isRead(url: URL, routes: Routes): boolean {
  return (
    url.pathname.startsWith(routes.content) ||
    url.pathname === routes.list ||
    url.pathname === routes.search ||
    url.pathname.startsWith(routes.lake)
  )
}

/** `quillet`, the project and environment, and the key, list prefix, search or lake the URL names (spec §8). */
export function tagsFor(url: URL, project: string, env: string): string[] {
  const base = ['quillet', `quillet:${project}/${env}`]
  const routes = routesFor(project, env)
  if (url.pathname.startsWith(routes.content))
    return [...base, `quillet:${decodeURIComponent(url.pathname.slice(routes.content.length))}`]
  if (url.pathname === routes.list)
    return [...base, `quillet:list:${url.searchParams.get('prefix') ?? ''}`]
  // One tag for *every* query rather than one per query string: the queries are
  // unbounded and a site cannot enumerate them to revalidate, while what
  // invalidates all of them is the same event. A site's webhook endpoint calls
  // `revalidateTag('quillet:search:<project>/<env>')` on any
  // `content.published`, `content.unpublished` or `content.deleted` envelope.
  if (url.pathname === routes.search) return [...base, `quillet:search:${project}/${env}`]
  // A lake is tagged by name, and also with one tag every lake in the
  // environment shares: a webhook envelope names the copy that changed, and a
  // site cannot work out which lakes hold it. A site's webhook endpoint calls
  // `revalidateTag('quillet:lakes:<project>/<env>')` on any `content.published`,
  // `content.unpublished` or `content.deleted` envelope.
  if (url.pathname.startsWith(routes.lake))
    return [
      ...base,
      `quillet:lake:${decodeURIComponent(url.pathname.slice(routes.lake.length))}`,
      `quillet:lakes:${project}/${env}`,
    ]
  return base
}

/**
 * Wraps a fetch so Next's data cache stores every content read, listing, search
 * and lake read for `revalidate` seconds under its tags.
 *
 * Nothing else goes in. The same fetch carries the asset proxy's byte
 * requests, and those must not be stored: the data cache would hold a private
 * file's bytes where a later reader could be served them, it caps what it
 * keeps, and it cannot represent a `Range` answer or a 304 faithfully. So an
 * asset request — and a pinned `at=` read, which asks for one instant and
 * would be wrong the moment it were reused — is fetched `no-store`, with no
 * `next` at all.
 */
export function withNextCache(
  fetchImpl: typeof fetch,
  project: string,
  env: string,
  revalidate: number | false = 60,
): typeof fetch {
  const routes = routesFor(project, env)
  return ((input: RequestInfo | URL, init: NextInit = {}) => {
    const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const url = new URL(href)
    const { next: caller, ...rest } = init
    if (!isRead(url, routes) || url.searchParams.has('at') || url.searchParams.has('preview')) {
      return fetchImpl(input, { ...rest, cache: 'no-store' })
    }
    // Typed as NextInit rather than passed as a literal: `next` is Next's own
    // addition to RequestInit, which the DOM types this package builds against
    // do not know about.
    const cached: NextInit = {
      ...rest,
      next: { ...caller, tags: tagsFor(url, project, env), revalidate },
    }
    return fetchImpl(input, cached)
  }) as typeof fetch
}

/**
 * A client for the App Router: config and `fallback.snapshot` as `quillet()`
 * loads them, Next's fetch cache doing the caching (the in-memory store is off,
 * so two layers never disagree), every read tagged for `revalidateTag`.
 */
export function quilletNext(
  overrides: ConfigOverrides = {},
  options: NextOptions = {},
): QuilletClient {
  const { revalidate = 60, ...load } = options
  const config = loadConfig(overrides, load)
  const base = config.fetch ?? globalThis.fetch
  return createClient(
    {
      ...config,
      cache: { ttl: 0 },
      fetch: withNextCache(base, config.project, config.env, revalidate),
    },
    // No signal reaches Next's fetch: Next reads one as an opt-out of its request
    // memoization. The timeout still holds; a request that runs out finishes in
    // the background. The snapshot is loaded as `quillet()` loads it.
    { cache: null, signal: false, snapshot: configuredSnapshot(config, load.cwd) },
  )
}

/** `export const { GET, HEAD } = assetRoute(q)` in `app/<assets.path>/[id]/route.ts`. */
export function assetRoute(source: Transport): { GET: AssetHandler; HEAD: AssetHandler } {
  const handle = createAssetHandler(source)
  return { GET: handle, HEAD: handle }
}

export type { NextOptions as QuilletNextOptions }
