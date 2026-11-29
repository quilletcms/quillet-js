import type { components, paths } from '../api/schema.js'

type Schemas = components['schemas']

/** Wire types, under the names a user of this package reads. */
export type InlinedAsset = Schemas['InlinedAsset']
export type AssetVariants = Schemas['AssetVariants']
export type ResolvedMeta = Schemas['ResolvedMeta']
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

/**
 * The lake route's answer, taken from the route rather than a component name so
 * this alias does not depend on what the API calls its schema.
 */
type LakeAnswer =
  paths['/d/v1/{project}/{env}/lake/{name}']['get']['responses'][200]['content']['application/json']
export type LakeMeta = LakeAnswer['_meta']
/**
 * One object type, not a union: `key` is always there; `locale`, `version` and
 * `fallbacks` are present when a copy answered the field; `missing: true` is set
 * only for a `null` field. Narrowing on `missing` therefore does not make the
 * other three required — check the one you read.
 */
export type LakeFieldMeta = LakeMeta['fields'][string]

/**
 * A published data lake.
 *
 * `fields` is the lake's tree: each field's path split on `.`, a group a plain
 * object of its own paths, a leaf what its copy answers, or `null` when the copy
 * has nothing published in the locale or the default one, or does not exist.
 *
 * `_meta.fields` stays flat, keyed by the full dotted path (`errors.card-declined`),
 * so `keyof T` cannot describe it. A path present there is a copy — the way to
 * tell a `json` copy, whose leaf is an object, from a group.
 */
export interface Lake<T = Record<string, unknown>> extends Omit<LakeAnswer, 'fields' | '_meta'> {
  fields: T
  _meta: LakeMeta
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

/** Search's query: hand-written, since the schema describes answers rather than parameters. */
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

/**
 * One place a page answers the question. `heading` and `anchor` are null
 * together, on a hit about the page as a whole; `snippet` is plain text, to be
 * marked by the site, which alone knows how its page tokenises; `score` is
 * comparable within one answer and meaningless across two.
 */
export type SearchHit = Schemas['SearchHit']
/** `total` is the size of a 200-entry window per locale, not of the whole match set. */
export type SearchResult = Schemas['SearchResult']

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
