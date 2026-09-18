# Quillet — `@quillet/sdk`, the JavaScript SDK

Status: designed 2026-09-18. Builds on the CMS design (`quillet-cms/docs/superpowers/specs/2026-09-09-quillet-cms-design.md`, §5.2 delivery API and §8 SDK sketch) and the private-assets design (`2026-09-14-quillet-private-assets-design.md`). Where this document is silent, those apply. The CLI (`quillet-cli`) is a separate design that will reuse this package.

## 1. What this is

A read client for Quillet's delivery API, for sites and build scripts written in JavaScript or TypeScript. It fetches published content, resolves it into something a page can render, keeps private files private by streaming them through the site's own server, and renders variables such as `hello {{user_name}}!` into text. The first consumer is the Quillet documentation site.

It is **read-only**. Everything that writes — creating, publishing, backups — belongs to the CLI. The SDK never holds a `cli` key except for the one management-API route that generates TypeScript types (§7.1), and that key is a separate environment variable so a site's runtime never carries it.

### 1.1 Scope

In:

- Configuration from a file and environment variables (§3).
- `get`, `list`, `walk`, `tree` over the delivery API, with an ETag-aware cache and typed errors (§4).
- Assets: URL rewriting to a site-hosted proxy, a streaming proxy handler, `srcset` building, and the signed URL on request (§5).
- Interpolation of `{{ variables }}` and Markdown rendering (§6).
- Type generation from the environment's schemas, and a static-build walker (§7).
- A Next.js App Router entry point (§8).

Out, and why:

- Browser bundles and edge runtimes. The core is written fetch-only so they cost nothing later, but nothing is built, tested or documented for them now.
- Component rendering. A site owns its React components; the SDK gives it typed, discriminated block lists and helpers to walk a body.
- Writes of any kind. CLI.
- Webhook receivers. The CMS has no webhooks yet; the Next entry tags its fetches so `revalidateTag` works when they arrive.
- Python and other languages.

### 1.2 Runtimes

Node 22.12 or later for the Node and Next entry points (the config loader relies on `require()` of ES modules); the package is developed and tested on Node 26 (pinned in `.nvmrc`, as the CMS is). Next.js 15 or later, App Router only. The core entry point uses only `fetch`, `Request`, `Response`, `ReadableStream`, `URL` and `TextEncoder`, and no Node built-in, so it is importable from a React Server Component or an edge route without a bundler complaint.

## 2. Package shape

One npm package, `@quillet/sdk`, published from the `quillet-js` repository, ESM only, with three entry points:

| Import | Contains | May import from |
|---|---|---|
| `@quillet/sdk` | `createClient`, the client, cache, errors, interpolation, Markdown, asset helpers, `createAssetHandler`, all public types | Web platform APIs only |
| `@quillet/sdk/node` | `quillet()` (config file + env), `loadConfig`, `generateTypes`, `nodeAssetListener`, the `quillet-sdk` bin | core, `node:fs`, `node:path`, `node:http`, `node:stream` |
| `@quillet/sdk/next` | `quilletNext()`, `assetRoute` | core, node's config loader, `next/cache` types |

Why one package rather than three: one version to pin, one changelog, and the CLI depends on one thing. Why subpaths rather than one flat entry: a site that imports the core from a server component must not drag `node:fs` into a bundle, and a future browser or edge build is a new entry point rather than a restructure.

## 3. Configuration

### 3.1 Sources and precedence

Highest wins:

1. Options passed in code: `quillet({ locale: 'de-DE' })`.
2. Environment variables.
3. The config file.
4. Defaults.

**Credentials and the environment come from environment variables, never from the file.** `QUILLET_ENV`, `QUILLET_KEY_ID` and `QUILLET_KEY_SECRET` are the only way to say which environment to read and with which key. The file may carry an `env` as a default for local development, and it is overridden by `QUILLET_ENV` when set; the file may not carry a key id or secret at all, and a file that does is refused with `ConfigError: key.id and key.secret belong in QUILLET_KEY_ID and QUILLET_KEY_SECRET, not in .quilletrc`. The file is therefore always safe to commit.

