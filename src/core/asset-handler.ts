import { basicAuth } from './auth.js'
import { ASSET_ID_PATTERN } from './body.js'
import type { Transport } from './types.js'

export type AssetHandler = (request: Request) => Promise<Response>

/** The serving headers a reader is allowed to see (spec §5.3). */
const FORWARDED = [
  'content-type',
  'content-length',
  'content-range',
  'accept-ranges',
  'etag',
  'content-disposition',
  'x-content-type-options',
  // The CMS sets this on an SVG so that a script inside it cannot run on the
  // reader's origin. Proxied onto the site's own origin, that matters more.
  'content-security-policy',
] as const

const PASS_THROUGH = new Set([200, 206, 304, 416])
/** The reader learns nothing about why: no right to the file and no such file look the same. */
const HIDDEN = new Set([401, 403, 404])

const bare = (status: number, headers: Record<string, string> = {}) =>
  new Response(null, { status, headers: { 'cache-control': 'no-store', ...headers } })

/**
 * Streams an asset from Quillet to a reader of the site, so the reader never
 * sees Quillet's host, a token or a storage URL. Authenticates upstream with the
 * delivery key (spec §5.4). Deciding whether *this reader* may see the file is
 * the caller's job, before the handler is invoked.
 */
export function createAssetHandler(
  source: Transport,
  options: { log?: (message: string) => void } = {},
): AssetHandler {
  const { config } = source
  const authorization = basicAuth(config.key.id, config.key.secret)
  const mount = `${config.assets.path.replace(/\/+$/, '')}/`
  const apiBase = config.apiUrl.replace(/\/+$/, '')
  const reported = new Set<number>()
  const log = options.log ?? ((message: string) => console.warn(message))

  return async (request) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return bare(405, { allow: 'GET, HEAD' })
    }
    const incoming = new URL(request.url)
    const id = incoming.pathname.startsWith(mount) ? incoming.pathname.slice(mount.length) : ''
    if (!ASSET_ID_PATTERN.test(id)) return bare(404)

    const upstream = new URL(`${apiBase}/d/v1/${config.project}/assets/${id}`)
    for (const name of ['w', 'f']) {
      const value = incoming.searchParams.get(name)
      if (value !== null) upstream.searchParams.set(name, value)
    }
    const headers = new Headers({ authorization })
    // `if-range` travels with `range`: without it the upstream cannot tell a
    // resumed download from a fresh one and would answer the wrong bytes.
    for (const name of ['range', 'if-none-match', 'if-range']) {
      const value = request.headers.get(name)
      if (value !== null) headers.set(name, value)
    }

    let res: Response
    try {
      res = await source.fetch(upstream, { method: request.method, headers, redirect: 'manual' })
    } catch {
      return bare(502)
    }

    if (HIDDEN.has(res.status)) {
      await res.body?.cancel().catch(() => {})
      return bare(404)
    }
    if (!PASS_THROUGH.has(res.status)) {
      await res.body?.cancel().catch(() => {})
      if (!reported.has(res.status)) {
        reported.add(res.status)
        log(`quillet asset proxy: upstream answered ${res.status} for ${id}`)
      }
      return bare(502)
    }

    const out = new Headers()
    for (const name of FORWARDED) {
      const value = res.headers.get(name)
      if (value !== null) out.set(name, value)
    }
    // A 304 carries no body, so an upstream Content-Length would only mislead.
    if (res.status === 304) out.delete('content-length')
    const upstreamCache = res.headers.get('cache-control') ?? ''
    out.set(
      'cache-control',
      /^public\b/.test(upstreamCache) ? upstreamCache : `private, max-age=${config.assets.maxAge}`,
    )
    const body = request.method === 'HEAD' || res.status === 304 ? null : res.body
    if (body === null) await res.body?.cancel().catch(() => {})
    return new Response(body, { status: res.status, headers: out })
  }
}
