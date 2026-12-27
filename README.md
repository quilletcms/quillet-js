# @quilletcms/sdk

The read client for [Quillet](https://github.com/quilletcms/quillet-cms)'s delivery API. It fetches
published content, keeps private files behind your own server, renders `{{ variables }}` and
Markdown, and generates TypeScript types for your schemas. Node 22.12+ and Next.js 15+ (App Router).

```bash
npm install @quilletcms/sdk
```

## Configure

Non-secret settings live in `.quilletrc` (JSON, safe to commit) at your project root:

```json
{ "apiUrl": "https://cms.example.com", "project": "marketing-site", "assets": { "path": "/media" } }
```

The key id and secret come **only** from environment variables — a `key` in the config file is
refused. The environment is `QUILLET_ENV`, which overrides an `env` the file may carry as a local
default:

```bash
QUILLET_ENV=prod
QUILLET_KEY_ID=app_…        # a delivery key from the Keys page
QUILLET_KEY_SECRET=…
```

Every setting: `apiUrl`, `project`, `env`, `locale`, `refs` (0–5, default 3), `cache.ttl` (seconds,
default 0 = revalidate every read), `assets.mode` (`proxy` | `signed`), `assets.path` (`/media`),
`assets.proxyPublic`, `assets.maxAge` (300), `retry.attempts` (2). Any string may hold `${VAR}`.
Environment variables `QUILLET_API_URL`, `QUILLET_PROJECT`, `QUILLET_LOCALE` and `QUILLET_CONFIG`
(a path to the file) are also read. Code overrides env, env overrides the file.

A `quillet.config.{js,mjs,ts}` module is loaded **synchronously**, so `quillet()` can be called at
module top level — which means the config module itself cannot use top-level `await`, and a `.ts`
one needs a Node that strips types natively (22.18+, or 26).

The Quillet CLI shares this same `.quilletrc` file, storing its own settings under a top-level
`sync` key that the SDK leaves untouched.

## Read

```ts
import { quillet } from '@quilletcms/sdk/node'

const q = quillet()
const hero = await q.get<Hero>('landing/hero', { locale: 'de-DE', vars: { user_name: 'Iegor' } })
const nav = await q.list('docs/', { depth: 2 })
const tree = await q.tree('docs/')
for await (const { item, document } of q.walk('docs/')) {
  // build a page per document
}
```

`get` returns the API's resolved document: `content`, `_meta` (which locale answered, what fell
back, version, references and assets reached). `list` returns items without bodies, one level below
the prefix unless you give it a `depth`. `walk` fetches every document under a prefix at any depth,
four at a time; give it a `depth` to stop sooner. `tree` nests a prefix's folders and items into a
`FolderNode`; like `walk` it covers the whole subtree at any depth unless you give it a `depth`, and
every node's `path` is free of a trailing slash — `tree('docs/')` answers `docs`, `tree('')` answers
`''`. Errors are `NotFoundError`, `UnauthorizedError`, `RateLimitedError`, `NetworkError`, all
`QuilletError` with `status`, `code` and `details`.

## Search

```ts
const answer = await q.search('promotion', { prefix: 'docs/', tags: ['guide'], limit: 5 })
for (const hit of answer.hits) {
  const href = hit.anchor ? `/${hit.key}#${hit.anchor}` : `/${hit.key}`
}
```

`search` asks one environment's **published** content. `q` is required, 1 to 200 characters, and
Mongo's own grammar works inside it — `"a phrase"` and `-excluded`. There is no fuzzy matching and
no prefix matching: `promot` does not find _promotion_. The options are `locale` (the configured
one by default), `prefix` (slash-terminated, and checked here before any request is spent), `tags`
(a document must carry every one), `limit` (1–50, 10 by default) and `offset` (0-based). There is
no `at` and no `preview`: the API refuses both — no draft is ever indexed and the index stores one
state, the present — and an option whose only outcome is a 422 is an option not worth offering.

A hit names the document, the heading the answer was found under and that heading's `anchor`, the
fragment to append to the page's URL. `heading` and `anchor` are null **together**, on a hit about
the page as a whole. `snippet` is plain text with no markup at all: mark the terms yourself, which
is the only way the marking can match how your page tokenises. `score` is comparable within one
answer and meaningless across two — sort by it, show it if you like, but do not threshold on it.
`locale` is the locale the text was written in, and `fallbackLocale` appears only where the key had
nothing in the locale you asked for and the project's default answered instead.

Paging stops at the first 200 results: `offset + limit` may not exceed 200, and `total` is the size
of that window rather than of the whole match set — exact for everything you can reach, and larger
than 200 only where a fallback locale was merged in. An answer is cached like a listing, under a
URL that carries every parameter that changes it. A project with search turned off answers **404**,
which arrives as a `NotFoundError`: the route does not exist for it.

## Data lakes

```ts
import type { Lakes } from './quillet'

