import type { components } from '../api/schema.js'

type Schemas = components['schemas']

/** Wire types, under the names a user of this package reads. */
export type InlinedAsset = Schemas['InlinedAsset']
export type AssetVariants = Schemas['AssetVariants']
/**
 * `preview` is typed here, by hand, ahead of the wire: the CMS's draft-preview
 * delivery task (quillet-cms delivery spec §6) has not yet landed in the
 * `openapi.json` this SDK syncs against, so `Schemas['ResolvedMeta']` does not
 * carry it. Once that task lands and `npm run api:sync` is run again, the
 * generated type will carry `preview?: true` itself and this intersection
 * becomes redundant — safe to drop, not required to.
 */
export type ResolvedMeta = Schemas['ResolvedMeta'] & { preview?: true }
export type ResolvedDocument = Schemas['ResolvedDocument']
export type Listing = Schemas['DeliveryListing']
export type ListingItem = Schemas['DeliveryItem']
export type Folder = Schemas['DeliveryFolder']
export type FolderMeta = Schemas['DeliveryFolderMeta']
export type DocumentType = ResolvedDocument['type']

/**
 * An inlined asset after the SDK has decided what a page should render.
 * `originUrl` is what the API answered: plain for a public file, signed for a
 * private one the key may read, null for one it may not. `url` follows
 * `assets.mode` (spec §5.1).
 */
export type Asset = InlinedAsset & { originUrl: string | null }

/** A delivered document whose body the caller knows the shape of. */
export interface Document<T = unknown> extends Omit<ResolvedDocument, 'content' | '_meta'> {
  content: T
  _meta: ResolvedMeta
}

/** `tree()`'s answer: a listing nested by folder path. */
export interface FolderNode {
  /**
   * The folder's path with no trailing slash — `docs/guides`, and `''` for the
   * root of a whole environment — where the wire format's `Folder.path` and
   * `Listing.prefix` are slash-terminated.
   */
  path: string
  title: string | null
  description: string | null
  order: number | null
  items: ListingItem[]
  children: FolderNode[]
}

/**
 * Search's three shapes, hand-written ahead of the wire.
 *
 * The same note `ResolvedMeta['preview']` carries: the CMS's delivery search
 * task has not yet landed in the `openapi.json` this package syncs against, so
 * `Schemas['SearchHit']` does not exist. Once it has and `npm run api:sync`
 * has been run again, these become `Schemas['SearchHit']` and
 * `Schemas['SearchResult']` — safe to swap, not required to.
 */
export interface SearchOptions {
  locale?: string
  /** A slash-terminated folder path; only documents under it. */
  prefix?: string
  /** Every tag a document must carry. */
  tags?: string[]
  /** 1–50, default 10. */
  limit?: number
  /** 0-based; `offset + limit` may not exceed 200. */
  offset?: number
}

export interface SearchHit {
  key: string
  title: string
  /** Null on a hit about the page as a whole — and `anchor` is null with it. */
  heading: string | null
  /** The fragment to append to the page's URL, or null. */
  anchor: string | null
  /** Plain text. Mark the terms yourself; only you know how your page tokenises. */
  snippet: string
  /** Comparable within one answer and meaningless across two. */
  score: number
  locale: string
  /** Set when the hit came from the project's default locale instead. */
  fallbackLocale?: string
}

export interface SearchResult {
  hits: SearchHit[]
  /**
   * The size of the 200-entry window per locale, not of the whole match set.
   * It may exceed 200 where a fallback locale was merged in; paging still
   * stops at 200.
   */
  total: number
  _meta: { q: string; locale: string; limit: number; offset: number }
}

/**
 * An asset reference as a Markdown body writes it: the asset's id, and the
 * origin-less delivery path it was written as (`/d/v1/<slug>/assets/<id>`,
 * without any query).
 */
export interface MarkdownAssetRef {
  id: string
  path: string
}

/**
 * What a site renders such a reference as: its own proxy path, or an absolute
 * URL at the CMS. `client.assets.resolveMarkdownUrl` is the one this package
 * builds from a configuration, and any function of this shape will do.
 */
export type ResolveAssetUrl = (ref: MarkdownAssetRef) => string

export interface AssetsConfig {
  mode: 'proxy' | 'signed'
  /** Site path the proxy is mounted at, no trailing slash. */
  path: string
  proxyPublic: boolean
  /** Seconds in the proxy's `Cache-Control: private, max-age=`. */
  maxAge: number
}

/** A fully resolved configuration; `createClient` reads nothing else. */
export interface QuilletConfig {
  apiUrl: string
  project: string
  env: string
  key: { id: string; secret: string }
  locale?: string
  refs: number
  cache: { ttl: number }
  assets: AssetsConfig
  retry: { attempts: number }
  fetch?: typeof fetch
}

/** What the asset proxy needs from a client: where to go and how to get there. */
export interface Transport {
  readonly config: QuilletConfig
  readonly fetch: typeof fetch
}

export const DEFAULTS = {
  refs: 3,
  cache: { ttl: 0 },
  assets: { mode: 'proxy', path: '/media', proxyPublic: false, maxAge: 300 },
  retry: { attempts: 2 },
} as const satisfies Pick<QuilletConfig, 'refs' | 'cache' | 'assets' | 'retry'>
