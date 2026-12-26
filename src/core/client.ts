import { assetUrl, convertAssets, proxyPath, signedUrl, srcset } from './assets.js'
import { ResponseCache, type CacheEntry } from './cache.js'
import { errorFromResponse, type QuilletError } from './errors.js'
import { isOutage, snapshotKey } from './fallback.js'
import { applyVars, interpolateValue, type Missing, type Vars } from './interpolate.js'
import { assertKey, assertLakeName, assertPrefix } from './keys.js'
import { basicAuth } from './auth.js'
import { type MarkdownOptions, renderMarkdown } from './markdown.js'
import { deliveryUrl, readJson, requestWithRetry } from './transport.js'
import {
  DEFAULTS,
  type ClientStatus,
  type Document,
  type FolderMeta,
  type FolderNode,
  type Lake,
  type Listing,
  type ListingItem,
  type MarkdownAssetRef,
  type QuilletConfig,
  type ResolveAssetUrl,
  type SearchOptions,
  type SearchResult,
  type FallbackSource,
  type Snapshot,
} from './types.js'

export interface GetOptions {
  locale?: string
  /** An instant to read as of. Never cached (spec §4.3). */
  at?: string | Date
  /** A preview token (quillet-cms delivery §6). Never cached, in either direction. */
  preview?: string
  /** How many levels of `{ $ref }` to inline, 0 to 5. */
  refs?: number
  /** Values for `{{ variables }}` in the body (spec §6.1). */
  vars?: Vars
  /** What an unknown variable becomes; `keep` by default. */
  missing?: Missing
}

export interface LakeOptions {
  locale?: string
  /** Values for `{{ variables }}`, applied to every string of every field. */
  vars?: Vars
  /** What an unknown variable becomes; `keep` by default. */
  missing?: Missing
}

export interface ListOptions {
  locale?: string
  at?: string | Date
  /** A preview token; drafts are included in the listing (delivery §6). Never cached. */
  preview?: string
  /**
   * Levels below the prefix, 1 to 10. A `walk` or a `tree` reads it as where to stop
   * rather than as how deep one listing reaches, and so does not follow a folder at
   * the boundary; `list` passes it straight through and defaults to the API's one level.
   */
  depth?: number
  /** Every tag an item must carry. */
  tags?: string[]
}

export interface WalkOptions extends ListOptions {
  refs?: number
  /** Documents in flight at once; default 4. */
  concurrency?: number
  /** Values for `{{ variables }}`, applied to every document the walk yields. */
  vars?: Vars
  /** What an unknown variable becomes; `keep` by default. */
  missing?: Missing
}

/** A listing answers one level unless told otherwise; a walk means everything below. */
export const WALK_DEPTH = 10

export interface WalkEntry<T = unknown> {
  item: ListingItem
  document: Document<T>
}

export interface QuilletClient {
  readonly config: QuilletConfig
  readonly fetch: typeof fetch
  get<T = unknown>(key: string, options?: GetOptions): Promise<Document<T>>
  list(prefix?: string, options?: ListOptions): Promise<Listing>
  search(q: string, options?: SearchOptions): Promise<SearchResult>
  walk<T = unknown>(prefix?: string, options?: WalkOptions): AsyncIterable<WalkEntry<T>>
  tree(prefix?: string, options?: ListOptions): Promise<FolderNode>
  lake<T = Record<string, unknown>>(name: string, options?: LakeOptions): Promise<Lake<T>>
  /**
   * Drops what the response cache holds; see the method. The last good answers
   * kept for `fallback.stale` are not touched.
   */
  invalidate(key?: string): void
  /**
   * Whether the client is answering through an outage, since when, and with
   * what error (`ClientStatus`). Cheap and synchronous, for a health check.
   */
  status(): ClientStatus
  /** `renderMarkdown` with `resolveAssetUrl` already filled in; an option given here wins. */
  renderMarkdown(markdown: string, options?: MarkdownOptions): Promise<string>
  readonly assets: {
    url: typeof assetUrl
    signedUrl: typeof signedUrl
    srcset: typeof srcset
    resolveMarkdownUrl: ResolveAssetUrl
  }
}