const copy = await q.lake<Lakes['site']>('site', { locale: 'uk-UA', vars: { name: 'Ada' } })
copy.fields.done // "Готово"
copy.fields.errors['card-declined'] // "Картку відхилено"
copy.fields.page.home.title // "Вітаємо, Ada!"
copy._meta.fields['errors.card-declined'] // { key: 'errors/card-declined', locale: 'uk-UA', version: 3, fallbacks: [] }

// A branch is a plain object: hand it to the component that shows it.
renderErrors(copy.fields.errors) // renderErrors(errors: Lakes['site']['errors'])
```

A data lake is a named set of copies the CMS serves as one file, in the locale asked for, falling
back field by field to the default. A lake's field is a path — dotted segments, prefilled from the
copy's key (`errors/card-declined` → `errors.card-declined`). `fields` is the tree those paths
make: a group is a plain object holding its own paths, a leaf what `get` would answer as `content`
with `refs: 0` (a string for `text` and `md`, the merged object for `json`), or `null` when its copy
has nothing published there or in the default locale, or does not exist. Segments keep the key's
spelling, so a kebab-case one is read with brackets: `copy.fields.errors['card-declined']`. A lake
whose paths are all one segment is the flat object it always was. Fields arrive in the order the
lake stores them, but the order carries no meaning: reordering alone does not change the answer's
ETag, so a cached read may keep the previous order.

`_meta.fields` stays flat, keyed by the full path. A path present there is a copy, which is how a
site tells a `json` copy from a group; `missing: true` marks a `null` leaf. `_meta.assets[].path`
runs through the groups (`page.home.hero.image`).

Options are `locale` (the configured one by default), `vars` and `missing`. The last two apply to
every string of every field as they do in `get`. There is no `at`, `preview` or `refs`: the API
refuses the first two and follows no references inside a copy. The name is one key segment, checked
before any request. `vars` and asset URLs apply at every depth; a missing variable is reported
against `_lakes/<name>` at its full path (`errors.card-declined`).

A read is cached like a document, under its URL, with the same ETag revalidation and retries.
`q.invalidate(key)` drops every cached lake as well as `key`, since any copy may sit in any lake.

The generated types file carries a `Lakes` interface, one property per published lake (`--draft`
for every lake's current version). It follows the tree: a group is an object type, every leaf
`| null`, and a segment that is not an identifier is quoted (`'card-declined'`). An environment that
already has a component named `lakes` gets the map under the name `Lakes2` instead of `Lakes`.

## Preview drafts

`get`, `list`, `tree` and `walk` all take a `preview` token, minted by the Quillet dashboard's
**Preview on website** button for one document, locale and fifteen minutes (quillet-cms delivery
spec §6). A site's own preview route receives the token as a query parameter, uses it to read the
one document it names, and — once it has checked the request is genuinely the reader who was sent
it — keeps it in a cookie for the length of the visit:

```ts
const draft = await q.get('docs/intro', { locale: 'en-US', preview: token })
draft._meta.preview // true
```

A preview read is never cached — not in the SDK's own store, and not in the Next adapter's data
cache, which fetches it `cache: 'no-store'` with no tags, exactly as a pinned `at=` read is. `list`
and `walk` accept the same token and pass it to every request they make, so an unpublished document
under a listed prefix appears in a walk's results, with `_meta.publishedAt: null` if it has never
been published. Passing `at` and `preview` together is refused by the CMS with 422; the SDK does
not check this itself, it just forwards what it is given.

Minting and verifying a token is entirely the CMS's and your own preview route's concern — this
package only carries the string on the wire. Hold it no longer than the preview needs, in an
httpOnly cookie your route controls.

## Private files

Every asset in a document arrives as an `Asset` with `url` (what to render) and `originUrl` (what
the API answered). By default a private file's `url` points at your own site, `/media/<id>`, and
you mount the proxy there:

```ts
// Next.js: app/media/[id]/route.ts
import { assetRoute } from '@quilletcms/sdk/next'
import { q } from '@/lib/quillet'
export const { GET, HEAD } = assetRoute(q)

