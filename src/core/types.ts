import type { components, paths } from '../api/schema.js'
import type { QuilletError } from './errors.js'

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

/**
 * What a read is answered from while Quillet cannot be reached (`fallback.stale`
 * or a snapshot); see `QuilletConfig.fallback`.
 */
export type FallbackSource = 'stale' | 'snapshot'

/**
 * Handed to `onFallback` each time a read is answered from a fallback instead
 * of the network: where it came from, the request URL it stands in for (which
 * carries no credential), and the error of the outage it covers — the error
 * the read would otherwise have thrown.
 */
export interface FallbackEvent {
  source: FallbackSource
  url: string
  error: QuilletError
}

/**
 * Answers saved ahead of time, for a client that must serve something even when
 * it has never reached Quillet. `entries` holds one delivery answer per request,
 * keyed by `snapshotKey` of its URL, so a snapshot made against one origin
 * serves a client configured with another. `format` is 1.
 */
export interface Snapshot {
  format: 1
  project: string
  env: string
  /** ISO 8601 instant the snapshot was made. */
  createdAt: string
  entries: Record<string, unknown>
}

/**
 * `client.status()`. `degraded` is true from the first outage until the next
 * answer below 500 — a good one, or a 4xx such as a 404; `since` is when that
 * outage began (milliseconds since the epoch) and `lastError` its most recent
 * error. Such an answer resets all three:
 * `{ degraded: false, since: null, lastError: null }`.
 */
export interface ClientStatus {
  degraded: boolean
  since: number | null
  lastError: QuilletError | null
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
  /**
   * Seconds one attempt may take, the answer's body included, before it fails
   * with a `TimeoutError`; 0 means no limit. Default 10. Any finite value of
   * zero or more is taken: the delay is rounded up to a whole millisecond and
   * capped at the longest a timer allows (about 24.8 days). A timeout is not
   * retried, and counts as an outage.
   */
  timeout?: number
  /**
   * What a read answers while Quillet is down. An outage is a `NetworkError`
   * (a `TimeoutError` included) or an answer of 500 or above once the retries
   * are spent; a 4xx is an answer, and is thrown as ever. Any answer below 500
   * ends an outage. Each part is optional and takes its default when absent.
   *
   * - `stale`: keep the last good answer of each read, in memory, and answer it
   *   during an outage. Default false, and then nothing is kept. At most 1000
   *   answers are kept, the least recently used dropped first; `invalidate()`
   *   leaves them alone, since a fallback that a webhook could empty would be
   *   gone exactly when it is needed.
   * - `backoff`: seconds after an outage during which a read that has a
   *   fallback is answered from it without trying the network. A read with
   *   none still tries. Default 30; 0 tries the network every time.
   * - `snapshot`: the path of a snapshot file (`quillet-sdk snapshot` writes
   *   one), answered from when there is no last good answer. `quillet()` and
   *   `quilletNext()` load it with `loadSnapshot` and refuse one made for
   *   another project or environment. A relative path written in a config
   *   file is resolved against the directory of that file; one given in code,
   *   against the working directory (`cwd`); an absolute one is used as it
   *   is. `createClient` itself reads only the `Snapshot` it is handed in
   *   `ClientDependencies.snapshot`.
   *
   * A read is answered, in order: from a fresh cache entry; inside the back-off
   * window, from its fallback; from the network; on an outage, from the last
   * good answer, then from the snapshot, else the outage's error is thrown. A
   * read pinned with `at` or made with a `preview` token never falls back and is
   * never kept.
   *
   * A read that Quillet itself answered 401, 403, 404 or 410 is withdrawn: its
   * last good answer is dropped and its snapshot entry is not used until it
   * next answers well, so an outage never brings back a page that was
   * unpublished or a key that lost access. Quillet's own answer is one whose
   * body is a JSON object with a string `error`; the same status with any other
   * body (an HTML page from a proxy, an empty body, other JSON) is thrown as
   * usual and withdraws nothing. A fresh response-cache hit counts as a use of
   * the last good answer.
   */
  fallback?: { stale?: boolean; backoff?: number; snapshot?: string }
  /**
   * Called each time a read is answered from a fallback. Code only, like
   * `fetch`. What it throws is ignored, so a broken listener cannot fail a page.
   */
  onFallback?: (event: FallbackEvent) => void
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
  timeout: 10,
  fallback: { stale: false, backoff: 30 },
} as const satisfies Pick<
  QuilletConfig,
  'refs' | 'cache' | 'assets' | 'retry' | 'timeout' | 'fallback'
>