export interface ClientDependencies {
  /**
   * The store to use; `null` turns caching off entirely (the Next entry does
   * this). The outage fallback does not depend on it.
   */
  cache?: ResponseCache | null
  /** Answers to serve during an outage when there is no last good one (`QuilletConfig.fallback`). */
  snapshot?: Snapshot | null
  /** The clock, in milliseconds since the epoch, for the back-off window and `status()`. */
  now?: () => number
}

/** How many last good answers `fallback.stale` keeps; a constant, like the response cache's bound. */
const LAST_GOOD_MAX = 1000

const iso = (at: string | Date | undefined): string | undefined =>
  at === undefined ? undefined : at instanceof Date ? at.toISOString() : at

const parentOf = (path: string): string => path.replace(/[^/]+\/$/, '')
/** How many folders below `prefix` a slash-terminated `path` sits. */
const depthBelow = (path: string, prefix: string): number =>
  path.slice(prefix.length).split('/').length - 1
const folderOf = (key: string): string => key.slice(0, key.lastIndexOf('/') + 1)
/** The wire format's folder paths are slash-terminated; a `FolderNode`'s path is not. */
const withoutSlash = (path: string): string => (path.endsWith('/') ? path.slice(0, -1) : path)
const byOrderThenPath = (a: FolderNode, b: FolderNode): number =>
  (a.order ?? Number.POSITIVE_INFINITY) - (b.order ?? Number.POSITIVE_INFINITY) ||
  a.path.localeCompare(b.path)