// Node: http.createServer(nodeAssetListener(q))
```

`assetRoute` hands back a handler of the shape `(request: Request) => Promise<Response>`, and it
reads the asset id from the request URL rather than from `params` — so it drops into
`app/<path>/[id]/route.ts` without your route file touching its second argument.

Only private files are routed through `/media/<id>`: a public file's `url` stays the CMS's own
delivery URL. Set `assets.proxyPublic: true` to serve public files through your host as well, so
every image is same-origin and no CMS host appears in your HTML.

The proxy streams bytes from Quillet with your delivery key, so the reader never sees Quillet's
host or a token. The delivery key must hold the `assets:private` scope. `q.assets.signedUrl(asset)`
gives you the API's own signed URL when you want it, and `q.assets.srcset(asset)` builds a
`srcset` from the widths the image offers. Set `assets.mode` to `signed` to skip the proxy. The
listener answers `405` to anything but `GET` and `HEAD` and `400` to a request it cannot read, and
never throws into your server.

Who may see a private file is your decision: check the reader's session in the route before
calling the handler.

One prerequisite on the CMS side: proxying a _private_ file needs a Quillet CMS at or after
[quilletcms/quillet-cms#5](https://github.com/quilletcms/quillet-cms/pull/5) (merged 2026-09-19),
which lets the bytes route open a private file for a delivery key holding `assets:private`. On an
older CMS a private file answers 404 through the proxy, and `assets.mode: 'signed'` is the option
that works there. Public files proxy fine on any release.

## Variables and Markdown

```ts
import { headingSlug, headingSlugs, interpolate, renderMarkdown } from '@quilletcms/sdk'

