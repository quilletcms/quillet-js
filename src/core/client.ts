import { assetUrl, convertAssets, signedUrl, srcset } from './assets.js'
import { ResponseCache } from './cache.js'
import { errorFromResponse } from './errors.js'
import { applyVars, type Missing, type Vars } from './interpolate.js'
import { assertKey, assertPrefix } from './keys.js'
import { basicAuth } from './auth.js'
import { deliveryUrl, requestWithRetry } from './transport.js'
import type { Document, FolderNode, Listing, ListingItem, QuilletConfig } from './types.js'

export interface GetOptions {
  locale?: string
  /** An instant to read as of. Never cached (spec §4.3). */
  at?: string | Date
  /** How many levels of `{ $ref }` to inline, 0 to 5. */
  refs?: number
  /** Values for `{{ variables }}` in the body (spec §6.1). */
  vars?: Vars
  /** What an unknown variable becomes; `keep` by default. */
  missing?: Missing
}

export interface ListOptions {
  locale?: string
  at?: string | Date
  /**
   * Levels below the prefix, 1 to 10. A walk reads it as where to stop rather than
   * as how deep one listing reaches, and so does not follow a folder at the boundary.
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
  walk<T = unknown>(prefix?: string, options?: WalkOptions): AsyncIterable<WalkEntry<T>>
  tree(prefix?: string, options?: ListOptions): Promise<FolderNode>
  invalidate(key?: string): void
  readonly assets: { url: typeof assetUrl; signedUrl: typeof signedUrl; srcset: typeof srcset }
}

export interface ClientDependencies {
  /** The store to use; `null` turns caching off entirely (the Next entry does this). */
  cache?: ResponseCache | null
}

const iso = (at: string | Date | undefined): string | undefined =>
  at === undefined ? undefined : at instanceof Date ? at.toISOString() : at

const parentOf = (path: string): string => path.replace(/[^/]+\/$/, '')
/** How many folders below `prefix` a slash-terminated `path` sits. */
const depthBelow = (path: string, prefix: string): number =>
  path.slice(prefix.length).split('/').length - 1
const folderOf = (key: string): string => key.slice(0, key.lastIndexOf('/') + 1)
const byOrderThenPath = (a: FolderNode, b: FolderNode): number =>
  (a.order ?? Number.POSITIVE_INFINITY) - (b.order ?? Number.POSITIVE_INFINITY) ||
  a.path.localeCompare(b.path)

/** The delivery client (spec §4). `createClient` reads nothing but its argument. */
export function createClient(config: QuilletConfig, deps: ClientDependencies = {}): QuilletClient {
  const fetchImpl = config.fetch ?? globalThis.fetch
  const cache = deps.cache === undefined ? new ResponseCache() : deps.cache
  const authorization = basicAuth(config.key.id, config.key.secret)

  /**
   * A stored body is never handed to a caller: the store keeps its own copy and
   * every read answers a fresh one, so a caller that sorts `items` or pushes to
   * `_meta.refs` cannot corrupt what the next read is served.
   */
  async function read<T>(url: string, cacheable: boolean): Promise<T> {
    const store = cacheable ? cache : null
    const entry = store?.get(url)
    if (entry && store!.isFresh(entry, config.cache.ttl)) return structuredClone(entry.body) as T
    const headers: Record<string, string> = { authorization, accept: 'application/json' }
    if (entry?.etag) headers['if-none-match'] = entry.etag
    const res = await requestWithRetry(
      fetchImpl,
      url,
      { method: 'GET', headers },
      { attempts: config.retry.attempts },
    )
    if (res.status === 304 && entry && store) {
      store.set(url, entry.body, entry.etag)
      return structuredClone(entry.body) as T
    }
    if (!res.ok) throw await errorFromResponse(res, config.key.secret)
    const body = (await res.json()) as T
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
      refs: options.refs ?? config.refs,
    })
    const doc = await read<Document<T>>(url, at === undefined)
    const converted: Document<T> = { ...doc, content: convertAssets(doc.content, config.assets) }
    return options.vars
      ? applyVars(converted, options.vars, { missing: options.missing })
      : converted
  }

  async function list(prefix = '', options: ListOptions = {}): Promise<Listing> {
    assertPrefix(prefix)
    const at = iso(options.at)
    const url = deliveryUrl(config, '/list', {
      prefix: prefix || undefined,
      locale: options.locale ?? config.locale,
      at,
      depth: options.depth,
      tags: options.tags?.join(','),
    })
    return read<Listing>(url, at === undefined)
  }

  /**
   * Every item under `prefix`. One listing reaches `WALK_DEPTH` folders down and no
   * further — the CMS drops what lies below and reports the folder — so a folder
   * sitting exactly that far down is listed in turn. A caller who named a depth gets
   * that depth and no more, which is what `bounded` says.
   */
  async function itemsUnder(
    prefix: string,
    options: ListOptions & { depth: number },
    bounded: boolean,
  ): Promise<ListingItem[]> {
    const listing = await list(prefix, options)
    const items = [...listing.items]
    if (bounded) return items
    for (const folder of listing.folders) {
      if (depthBelow(folder.path, prefix) === WALK_DEPTH) {
        items.push(...(await itemsUnder(folder.path, options, false)))
      }
    }
    return items
  }

  async function* walk<T>(prefix = '', options: WalkOptions = {}): AsyncGenerator<WalkEntry<T>> {
    const { refs, concurrency = 4, depth, vars, missing, ...listOptions } = options
    const items = await itemsUnder(
      prefix,
      { ...listOptions, depth: depth ?? WALK_DEPTH },
      depth !== undefined,
    )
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

  async function tree(prefix = '', options: ListOptions = {}): Promise<FolderNode> {
    const listing = await list(prefix, options)
    const root: FolderNode = {
      path: listing.prefix,
      title: listing.folder?.title ?? null,
      description: listing.folder?.description ?? null,
      order: listing.folder?.order ?? null,
      items: [],
      children: [],
    }
    const nodes = new Map<string, FolderNode>([[root.path, root]])
    const nodeFor = (path: string): FolderNode => {
      const existing = nodes.get(path)
      if (existing) return existing
      const node: FolderNode = {
        path,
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
    for (const folder of listing.folders) {
      Object.assign(nodeFor(folder.path), {
        title: folder.title,
        description: folder.description,
        order: folder.order,
      })
    }
    for (const item of listing.items) nodeFor(folderOf(item.key)).items.push(item)
    const sort = (node: FolderNode) => {
      node.children.sort(byOrderThenPath)
      node.children.forEach(sort)
    }
    sort(root)
    return root
  }

  function invalidate(key?: string): void {
    if (!cache) return
    if (key === undefined) {
      cache.clear()
      return
    }
    const base = deliveryUrl(config, `/content/${key}`)
    cache.deleteWhere((url) => url === base || url.startsWith(`${base}?`))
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
    walk,
    tree,
    invalidate,
    assets: { url: assetUrl, signedUrl, srcset },
  }
}