### 3.2 The file

Searched from the working directory upward, first hit wins: `.quilletrc`, `.quilletrc.json`, `quillet.config.js`, `quillet.config.mjs`, `quillet.config.ts`. `.quilletrc` and `.quilletrc.json` are JSON. `quillet.config.*` is loaded synchronously through `createRequire` and must default-export the same object, so `quillet()` can be called at module top level without `await`; a config module therefore cannot use top-level `await`. `require()` of an ES module needs Node 22.12 or later, which is the package's floor; `.ts` works where Node strips types natively (22.18+, and 26) and otherwise fails with the loader's own error, which the SDK wraps as `ConfigError` naming the file. `QUILLET_CONFIG=<path>` names a file explicitly and skips the search.

```json
{
  "apiUrl": "https://cms.example.com",
  "project": "quillet",
  "env": "main",
  "locale": "en-US",
  "refs": 3,
  "cache": { "ttl": 0 },
  "assets": { "mode": "proxy", "path": "/media", "proxyPublic": false, "maxAge": 300 },
  "retry": { "attempts": 2 }
}
```

Any string value may contain `${VAR}`, resolved from the environment at load. An unresolved reference fails with `ConfigError: ${VAR} in .quilletrc is not set`. This is how a file says `"apiUrl": "${CMS_URL}"` without the SDK having to know every deployment's variable names.

Unknown keys are refused, so a typo is an error rather than a silently ignored option — except
`sync`, which belongs to the CLI and is ignored.

### 3.3 Environment variables

| Variable | Field | Notes |
|---|---|---|
| `QUILLET_API_URL` | `apiUrl` | Origin of the CMS, no trailing slash, no path |
| `QUILLET_PROJECT` | `project` | Project slug |
| `QUILLET_ENV` | `env` | Environment key. Overrides the file |
| `QUILLET_KEY_ID` | `key.id` | A `delivery` key's id. Env only |
| `QUILLET_KEY_SECRET` | `key.secret` | Its secret. Env only |
| `QUILLET_LOCALE` | `locale` | Default locale for reads |
| `QUILLET_MANAGEMENT_KEY` | — | `keyId:secret` of a `cli` key with `content:read`; read only by `generateTypes` (§7.1) |
| `QUILLET_CONFIG` | — | Path to the config file |

### 3.4 Resolved config

```ts
interface QuilletConfig {
  apiUrl: string          // required
  project: string         // required
  env: string             // required
  key: { id: string; secret: string }   // required
  locale?: string         // absent: the project's default, decided by the API
  refs: number            // 0..5, default 3
  cache: { ttl: number }  // seconds, default 0
  assets: { mode: 'proxy' | 'signed'; path: string; proxyPublic: boolean; maxAge: number }
                          // defaults: proxy, '/media', false, 300
  retry: { attempts: number }   // default 2
  fetch?: typeof fetch    // code only; injected transport
}
```

`createClient(config)` in the core takes the fully resolved object and reads nothing from the environment. `loadConfig(overrides?)` in the Node entry produces it from the three sources, validates it, and reports every missing required field in one `ConfigError` rather than the first. `quillet(overrides?)` is `createClient(loadConfig(overrides))`.

## 4. Reading content

### 4.1 The client

```ts
import { quillet } from '@quillet/sdk/node'

const q = quillet()

const hero = await q.get<Hero>('landing/hero', { locale: 'de-DE' })
const nav = await q.list('docs/', { depth: 2 })
for await (const { item, document } of q.walk('docs/')) { /* build a page */ }
```

