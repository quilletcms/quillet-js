export { createClient } from './client.js'
export { WALK_DEPTH } from './client.js'
export type {
  ClientDependencies,
  GetOptions,
  LakeOptions,
  ListOptions,
  QuilletClient,
  WalkEntry,
  WalkOptions,
} from './client.js'
export { createAssetHandler } from './asset-handler.js'
export type { AssetHandler } from './asset-handler.js'
export { appendQuery, assetUrl, signedUrl, srcset, toAsset, convertAssets } from './assets.js'
export { ResponseCache } from './cache.js'
export type { CacheEntry } from './cache.js'
export { applyVars, interpolate } from './interpolate.js'
export type { InterpolateOptions, Missing, VarValue, Vars } from './interpolate.js'
export { headingSlug, headingSlugs, renderMarkdown } from './markdown.js'
export type { MarkdownOptions } from './markdown.js'
export { ASSET_ID_PATTERN, isAsset, isRef, walk } from './body.js'
export { KEY_PATTERN, LAKE_NAME_PATTERN, PREFIX_PATTERN } from './keys.js'
export {
  ConfigError,
  MissingVariableError,
  NetworkError,
  NotFoundError,
  QuilletError,
  RateLimitedError,
  UnauthorizedError,
} from './errors.js'
export { DEFAULTS } from './types.js'
export type {
  Asset,
  AssetVariants,
  AssetsConfig,
  Document,
  DocumentType,
  Folder,
  FolderMeta,
  FolderNode,
  InlinedAsset,
  Lake,
  LakeFieldMeta,
  LakeMeta,
  Listing,
  ListingItem,
  MarkdownAssetRef,
  QuilletConfig,
  ResolveAssetUrl,
  ResolvedDocument,
  ResolvedMeta,
  SearchHit,
  SearchOptions,
  SearchResult,
  Transport,
} from './types.js'