interpolate('hello {{ user_name }}!', { user_name: 'Iegor' }) // hello Iegor!
await renderMarkdown(doc.content) // HTML, sanitised; { allowHtml: true } keeps raw HTML
await renderMarkdown(doc.content, { headingIds: true }) // <h2 id="promoting-an-environment">
headingSlug('Promoting an Environment') // promoting-an-environment
```

`{{ name }}` and `{{ a.b }}`, nothing else. A missing variable is kept as written, or pass
`missing: 'empty'` or `'throw'`. `get` and `walk` take `vars` and apply them to the whole body.

A variable's value is inserted as-is into every string of the body, richtext HTML fields included,
so escape anything a reader can influence before you pass it as a variable.

`renderMarkdown` sanitises its output by default. `{ allowHtml: true }` turns sanitising **off**
entirely — raw HTML in the Markdown reaches the page as written, script tags included — so pass it
only for content you trust, never for anything a reader or an untrusted editor can influence.

`renderMarkdown` emits **no heading ids by default**, so no page any existing consumer renders
moves. `{ headingIds: true }` puts an `id` on every `h2` and `h3` — an `h1` is the page, and its
anchor is the document — using `headingSlug`, which is the same algorithm the CMS indexes with:
a search hit's `anchor` and the `id` on the page are the same string by construction, held to it by
a test vector committed byte-identical in both repositories. Only top-level headings get an id —
the same headings the CMS indexes as sections — so one quoted in a blockquote or nested in a list
item is left alone. `headingSlugs` is the pass over one document's headings in order, suffixing
repeats `x`, `x-1`, `x-2`, and is what the renderer uses; call it yourself if you build a table of
contents beside the HTML. The text an id is slugged from is the heading's **Markdown** text as the
CMS reads it — `mdast-util-to-string` with image alt text left out — so a footnote reference
contributes nothing and raw HTML in a heading contributes its own characters, exactly as they do on
the anchor the CMS indexed.

Those ids are written **after** the sanitizer, so they are the bare slug rather than the
`user-content-` prefixed one the default schema's clobber protection would produce — a prefixed id
is a fragment no CMS anchor points at. The value is never a caller's string: it is `headingSlug`'s
output, which is letters, digits and hyphens and nothing else. The trade is the one every site that
writes its own anchors already makes — a heading id can shadow a same-named global in the page's
own scripts — so if your scripts read bare globals off `window`, name them out of a heading's way.

### Images in Markdown

A Markdown body writes an image as `/d/v1/<slug>/assets/<id>` — a path with no origin, because the
CMS does not know which host will render it. `resolveAssetUrl` says what those become: it is handed
the `{ id, path }` of every such reference in an image, a link or a link definition and its answer
replaces the path, keeping any `?w=` or `?f=` query. Absolute URLs and every other path are left
exactly as written.

```ts
await q.renderMarkdown(doc.content) // the client's own resolver, already filled in
await renderMarkdown(doc.content, { resolveAssetUrl: q.assets.resolveMarkdownUrl })
```

`assets.proxyPublic` decides what that resolver answers. Set, a reference becomes your own
`<assets.path>/<id>`, so every image is same-origin and no CMS host appears in your HTML; unset —
and in `signed` mode, where there is no proxy to send a public file through — it becomes the path
against the CMS the client reads from. Nothing is signed and nothing needs to be: a private asset
is refused in a Markdown body at save, so every reference here is to a public file. An option you
pass to `q.renderMarkdown` yourself wins, `resolveAssetUrl` included.

## Types

```bash
QUILLET_MANAGEMENT_KEY=cli_…:… npx quillet-sdk types --out src/quillet.d.ts
```

Generates an interface per schema and a `Schemas` map from your environment, using a `cli` key
with `content:read`. Runs in `prebuild`; a second run answers a 304 and rewrites nothing. Then
`q.get<Schemas['hero']>('landing/hero')`. The file also has a `Lakes` map (`Lakes2` in an
environment that already has a component named `lakes`), each lake's type nested by its paths, so
`q.lake<Lakes['site']>('site')`.

## Next.js

```ts
// lib/quillet.ts
import { quilletNext } from '@quilletcms/sdk/next'
export const q = quilletNext()
```

Every read is tagged `quillet`, `quillet:<project>/<env>` and `quillet:<key>` (or
`quillet:list:<prefix>`, or `quillet:search:<project>/<env>`, or `quillet:lake:<name>` and
`quillet:lakes:<project>/<env>`, both on a lake read), so `revalidateTag('quillet:docs/intro')`
refreshes one page and `revalidateTag('quillet')` everything. Every search shares one tag rather
than having one per query string: the queries are unbounded and a site cannot enumerate them to
revalidate, while what invalidates all of them is the same event — call
`revalidateTag('quillet:search:<project>/<env>')` from your webhook endpoint on any
`content.published`, `content.unpublished` or `content.deleted`. Do the same for lakes: call
`revalidateTag('quillet:lakes:<project>/<env>')` on any `content.published`, `content.unpublished`
or `content.deleted` envelope — the envelope names the copy that changed, not the lakes that hold
it. The calls above are written in Next 15's form; Next 16 requires a second argument,
`revalidateTag(tag, { expire: 0 })`. Only content reads, lakes, listings and searches are cached:
asset bytes, a pinned `at=` read and a `preview` read are fetched `no-store`, so no private file's
bytes and no draft are ever stored there.
Next's data cache is the cache; the SDK's own is off. Next caches nothing unless told, so every
read is stored for `revalidate` seconds — 60 by default, `quilletNext({}, { revalidate: false })`
to keep it until a tag is revalidated.

When `generateMetadata` and the page itself read the same document, Next deduplicates the CMS
fetch, but anything you do with the answer — `renderMarkdown` above all — runs twice. Wrap the
loader in React's `cache()` to do that work once per request:

```ts
import { cache } from 'react'
export const loadPage = cache(async (key: string) => {
  const doc = await q.get(key)
  return { doc, html: await renderMarkdown(doc.content) }
})
```

## Development

```bash
nvm use && npm install
npm test            # unit; set QUILLET_SMOKE_URL/_PROJECT/_ENV/_KEY_ID/_KEY_SECRET to run the smoke suite too
npm run lint && npm run typecheck && npm run build
npm run api:sync -- ../quillet-cms/openapi.json   # refresh the wire types from the CMS
```

### Releasing

A release is cut from `main` by the `release` workflow, run by hand:

```bash
gh workflow run release.yml -f bump=patch          # or minor, major
gh workflow run release.yml -f version=1.0.0       # an exact version, such as the first one
gh workflow run release.yml -f dry_run=true        # check, build and pack; push nothing
```

It runs the checks, sets the version in `package.json`, commits it to `main`, tags it `v<version>`,
publishes that tag to npm and opens a GitHub release with notes from the commits since the last
tag. It stops before tagging if the tag or the npm version already exists, or if the `NPM_TOKEN`
secret is not set in the repository's `npm` environment.

Nothing publishes on its own: pushing a tag starts no workflow. To publish a tag that exists
already, such as one whose publish failed, run `gh workflow run publish.yml -f tag=v1.0.0`.

## Changelog

### 1.3.0

- A read times out: `timeout` (seconds, default 10) bounds each attempt, body included, and a read
  that runs out throws `TimeoutError`, a `NetworkError` with code `timeout`. The 10-second limit
  applies to every client, including one that sets nothing; `timeout: 0` restores no limit.
- An outage can be answered instead of thrown. An outage is a `NetworkError` or a status of 500 or
  above after the retries; a 4xx is thrown as before. `fallback.stale` keeps the last good answer
  of up to 1000 reads, through `invalidate()`, and answers it during an outage; a `Snapshot`
  handed to `createClient` answers reads that have none. For `fallback.backoff` seconds (30 by
  default) after an outage, a read that has a fallback skips the network. `onFallback` hears each
  such answer, `q.status()` reports whether the client is degraded, since when, and the last error, and
  `snapshotKey` names a read's entry in a snapshot. `.quilletrc` takes `timeout` and `fallback`
  (`stale`, `backoff`, `snapshot`); the Quillet CLI reads the same file and needs version 1.2.1 or
  later to accept those two keys. With none of these set, a client keeps nothing extra and
  throws as before. New exports: `TimeoutError`, `snapshotKey`, `FallbackEvent`,
  `FallbackSource`, `Snapshot` and `ClientStatus`.
- A read that Quillet itself answered 401, 403, 404 or 410 (a JSON body with a string `error`)
  drops its last good answer and its snapshot entry until it answers again; the same status from
  something in front of Quillet, such as a proxy's HTML page, withdraws nothing. Any answer below
  500 ends an outage.
- `quillet-sdk snapshot --out <file> [--lake <name>]... [--key <key>]... [--locale <tag>]...`
  reads each lake and key once per locale with the delivery key and writes a snapshot file; if
  any read fails it writes nothing and exits 1. Its entries are keyed without the origin, so a
  client configured with another CMS address reads them. `quillet()` and `quilletNext()` load the
  file `fallback.snapshot` names (relative to the config file it is written in, or to the working
  directory when given in code) and refuse one made for another project or environment. New
  exports from `./node`: `loadSnapshot`, `writeSnapshot` and `WriteSnapshotOptions`.

### 1.2.0

- Nested data lake paths: against a CMS that delivers them, `q.lake()`'s `fields` is the nested
  object of the lake's dotted paths, and `vars` and asset URLs apply at every depth.
  `Lake<T>['_meta']['fields']` is now `Record<string, LakeFieldMeta>`, keyed by full path, rather
  than keyed by `keyof T`. A lake of one-segment names reads as before.

### 1.1.0

- `q.lake(name, { locale, vars, missing })` loads a published data lake in one request, cached and
  revalidated like `get`; `Lake<T>`, `LakeMeta` and `LakeFieldMeta` type it, and the generated
  `Lakes` interface fills `T`. Next tags a lake read `quillet:lake:<name>` and
  `quillet:lakes:<project>/<env>`. `q.invalidate(key)` now also drops every cached lake, since any
  copy may sit in any lake. New exports: `LakeOptions` and `LAKE_NAME_PATTERN`.

### 1.0.0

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