/** The delivery client (spec §4). `createClient` reads nothing but its argument. */
export function createClient(config: QuilletConfig, deps: ClientDependencies = {}): QuilletClient {
  const fetchImpl = config.fetch ?? globalThis.fetch
  const cache = deps.cache === undefined ? new ResponseCache() : deps.cache
  const authorization = basicAuth(config.key.id, config.key.secret)
  const now = deps.now ?? Date.now
  const snapshot = deps.snapshot ?? null
  // A configuration written before these settings existed reads as their defaults.
  const timeout = config.timeout ?? DEFAULTS.timeout
  const fallback = { ...DEFAULTS.fallback, ...config.fallback }
  // Kept only when it can be used: a client without `fallback.stale` holds nothing extra.
  const lastGood = fallback.stale ? new ResponseCache(LAST_GOOD_MAX, now) : null

  /** The current outage: when it began, its latest error, and when the back-off window shuts. */
  let since: number | null = null
  let lastError: QuilletError | null = null
  let windowEnds = 0

  /** The last good answer, else the snapshot's, for a URL; undefined when there is neither. */
  function fallbackFor(url: string): { source: FallbackSource; body: unknown } | undefined {
    const kept = lastGood?.get(url)
    if (kept) return { source: 'stale', body: kept.body }
    const entries = snapshot?.entries
    const key = snapshotKey(new URL(url))
    if (entries && Object.hasOwn(entries, key)) return { source: 'snapshot', body: entries[key] }
    return undefined
  }

  function answerFrom<T>(found: { source: FallbackSource; body: unknown }, url: string): T {
    try {
      config.onFallback?.({ source: found.source, url, error: lastError! })
    } catch {
      // A listener's own failure must not turn a served page into a failed one.
    }
    return structuredClone(found.body) as T
  }

  function recover(): void {
    since = null
    lastError = null
    windowEnds = 0
  }

  function outage(error: QuilletError): void {
    const at = now()
    since ??= at
    lastError = error
    windowEnds = at + fallback.backoff * 1000
  }

  /**
   * A stored body is never handed to a caller: the store keeps its own copy and
   * every read answers a fresh one, so a caller that sorts `items` or pushes to
   * `_meta.refs` cannot corrupt what the next read is served.
   *
   * Only a cacheable read falls back, or is kept as a last good answer: one
   * pinned with `at` or made with a preview token asks for something no
   * fallback holds.
   */
  async function read<T>(url: string, cacheable: boolean): Promise<T> {
    const store = cacheable ? cache : null
    const entry = store?.get(url)
    if (entry && store!.isFresh(entry, config.cache.ttl)) return structuredClone(entry.body) as T
    if (cacheable && now() < windowEnds) {
      const found = fallbackFor(url)
      if (found) return answerFrom<T>(found, url)
    }
    try {
      const body = await fromNetwork<T>(url, store, entry)
      if (cacheable) lastGood?.set(url, structuredClone(body), null)
      recover()
      return body
    } catch (error) {
      if (!isOutage(error)) throw error
      outage(error)
      const found = cacheable ? fallbackFor(url) : undefined
      if (found) return answerFrom<T>(found, url)
      throw error
    }
  }

  async function fromNetwork<T>(
    url: string,
    store: ResponseCache | null,
    entry: CacheEntry | undefined,
  ): Promise<T> {
    const headers: Record<string, string> = { authorization, accept: 'application/json' }
    if (entry?.etag) headers['if-none-match'] = entry.etag
    const res = await requestWithRetry(
      fetchImpl,
      url,
      { method: 'GET', headers },
      { attempts: config.retry.attempts, timeout },
    )
    if (res.status === 304 && entry && store) {
      store.set(url, entry.body, entry.etag)
      return structuredClone(entry.body) as T
    }
    if (!res.ok) throw await errorFromResponse(res, config.key.secret)
    const body = await readJson<T>(res, url, timeout)
    // The store takes the copy, so the caller keeps the body it just parsed.
    store?.set(url, structuredClone(body), res.headers.get('etag'))
    return body
  }

  async function get<T>(key: string, options: GetOptions = {}): Promise<Document<T>> {
    assertKey(key)
    const at = iso(options.at)
    const url = deliveryUrl(config, `/content/${key}`, {
      locale: options.locale ?? config.locale,
      at,
      preview: options.preview,
      refs: options.refs ?? config.refs,
    })
    const doc = await read<Document<T>>(url, at === undefined && options.preview === undefined)
    const converted: Document<T> = { ...doc, content: convertAssets(doc.content, config.assets) }
    return options.vars
      ? applyVars(converted, options.vars, { missing: options.missing })
      : converted
  }

  /**
   * A published data lake — a named set of copies the CMS serves as one file —
   * in one request.
   *
   * It takes **no `at`, no `preview` and no `refs`**: the API refuses the first
   * two with a 422, as it does on `search`, and never follows a copy's own
   * `{ $ref }`s. There is no `refs` because a field is what `refs=0` answers,
   * which keeps the answer bounded by its field count. Offering an option whose
   * only outcome is a 422 or nothing at all is offering a mistake.
   *
   * `fields` is nested by the lake's dotted paths, a group a plain object of its
   * own paths; `_meta.fields` stays flat, keyed by the full path.
   *
   * Cacheable like a document, under its URL. `{{ variables }}` are applied
   * after the store, so a read with `vars` never writes its values into it, and
   * a missing one is reported as `_lakes/<name>` at its full path in `fields`
   * (`errors.card-declined`, `page.home.hero.title`), the vocabulary
   * `_meta.assets` uses. `_meta` is handed back as answered.
   */
  async function lake<T>(name: string, options: LakeOptions = {}): Promise<Lake<T>> {
    assertLakeName(name)
    const url = deliveryUrl(config, `/lake/${name}`, { locale: options.locale ?? config.locale })
    const answer = await read<Lake<T>>(url, true)
    const fields = convertAssets(answer.fields, config.assets)
    return {
      ...answer,
      fields: options.vars
        ? interpolateValue(fields, options.vars, {
            missing: options.missing,
            key: `_lakes/${name}`,
          })
        : fields,
    }
  }

  /** One level below `prefix`, which is the API's own default, unless a `depth` says otherwise. */
  async function list(prefix = '', options: ListOptions = {}): Promise<Listing> {
    assertPrefix(prefix)
    const at = iso(options.at)
    const url = deliveryUrl(config, '/list', {
      prefix: prefix || undefined,
      locale: options.locale ?? config.locale,
      at,
      preview: options.preview,
      depth: options.depth,
      tags: options.tags?.join(','),
    })
    return read<Listing>(url, at === undefined && options.preview === undefined)
  }

  /**
   * Which published pages answer a question, and where in each page.
   *
   * It takes **no `at` and no `preview`**: the API refuses both — there is no
   * draft in the index, and it stores one state, the present — and offering an
   * option whose only outcome is a 422 is offering a mistake.
   *
   * Cacheable like a listing, under its URL, which carries every parameter
   * that changes the answer.
   */
  async function search(q: string, options: SearchOptions = {}): Promise<SearchResult> {
    if (options.prefix !== undefined) assertPrefix(options.prefix)
    const url = deliveryUrl(config, '/search', {
      q,
      locale: options.locale ?? config.locale,
      prefix: options.prefix || undefined,
      tags: options.tags?.join(','),
      limit: options.limit,
      offset: options.offset,
    })
    return read<SearchResult>(url, true)
  }

  /**
   * Every listing under `prefix`, the one asked for first. One listing reaches
   * `WALK_DEPTH` folders down and no further — the CMS drops what lies below and
   * reports the folder — so a folder sitting exactly that far down is listed in
   * turn. A caller who named a depth gets that depth and no more, which is what
   * `bounded` says. Both `walk` and `tree` are built on this.
   */
  async function listingsUnder(
    prefix: string,
    options: ListOptions & { depth: number },
    bounded: boolean,
  ): Promise<Listing[]> {
    const listing = await list(prefix, options)
    const listings = [listing]
    if (bounded) return listings
    for (const folder of listing.folders) {
      if (depthBelow(folder.path, prefix) === WALK_DEPTH) {
        listings.push(...(await listingsUnder(folder.path, options, false)))
      }
    }
    return listings
  }

  async function* walk<T>(prefix = '', options: WalkOptions = {}): AsyncGenerator<WalkEntry<T>> {
    const { refs, concurrency = 4, depth, vars, missing, ...listOptions } = options
    const listings = await listingsUnder(
      prefix,
      { ...listOptions, depth: depth ?? WALK_DEPTH },
      depth !== undefined,
    )
    const items: ListingItem[] = listings.flatMap((listing) => listing.items)
    // Started in listing order, consumed in listing order: a queue bounded by
    // `concurrency`, so a document is released as soon as it has been yielded.
    const pending: Promise<Document<T>>[] = []
    let next = 0
    const start = () => {
      if (next >= items.length) return
      const item = items[next++]
      const promise = get<T>(item.key, {
        locale: listOptions.locale,
        at: listOptions.at,
        preview: listOptions.preview,
        refs,
        vars,
        missing,
      })
      // Attaching a handler now keeps a later failure from being reported as an
      // unhandled rejection while an earlier one is still being awaited.
      promise.catch(() => {})
      pending.push(promise)
    }
    for (let i = 0; i < Math.max(1, concurrency); i++) start()
    for (const item of items) {
      const document = await pending.shift()!
      start()
      yield { item, document }
    }
  }

  /**
   * The whole subtree under `prefix`, nested by folder path (spec §7.2). Like a
   * walk, it reaches every level below the prefix unless the caller names a depth,
   * following a folder that sits exactly `WALK_DEPTH` down with a further listing.
   *
   * A node's `path` carries no trailing slash — `tree('docs/')` answers `docs` and
   * the whole environment answers `''` — although the wire format's folder paths,
   * which the map below is keyed by, do.
   */
  async function tree(prefix = '', options: ListOptions = {}): Promise<FolderNode> {
    const listings = await listingsUnder(
      prefix,
      { ...options, depth: options.depth ?? WALK_DEPTH },
      options.depth !== undefined,
    )
    const [first] = listings
    const root: FolderNode = {
      path: withoutSlash(first.prefix),
      title: first.folder?.title ?? null,
      description: first.folder?.description ?? null,
      order: first.folder?.order ?? null,
      items: [],
      children: [],
    }
    const nodes = new Map<string, FolderNode>([[first.prefix, root]])
    const nodeFor = (path: string): FolderNode => {
      const existing = nodes.get(path)
      if (existing) return existing
      const node: FolderNode = {
        path: withoutSlash(path),
        title: null,
        description: null,
        order: null,
        items: [],
        children: [],
      }
      nodes.set(path, node)
      // A path whose parent is itself — the root of a listing answered under a
      // different prefix — is left unattached rather than made its own child.
      const parent = parentOf(path)
      if (parent !== path) nodeFor(parent).children.push(node)
      return node
    }
    const describe = (node: FolderNode, meta: FolderMeta) => {
      Object.assign(node, {
        title: meta.title,
        description: meta.description,
        order: meta.order,
      })
    }
    for (const listing of listings) {
      // A listing answered for a folder at the depth boundary carries that
      // folder's own `_index`, so the node keeps its title rather than the
      // empty one a bare path would leave.
      if (listing.folder) describe(nodeFor(listing.prefix), listing.folder)
      for (const folder of listing.folders) describe(nodeFor(folder.path), folder)
      for (const item of listing.items) nodeFor(folderOf(item.key)).items.push(item)
    }
    const sort = (node: FolderNode) => {
      node.children.sort(byOrderThenPath)
      node.children.forEach(sort)
    }
    sort(root)
    return root
  }

  /**
   * Where a Markdown body's `/d/v1/<slug>/assets/<id>` is served from, decided
   * by the same `assets` configuration that decides an inlined asset's `url`.
   *
   * `proxyPublic` is what picks: a site that proxies public files wants every
   * image same-origin, so the reference becomes this site's own
   * `<assets.path>/<id>` and the CMS host never appears in its HTML. Otherwise
   * it becomes the path as written against the CMS this client reads from,
   * which is the origin-less reference's missing half.
   *
   * Nothing is signed and nothing needs to be: a private asset is refused in a
   * Markdown body at save, so every reference here is to a public file.
   * `assets.mode: 'signed'` therefore reads the same as a proxy that does not
   * proxy public files — the CMS's own URL.
   */
  function resolveMarkdownUrl(ref: MarkdownAssetRef): string {
    const { assets } = config
    if (assets.mode === 'proxy' && assets.proxyPublic) return proxyPath(assets, ref.id)
    return `${config.apiUrl.replace(/\/+$/, '')}${ref.path}`
  }

  /**
   * Drops what the store holds for `key`, or everything when no key is given.
   *
   * A key also drops every cached lake read: any copy may sit in any lake and
   * the client cannot tell which — the reason the Next entry tags every lake
   * `quillet:lakes:<project>/<env>`. `_lakes/<name>`, the key a webhook names a
   * lake by, is covered by the same rule.
   */
  function invalidate(key?: string): void {
    if (!cache) return
    if (key === undefined) {
      cache.clear()
      return
    }
    const base = deliveryUrl(config, `/content/${key}`)
    const lakes = deliveryUrl(config, '/lake/')
    cache.deleteWhere((url) => url === base || url.startsWith(`${base}?`) || url.startsWith(lakes))
  }

  // `config.key` still reads, but it is not enumerable: a `console.log(q)` or a
  // `JSON.stringify(q.config)` in a handler must not put the secret in a log.
  const exposed: QuilletConfig = { ...config }
  Object.defineProperty(exposed, 'key', { value: config.key, enumerable: false, writable: false })

  return {
    config: exposed,
    fetch: fetchImpl,
    get,
    list,
    search,
    walk,
    tree,
    lake,
    invalidate,
    status: () => ({ degraded: since !== null, since, lastError }),
    renderMarkdown: (markdown, options) =>
      renderMarkdown(markdown, { resolveAssetUrl: resolveMarkdownUrl, ...options }),
    assets: { url: assetUrl, signedUrl, srcset, resolveMarkdownUrl },
  }
}
