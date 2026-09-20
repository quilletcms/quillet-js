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