| Method | Delivery route | Returns |
|---|---|---|
| `get<T>(key, { locale?, at?, refs?, vars? })` | `GET /d/v1/:project/:env/content/:key` | `Document<T>` |
| `list(prefix?, { locale?, depth?, tags?, at? })` | `GET /d/v1/:project/:env/list` | `Listing` |
| `walk(prefix?, { locale?, depth?, tags?, refs?, vars?, concurrency? })` | `list` at `depth` (default 10, the API's maximum) then `get` per item | `AsyncIterable<{ item: ListingItem; document: Document }>` |
| `tree(prefix?, { locale?, depth?, tags? })` | `list` | `FolderNode` |
| `invalidate(key?)` | — | `void` |
| `assets` | — | §5 |

`Document<T>` is the API's `ResolvedDocument` with `content: T` and every inlined asset in the body already converted to the SDK's `Asset` (§5.1). `_meta` is passed through unchanged. `Listing`, `ListingItem` and `Folder` are the API's `DeliveryListing`, `DeliveryItem` and `DeliveryFolder` under names a user can read. `tree` nests `Listing.folders` and `Listing.items` by path into `{ path, folder, items, children }`.

Keys are sent as written, segment by segment, never URL-encoded as a whole, because the route's `key` parameter is a wildcard path. A key that does not match `^[a-z0-9][a-z0-9_-]*(/[a-z0-9][a-z0-9_-]*)*$` is refused client-side with `QuilletError` code `invalid_key` before any request, so a typo is a clear error rather than a 404.

`walk` fetches the listing once — at `depth` 10, the API's maximum, unless told otherwise, because a listing answers one level by default and a walk means everything below — then documents with a bounded number in flight (default 4), yielding in listing order and releasing each document once it is yielded. It stops on the first error and rethrows it; a build that wants to continue past a missing document catches around `get` itself.

### 4.2 Authentication

Every delivery request carries `Authorization: Basic base64(keyId:secret)`, which is the scheme the OpenAPI document names. The secret never appears in a URL, a log line or an error message; `QuilletError.toString()` and the error's `details` redact it if the API ever echoes it.

### 4.3 Cache

An in-memory `Map` per client, keyed by the full request URL, holding `{ body, etag, storedAt }`.

- `ttl: 0` (default): every read sends `If-None-Match` when an entry exists. A 304 answers from the entry; a 200 replaces it. Correctness first: a site always sees what is published, at the cost of one conditional round trip.
- `ttl > 0`: an entry younger than `ttl` seconds answers without a request. Older entries revalidate as above. For static builds and long-running servers that prefer speed and accept staleness of at most `ttl`.
- `at` reads bypass the store entirely, in both directions, matching the API's `no-store`.
- `invalidate(key)` drops every entry whose URL is that key's content route, at any locale or depth; `invalidate()` drops everything.

The store is bounded to 1 000 entries with least-recently-used eviction so a `walk` over a large environment cannot grow without limit. The bound is a constant, not configuration.

### 4.4 Transport, retries and errors

`fetch` is injectable per client. The Next entry uses this to pass cache tags; tests use it to run without a server.

A `GET` answered 429 or 503 is retried up to `retry.attempts` times (default 2) with `Retry-After` honoured when present and exponential backoff from 250 ms otherwise, capped at 5 s. Nothing else is retried: a 4xx is the caller's to fix, a 5xx other than 503 is the server's, and a network failure is surfaced at once because the caller may be a build that should fail fast.

Errors are one class tree, every member carrying `status`, `code` (the API envelope's `error`, or `network`, `invalid_key`, `config`), `message` (the envelope's sentence) and `details` (the envelope's extra fields when any):

| Class | When |
|---|---|
| `QuilletError` | Base; any status not named below |
| `NotFoundError` | 404 |
| `UnauthorizedError` | 401, 403 |
| `RateLimitedError` | 429 after retries; carries `retryAfter` in seconds |
| `NetworkError` | `fetch` threw; wraps the cause |
| `ConfigError` | §3; thrown before any request |
| `MissingVariableError` | §6.1 with `missing: 'throw'` |

## 5. Assets

### 5.1 The `Asset` type

Delivery inlines an asset as `InlinedAsset`: `{ id, url, name, mime, size, width, height, alt, caption, decorative, visibility, variants }`, where `url` is the plain URL for a public file, a signed URL for a private file the key may read, and `null` for a private file it may not. The SDK converts every one it meets into:

```ts
type Asset = InlinedAsset & {
  originUrl: string | null   // what the API answered, untouched
  url: string | null         // what the page should render, per assets.mode
}
```

`assets.mode` decides `url`:

| Asset | `originUrl` | mode `proxy` (default) | mode `signed` |
|---|---|---|---|
| public | plain | plain, or `<path>/<id>` when `proxyPublic` | plain |
| private, key holds `assets:private` | signed | `<path>/<id>` | signed |
| private, key does not | `null` | `null` | `null` |

Proxying is the default for private files because it is what makes "private" mean the reader cannot reach the file: the browser sees a path on the site's host, never Quillet's host, a token, or a storage URL. Public files stay on Quillet by default because the API serves them with a year of `immutable` caching and a CDN can sit in front; a site that wants a single host opts in with `proxyPublic`.

A `null` stays `null`. The proxy cannot serve what the key cannot read, and a placeholder with the known dimensions and alt text is the degradation the private-assets design chose.

### 5.2 Helpers

```ts
q.assets.url(asset, { w?, f? })       // asset.url with ?w=&f= appended correctly
q.assets.signedUrl(asset)             // asset.originUrl; the signed URL of a private file in either mode
q.assets.srcset(asset, { widths?, format? })
```

`srcset` builds `"<url>?w=320 320w, <url>?w=640 640w, …"` from `variants.widths` (or the subset asked for, filtered to what the image offers) and appends with `&` when the URL already carries a query, which a signed URL always does. `format` picks one of `variants.formats`. On a non-image, or `variants: null`, it returns the plain URL once. Proxy URLs take the same `w` and `f` parameters, forwarded by the handler.

### 5.3 The proxy handler

```ts
import { createAssetHandler } from '@quillet/sdk'
const handle = createAssetHandler(q)   // (request: Request) => Promise<Response>
```

Given a request whose path is `<assets.path>/<id>` (the id is 26 lowercase base32 characters; anything else is a 404 without a request upstream), the handler:

1. Fetches `GET {apiUrl}/d/v1/{project}/assets/{id}` with `w` and `f` copied from the incoming query, and the incoming `Range` and `If-None-Match` headers forwarded. It authenticates with the delivery key as HTTP basic (§5.4).
2. Streams the upstream body back unchanged, with these headers forwarded: `Content-Type`, `Content-Length`, `Content-Range`, `Accept-Ranges`, `ETag`, `Content-Disposition`, `X-Content-Type-Options`, and `Content-Security-Policy`, which the CMS sets on an SVG so a script inside it cannot run on the reader's origin — and a proxy serves it on the site's own origin, where that matters most. Status 200, 206, 304 and 416 pass through as they are.
3. Replaces `Cache-Control` with `private, max-age=<assets.maxAge>` (default 300). Never `public`, never `immutable`: the site is the authority on who may read this, and a shared cache in front of it must not decide otherwise. For a public file in `proxyPublic` mode the upstream's own year-long header is forwarded instead.
4. Answers upstream 404 with a bare 404, 401 and 403 with 404 as well (the key has no right to the file, and the reader learns nothing), and anything else with 502, logging the upstream status once.

`HEAD` behaves as `GET` without a body. The handler does not look at the reader's cookies or session: deciding whether a *reader* may see a private file is the site's business, done before the handler is called, in the route that wraps it.

`nodeAssetListener(q)` in the Node entry adapts it to `(req: IncomingMessage, res: ServerResponse) => void` for a plain `http` server or Express; `assetRoute(q)` in the Next entry returns `{ GET, HEAD }` for a route file (§8).

### 5.4 CMS prerequisite: the bytes route accepts a delivery key

Today `GET /d/v1/:project/assets/:id` opens a private file only with the `exp` and `sig` the API mints when it inlines the asset into a document. A proxy that holds only the key cannot open the file, and a proxy URL that carried the token would expire with it, breaking any page cached longer than the token's six to twelve hours.

So the CMS gains one alternative on that route: a request carrying HTTP basic auth with a `delivery` key of the same project that holds the `assets:private` scope is served the private file exactly as a valid token is, including the same `Cache-Control: private` posture; the CMS design fixes the `max-age` for a key-opened answer. Public files are unchanged and keyless. A key without the scope, of another project, revoked or expired gets the same 404 a bad token gets. That is a bounded change in `quillet-cms`, specified there (`docs/superpowers/specs/2026-09-18-quillet-asset-bytes-by-key-design.md`), and it is the one thing this SDK depends on that the API does not provide today. It shipped 2026-09-19 as [quilletcms/quillet-cms#5](https://github.com/quilletcms/quillet-cms/pull/5); against a CMS at or after that pull request the proxy opens private files as described above, and on an older CMS it serves public files and answers 404 for private ones, with `assets.mode: 'signed'` the working option until then.

## 6. Interpolation and rendering

### 6.1 Variables

Content may contain `{{ user_name }}`: two braces, optional whitespace, a name of letters, digits, underscores and dots. Dots walk into nested variables (`{{ user.name }}`). Nothing else: no filters, conditionals or loops. A literal `{{` is written `\{{`.

```ts
import { interpolate, applyVars } from '@quillet/sdk'

interpolate('hello {{ user_name }}!', { user_name: 'Iegor' })   // 'hello Iegor!'
```

- Values are `string | number | boolean` or an object of them for dotted access. A number or boolean is written with `String()`.
- `missing` decides what an unknown name becomes: `'keep'` (default) leaves the placeholder as written, `'empty'` removes it, `'throw'` raises `MissingVariableError` naming the variable and, when known, the document key and path.
- `applyVars(document, vars, options)` returns a new document with interpolation applied to the body string of an `md` or `text` document, and to every string at any depth of a `json` body, inlined components included. It never touches `_meta`, and it skips the fields of an `Asset` (recognised by `isAsset`), so a file name or URL cannot be rewritten. `q.get(key, { vars })` and `q.walk(prefix, { vars })` call it before returning.

The syntax is deliberately the smallest thing that satisfies the request, because an authoring-side convention this is easy to extend (filters, defaults) and impossible to shrink once content depends on it. A richer template language is a design of its own.

### 6.2 Markdown

```ts
import { renderMarkdown } from '@quillet/sdk'
const html = await renderMarkdown(doc.content, { allowHtml: false })
```

Uses the pipeline the dashboard previews with, so what an editor sees is what a site renders: `remark-parse`, `remark-gfm`, `remark-rehype`, `rehype-sanitize` (GitHub's default schema), `rehype-stringify`. Raw HTML in the source is stripped unless `allowHtml: true`, so a variable's value cannot become markup. Interpolation happens before rendering, by design: a variable may hold Markdown when an author wants it to.

`richtext` fields need nothing: the API stores them as sanitised HTML.

### 6.3 Body helpers

`isAsset(v)` and `isRef(v)` are type guards for an inlined asset and an unresolved `{ $ref }` (present only with `refs: 0` or past the inline budget). `walk(content, visitor)` visits every value in a body depth-first with its dotted path, and does not descend into an `Asset`. These exist so a site that transforms bodies uses the same recognition the SDK does.

## 7. Types and static builds

### 7.1 `generateTypes`

```ts
import { generateTypes } from '@quillet/sdk/node'
await generateTypes({ out: 'src/quillet.d.ts', draft: false })
```

Calls `GET /api/v1/projects/:project/envs/:env/types` with `QUILLET_MANAGEMENT_KEY` as HTTP basic and `If-None-Match` taken from the first line of the existing output file, where the generator writes `// quillet-types etag: W/"…"`. On 304 the file is left untouched and the function returns `{ changed: false }`; on 200 it writes the header line and the body and returns `{ changed: true }`. `draft: true` sends `draft=1`. Absent `QUILLET_MANAGEMENT_KEY` is a `ConfigError` that says which variable and which key kind it needs.

The package ships a bin, `quillet-sdk`, with one command, `types [--out <file>] [--draft]`, reading the config the same way `quillet()` does. The CLI will expose the same function as `quillet types`; the bin exists so a site can run typegen in its `prebuild` script without installing the CLI.

Typed reads are `q.get<Schemas['hero']>('landing/hero')` against the generated file. The SDK does not validate a body against a type at runtime; the API already validated it against the schema on save.

### 7.2 Static builds

`q.walk` (§4.1) is the build primitive: a listing under a prefix, every document fetched with bounded concurrency, each paired with its listing item so a page has its title, order, tags and schema beside its body. `q.tree` gives navigation. Together with `generateTypes` in `prebuild`, that is what the documentation site needs from this package.

## 8. Next.js entry

```ts
// lib/quillet.ts
import { quilletNext } from '@quillet/sdk/next'
export const q = quilletNext()

// app/media/[id]/route.ts
import { assetRoute } from '@quillet/sdk/next'
import { q } from '@/lib/quillet'
export const { GET, HEAD } = assetRoute(q)
```

`quilletNext(overrides?)` loads config as `quillet()` does and injects a `fetch` that adds `next: { tags: ['quillet', 'quillet:<project>/<env>', 'quillet:<key>'] }` to every content read and `'quillet:list:<prefix>'` to every listing, so `revalidateTag('quillet')` purges everything Quillet-sourced and `revalidateTag('quillet:docs/intro')` one page. Next 15 caches a fetch only when told to, so every read also carries `next.revalidate`: 60 seconds by default, or the `revalidate` option of `quilletNext` (`false` keeps an entry until its tag is revalidated). The SDK's own in-memory cache is turned off under Next (`ttl: 0` with no store), because Next's data cache is the cache and two layers would disagree about freshness. `at` reads pass `cache: 'no-store'`.

`assetRoute(q)` returns `{ GET, HEAD }` wrapping `createAssetHandler(q)`. The handlers read the request, so Next treats the route as dynamic without any export. The route file must live where `assets.path` points (`app/media/[id]/route.ts` for the default). A site that gates private files by reader checks its session in that file before delegating to the handler.

## 9. Repository

```
quillet-js/
  .nvmrc                      26
  package.json                @quillet/sdk, "type": "module", exports ., ./node, ./next; bin quillet-sdk
  tsconfig.json               strict, NodeNext, declaration, outDir dist
  openapi.json                copied from quillet-cms; refreshed by `npm run api:sync -- <path>`
  src/
    api/schema.ts             generated by openapi-typescript from openapi.json; committed — a .ts so tsc emits its declarations into dist
    core/                     client.ts cache.ts errors.ts keys.ts assets.ts asset-handler.ts
                              interpolate.ts markdown.ts walk.ts types.ts index.ts
    node/                     config.ts (search, ${VAR}, env, validation) listener.ts typegen.ts bin.ts index.ts
    next/                     index.ts
  test/                       mirrors src; fixtures/ holds recorded delivery responses
  docs/superpowers/specs/     this document
  README.md                   quickstart: install, .quilletrc, env, get/list, proxy route, typegen
```

Tooling: TypeScript 6, ESLint and Prettier with the CMS's rules copied in (its config package is not published), Vitest. Build is `tsc` alone; no bundler, because there is nothing to bundle in an ESM library and a bundler is one more place a `node:` import can hide. Public types are hand-named aliases over the generated wire types (`Document`, `Listing`, `ListingItem`, `Folder`, `Asset`, `ResolvedMeta`), so regenerating the schema cannot rename what a user imports.

CI on GitHub Actions: lint, test and build on every push and pull request; `npm publish` on a `v*` tag with provenance. Version `0.1.0` at first publish.

## 10. Testing

Unit, with an injected `fetch` and fixtures shaped by the OpenAPI schemas:

- Config: precedence of code over env over file over default; `${VAR}` resolution and its error; the search order and `QUILLET_CONFIG`; a key in the file refused; every missing required field reported together; unknown keys refused.
- Client: the URL built for each method and option; basic auth header; key validation; `If-None-Match` sent and a 304 answered from the store; `ttl` honoured; `at` never cached; `invalidate` by key and wholesale; LRU eviction at the bound; retry on 429 and 503 with `Retry-After`; each error class from its status, with the secret redacted.
- Assets: `url` per mode and visibility (the six cells of §5.1); `srcset` with and without an existing query, with a subset of widths, on a non-image; the handler's header forwarding, `Range` and `If-None-Match` passthrough, status mapping, `Cache-Control` rewrite, `HEAD`, and a malformed id refused without an upstream call.
- Interpolation: whitespace, dotted paths, escaped braces, each `missing` mode, non-string values, `applyVars` over `md`, `text` and nested `json` with an asset left untouched and `_meta` untouched.
- Markdown: GFM tables and task lists, raw HTML stripped by default and kept with `allowHtml`.
- `walk`: order, concurrency bound observed via the fake transport, error propagation. `tree`: nesting.
- Typegen: 304 leaves the file, 200 writes header and body, missing management key.
- Next: the tags added per call; `assetRoute` exports `GET` and `HEAD`.

Smoke, only when `QUILLET_SMOKE_URL`, `QUILLET_SMOKE_PROJECT`, `QUILLET_SMOKE_ENV`, `QUILLET_SMOKE_KEY_ID` and `QUILLET_SMOKE_KEY_SECRET` are set, otherwise skipped with one log line: `get`, `list`, `walk` over a small prefix, a public asset through the proxy handler with a `Range`, and a 304 on a second `get`.

## 11. Decisions, in one place

| Decision | Chosen | Rejected | Why |
|---|---|---|---|
| Packaging | One package, three entry points | Monorepo of packages; one flat Node package | One version to pin; a `node:` import must not reach a server component; edge and browser are new entries, not a restructure |
| Credentials | Environment variables only | In the rc file | The file is committed; the key is not |
| Private file delivery | Proxy on the site by default; signed URL available | Signed URLs only | The reader must not be able to reach the file; the signed URL remains for a site that needs it |
| Proxy authentication | Delivery key opens the bytes route (CMS change) | Token in the proxy URL | Stable URLs, no token in the browser, cached pages keep working |
| Public files | Direct Quillet URL by default | Always proxied | A year of `immutable` caching and a CDN are worth keeping; `proxyPublic` for one-host sites |
| Cache default | `ttl: 0`, conditional every read | A positive default | A site must see what is published; a build opts into staleness |
| Interpolation syntax | `{{ name }}` with dotted paths, escaped by `\{{` | Filters, conditionals | Smallest thing that satisfies the request; extensible later, unshrinkable once used |
| Markdown | remark + GFM + rehype-sanitize | marked | Parity with the dashboard preview |
| Typegen key | `QUILLET_MANAGEMENT_KEY`, typegen only | Reuse the delivery key | The route is management API; a site's runtime never carries a `cli` key |
| Build | `tsc`, ESM only | Bundler, dual CJS | Nothing to bundle; Node 22+ and Next are ESM-native |
