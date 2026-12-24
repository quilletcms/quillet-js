# Changelog

## 1.2.0

- Nested data lake paths: against a CMS that delivers them, `q.lake()`'s `fields` is the nested
  object of the lake's dotted paths, and `vars` and asset URLs apply at every depth.
  `Lake<T>['_meta']['fields']` is now `Record<string, LakeFieldMeta>`, keyed by full path, rather
  than keyed by `keyof T`. A lake of one-segment names reads as before.

## 1.1.0

- `q.lake(name, { locale, vars, missing })` loads a published data lake in one request, cached and
  revalidated like `get`; `Lake<T>`, `LakeMeta` and `LakeFieldMeta` type it, and the generated
  `Lakes` interface fills `T`. Next tags a lake read `quillet:lake:<name>` and
  `quillet:lakes:<project>/<env>`. `q.invalidate(key)` now also drops every cached lake, since any
  copy may sit in any lake. New exports: `LakeOptions` and `LAKE_NAME_PATTERN`.

## 1.0.0

The first release.

- `quillet()` (`@quilletcms/sdk/node`) and `quilletNext()` (`@quilletcms/sdk/next`) build a client from
  `.quilletrc` or `quillet.config.{js,mjs,ts}` and the environment; `createClient()` takes a
  resolved configuration and reads nothing else. Keys come only from the environment.
- `get`, `list`, `walk` and `tree` read published content: `walk` and `tree` cover a prefix's whole
  subtree unless given a `depth`, and a `FolderNode.path` carries no trailing slash. Each takes a
  `preview` token to read drafts, never cached; `_meta.publishedAt` is null for a document that
  has never published.
- `search` reads the delivery API's search route, and `renderMarkdown`'s `headingIds` renders the
  anchors its hits point at.
- Private files stay behind the site: `createAssetHandler`, `nodeAssetListener` and Next's
  `assetRoute` stream them with the delivery key, and `assets.mode` decides what `asset.url` is.
- `renderMarkdown` renders `{{ variables }}` and sanitized GFM; `resolveAssetUrl` (and
  `q.renderMarkdown`, which fills it in) rewrites the asset paths a Markdown body carries.
- Next's data cache caches reads, tagged for `revalidateTag`; `quillet-sdk types` generates
  TypeScript types for the project's schemas.
