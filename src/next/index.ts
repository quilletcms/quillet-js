import { createAssetHandler, type AssetHandler } from '../core/asset-handler.js'
import { createClient, type QuilletClient } from '../core/client.js'
import type { Transport } from '../core/types.js'
import { loadConfig, type ConfigOverrides, type LoadOptions } from '../node/config.js'

type NextInit = RequestInit & { next?: { tags?: string[]; revalidate?: number | false } }

export interface NextOptions extends LoadOptions {
  /**
   * Seconds Next keeps a read in its data cache before fetching again; `false`
   * keeps it until `revalidateTag`. Next 15 caches nothing unless told, so this
   * is what makes the data cache the cache. Default 60.
   */
  revalidate?: number | false
}

/** `quillet`, the project and environment, and the key or list prefix the URL names (spec §8). */
export function tagsFor(url: URL, project: string, env: string): string[] {
  const base = ['quillet', `quillet:${project}/${env}`]
  const marker = '/content/'
  const at = url.pathname.indexOf(marker)
  if (at !== -1)
    return [...base, `quillet:${decodeURIComponent(url.pathname.slice(at + marker.length))}`]
  if (url.pathname.endsWith('/list'))
    return [...base, `quillet:list:${url.searchParams.get('prefix') ?? ''}`]
  return base
}

/**
 * Wraps a fetch so Next's data cache stores every read for `revalidate`
 * seconds under its tags, and never stores a pinned `at=` read.
 */
export function withNextCache(
  fetchImpl: typeof fetch,
  project: string,
  env: string,
  revalidate: number | false = 60,
): typeof fetch {
  return ((input: RequestInfo | URL, init: NextInit = {}) => {
    const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const url = new URL(href)
    if (url.searchParams.has('at')) return fetchImpl(input, { ...init, cache: 'no-store' })
    // Typed as NextInit rather than passed as a literal: `next` is Next's own
    // addition to RequestInit, which the DOM types this package builds against
    // do not know about.
    const cached: NextInit = {
      ...init,
      next: { ...init.next, tags: tagsFor(url, project, env), revalidate },
    }
    return fetchImpl(input, cached)
  }) as typeof fetch
}

/**
 * A client for the App Router: config as `quillet()` loads it, Next's fetch
 * cache doing the caching (the in-memory store is off, so two layers never
 * disagree), every read tagged for `revalidateTag`.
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
    { cache: null },
  )
}

/** `export const { GET, HEAD } = assetRoute(q)` in `app/<assets.path>/[id]/route.ts`. */
export function assetRoute(source: Transport): { GET: AssetHandler; HEAD: AssetHandler } {
  const handle = createAssetHandler(source)
  return { GET: handle, HEAD: handle }
}

export type { NextOptions as QuilletNextOptions }
