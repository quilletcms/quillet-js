# `@quillet/sdk` Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build `@quillet/sdk`, the read-only JavaScript SDK for Quillet's delivery API: config from file and env, `get`/`list`/`walk`/`tree` with an ETag cache, a streaming proxy for private files, `{{ variable }}` interpolation, Markdown rendering, type generation, and a Next.js entry.

**Architecture:** One ESM package with three entry points. `src/core` is fetch-only and platform-neutral (client, cache, errors, assets, proxy handler, interpolation, Markdown). `src/node` adds the config file loader, an `http` listener for the proxy, type generation and the `quillet-sdk` bin. `src/next` adapts the client to Next's fetch cache tags and exports a route handler. Wire types are generated from the CMS's `openapi.json` into a `.ts` source so `tsc` publishes their declarations; public types are hand-named aliases over them.

**Tech Stack:** TypeScript 6 (strict, NodeNext), Node 26 (engines `>=22`), Vitest 5, ESLint 10 + typescript-eslint 8 + Prettier 3 with the CMS's rules, `openapi-typescript` 7, unified 11 (`remark-parse`, `remark-gfm`, `remark-rehype`, `rehype-sanitize`, `rehype-stringify`).

**Spec:** `docs/superpowers/specs/2026-09-18-quillet-js-sdk-design.md` (in this repository). Read it first; every task below cites the section it implements.

## Global Constraints

- Node `>=22` in `engines`; `.nvmrc` says `26`. Developed and tested on Node 26.
- ESM only: `"type": "module"`, built by `tsc` alone into `dist/`, no bundler.
- `src/core/**` imports nothing from `node:*` and nothing from `src/node` or `src/next`. It uses only `fetch`, `Request`, `Response`, `ReadableStream`, `URL`, `TextEncoder`, `btoa`.
- Credentials come only from `QUILLET_KEY_ID` and `QUILLET_KEY_SECRET`. A key in the config file is refused (spec §3.1).
- The secret never appears in a URL, a log line or an error message (spec §4.2).
- Prettier: `semi: false`, `singleQuote: true`, `printWidth: 100`, `trailingComma: 'all'`. Run `npm run lint` before every commit.
- Test runner: Vitest; every test file lives under `test/` mirroring `src/`, named `*.test.ts`. Tests never hit the network: `fetch` is injected.
- Commit messages: `type(scope): sentence`, lower case, no period, ending with `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`.
- Branches: `feat/sdk` is the base. Lanes are `feat/sdk-client`, `feat/sdk-proxy`, `feat/sdk-text`, `feat/sdk-config`, each branched from `feat/sdk` after Task 1 is merged there, each in its own worktree. Lanes do not edit `src/core/index.ts`, `src/node/index.ts`, `package.json` or `README.md`; Task 6 owns those.

## Execution shape

```
Task 1 (base, on feat/sdk)  ─┬─ Task 2 lane A  feat/sdk-client   client, cache, keys, assets
                             ├─ Task 3 lane B  feat/sdk-proxy    asset handler, node listener
                             ├─ Task 4 lane C  feat/sdk-text     interpolate, applyVars, markdown
                             └─ Task 5 lane D  feat/sdk-config   config loader, typegen, bin
                                     ↓ review each lane, merge --no-ff into feat/sdk
Task 6 (integration, on feat/sdk)   index files, quillet(), vars on get/walk, next entry, smoke, README, CI
Task 7 (CMS, separate repo)         bytes route accepts a delivery key — its own spec and plan in quillet-cms
```

Tasks 2 to 5 share only what Task 1 produces. Their file sets are disjoint.

## File structure

| File | Owner | Responsibility |
|---|---|---|
| `package.json`, `tsconfig.json`, `tsconfig.build.json`, `eslint.config.js`, `.prettierrc`, `.prettierignore`, `.gitignore`, `.nvmrc`, `vitest.config.ts` | Task 1 | Tooling |
| `openapi.json`, `scripts/api-sync.mjs`, `src/api/schema.ts` | Task 1 | Wire contract copied from the CMS and the types generated from it |
| `src/core/types.ts` | Task 1 | Public type names over the wire types; `QuilletConfig`; `Transport` |
| `src/core/errors.ts` | Task 1 | The error classes; `errorFromResponse`; `redact` |
| `src/core/body.ts` | Task 1 | `isAsset`, `isRef`, `walk` |
| `src/core/auth.ts` | Task 1 | `basicAuth` |
| `test/helpers/*`, `test/fixtures/*` | Task 1 | Fake fetch, test config, recorded delivery answers |
| `src/core/keys.ts` | Task 2 | Key and prefix validation |
| `src/core/cache.ts` | Task 2 | LRU response cache with ETags |
| `src/core/transport.ts` | Task 2 | URL building, basic auth, retry |
| `src/core/assets.ts` | Task 2 | `toAsset`, `convertAssets`, `assetUrl`, `signedUrl`, `srcset`, `appendQuery` |
| `src/core/client.ts` | Task 2 | `createClient`: `get`, `list`, `walk`, `tree`, `invalidate`, `assets` |
| `src/core/asset-handler.ts` | Task 3 | `createAssetHandler` (Request → Response) |
| `src/node/listener.ts` | Task 3 | `nodeAssetListener` (IncomingMessage, ServerResponse) |
| `src/core/interpolate.ts` | Task 4 | `interpolate`, `applyVars` |
| `src/core/markdown.ts` | Task 4 | `renderMarkdown` |
| `src/node/config.ts` | Task 5 | `findConfigFile`, `readConfigFile`, `fromEnv`, `loadConfig` |
| `src/node/typegen.ts` | Task 5 | `generateTypes` |
| `src/node/bin.ts`, `src/node/cli.ts` | Task 5 | `quillet-sdk types`: `main()` and the executable that calls it |
| `src/core/index.ts`, `src/node/index.ts`, `src/next/index.ts` | Task 6 | Entry points; `quillet()`, `quilletNext()`, `assetRoute` |
| `test/smoke/delivery.smoke.test.ts`, `README.md`, `.github/workflows/ci.yml` | Task 6 | Smoke suite, docs, CI |

---

### Task 1: Scaffold, wire types, public types, errors, body helpers

Sequential, on `feat/sdk`. Everything else branches from the commit this task ends on.

**Files:**
- Create: `package.json`, `tsconfig.json`, `tsconfig.build.json`, `eslint.config.js`, `.prettierrc`, `.prettierignore`, `.gitignore`, `.nvmrc`, `vitest.config.ts`
- Create: `scripts/api-sync.mjs`, `openapi.json` (copied), `src/api/schema.ts` (generated)
- Create: `src/core/types.ts`, `src/core/errors.ts`, `src/core/body.ts`, `src/core/auth.ts`, `test/helpers/fake-fetch.ts`, `test/helpers/config.ts`, `test/fixtures/document.json`, `test/fixtures/listing.json`
- Test: `test/core/errors.test.ts`, `test/core/body.test.ts`, `test/core/auth.test.ts`

**Interfaces:**
- Produces `src/core/types.ts`:
  ```ts
  export type InlinedAsset, AssetVariants, ResolvedMeta, ResolvedDocument, Listing, ListingItem, Folder, FolderMeta, DocumentType
  export type Asset = InlinedAsset & { originUrl: string | null }
  export interface Document<T = unknown> extends Omit<ResolvedDocument, 'content'> { content: T }
  export interface FolderNode { path: string; title: string | null; description: string | null; order: number | null; items: ListingItem[]; children: FolderNode[] }
  export interface AssetsConfig { mode: 'proxy' | 'signed'; path: string; proxyPublic: boolean; maxAge: number }
  export interface QuilletConfig { apiUrl: string; project: string; env: string; key: { id: string; secret: string }; locale?: string; refs: number; cache: { ttl: number }; assets: AssetsConfig; retry: { attempts: number }; fetch?: typeof fetch }
  export interface Transport { readonly config: QuilletConfig; readonly fetch: typeof fetch }
  export const DEFAULTS: { refs: 3; cache: { ttl: 0 }; assets: AssetsConfig; retry: { attempts: 2 } }
  ```
- Produces `src/core/errors.ts`:
  ```ts
  export class QuilletError extends Error { readonly status: number; readonly code: string; readonly details: Record<string, unknown>; constructor(message: string, init: { status: number; code: string; details?: Record<string, unknown>; cause?: unknown }) }
  export class NotFoundError, UnauthorizedError, NetworkError, ConfigError extends QuilletError
  export class RateLimitedError extends QuilletError { readonly retryAfter: number }
  export class MissingVariableError extends QuilletError { readonly variable: string; readonly key?: string; readonly path?: string }
  export function redact(text: string, secret: string | undefined): string
  export async function errorFromResponse(res: Response, secret?: string): Promise<QuilletError>
  ```
- Produces `src/core/body.ts`:
  ```ts
  export const ASSET_ID_PATTERN = /^[a-z2-7]{26}$/
  export function isAsset(value: unknown): value is InlinedAsset
  export function isRef(value: unknown): value is { $ref: string }
  export function walk(content: unknown, visitor: (value: unknown, path: string) => void): void
  ```

- [ ] **Step 1: Create the tooling files**

`.nvmrc`:
```
26
```

`.gitignore`:
```
node_modules/
dist/
coverage/
*.tsbuildinfo
*.log
.DS_Store
.env
.env.*
!.env.example
.superpowers/
.claude/worktrees
```

`.prettierrc`:
```json
{ "semi": false, "singleQuote": true, "printWidth": 100, "trailingComma": "all" }
```

`.prettierignore`:
```
node_modules
dist
coverage
package-lock.json
openapi.json
src/api/schema.ts
```

`package.json`:
```json
{
  "name": "@quillet/sdk",
  "version": "0.1.0",
  "description": "Read client for the Quillet CMS delivery API",
  "license": "MIT",
  "type": "module",
  "engines": { "node": ">=22" },
  "repository": { "type": "git", "url": "git+https://github.com/quilletcms/quillet-js.git" },
  "exports": {
    ".": { "types": "./dist/core/index.d.ts", "default": "./dist/core/index.js" },
    "./node": { "types": "./dist/node/index.d.ts", "default": "./dist/node/index.js" },
    "./next": { "types": "./dist/next/index.d.ts", "default": "./dist/next/index.js" }
  },
  "bin": { "quillet-sdk": "./dist/node/cli.js" },
  "files": ["dist", "README.md"],
  "scripts": {
    "build": "tsc -p tsconfig.build.json",
    "typecheck": "tsc -p tsconfig.json --noEmit",
    "test": "vitest run",
    "test:watch": "vitest",
    "lint": "eslint . && prettier --check .",
    "format": "prettier --write .",
    "api:sync": "node scripts/api-sync.mjs",
    "api:types": "openapi-typescript openapi.json -o src/api/schema.ts"
  },
  "dependencies": {
    "rehype-sanitize": "^6.0.0",
    "rehype-stringify": "^10.0.1",
    "remark-gfm": "^4.0.1",
    "remark-parse": "^11.0.0",
    "remark-rehype": "^11.1.2",
    "unified": "^11.0.5"
  },
  "devDependencies": {
    "@eslint/js": "^10.0.1",
    "@types/node": "^26.6.1",
    "eslint": "^10.10.0",
    "eslint-config-prettier": "^10.1.8",
    "globals": "^17.12.0",
    "openapi-typescript": "^7.13.0",
    "prettier": "^3.9.8",
    "typescript": "^6.0.3",
    "typescript-eslint": "^8.70.0",
    "vitest": "^5.0.1"
  }
}
```

`tsconfig.json` (typecheck and tests; includes `test/`):
```json
{
  "compilerOptions": {
    "target": "ES2023",
    "lib": ["ES2023", "DOM", "DOM.Iterable"],
    "module": "nodenext",
    "moduleResolution": "nodenext",
    "isolatedModules": true,
    "esModuleInterop": true,
    "forceConsistentCasingInFileNames": true,
    "skipLibCheck": true,
    "strict": true,
    "noUnusedLocals": true,
    "noUnusedParameters": true,
    "declaration": true,
    "sourceMap": true,
    "resolveJsonModule": true,
    "noEmit": true,
    "types": ["node"]
  },
  "include": ["src", "test", "scripts", "vitest.config.ts", "eslint.config.js"]
}
```

`DOM` is in `lib` because the core uses `Request`, `Response` and `ReadableStream` as web types; `@types/node` declares the same globals, and both agree on Node 22+.

`tsconfig.build.json`:
```json
{
  "extends": "./tsconfig.json",
  "compilerOptions": { "noEmit": false, "outDir": "dist", "rootDir": "src", "incremental": true },
  "include": ["src"]
}
```

`eslint.config.js` (the CMS's shared config minus the React plugins, which have nothing to lint here):
```js
import js from '@eslint/js'
import globals from 'globals'
import tseslint from 'typescript-eslint'
import prettier from 'eslint-config-prettier'

export default tseslint.config(
  { ignores: ['dist/**', 'coverage/**', 'src/api/schema.ts'] },
  js.configs.recommended,
  tseslint.configs.recommended,
  prettier,
  { files: ['**/*.ts'], languageOptions: { globals: { ...globals.node, ...globals.browser } } },
  { files: ['**/*.js', '**/*.mjs'], languageOptions: { globals: globals.node } },
)
```

`vitest.config.ts`:
```ts
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
  },
})
```

- [ ] **Step 2: Copy the OpenAPI contract and generate wire types**

`scripts/api-sync.mjs`:
```js
// Copies the CMS's openapi.json into this repository and regenerates the wire
// types. Usage: npm run api:sync -- /path/to/quillet-cms/openapi.json
import { copyFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { execSync } from 'node:child_process'

const source = process.argv[2]
if (!source) {
  console.error('usage: npm run api:sync -- <path to quillet-cms/openapi.json>')
  process.exit(1)
}
copyFileSync(resolve(source), resolve('openapi.json'))
execSync('npm run api:types', { stdio: 'inherit' })
console.log('openapi.json and src/api/schema.ts refreshed')
```

Run, from the `quillet-js` checkout, with the path to the CMS checkout you have (the main checkout is `/Users/iegorkozakov/projects/Quillet/quillet-cms/openapi.json`):

```bash
npm install
npm run api:sync -- /Users/iegorkozakov/projects/Quillet/quillet-cms/openapi.json
```

Expected: `src/api/schema.ts` exists and contains `InlinedAsset`, `ResolvedDocument`, `DeliveryListing` under `components['schemas']`. Verify with `grep -c "InlinedAsset\|ResolvedDocument\|DeliveryListing" src/api/schema.ts` printing a number of at least 3.

The generated file is `.ts`, not `.d.ts`, on purpose: `tsc` does not copy an input `.d.ts` into `dist/`, so a published `dist/core/types.d.ts` referencing `../api/schema.js` would point at nothing. A `.ts` source of pure types is emitted as an empty `schema.js` plus `schema.d.ts`, which is what the published declarations need.

- [ ] **Step 3: Write `src/core/types.ts`**

```ts
import type { components } from '../api/schema.js'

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
export interface Document<T = unknown> extends Omit<ResolvedDocument, 'content'> {
  content: T
}

/** `tree()`'s answer: a listing nested by folder path. */
export interface FolderNode {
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
```

- [ ] **Step 4: Write the failing tests for errors**

`test/core/errors.test.ts`:
```ts
import { describe, expect, it } from 'vitest'
import {
  ConfigError,
  NetworkError,
  NotFoundError,
  QuilletError,
  RateLimitedError,
  UnauthorizedError,
  errorFromResponse,
  redact,
} from '../../src/core/errors.js'

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })

describe('errorFromResponse', () => {
  it('maps 404 to NotFoundError with the envelope', async () => {
    const err = await errorFromResponse(json(404, { error: 'not_found', message: 'No such document.' }))
    expect(err).toBeInstanceOf(NotFoundError)
    expect(err.status).toBe(404)
    expect(err.code).toBe('not_found')
    expect(err.message).toBe('No such document.')
  })

  it('maps 401 and 403 to UnauthorizedError', async () => {
    expect(await errorFromResponse(json(401, { error: 'unauthorized', message: 'x' }))).toBeInstanceOf(UnauthorizedError)
    expect(await errorFromResponse(json(403, { error: 'forbidden', message: 'x' }))).toBeInstanceOf(UnauthorizedError)
  })

  it('maps 429 to RateLimitedError with retryAfter from the header', async () => {
    const err = await errorFromResponse(
      json(429, { error: 'rate_limited', message: 'Slow down.' }, { 'retry-after': '7' }),
    )
    expect(err).toBeInstanceOf(RateLimitedError)
    expect((err as RateLimitedError).retryAfter).toBe(7)
  })

  it('keeps extra envelope fields in details', async () => {
    const err = await errorFromResponse(
      json(422, { error: 'validation_failed', message: 'Bad.', fields: { locale: 'Unknown locale.' } }),
    )
    expect(err).toBeInstanceOf(QuilletError)
    expect(err.code).toBe('validation_failed')
    expect(err.details).toEqual({ fields: { locale: 'Unknown locale.' } })
  })

  it('falls back to http_<status> when the body is not an envelope', async () => {
    const err = await errorFromResponse(new Response('<html>', { status: 502 }))
    expect(err.code).toBe('http_502')
    expect(err.status).toBe(502)
  })

  it('redacts the secret wherever the API echoed it', async () => {
    const err = await errorFromResponse(
      json(401, { error: 'unauthorized', message: 'Key s3cret is wrong', echo: 's3cret' }),
      's3cret',
    )
    expect(err.message).toBe('Key [redacted] is wrong')
    expect(JSON.stringify(err.details)).not.toContain('s3cret')
  })
})

describe('redact', () => {
  it('replaces every occurrence and tolerates no secret', () => {
    expect(redact('a s b s', 's')).toBe('a [redacted] b [redacted]')
    expect(redact('a s b', undefined)).toBe('a s b')
    expect(redact('a s b', '')).toBe('a s b')
  })
})

describe('classes', () => {
  it('carry status and code and are instanceof QuilletError', () => {
    expect(new NetworkError('down', { cause: new Error('x') })).toMatchObject({ status: 0, code: 'network' })
    expect(new ConfigError('bad')).toMatchObject({ status: 0, code: 'config' })
    expect(new ConfigError('bad')).toBeInstanceOf(QuilletError)
  })
})
```

- [ ] **Step 5: Run the tests to see them fail**

Run: `npx vitest run test/core/errors.test.ts`
Expected: FAIL, cannot find module `../../src/core/errors.js`.

- [ ] **Step 6: Write `src/core/errors.ts`**

```ts
interface ErrorInit {
  status: number
  code: string
  details?: Record<string, unknown>
  cause?: unknown
}

/** Every error this package throws. `code` is the API envelope's `error`, or one of ours. */
export class QuilletError extends Error {
  readonly status: number
  readonly code: string
  readonly details: Record<string, unknown>

  constructor(message: string, init: ErrorInit) {
    super(message, init.cause === undefined ? undefined : { cause: init.cause })
    this.name = new.target.name
    this.status = init.status
    this.code = init.code
    this.details = init.details ?? {}
  }
}

export class NotFoundError extends QuilletError {}
export class UnauthorizedError extends QuilletError {}

export class RateLimitedError extends QuilletError {
  readonly retryAfter: number
  constructor(message: string, init: ErrorInit & { retryAfter: number }) {
    super(message, init)
    this.retryAfter = init.retryAfter
  }
}

export class NetworkError extends QuilletError {
  constructor(message: string, init: { cause?: unknown } = {}) {
    super(message, { status: 0, code: 'network', cause: init.cause })
  }
}

export class ConfigError extends QuilletError {
  constructor(message: string, details?: Record<string, unknown>) {
    super(message, { status: 0, code: 'config', details })
  }
}

export class MissingVariableError extends QuilletError {
  readonly variable: string
  readonly key?: string
  readonly path?: string
  constructor(variable: string, where: { key?: string; path?: string } = {}) {
    const at = [where.key, where.path].filter(Boolean).join(' at ')
    super(`Variable {{ ${variable} }} is not set${at ? ` (${at})` : ''}`, {
      status: 0,
      code: 'missing_variable',
    })
    this.variable = variable
    this.key = where.key
    this.path = where.path
  }
}

/** Replaces every occurrence of the secret. A missing or empty secret changes nothing. */
export function redact(text: string, secret: string | undefined): string {
  if (!secret) return text
  return text.split(secret).join('[redacted]')
}

function redactDeep(value: unknown, secret: string | undefined): unknown {
  if (typeof value === 'string') return redact(value, secret)
  if (Array.isArray(value)) return value.map((v) => redactDeep(v, secret))
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, redactDeep(v, secret)]),
    )
  }
  return value
}

/** Turns a non-2xx delivery or management answer into the matching error class. */
export async function errorFromResponse(res: Response, secret?: string): Promise<QuilletError> {
  let code = `http_${res.status}`
  let message = `Quillet answered ${res.status}`
  let details: Record<string, unknown> = {}
  const text = await res.text().catch(() => '')
  try {
    const body = JSON.parse(text) as Record<string, unknown>
    if (body && typeof body === 'object' && typeof body.error === 'string') {
      const { error, message: sentence, ...rest } = body
      code = error
      if (typeof sentence === 'string') message = sentence
      details = redactDeep(rest, secret) as Record<string, unknown>
    }
  } catch {
    // not JSON: keep the fallback code and message
  }
  message = redact(message, secret)
  const init = { status: res.status, code, details }
  switch (res.status) {
    case 404:
      return new NotFoundError(message, init)
    case 401:
    case 403:
      return new UnauthorizedError(message, init)
    case 429: {
      const header = Number(res.headers.get('retry-after'))
      return new RateLimitedError(message, { ...init, retryAfter: Number.isFinite(header) ? header : 0 })
    }
    default:
      return new QuilletError(message, init)
  }
}
```

- [ ] **Step 7: Run the error tests**

Run: `npx vitest run test/core/errors.test.ts`
Expected: PASS, 9 tests.

- [ ] **Step 8: Write the failing tests for body helpers**

`test/core/body.test.ts`:
```ts
import { describe, expect, it } from 'vitest'
import { isAsset, isRef, walk } from '../../src/core/body.js'

export const publicAsset = {
  id: 'abcdefghijklmnopqrstuvwxyz',
  url: 'https://cms.test/d/v1/acme/assets/abcdefghijklmnopqrstuvwxyz',
  name: 'hero.png',
  mime: 'image/png',
  size: 1234,
  width: 1200,
  height: 800,
  alt: 'A hero',
  caption: null,
  decorative: false,
  visibility: 'public' as const,
  variants: { widths: [320, 640, 1200], formats: ['webp', 'avif', 'jpeg', 'png'] as const },
}

describe('isAsset', () => {
  it('recognises an inlined asset and nothing else', () => {
    expect(isAsset(publicAsset)).toBe(true)
    expect(isAsset({ ...publicAsset, url: null })).toBe(true)
    expect(isAsset({ id: 'short', url: null, mime: 'x', visibility: 'public' })).toBe(false)
    expect(isAsset({ $ref: 'docs/intro' })).toBe(false)
    expect(isAsset('abcdefghijklmnopqrstuvwxyz')).toBe(false)
    expect(isAsset(null)).toBe(false)
  })
})

describe('isRef', () => {
  it('recognises an unresolved reference only', () => {
    expect(isRef({ $ref: 'docs/intro' })).toBe(true)
    expect(isRef({ $ref: 'docs/intro', extra: 1 })).toBe(false)
    expect(isRef({ ref: 'x' })).toBe(false)
  })
})

describe('walk', () => {
  it('visits every value with its dotted path and does not enter an asset', () => {
    const seen: string[] = []
    walk({ title: 'T', blocks: [{ image: publicAsset, n: 1 }] }, (_value, path) => seen.push(path))
    expect(seen).toEqual(['', 'title', 'blocks', 'blocks.0', 'blocks.0.image', 'blocks.0.n'])
  })
})
```

- [ ] **Step 9: Run to see it fail**

Run: `npx vitest run test/core/body.test.ts`
Expected: FAIL, cannot find module.

- [ ] **Step 10: Write `src/core/body.ts`**

```ts
import type { InlinedAsset } from './types.js'

/** An asset id: 26 lower-case base32 characters (the CMS's `ASSET_ID_PATTERN`). */
export const ASSET_ID_PATTERN = /^[a-z2-7]{26}$/

/** True for the object delivery writes where a `{ "$asset": … }` pointer stood. */
export function isAsset(value: unknown): value is InlinedAsset {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const v = value as Record<string, unknown>
  return (
    typeof v.id === 'string' &&
    ASSET_ID_PATTERN.test(v.id) &&
    'url' in v &&
    typeof v.mime === 'string' &&
    (v.visibility === 'public' || v.visibility === 'private')
  )
}

/** True for a `{ "$ref": "<key>" }` delivery left as written (`refs=0`, or past the budget). */
export function isRef(value: unknown): value is { $ref: string } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const keys = Object.keys(value)
  return keys.length === 1 && keys[0] === '$ref' && typeof (value as { $ref: unknown }).$ref === 'string'
}

/**
 * Depth-first over a body. The visitor sees every value — the root, each
 * object, each array, each primitive — with its dotted path (`''` for the
 * root, `blocks.0.title` inside). It is called for an asset but never for the
 * asset's fields, so a URL is never mistaken for content.
 */
export function walk(content: unknown, visitor: (value: unknown, path: string) => void): void {
  const visit = (value: unknown, path: string) => {
    visitor(value, path)
    if (isAsset(value)) return
    if (Array.isArray(value)) {
      value.forEach((item, i) => visit(item, path ? `${path}.${i}` : String(i)))
    } else if (value && typeof value === 'object') {
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        visit(v, path ? `${path}.${k}` : k)
      }
    }
  }
  visit(content, '')
}
```

- [ ] **Step 10a: Write `src/core/auth.ts`** (both the client and the proxy need it, in different lanes)

```ts
/** The scheme the OpenAPI document names for a key: HTTP basic, `keyId:secret`. */
export function basicAuth(id: string, secret: string): string {
  return `Basic ${btoa(`${id}:${secret}`)}`
}
```

`test/core/auth.test.ts`:
```ts
import { expect, it } from 'vitest'
import { basicAuth } from '../../src/core/auth.js'

it('encodes id:secret as HTTP basic', () => {
  expect(basicAuth('app_x', 's3')).toBe(`Basic ${Buffer.from('app_x:s3').toString('base64')}`)
})
```

- [ ] **Step 10b: Add the shared test helpers and fixtures every lane uses**

`test/helpers/fake-fetch.ts`:
```ts
/** A `fetch` that records what was asked and answers from a handler. */
export interface RecordedCall {
  url: string
  method: string
  headers: Headers
  init: RequestInit
}

export function fakeFetch(handler: (url: URL, init: RequestInit) => Response | Promise<Response>) {
  const calls: RecordedCall[] = []
  const fetchImpl = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const url = new URL(href)
    calls.push({ url: url.href, method: (init.method ?? 'GET').toUpperCase(), headers: new Headers(init.headers), init })
    return handler(url, init)
  }) as typeof fetch
  return { fetch: fetchImpl, calls }
}

export function jsonResponse(body: unknown, init: { status?: number; headers?: Record<string, string> } = {}) {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: { 'content-type': 'application/json', ...init.headers },
  })
}

/** A queue of answers, consumed in order; the last one repeats. */
export function sequence(...responses: Array<() => Response>) {
  let i = 0
  return () => responses[Math.min(i++, responses.length - 1)]()
}
```

`test/helpers/config.ts`:
```ts
import { DEFAULTS, type QuilletConfig } from '../../src/core/types.js'

export function testConfig(overrides: Partial<QuilletConfig> = {}): QuilletConfig {
  return {
    apiUrl: 'https://cms.test',
    project: 'acme',
    env: 'main',
    key: { id: 'app_test', secret: 's3cret' },
    refs: DEFAULTS.refs,
    cache: { ...DEFAULTS.cache },
    assets: { ...DEFAULTS.assets },
    retry: { ...DEFAULTS.retry },
    ...overrides,
  }
}
```

`test/fixtures/document.json` — one `json` document with a public asset, a private asset the key may read (signed URL), a private asset it may not (null URL), an unresolved reference, and two `{{ variables }}`. The three ids are 26 characters of `[a-z2-7]`; keep them exactly:
```json
{
  "key": "landing/hero",
  "locale": "de-DE",
  "type": "json",
  "content": {
    "title": "Hallo {{ user.name }}",
    "subtitle": "Welcome",
    "image": {
      "id": "PUB",
      "url": "https://cms.test/d/v1/acme/assets/PUB",
      "name": "hero.png",
      "mime": "image/png",
      "size": 1234,
      "width": 1200,
      "height": 800,
      "alt": "A hero",
      "caption": null,
      "decorative": false,
      "visibility": "public",
      "variants": { "widths": [320, 640, 1200], "formats": ["webp", "avif", "jpeg", "png"] }
    },
    "brochure": {
      "id": "PRV",
      "url": "https://cms.test/d/v1/acme/assets/PRV?exp=1760000000&sig=abc",
      "name": "brochure.pdf",
      "mime": "application/pdf",
      "size": 99999,
      "width": null,
      "height": null,
      "alt": null,
      "caption": null,
      "decorative": false,
      "visibility": "private",
      "variants": null
    },
    "secret": {
      "id": "NUL",
      "url": null,
      "name": "secret.png",
      "mime": "image/png",
      "size": 10,
      "width": 10,
      "height": 10,
      "alt": "Hidden",
      "caption": null,
      "decorative": false,
      "visibility": "private",
      "variants": { "widths": [], "formats": ["webp", "avif", "jpeg", "png"] }
    },
    "cta": { "$ref": "components/cta" },
    "blocks": [{ "_component": "text", "body": "Hi {{ user_name }}!" }]
  },
  "_meta": {
    "resolvedLocale": "de-DE",
    "fallbackLocale": "en-US",
    "fallbacks": ["subtitle"],
    "version": 4,
    "publishedAt": "2026-09-01T10:00:00.000Z",
    "contentHash": "h-hero-4",
    "refs": [{ "path": "cta", "key": "components/cta", "missing": true }],
    "assets": [
      { "path": "image", "id": "PUB" },
      { "path": "brochure", "id": "PRV" },
      { "path": "secret", "id": "NUL" }
    ]
  }
}
```
Replace `PUB` with `pub7aaaaaaaaaaaaaaaaaaaaaa`, `PRV` with `prv7bbbbbbbbbbbbbbbbbbbbbb` and `NUL` with `nul7cccccccccccccccccccccc` everywhere in that file before saving it.

`test/fixtures/listing.json`:
```json
{
  "prefix": "docs/",
  "locale": "en-US",
  "folder": { "title": "Docs", "description": null, "order": 1 },
  "folders": [
    { "title": "Guides", "description": null, "order": 2, "path": "docs/guides/" },
    { "title": "Reference", "description": "API", "order": 1, "path": "docs/reference/" }
  ],
  "items": [
    { "key": "docs/intro", "locale": "en-US", "type": "md", "title": "Intro", "order": 0, "tags": ["start"], "schema": null, "version": 2, "publishedAt": "2026-09-01T10:00:00.000Z", "contentHash": "h-intro-2" },
    { "key": "docs/guides/start", "locale": "en-US", "type": "md", "title": "Start", "order": 0, "tags": [], "schema": null, "version": 1, "publishedAt": "2026-09-01T10:00:00.000Z", "contentHash": "h-start-1" },
    { "key": "docs/reference/api", "locale": "en-US", "type": "json", "title": "API", "order": 0, "tags": [], "schema": "page", "version": 3, "publishedAt": "2026-09-01T10:00:00.000Z", "contentHash": "h-api-3" }
  ]
}
```

- [ ] **Step 11: Run every test, lint, typecheck**

Run: `npx vitest run && npm run lint && npm run typecheck`
Expected: all pass. If Prettier complains, run `npm run format` and re-run.

- [ ] **Step 12: Commit**

```bash
git add -A
git commit -m "chore: scaffold the package with wire types, errors and body helpers

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

Then create the four lane branches and worktrees from this commit:

```bash
for lane in client proxy text config; do git worktree add ../quillet-js-$lane -b feat/sdk-$lane; done
```

Each lane runs `npm install` in its worktree before starting.

---

### Task 2 (lane A, `feat/sdk-client`): keys, cache, transport, assets, client

Implements spec §4 (reading), §5.1 and §5.2 (asset conversion and helpers). Does **not** implement `vars` on `get`/`walk`; Task 6 adds that once lane C's `applyVars` has merged.

**Files:**
- Create: `src/core/keys.ts`, `src/core/cache.ts`, `src/core/transport.ts`, `src/core/assets.ts`, `src/core/client.ts`
- Test: `test/core/keys.test.ts`, `test/core/cache.test.ts`, `test/core/transport.test.ts`, `test/core/assets.test.ts`, `test/core/client.test.ts`

**Interfaces:**
- Consumes from Task 1: `QuilletConfig`, `Asset`, `InlinedAsset`, `Document`, `Listing`, `ListingItem`, `FolderNode`, `AssetsConfig` (types.ts); `QuilletError`, `NetworkError`, `errorFromResponse` (errors.ts); `isAsset` (body.ts); `basicAuth` (auth.ts); `fakeFetch`, `jsonResponse`, `sequence`, `testConfig`, the two fixtures.
- Produces:
  ```ts
  // keys.ts
  export const KEY_PATTERN: RegExp; export const PREFIX_PATTERN: RegExp
  export function assertKey(key: string): void        // throws QuilletError code 'invalid_key'
  export function assertPrefix(prefix: string): void  // throws QuilletError code 'invalid_prefix'
  // cache.ts
  export interface CacheEntry { body: unknown; etag: string | null; storedAt: number }
  export class ResponseCache { constructor(max?: number, now?: () => number); get(url): CacheEntry | undefined; set(url, body, etag): CacheEntry; isFresh(entry, ttlSeconds): boolean; delete(url): void; deleteWhere(pred: (url: string) => boolean): void; clear(): void; readonly size: number }
  // transport.ts
  export type Query = Record<string, string | number | boolean | undefined>
  export function deliveryUrl(config: Pick<QuilletConfig, 'apiUrl' | 'project' | 'env'>, path: string, query?: Query): string
  export function retryDelay(res: Response, attempt: number): number
  export function requestWithRetry(fetchImpl: typeof fetch, url: string, init: RequestInit, options: { attempts: number; sleep?: (ms: number) => Promise<void> }): Promise<Response>
  // assets.ts
  export function appendQuery(url: string, params: Record<string, string | number | undefined>): string
  export function proxyPath(assets: AssetsConfig, id: string): string
  export function toAsset(inlined: InlinedAsset, assets: AssetsConfig): Asset
  export function convertAssets<T>(content: T, assets: AssetsConfig): T
  export function assetUrl(asset: Asset, options?: { w?: number; f?: string }): string | null
  export function signedUrl(asset: Asset): string | null
  export function srcset(asset: Asset, options?: { widths?: number[]; format?: string }): string
  // client.ts
  export interface GetOptions { locale?: string; at?: string | Date; refs?: number }
  export interface ListOptions { locale?: string; at?: string | Date; depth?: number; tags?: string[] }
  export interface WalkOptions extends ListOptions { refs?: number; concurrency?: number }   // depth defaults to WALK_DEPTH
  export const WALK_DEPTH = 10
  export interface WalkEntry<T = unknown> { item: ListingItem; document: Document<T> }
  export interface QuilletClient { readonly config: QuilletConfig; readonly fetch: typeof fetch; get<T = unknown>(key: string, options?: GetOptions): Promise<Document<T>>; list(prefix?: string, options?: ListOptions): Promise<Listing>; walk<T = unknown>(prefix?: string, options?: WalkOptions): AsyncIterable<WalkEntry<T>>; tree(prefix?: string, options?: ListOptions): Promise<FolderNode>; invalidate(key?: string): void; readonly assets: { url: typeof assetUrl; signedUrl: typeof signedUrl; srcset: typeof srcset } }
  export interface ClientDependencies { cache?: ResponseCache | null }   // null disables the store (Next uses this)
  export function createClient(config: QuilletConfig, deps?: ClientDependencies): QuilletClient
  ```

- [ ] **Step 1: Keys — failing test**

`test/core/keys.test.ts`:
```ts
import { describe, expect, it } from 'vitest'
import { assertKey, assertPrefix } from '../../src/core/keys.js'

describe('assertKey', () => {
  it('accepts slash-separated lower-case segments', () => {
    for (const key of ['intro', 'docs/guides/intro', 'a1/b_2/c-3']) expect(() => assertKey(key)).not.toThrow()
  })
  it('refuses anything else with code invalid_key', () => {
    for (const key of ['', 'Docs/intro', 'docs//intro', '/docs', 'docs/', 'docs/in tro', '-x', 'docs/../x']) {
      expect(() => assertKey(key)).toThrow(expect.objectContaining({ code: 'invalid_key' }))
    }
  })
})

describe('assertPrefix', () => {
  it('accepts the empty prefix and slash-terminated folders', () => {
    for (const p of ['', 'docs/', 'docs/guides/']) expect(() => assertPrefix(p)).not.toThrow()
  })
  it('refuses a prefix without its trailing slash, or with bad segments', () => {
    for (const p of ['docs', '/docs/', 'Docs/', 'docs//']) {
      expect(() => assertPrefix(p)).toThrow(expect.objectContaining({ code: 'invalid_prefix' }))
    }
  })
})
```

- [ ] **Step 2: Run it** — `npx vitest run test/core/keys.test.ts` — Expected: FAIL, module not found.

- [ ] **Step 3: Write `src/core/keys.ts`**

```ts
import { QuilletError } from './errors.js'

const SEGMENT = '[a-z0-9][a-z0-9_-]*'

/** A document key: one or more segments joined by `/` (CMS design §4.1). */
export const KEY_PATTERN = new RegExp(`^${SEGMENT}(/${SEGMENT})*$`)
/** A folder prefix: empty, or segments each ending in `/`. */
export const PREFIX_PATTERN = new RegExp(`^(${SEGMENT}/)*$`)

export function assertKey(key: string): void {
  if (KEY_PATTERN.test(key)) return
  throw new QuilletError(
    `Not a document key: "${key}". A key is slash-separated segments of lower-case letters, digits, hyphens and underscores, like docs/guides/intro.`,
    { status: 0, code: 'invalid_key' },
  )
}

export function assertPrefix(prefix: string): void {
  if (PREFIX_PATTERN.test(prefix)) return
  throw new QuilletError(
    `Not a folder prefix: "${prefix}". A prefix is empty or ends in a slash, like docs/ or docs/guides/.`,
    { status: 0, code: 'invalid_prefix' },
  )
}
```

- [ ] **Step 4: Run it** — Expected: PASS. Commit: `git add -A && git commit -m "feat(core): validate document keys and prefixes" -m "Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"`

- [ ] **Step 5: Cache — failing test**

`test/core/cache.test.ts`:
```ts
import { describe, expect, it } from 'vitest'
import { ResponseCache } from '../../src/core/cache.js'

describe('ResponseCache', () => {
  it('stores body and etag and reports freshness against a ttl', () => {
    let now = 1_000_000
    const cache = new ResponseCache(10, () => now)
    const entry = cache.set('u', { a: 1 }, 'W/"x"')
    expect(cache.get('u')).toEqual({ body: { a: 1 }, etag: 'W/"x"', storedAt: 1_000_000 })
    expect(cache.isFresh(entry, 0)).toBe(false)
    expect(cache.isFresh(entry, 60)).toBe(true)
    now += 61_000
    expect(cache.isFresh(entry, 60)).toBe(false)
  })

  it('evicts the least recently used entry past the bound', () => {
    const cache = new ResponseCache(2)
    cache.set('a', 1, null)
    cache.set('b', 2, null)
    cache.get('a') // a is now the most recent
    cache.set('c', 3, null)
    expect(cache.get('b')).toBeUndefined()
    expect(cache.get('a')?.body).toBe(1)
    expect(cache.size).toBe(2)
  })

  it('deletes by url, by predicate, and wholesale', () => {
    const cache = new ResponseCache()
    cache.set('x?1', 1, null)
    cache.set('x?2', 2, null)
    cache.set('y', 3, null)
    cache.delete('y')
    expect(cache.size).toBe(2)
    cache.deleteWhere((url) => url.startsWith('x?'))
    expect(cache.size).toBe(0)
    cache.set('z', 1, null)
    cache.clear()
    expect(cache.size).toBe(0)
  })
})
```

- [ ] **Step 6: Run it** — Expected: FAIL.

- [ ] **Step 7: Write `src/core/cache.ts`**

```ts
export interface CacheEntry {
  body: unknown
  etag: string | null
  storedAt: number
}

/**
 * The client's in-memory store (spec §4.3): one entry per request URL, least
 * recently used evicted past the bound. The bound is a constant of the client,
 * not configuration, so a walk over a large environment stays bounded.
 */
export class ResponseCache {
  private readonly entries = new Map<string, CacheEntry>()

  constructor(
    private readonly max = 1000,
    private readonly now: () => number = Date.now,
  ) {}

  get(url: string): CacheEntry | undefined {
    const entry = this.entries.get(url)
    if (!entry) return undefined
    // Re-insert so iteration order is least recent first.
    this.entries.delete(url)
    this.entries.set(url, entry)
    return entry
  }

  set(url: string, body: unknown, etag: string | null): CacheEntry {
    const entry: CacheEntry = { body, etag, storedAt: this.now() }
    this.entries.delete(url)
    this.entries.set(url, entry)
    if (this.entries.size > this.max) {
      const oldest = this.entries.keys().next().value
      if (oldest !== undefined) this.entries.delete(oldest)
    }
    return entry
  }

  isFresh(entry: CacheEntry, ttlSeconds: number): boolean {
    return ttlSeconds > 0 && this.now() - entry.storedAt < ttlSeconds * 1000
  }

  delete(url: string): void {
    this.entries.delete(url)
  }

  deleteWhere(predicate: (url: string) => boolean): void {
    for (const url of [...this.entries.keys()]) if (predicate(url)) this.entries.delete(url)
  }

  clear(): void {
    this.entries.clear()
  }

  get size(): number {
    return this.entries.size
  }
}
```

- [ ] **Step 8: Run it** — Expected: PASS. Commit: `feat(core): add the LRU response cache`.

- [ ] **Step 9: Transport — failing test**

`test/core/transport.test.ts`:
```ts
import { describe, expect, it } from 'vitest'
import { NetworkError } from '../../src/core/errors.js'
import { basicAuth, deliveryUrl, requestWithRetry, retryDelay } from '../../src/core/transport.js'
import { fakeFetch, jsonResponse, sequence } from '../helpers/fake-fetch.js'
import { testConfig } from '../helpers/config.js'

describe('basicAuth', () => {
  it('encodes id:secret', () => {
    expect(basicAuth('app_x', 's3')).toBe(`Basic ${Buffer.from('app_x:s3').toString('base64')}`)
  })
})

describe('deliveryUrl', () => {
  it('builds the delivery route and drops undefined or empty query values', () => {
    const url = deliveryUrl(testConfig({ apiUrl: 'https://cms.test/' }), '/content/docs/intro', {
      locale: 'de-DE',
      at: undefined,
      refs: 0,
      tags: '',
    })
    expect(url).toBe('https://cms.test/d/v1/acme/main/content/docs/intro?locale=de-DE&refs=0')
  })
})

describe('retryDelay', () => {
  it('honours Retry-After up to the cap and backs off exponentially otherwise', () => {
    expect(retryDelay(new Response(null, { status: 429, headers: { 'retry-after': '2' } }), 0)).toBe(2000)
    expect(retryDelay(new Response(null, { status: 429, headers: { 'retry-after': '60' } }), 0)).toBe(5000)
    expect(retryDelay(new Response(null, { status: 503 }), 0)).toBe(250)
    expect(retryDelay(new Response(null, { status: 503 }), 1)).toBe(500)
    expect(retryDelay(new Response(null, { status: 503 }), 5)).toBe(5000)
  })
})

describe('requestWithRetry', () => {
  const noSleep = async () => {}

  it('retries 429 and 503 on GET up to the attempt count', async () => {
    const { fetch, calls } = fakeFetch(
      sequence(
        () => jsonResponse({}, { status: 503 }),
        () => jsonResponse({}, { status: 429 }),
        () => jsonResponse({ ok: true }),
      ),
    )
    const res = await requestWithRetry(fetch, 'https://cms.test/x', { method: 'GET' }, { attempts: 2, sleep: noSleep })
    expect(res.status).toBe(200)
    expect(calls).toHaveLength(3)
  })

  it('gives up after the attempts and returns the last answer', async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse({}, { status: 503 }))
    const res = await requestWithRetry(fetch, 'https://cms.test/x', {}, { attempts: 2, sleep: noSleep })
    expect(res.status).toBe(503)
    expect(calls).toHaveLength(3)
  })

  it('does not retry other statuses or non-GET methods', async () => {
    const a = fakeFetch(() => jsonResponse({}, { status: 500 }))
    await requestWithRetry(a.fetch, 'https://cms.test/x', {}, { attempts: 2, sleep: noSleep })
    expect(a.calls).toHaveLength(1)
    const b = fakeFetch(() => jsonResponse({}, { status: 503 }))
    await requestWithRetry(b.fetch, 'https://cms.test/x', { method: 'POST' }, { attempts: 2, sleep: noSleep })
    expect(b.calls).toHaveLength(1)
  })

  it('wraps a thrown fetch in NetworkError without the URL query', async () => {
    const { fetch } = fakeFetch(() => {
      throw new TypeError('fetch failed')
    })
    const err: unknown = await requestWithRetry(fetch, 'https://cms.test/x?secret=1', {}, {
      attempts: 0,
      sleep: noSleep,
    }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(NetworkError)
    expect((err as Error).message).toBe('Could not reach https://cms.test')
  })
})
```

- [ ] **Step 10: Run it** — Expected: FAIL.

- [ ] **Step 11: Write `src/core/transport.ts`**

```ts
import { NetworkError } from './errors.js'
import type { QuilletConfig } from './types.js'

export { basicAuth } from './auth.js'

export type Query = Record<string, string | number | boolean | undefined>

/** `{apiUrl}/d/v1/{project}/{env}{path}?…`, with undefined and empty values left out. */
export function deliveryUrl(
  config: Pick<QuilletConfig, 'apiUrl' | 'project' | 'env'>,
  path: string,
  query: Query = {},
): string {
  const base = config.apiUrl.replace(/\/+$/, '')
  const url = new URL(`${base}/d/v1/${config.project}/${config.env}${path}`)
  for (const [name, value] of Object.entries(query)) {
    if (value === undefined || value === '') continue
    url.searchParams.set(name, String(value))
  }
  return url.href
}

const MAX_DELAY_MS = 5000

/** `Retry-After` when the server says so, else 250 ms doubling; both capped at five seconds. */
export function retryDelay(res: Response, attempt: number): number {
  const header = Number(res.headers.get('retry-after'))
  if (Number.isFinite(header) && header > 0) return Math.min(header * 1000, MAX_DELAY_MS)
  return Math.min(250 * 2 ** attempt, MAX_DELAY_MS)
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * One request, retried on 429 and 503 for GET and HEAD only (spec §4.4). A
 * thrown fetch becomes a NetworkError naming the origin and nothing more, so a
 * key in a URL could never leak through it.
 */
export async function requestWithRetry(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  options: { attempts: number; sleep?: (ms: number) => Promise<void> },
): Promise<Response> {
  const sleep = options.sleep ?? defaultSleep
  const method = (init.method ?? 'GET').toUpperCase()
  const idempotent = method === 'GET' || method === 'HEAD'
  for (let attempt = 0; ; attempt++) {
    let res: Response
    try {
      res = await fetchImpl(url, init)
    } catch (cause) {
      throw new NetworkError(`Could not reach ${new URL(url).origin}`, { cause })
    }
    const retryable = idempotent && (res.status === 429 || res.status === 503)
    if (!retryable || attempt >= options.attempts) return res
    await res.body?.cancel().catch(() => {})
    await sleep(retryDelay(res, attempt))
  }
}
```

- [ ] **Step 12: Run it** — Expected: PASS. Commit: `feat(core): build delivery urls and retry rate-limited reads`.

- [ ] **Step 13: Assets — failing test**

`test/core/assets.test.ts`:
```ts
import { describe, expect, it } from 'vitest'
import {
  appendQuery,
  assetUrl,
  convertAssets,
  signedUrl,
  srcset,
  toAsset,
} from '../../src/core/assets.js'
import { DEFAULTS, type AssetsConfig, type InlinedAsset } from '../../src/core/types.js'
import fixture from '../fixtures/document.json' with { type: 'json' }

const content = fixture.content as unknown as {
  image: InlinedAsset
  brochure: InlinedAsset
  secret: InlinedAsset
}
const proxy: AssetsConfig = { ...DEFAULTS.assets }
const signed: AssetsConfig = { ...DEFAULTS.assets, mode: 'signed' }

describe('toAsset', () => {
  it('leaves a public file on Quillet in proxy mode unless proxyPublic', () => {
    expect(toAsset(content.image, proxy).url).toBe(content.image.url)
    expect(toAsset(content.image, { ...proxy, proxyPublic: true }).url).toBe(`/media/${content.image.id}`)
    expect(toAsset(content.image, signed).url).toBe(content.image.url)
  })
  it('routes a readable private file through the proxy, and keeps the signed url as originUrl', () => {
    const a = toAsset(content.brochure, proxy)
    expect(a.url).toBe(`/media/${content.brochure.id}`)
    expect(a.originUrl).toBe(content.brochure.url)
    expect(toAsset(content.brochure, signed).url).toBe(content.brochure.url)
  })
  it('keeps null null in both modes', () => {
    expect(toAsset(content.secret, proxy)).toMatchObject({ url: null, originUrl: null })
    expect(toAsset(content.secret, signed)).toMatchObject({ url: null, originUrl: null })
  })
  it('honours a custom path', () => {
    expect(toAsset(content.brochure, { ...proxy, path: '/files' }).url).toBe(`/files/${content.brochure.id}`)
  })
})

describe('convertAssets', () => {
  it('converts every asset at any depth, leaves everything else, and is idempotent', () => {
    const once = convertAssets(fixture.content, proxy) as typeof fixture.content & {
      brochure: { originUrl: string }
    }
    expect(once.brochure.originUrl).toBe(content.brochure.url)
    expect(once.cta).toEqual({ $ref: 'components/cta' })
    expect(once.blocks[0].body).toBe('Hi {{ user_name }}!')
    expect(convertAssets(once, proxy)).toEqual(once)
  })
})

describe('appendQuery, assetUrl, signedUrl', () => {
  it('appends with ? or & as the url requires', () => {
    expect(appendQuery('https://x/a', { w: 320 })).toBe('https://x/a?w=320')
    expect(appendQuery('https://x/a?exp=1&sig=s', { w: 320, f: 'webp' })).toBe('https://x/a?exp=1&sig=s&w=320&f=webp')
    expect(appendQuery('https://x/a', {})).toBe('https://x/a')
  })
  it('assetUrl appends w and f to the rendered url; signedUrl answers originUrl', () => {
    const a = toAsset(content.brochure, proxy)
    expect(assetUrl(a, { w: 640 })).toBe(`/media/${a.id}?w=640`)
    expect(signedUrl(a)).toBe(content.brochure.url)
    expect(assetUrl(toAsset(content.secret, proxy))).toBeNull()
  })
})

describe('srcset', () => {
  it('lists every offered width, or the subset asked for, with an optional format', () => {
    const a = toAsset(content.image, proxy)
    expect(srcset(a)).toBe(
      `${a.url}?w=320 320w, ${a.url}?w=640 640w, ${a.url}?w=1200 1200w`,
    )
    expect(srcset(a, { widths: [640, 9999], format: 'webp' })).toBe(`${a.url}?w=640&f=webp 640w`)
  })
  it('returns the plain url once for a non-image and empty for a null url', () => {
    expect(srcset(toAsset(content.brochure, signed))).toBe(content.brochure.url)
    expect(srcset(toAsset(content.secret, proxy))).toBe('')
  })
})
```

- [ ] **Step 14: Run it** — Expected: FAIL.

- [ ] **Step 15: Write `src/core/assets.ts`**

```ts
import { isAsset } from './body.js'
import type { Asset, AssetsConfig, InlinedAsset } from './types.js'

/** Appends query parameters with `?` or `&` as the URL requires; undefined values are skipped. */
export function appendQuery(url: string, params: Record<string, string | number | undefined>): string {
  const pairs = Object.entries(params)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
  if (pairs.length === 0) return url
  return `${url}${url.includes('?') ? '&' : '?'}${pairs.join('&')}`
}

/** Where the site serves an asset when it proxies it. */
export function proxyPath(assets: AssetsConfig, id: string): string {
  return `${assets.path}/${id}`
}

/** Spec §5.1: decide what a page renders from what the API answered and the configured mode. */
export function toAsset(inlined: InlinedAsset, assets: AssetsConfig): Asset {
  const originUrl = inlined.url
  let url = originUrl
  if (assets.mode === 'proxy' && originUrl !== null) {
    if (inlined.visibility === 'private' || assets.proxyPublic) url = proxyPath(assets, inlined.id)
  }
  return { ...inlined, originUrl, url }
}

/** Every inlined asset in a body becomes an `Asset`; everything else is copied as it is. */
export function convertAssets<T>(content: T, assets: AssetsConfig): T {
  const convert = (value: unknown): unknown => {
    if (isAsset(value)) return 'originUrl' in value ? value : toAsset(value, assets)
    if (Array.isArray(value)) return value.map(convert)
    if (value && typeof value === 'object') {
      return Object.fromEntries(
        Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, convert(v)]),
      )
    }
    return value
  }
  return convert(content) as T
}

/** `asset.url` with `?w=` and `?f=` appended the right way; null stays null. */
export function assetUrl(asset: Asset, options: { w?: number; f?: string } = {}): string | null {
  return asset.url === null ? null : appendQuery(asset.url, { w: options.w, f: options.f })
}

/** The API's own URL: signed for a private file, in either mode (spec §5.2). */
export function signedUrl(asset: Asset): string | null {
  return asset.originUrl
}

/** A `srcset` from the widths the image offers, or the subset asked for. */
export function srcset(asset: Asset, options: { widths?: number[]; format?: string } = {}): string {
  const url = asset.url
  if (url === null) return ''
  const offered = asset.variants?.widths ?? []
  const wanted = options.widths
  const widths = wanted ? offered.filter((w) => wanted.includes(w)) : offered
  if (widths.length === 0) return url
  return widths.map((w) => `${appendQuery(url, { w, f: options.format })} ${w}w`).join(', ')
}
```

- [ ] **Step 16: Run it** — Expected: PASS. Commit: `feat(core): convert inlined assets and build srcsets`.

- [ ] **Step 17: Client — failing test**

`test/core/client.test.ts`:
```ts
import { describe, expect, it } from 'vitest'
import { ResponseCache } from '../../src/core/cache.js'
import { createClient } from '../../src/core/client.js'
import { NotFoundError, RateLimitedError, UnauthorizedError } from '../../src/core/errors.js'
import { fakeFetch, jsonResponse, sequence } from '../helpers/fake-fetch.js'
import { testConfig } from '../helpers/config.js'
import document from '../fixtures/document.json' with { type: 'json' }
import listing from '../fixtures/listing.json' with { type: 'json' }

const docFor = (key: string) => ({ ...document, key })

describe('get', () => {
  it('requests the content route with basic auth, locale and refs, and converts assets', async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse(document, { headers: { etag: 'W/"1"' } }))
    const q = createClient(testConfig({ locale: 'en-US', fetch }))
    const doc = await q.get<{ brochure: { url: string; originUrl: string } }>('landing/hero', { locale: 'de-DE' })
    expect(calls[0].url).toBe('https://cms.test/d/v1/acme/main/content/landing/hero?locale=de-DE&refs=3')
    expect(calls[0].headers.get('authorization')).toBe(`Basic ${Buffer.from('app_test:s3cret').toString('base64')}`)
    expect(doc.content.brochure.url).toBe(`/media/${document.content.brochure.id}`)
    expect(doc._meta.version).toBe(4)
  })

  it('refuses a bad key before any request', async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse(document))
    const q = createClient(testConfig({ fetch }))
    await expect(q.get('Bad Key')).rejects.toMatchObject({ code: 'invalid_key' })
    expect(calls).toHaveLength(0)
  })

  it('sends If-None-Match on the second read and answers a 304 from the store', async () => {
    const { fetch, calls } = fakeFetch(
      sequence(
        () => jsonResponse(document, { headers: { etag: 'W/"1"' } }),
        () => new Response(null, { status: 304, headers: { etag: 'W/"1"' } }),
      ),
    )
    const q = createClient(testConfig({ fetch }))
    const first = await q.get('landing/hero')
    const second = await q.get('landing/hero')
    expect(calls[1].headers.get('if-none-match')).toBe('W/"1"')
    expect(second).toEqual(first)
  })

  it('serves from the store without a request inside the ttl', async () => {
    let now = 0
    const { fetch, calls } = fakeFetch(() => jsonResponse(document, { headers: { etag: 'W/"1"' } }))
    const q = createClient(testConfig({ fetch, cache: { ttl: 60 } }), { cache: new ResponseCache(1000, () => now) })
    await q.get('landing/hero')
    await q.get('landing/hero')
    expect(calls).toHaveLength(1)
    now = 61_000
    await q.get('landing/hero')
    expect(calls).toHaveLength(2)
    expect(calls[1].headers.get('if-none-match')).toBe('W/"1"')
  })

  it('never caches an at= read, in either direction', async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse(document, { headers: { etag: 'W/"1"' } }))
    const q = createClient(testConfig({ fetch, cache: { ttl: 60 } }))
    await q.get('landing/hero', { at: new Date('2026-03-15T00:00:00Z') })
    await q.get('landing/hero', { at: '2026-03-15T00:00:00.000Z' })
    expect(calls).toHaveLength(2)
    expect(calls[0].url).toContain('at=2026-03-15T00%3A00%3A00.000Z')
    expect(calls[1].headers.get('if-none-match')).toBeNull()
  })

  it('does nothing with the store when it is disabled', async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse(document, { headers: { etag: 'W/"1"' } }))
    const q = createClient(testConfig({ fetch }), { cache: null })
    await q.get('landing/hero')
    await q.get('landing/hero')
    expect(calls).toHaveLength(2)
    expect(calls[1].headers.get('if-none-match')).toBeNull()
  })

  it('maps errors and retries 429 with the secret redacted', async () => {
    const notFound = fakeFetch(() => jsonResponse({ error: 'not_found', message: 'No.' }, { status: 404 }))
    await expect(createClient(testConfig({ fetch: notFound.fetch })).get('x')).rejects.toBeInstanceOf(NotFoundError)

    const denied = fakeFetch(() => jsonResponse({ error: 'unauthorized', message: 'Key s3cret bad' }, { status: 401 }))
    const deniedErr: unknown = await createClient(testConfig({ fetch: denied.fetch }))
      .get('x')
      .catch((e: unknown) => e)
    expect(deniedErr).toBeInstanceOf(UnauthorizedError)
    expect((deniedErr as Error).message).toBe('Key [redacted] bad')

    const limited = fakeFetch(() =>
      jsonResponse({ error: 'rate_limited', message: 'Slow.' }, { status: 429, headers: { 'retry-after': '0' } }),
    )
    await expect(
      createClient(testConfig({ fetch: limited.fetch, retry: { attempts: 1 } })).get('x'),
    ).rejects.toBeInstanceOf(RateLimitedError)
    expect(limited.calls).toHaveLength(2)
  })
})

describe('list and tree', () => {
  it('requests the list route with prefix, depth and tags', async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse(listing))
    const q = createClient(testConfig({ fetch }))
    const got = await q.list('docs/', { depth: 2, tags: ['a', 'b'], locale: 'en-US' })
    expect(calls[0].url).toBe('https://cms.test/d/v1/acme/main/list?prefix=docs%2F&locale=en-US&depth=2&tags=a%2Cb')
    expect(got.items).toHaveLength(3)
  })

  it('lists the whole environment with no prefix parameter', async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse({ ...listing, prefix: '' }))
    await createClient(testConfig({ fetch })).list()
    expect(calls[0].url).toBe('https://cms.test/d/v1/acme/main/list')
  })

  it('nests folders and items into a tree ordered by order then path', async () => {
    const { fetch } = fakeFetch(() => jsonResponse(listing))
    const tree = await createClient(testConfig({ fetch })).tree('docs/')
    expect(tree.path).toBe('docs/')
    expect(tree.title).toBe('Docs')
    expect(tree.items.map((i) => i.key)).toEqual(['docs/intro'])
    expect(tree.children.map((c) => c.path)).toEqual(['docs/reference/', 'docs/guides/'])
    expect(tree.children[0].items[0].key).toBe('docs/reference/api')
    expect(tree.children[1].description).toBeNull()
  })
})

describe('walk', () => {
  it('yields every item with its document in listing order, at most `concurrency` in flight', async () => {
    let inFlight = 0
    let peak = 0
    const { fetch } = fakeFetch(async (url) => {
      if (url.pathname.endsWith('/list')) return jsonResponse(listing)
      inFlight++
      peak = Math.max(peak, inFlight)
      await new Promise((r) => setTimeout(r, 5))
      inFlight--
      return jsonResponse(docFor(decodeURIComponent(url.pathname.split('/content/')[1])))
    })
    const q = createClient(testConfig({ fetch }))
    const keys: string[] = []
    for await (const { item, document } of q.walk('docs/', { concurrency: 2 })) {
      expect(document.key).toBe(item.key)
      keys.push(item.key)
    }
    expect(keys).toEqual(['docs/intro', 'docs/guides/start', 'docs/reference/api'])
    expect(peak).toBeLessThanOrEqual(2)
  })

  it('asks the listing for every level below the prefix unless told a depth', async () => {
    const { fetch, calls } = fakeFetch((url) =>
      url.pathname.endsWith('/list') ? jsonResponse({ ...listing, items: [] }) : jsonResponse(document),
    )
    const q = createClient(testConfig({ fetch }))
    for await (const entry of q.walk('docs/')) void entry
    expect(calls[0].url).toContain('depth=10')
    for await (const entry of q.walk('docs/', { depth: 2 })) void entry
    expect(calls[1].url).toContain('depth=2')
  })

  it('keeps at most `concurrency` documents pending, releasing each once yielded', async () => {
    // Every document body is large; with concurrency 1 the generator may hold
    // one at a time. The fake counts bodies handed out minus bodies yielded.
    let outstanding = 0
    let peakOutstanding = 0
    const { fetch } = fakeFetch((url) => {
      if (url.pathname.endsWith('/list')) return jsonResponse(listing)
      outstanding++
      peakOutstanding = Math.max(peakOutstanding, outstanding)
      return jsonResponse(document)
    })
    const q = createClient(testConfig({ fetch }))
    for await (const entry of q.walk('docs/', { concurrency: 1 })) {
      outstanding--
      void entry
    }
    expect(peakOutstanding).toBeLessThanOrEqual(2) // the one yielded plus the one started for it
  })

  it('stops at the first failing document and rethrows it', async () => {
    const { fetch } = fakeFetch((url) => {
      if (url.pathname.endsWith('/list')) return jsonResponse(listing)
      if (url.pathname.includes('guides')) return jsonResponse({ error: 'not_found', message: 'gone' }, { status: 404 })
      return jsonResponse(document)
    })
    const q = createClient(testConfig({ fetch }))
    const seen: string[] = []
    await expect(async () => {
      for await (const entry of q.walk('docs/')) seen.push(entry.item.key)
    }).rejects.toBeInstanceOf(NotFoundError)
    expect(seen).toEqual(['docs/intro'])
  })
})

describe('invalidate', () => {
  it('drops one key at every locale and depth, or everything', async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse(document, { headers: { etag: 'W/"1"' } }))
    const q = createClient(testConfig({ fetch, cache: { ttl: 600 } }))
    await q.get('landing/hero')
    await q.get('landing/hero', { locale: 'de-DE' })
    await q.get('landing/hero-2')
    q.invalidate('landing/hero')
    await q.get('landing/hero')
    await q.get('landing/hero-2')
    expect(calls).toHaveLength(4)
    q.invalidate()
    await q.get('landing/hero-2')
    expect(calls).toHaveLength(5)
  })
})
```

- [ ] **Step 18: Run it** — Expected: FAIL.

- [ ] **Step 19: Write `src/core/client.ts`**

```ts
import { assetUrl, convertAssets, signedUrl, srcset } from './assets.js'
import { ResponseCache } from './cache.js'
import { errorFromResponse } from './errors.js'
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
}

export interface ListOptions {
  locale?: string
  at?: string | Date
  /** Levels below the prefix, 1 to 10. */
  depth?: number
  /** Every tag an item must carry. */
  tags?: string[]
}

export interface WalkOptions extends ListOptions {
  refs?: number
  /** Documents in flight at once; default 4. */
  concurrency?: number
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
const folderOf = (key: string): string => key.slice(0, key.lastIndexOf('/') + 1)
const byOrderThenPath = (a: FolderNode, b: FolderNode): number =>
  (a.order ?? Number.POSITIVE_INFINITY) - (b.order ?? Number.POSITIVE_INFINITY) ||
  a.path.localeCompare(b.path)

/** The delivery client (spec §4). `createClient` reads nothing but its argument. */
export function createClient(config: QuilletConfig, deps: ClientDependencies = {}): QuilletClient {
  const fetchImpl = config.fetch ?? globalThis.fetch
  const cache = deps.cache === undefined ? new ResponseCache() : deps.cache
  const authorization = basicAuth(config.key.id, config.key.secret)

  async function read<T>(url: string, cacheable: boolean): Promise<T> {
    const store = cacheable ? cache : null
    const entry = store?.get(url)
    if (entry && store!.isFresh(entry, config.cache.ttl)) return entry.body as T
    const headers: Record<string, string> = { authorization, accept: 'application/json' }
    if (entry?.etag) headers['if-none-match'] = entry.etag
    const res = await requestWithRetry(fetchImpl, url, { method: 'GET', headers }, { attempts: config.retry.attempts })
    if (res.status === 304 && entry && store) {
      store.set(url, entry.body, entry.etag)
      return entry.body as T
    }
    if (!res.ok) throw await errorFromResponse(res, config.key.secret)
    const body = (await res.json()) as T
    store?.set(url, body, res.headers.get('etag'))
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
    return { ...doc, content: convertAssets(doc.content, config.assets) }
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

  async function* walk<T>(prefix = '', options: WalkOptions = {}): AsyncGenerator<WalkEntry<T>> {
    const { refs, concurrency = 4, depth = WALK_DEPTH, ...listOptions } = options
    const listing = await list(prefix, { ...listOptions, depth })
    const items = listing.items
    // Started in listing order, consumed in listing order: a queue bounded by
    // `concurrency`, so a document is released as soon as it has been yielded.
    const pending: Promise<Document<T>>[] = []
    let next = 0
    const start = () => {
      if (next >= items.length) return
      const item = items[next++]
      const promise = get<T>(item.key, { locale: listOptions.locale, at: listOptions.at, refs })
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
      const node: FolderNode = { path, title: null, description: null, order: null, items: [], children: [] }
      nodes.set(path, node)
      nodeFor(parentOf(path)).children.push(node)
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

  return {
    config,
    fetch: fetchImpl,
    get,
    list,
    walk,
    tree,
    invalidate,
    assets: { url: assetUrl, signedUrl, srcset },
  }
}
```

- [ ] **Step 20: Run every test, lint, typecheck** — `npx vitest run && npm run lint && npm run typecheck` — Expected: PASS.

- [ ] **Step 21: Commit**

```bash
git add -A
git commit -m "feat(core): read documents and listings with an etag cache, walk and tree

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

Lane A is done. Hand back for review.

---

### Task 3 (lane B, `feat/sdk-proxy`): the asset proxy handler and the Node listener

Implements spec §5.3. The handler consumes a `Transport` (`{ config, fetch }`), which the client from lane A satisfies structurally, so this lane needs nothing from lane A.

**Files:**
- Create: `src/core/asset-handler.ts`, `src/node/listener.ts`
- Test: `test/core/asset-handler.test.ts`, `test/node/listener.test.ts`

**Interfaces:**
- Consumes from Task 1: `Transport`, `QuilletConfig` (types.ts); `ASSET_ID_PATTERN` (body.ts); `basicAuth` (auth.ts); `fakeFetch`, `testConfig`.
- Produces:
  ```ts
  // asset-handler.ts
  export type AssetHandler = (request: Request) => Promise<Response>
  export function createAssetHandler(source: Transport, options?: { log?: (message: string) => void }): AssetHandler
  // listener.ts
  export function nodeAssetListener(source: Transport): (req: IncomingMessage, res: ServerResponse) => void
  ```

- [ ] **Step 1: Handler — failing test**

`test/core/asset-handler.test.ts`:
```ts
import { describe, expect, it } from 'vitest'
import { createAssetHandler } from '../../src/core/asset-handler.js'
import type { Transport } from '../../src/core/types.js'
import { fakeFetch } from '../helpers/fake-fetch.js'
import { testConfig } from '../helpers/config.js'

const ID = 'prv7bbbbbbbbbbbbbbbbbbbbbb'
const PUBLIC_CACHE = 'public, max-age=31536000, immutable'

function bytes(body: string, init: { status?: number; headers?: Record<string, string> } = {}) {
  return new Response(body, {
    status: init.status ?? 200,
    headers: {
      'content-type': 'image/png',
      'content-length': String(body.length),
      etag: '"sha"',
      'accept-ranges': 'bytes',
      'content-disposition': 'inline; filename="hero.png"',
      'x-content-type-options': 'nosniff',
      'cache-control': 'private, max-age=3600',
      'x-upstream-only': 'never forwarded',
      ...init.headers,
    },
  })
}

function setup(upstream: (url: URL, init: RequestInit) => Response, overrides = {}) {
  const { fetch, calls } = fakeFetch(upstream)
  const source: Transport = { config: testConfig(overrides), fetch }
  const logs: string[] = []
  const handle = createAssetHandler(source, { log: (m) => logs.push(m) })
  return { handle, calls, logs }
}

describe('createAssetHandler', () => {
  it('fetches the bytes route with the key, forwarding w, f, Range and If-None-Match', async () => {
    const { handle, calls } = setup(() => bytes('png'))
    const res = await handle(
      new Request(`https://site.test/media/${ID}?w=640&f=webp&other=1`, {
        headers: { range: 'bytes=0-1', 'if-none-match': '"sha"' },
      }),
    )
    expect(res.status).toBe(200)
    expect(calls[0].url).toBe(`https://cms.test/d/v1/acme/assets/${ID}?w=640&f=webp`)
    expect(calls[0].headers.get('authorization')).toBe(`Basic ${Buffer.from('app_test:s3cret').toString('base64')}`)
    expect(calls[0].headers.get('range')).toBe('bytes=0-1')
    expect(calls[0].headers.get('if-none-match')).toBe('"sha"')
  })

  it('forwards the serving headers, rewrites Cache-Control to private, and streams the body', async () => {
    const { handle } = setup(() => bytes('png-bytes'))
    const res = await handle(new Request(`https://site.test/media/${ID}`))
    expect(res.headers.get('content-type')).toBe('image/png')
    expect(res.headers.get('content-length')).toBe('9')
    expect(res.headers.get('etag')).toBe('"sha"')
    expect(res.headers.get('accept-ranges')).toBe('bytes')
    expect(res.headers.get('content-disposition')).toBe('inline; filename="hero.png"')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(res.headers.get('cache-control')).toBe('private, max-age=300')
    expect(res.headers.get('x-upstream-only')).toBeNull()
    expect(await res.text()).toBe('png-bytes')
  })

  it('forwards the Content-Security-Policy the CMS puts on an SVG', async () => {
    const csp = "default-src 'none'; style-src 'unsafe-inline'; sandbox"
    const { handle } = setup(() =>
      bytes('<svg/>', { headers: { 'content-type': 'image/svg+xml', 'content-security-policy': csp } }),
    )
    const res = await handle(new Request(`https://site.test/media/${ID}`))
    expect(res.headers.get('content-security-policy')).toBe(csp)
  })

  it('uses the configured maxAge, and forwards a public upstream Cache-Control as it is', async () => {
    const a = setup(() => bytes('x'), { assets: { mode: 'proxy', path: '/media', proxyPublic: true, maxAge: 60 } })
    expect((await a.handle(new Request(`https://site.test/media/${ID}`))).headers.get('cache-control')).toBe('private, max-age=60')
    const b = setup(() => bytes('x', { headers: { 'cache-control': PUBLIC_CACHE } }))
    expect((await b.handle(new Request(`https://site.test/media/${ID}`))).headers.get('cache-control')).toBe(PUBLIC_CACHE)
  })

  it('passes 206, 304 and 416 through with their headers', async () => {
    const partial = setup(() => bytes('ab', { status: 206, headers: { 'content-range': 'bytes 0-1/9' } }))
    const res206 = await partial.handle(new Request(`https://site.test/media/${ID}`, { headers: { range: 'bytes=0-1' } }))
    expect(res206.status).toBe(206)
    expect(res206.headers.get('content-range')).toBe('bytes 0-1/9')
    const same = setup(() => new Response(null, { status: 304, headers: { etag: '"sha"' } }))
    const res304 = await same.handle(new Request(`https://site.test/media/${ID}`, { headers: { 'if-none-match': '"sha"' } }))
    expect(res304.status).toBe(304)
    expect(res304.headers.get('etag')).toBe('"sha"')
    const bad = setup(() => new Response(null, { status: 416, headers: { 'content-range': 'bytes */9' } }))
    expect((await bad.handle(new Request(`https://site.test/media/${ID}`))).status).toBe(416)
  })

  it('answers HEAD with headers and no body', async () => {
    const { handle, calls } = setup(() => bytes('png'))
    const res = await handle(new Request(`https://site.test/media/${ID}`, { method: 'HEAD' }))
    expect(calls[0].method).toBe('HEAD')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/png')
    expect(res.body).toBeNull()
  })

  it('hides 401, 403 and 404 behind a bare 404', async () => {
    for (const status of [401, 403, 404]) {
      const { handle } = setup(() => new Response('{"error":"x","message":"y"}', { status }))
      const res = await handle(new Request(`https://site.test/media/${ID}`))
      expect(res.status).toBe(404)
      expect(res.headers.get('cache-control')).toBe('no-store')
      expect(await res.text()).toBe('')
    }
  })

  it('answers 502 for any other upstream status and logs each status once', async () => {
    const { handle, logs } = setup(() => new Response('boom', { status: 503 }))
    expect((await handle(new Request(`https://site.test/media/${ID}`))).status).toBe(502)
    expect((await handle(new Request(`https://site.test/media/${ID}`))).status).toBe(502)
    expect(logs).toHaveLength(1)
    expect(logs[0]).toContain('503')
  })

  it('answers 502 when the upstream fetch throws', async () => {
    const { handle } = setup(() => {
      throw new TypeError('fetch failed')
    })
    expect((await handle(new Request(`https://site.test/media/${ID}`))).status).toBe(502)
  })

  it('refuses a malformed id, another path, or another method without calling upstream', async () => {
    const { handle, calls } = setup(() => bytes('x'))
    expect((await handle(new Request('https://site.test/media/not-an-id'))).status).toBe(404)
    expect((await handle(new Request(`https://site.test/other/${ID}`))).status).toBe(404)
    expect((await handle(new Request(`https://site.test/media/${ID}/extra`))).status).toBe(404)
    expect((await handle(new Request(`https://site.test/media/${ID}`, { method: 'POST' }))).status).toBe(405)
    expect(calls).toHaveLength(0)
  })

  it('mounts at the configured path', async () => {
    const { handle, calls } = setup(() => bytes('x'), { assets: { mode: 'proxy', path: '/files', proxyPublic: false, maxAge: 300 } })
    expect((await handle(new Request(`https://site.test/files/${ID}`))).status).toBe(200)
    expect(calls).toHaveLength(1)
  })
})
```

- [ ] **Step 2: Run it** — `npx vitest run test/core/asset-handler.test.ts` — Expected: FAIL.

- [ ] **Step 3: Write `src/core/asset-handler.ts`**

```ts
import { basicAuth } from './auth.js'
import { ASSET_ID_PATTERN } from './body.js'
import type { Transport } from './types.js'

export type AssetHandler = (request: Request) => Promise<Response>

/** The serving headers a reader is allowed to see (spec §5.3). */
const FORWARDED = [
  'content-type',
  'content-length',
  'content-range',
  'accept-ranges',
  'etag',
  'content-disposition',
  'x-content-type-options',
  // The CMS sets this on an SVG so that a script inside it cannot run on the
  // reader's origin. Proxied onto the site's own origin, that matters more.
  'content-security-policy',
] as const

const PASS_THROUGH = new Set([200, 206, 304, 416])
/** The reader learns nothing about why: no right to the file and no such file look the same. */
const HIDDEN = new Set([401, 403, 404])

const bare = (status: number, headers: Record<string, string> = {}) =>
  new Response(null, { status, headers: { 'cache-control': 'no-store', ...headers } })

/**
 * Streams an asset from Quillet to a reader of the site, so the reader never
 * sees Quillet's host, a token or a storage URL. Authenticates upstream with the
 * delivery key (spec §5.4). Deciding whether *this reader* may see the file is
 * the caller's job, before the handler is invoked.
 */
export function createAssetHandler(
  source: Transport,
  options: { log?: (message: string) => void } = {},
): AssetHandler {
  const { config } = source
  const authorization = basicAuth(config.key.id, config.key.secret)
  const mount = `${config.assets.path.replace(/\/+$/, '')}/`
  const apiBase = config.apiUrl.replace(/\/+$/, '')
  const reported = new Set<number>()
  const log = options.log ?? ((message: string) => console.warn(message))

  return async (request) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return bare(405, { allow: 'GET, HEAD' })
    }
    const incoming = new URL(request.url)
    const id = incoming.pathname.startsWith(mount) ? incoming.pathname.slice(mount.length) : ''
    if (!ASSET_ID_PATTERN.test(id)) return bare(404)

    const upstream = new URL(`${apiBase}/d/v1/${config.project}/assets/${id}`)
    for (const name of ['w', 'f']) {
      const value = incoming.searchParams.get(name)
      if (value !== null) upstream.searchParams.set(name, value)
    }
    const headers = new Headers({ authorization })
    for (const name of ['range', 'if-none-match']) {
      const value = request.headers.get(name)
      if (value !== null) headers.set(name, value)
    }

    let res: Response
    try {
      res = await source.fetch(upstream, { method: request.method, headers, redirect: 'manual' })
    } catch {
      return bare(502)
    }

    if (HIDDEN.has(res.status)) {
      await res.body?.cancel().catch(() => {})
      return bare(404)
    }
    if (!PASS_THROUGH.has(res.status)) {
      await res.body?.cancel().catch(() => {})
      if (!reported.has(res.status)) {
        reported.add(res.status)
        log(`quillet asset proxy: upstream answered ${res.status} for ${id}`)
      }
      return bare(502)
    }

    const out = new Headers()
    for (const name of FORWARDED) {
      const value = res.headers.get(name)
      if (value !== null) out.set(name, value)
    }
    const upstreamCache = res.headers.get('cache-control') ?? ''
    out.set(
      'cache-control',
      /^public\b/.test(upstreamCache) ? upstreamCache : `private, max-age=${config.assets.maxAge}`,
    )
    const body = request.method === 'HEAD' || res.status === 304 ? null : res.body
    if (body === null) await res.body?.cancel().catch(() => {})
    return new Response(body, { status: res.status, headers: out })
  }
}
```

- [ ] **Step 4: Run it** — Expected: PASS. Commit: `feat(core): proxy asset bytes through the site with the delivery key`.

- [ ] **Step 5: Node listener — failing test**

`test/node/listener.test.ts`:
```ts
import { createServer, type Server } from 'node:http'
import { afterEach, describe, expect, it } from 'vitest'
import { nodeAssetListener } from '../../src/node/listener.js'
import type { Transport } from '../../src/core/types.js'
import { fakeFetch } from '../helpers/fake-fetch.js'
import { testConfig } from '../helpers/config.js'

const ID = 'pub7aaaaaaaaaaaaaaaaaaaaaa'
let server: Server | undefined

afterEach(() => new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve())))

async function listen(source: Transport): Promise<string> {
  server = createServer(nodeAssetListener(source))
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('no port')
  return `http://127.0.0.1:${address.port}`
}

describe('nodeAssetListener', () => {
  it('serves the handler over http with status, headers and streamed body', async () => {
    const { fetch, calls } = fakeFetch(
      () =>
        new Response('bytes!', {
          headers: { 'content-type': 'text/plain', etag: '"e"', 'cache-control': 'private, max-age=1' },
        }),
    )
    const origin = await listen({ config: testConfig(), fetch })
    const res = await globalThis.fetch(`${origin}/media/${ID}?w=320`, { headers: { range: 'bytes=0-5' } })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('text/plain')
    expect(res.headers.get('cache-control')).toBe('private, max-age=300')
    expect(await res.text()).toBe('bytes!')
    expect(calls[0].url).toBe(`https://cms.test/d/v1/acme/assets/${ID}?w=320`)
    expect(calls[0].headers.get('range')).toBe('bytes=0-5')
  })

  it('answers 404 for a bad id without touching upstream', async () => {
    const { fetch, calls } = fakeFetch(() => new Response('x'))
    const origin = await listen({ config: testConfig(), fetch })
    const res = await globalThis.fetch(`${origin}/media/nope`)
    expect(res.status).toBe(404)
    expect(calls).toHaveLength(0)
  })
})
```

- [ ] **Step 6: Run it** — Expected: FAIL.

- [ ] **Step 7: Write `src/node/listener.ts`**

```ts
import type { IncomingMessage, ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream as NodeReadableStream } from 'node:stream/web'
import { createAssetHandler } from '../core/asset-handler.js'
import type { Transport } from '../core/types.js'

/** `createAssetHandler` as a plain `http` request listener, for `http.createServer` or Express. */
export function nodeAssetListener(
  source: Transport,
): (req: IncomingMessage, res: ServerResponse) => void {
  const handle = createAssetHandler(source)
  return (req, res) => {
    const headers = new Headers()
    for (const [name, value] of Object.entries(req.headers)) {
      if (typeof value === 'string') headers.set(name, value)
      else if (Array.isArray(value)) headers.set(name, value.join(', '))
    }
    const request = new Request(`http://${req.headers.host ?? 'localhost'}${req.url ?? '/'}`, {
      method: req.method ?? 'GET',
      headers,
    })
    handle(request)
      .then(async (response) => {
        res.statusCode = response.status
        response.headers.forEach((value, name) => res.setHeader(name, value))
        if (response.body === null) {
          res.end()
          return
        }
        await pipeline(Readable.fromWeb(response.body as NodeReadableStream), res)
      })
      .catch(() => {
        if (!res.headersSent) res.statusCode = 502
        res.end()
      })
  }
}
```

- [ ] **Step 8: Run every test, lint, typecheck** — Expected: PASS.

- [ ] **Step 9: Commit**

```bash
git add -A
git commit -m "feat(node): serve the asset proxy as an http listener

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

Lane B is done. Hand back for review.

---

### Task 4 (lane C, `feat/sdk-text`): interpolation, `applyVars`, Markdown

Implements spec §6.

**Files:**
- Create: `src/core/interpolate.ts`, `src/core/markdown.ts`
- Test: `test/core/interpolate.test.ts`, `test/core/markdown.test.ts`

**Interfaces:**
- Consumes from Task 1: `Document` (types.ts); `MissingVariableError` (errors.ts); `isAsset` (body.ts); the document fixture.
- Produces:
  ```ts
  // interpolate.ts
  export type VarValue = string | number | boolean
  export interface Vars { [name: string]: VarValue | Vars }
  export type Missing = 'keep' | 'empty' | 'throw'
  export interface InterpolateOptions { missing?: Missing; key?: string; path?: string }
  export function interpolate(text: string, vars: Vars, options?: InterpolateOptions): string
  export function applyVars<T>(document: Document<T>, vars: Vars, options?: { missing?: Missing }): Document<T>
  // markdown.ts
  export interface MarkdownOptions { allowHtml?: boolean }
  export function renderMarkdown(markdown: string, options?: MarkdownOptions): Promise<string>
  ```

- [ ] **Step 1: Interpolation — failing test**

`test/core/interpolate.test.ts`:
```ts
import { describe, expect, it } from 'vitest'
import { MissingVariableError } from '../../src/core/errors.js'
import { applyVars, interpolate } from '../../src/core/interpolate.js'
import type { Document } from '../../src/core/types.js'
import fixture from '../fixtures/document.json' with { type: 'json' }

describe('interpolate', () => {
  it('replaces placeholders, with or without inner whitespace', () => {
    expect(interpolate('hello {{user_name}}!', { user_name: 'Iegor' })).toBe('hello Iegor!')
    expect(interpolate('hello {{  user_name }}!', { user_name: 'Iegor' })).toBe('hello Iegor!')
  })
  it('walks dotted paths and stringifies numbers and booleans', () => {
    expect(interpolate('{{ user.name }} is {{ user.age }}, {{ ok }}', { user: { name: 'A', age: 3 }, ok: true })).toBe(
      'A is 3, true',
    )
  })
  it('treats an object value or an unknown name as missing', () => {
    expect(interpolate('{{ user }}', { user: { name: 'A' } })).toBe('{{ user }}')
    expect(interpolate('a {{ nope }} b', {})).toBe('a {{ nope }} b')
    expect(interpolate('a {{ nope }} b', {}, { missing: 'empty' })).toBe('a  b')
    expect(() => interpolate('a {{ nope }} b', {}, { missing: 'throw', key: 'k', path: 'p' })).toThrow(
      MissingVariableError,
    )
    try {
      interpolate('{{ nope }}', {}, { missing: 'throw', key: 'landing/hero', path: 'title' })
    } catch (e) {
      expect(e).toMatchObject({ variable: 'nope', key: 'landing/hero', path: 'title', code: 'missing_variable' })
    }
  })
  it('keeps an escaped brace pair literal and leaves malformed placeholders alone', () => {
    expect(interpolate('use \\{{ name }} literally', { name: 'x' })).toBe('use {{ name }} literally')
    expect(interpolate('{{ 1bad }} {{ a-b }} {{ }}', { a: 'x' })).toBe('{{ 1bad }} {{ a-b }} {{ }}')
  })
})

describe('applyVars', () => {
  const doc = fixture as unknown as Document<Record<string, unknown>>

  it('rewrites every string in a json body, including inside blocks, and leaves assets and _meta alone', () => {
    const out = applyVars(doc, { user: { name: 'Iegor' }, user_name: 'Iegor' })
    expect(out.content.title).toBe('Hallo Iegor')
    expect((out.content.blocks as Array<{ body: string }>)[0].body).toBe('Hi Iegor!')
    expect(out.content.image).toEqual(doc.content.image)
    expect(out.content.cta).toEqual({ $ref: 'components/cta' })
    expect(out._meta).toBe(doc._meta)
    expect(doc.content.title).toBe('Hallo {{ user.name }}')
  })

  it('rewrites the body string of md and text documents', () => {
    const md: Document<string> = { ...doc, type: 'md', content: '# Hi {{ name }}' }
    expect(applyVars(md, { name: 'there' }).content).toBe('# Hi there')
  })

  it('names the document and path when told to throw', () => {
    expect(() => applyVars(doc, {}, { missing: 'throw' })).toThrow(
      expect.objectContaining({ key: 'landing/hero', path: 'title', variable: 'user.name' }),
    )
  })
})
```

- [ ] **Step 2: Run it** — Expected: FAIL.

- [ ] **Step 3: Write `src/core/interpolate.ts`**

```ts
import { isAsset } from './body.js'
import { MissingVariableError } from './errors.js'
import type { Document } from './types.js'

export type VarValue = string | number | boolean
export interface Vars {
  [name: string]: VarValue | Vars
}
/** What an unknown name becomes: left as written, removed, or an error. */
export type Missing = 'keep' | 'empty' | 'throw'

export interface InterpolateOptions {
  missing?: Missing
  /** For the error message only. */
  key?: string
  path?: string
}

/**
 * `\{{` (escaped, first alternative) or `{{ name.path }}` (second). Names are
 * letters, digits and underscores, dot-separated, and nothing else — spec §6.1.
 */
const PLACEHOLDER = /\\\{\{|\{\{\s*([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*)\s*\}\}/g

function lookup(vars: Vars, name: string): VarValue | undefined {
  let current: VarValue | Vars | undefined = vars
  for (const part of name.split('.')) {
    if (current === undefined || typeof current !== 'object') return undefined
    current = current[part]
  }
  return current === undefined || typeof current === 'object' ? undefined : current
}

/** `hello {{ user_name }}!` with `{ user_name: 'Iegor' }` is `hello Iegor!`. */
export function interpolate(text: string, vars: Vars, options: InterpolateOptions = {}): string {
  const missing = options.missing ?? 'keep'
  return text.replace(PLACEHOLDER, (match: string, name: string | undefined) => {
    if (name === undefined) return '{{'
    const value = lookup(vars, name)
    if (value !== undefined) return String(value)
    if (missing === 'keep') return match
    if (missing === 'empty') return ''
    throw new MissingVariableError(name, { key: options.key, path: options.path })
  })
}

/**
 * Interpolation over a whole delivered document: the body string of an `md` or
 * `text` document, every string at any depth of a `json` one. Never `_meta`,
 * never the fields of an inlined asset. Returns a new document.
 */
export function applyVars<T>(
  document: Document<T>,
  vars: Vars,
  options: { missing?: Missing } = {},
): Document<T> {
  const key = document.key
  const apply = (value: unknown, path: string): unknown => {
    if (typeof value === 'string') return interpolate(value, vars, { ...options, key, path })
    if (isAsset(value)) return value
    if (Array.isArray(value)) return value.map((v, i) => apply(v, path ? `${path}.${i}` : String(i)))
    if (value && typeof value === 'object') {
      return Object.fromEntries(
        Object.entries(value as Record<string, unknown>).map(([k, v]) => [
          k,
          apply(v, path ? `${path}.${k}` : k),
        ]),
      )
    }
    return value
  }
  return { ...document, content: apply(document.content, '') as T }
}
```

- [ ] **Step 4: Run it** — Expected: PASS. Commit: `feat(core): interpolate {{ variables }} in text and documents`.

- [ ] **Step 5: Markdown — failing test**

`test/core/markdown.test.ts`:
```ts
import { describe, expect, it } from 'vitest'
import { renderMarkdown } from '../../src/core/markdown.js'

describe('renderMarkdown', () => {
  it('renders CommonMark and GFM', async () => {
    const html = await renderMarkdown('# Hi\n\nHello **you**\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n- [x] done\n')
    expect(html).toContain('<h1>Hi</h1>')
    expect(html).toContain('<p>Hello <strong>you</strong></p>')
    expect(html).toContain('<table>')
    expect(html).toContain('<td>1</td>')
    expect(html).toContain('type="checkbox"')
  })

  it('strips raw html by default, so an interpolated value cannot inject markup', async () => {
    const html = await renderMarkdown('before <script>alert(1)</script> <b onclick="x()">bold</b> after')
    expect(html).not.toContain('<script')
    expect(html).not.toContain('onclick')
    expect(html).toContain('before')
    expect(html).toContain('after')
  })

  it('keeps raw html when allowed', async () => {
    const html = await renderMarkdown('a <b>bold</b> b', { allowHtml: true })
    expect(html).toContain('<b>bold</b>')
  })

  it('renders links and code', async () => {
    const html = await renderMarkdown('[Quillet](https://quillet.dev) and `code`')
    expect(html).toContain('<a href="https://quillet.dev">Quillet</a>')
    expect(html).toContain('<code>code</code>')
  })
})
```

- [ ] **Step 6: Run it** — Expected: FAIL.

- [ ] **Step 7: Write `src/core/markdown.ts`**

```ts
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize'
import rehypeStringify from 'rehype-stringify'
import remarkGfm from 'remark-gfm'
import remarkParse from 'remark-parse'
import remarkRehype from 'remark-rehype'
import { unified } from 'unified'

export interface MarkdownOptions {
  /** Keep raw HTML from the source. Off by default, so a variable's value cannot become markup. */
  allowHtml?: boolean
}

/**
 * Markdown to HTML through the pipeline the dashboard previews with (spec §6.2):
 * remark with GFM, then rehype with GitHub's sanitize schema unless `allowHtml`.
 */
export async function renderMarkdown(markdown: string, options: MarkdownOptions = {}): Promise<string> {
  const base = unified().use(remarkParse).use(remarkGfm)
  const file = options.allowHtml
    ? await base
        .use(remarkRehype, { allowDangerousHtml: true })
        .use(rehypeStringify, { allowDangerousHtml: true })
        .process(markdown)
    : await base.use(remarkRehype).use(rehypeSanitize, defaultSchema).use(rehypeStringify).process(markdown)
  return String(file)
}
```

- [ ] **Step 8: Run every test, lint, typecheck** — Expected: PASS.

- [ ] **Step 9: Commit**

```bash
git add -A
git commit -m "feat(core): render markdown with the dashboard's remark pipeline

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

Lane C is done. Hand back for review.

---

### Task 5 (lane D, `feat/sdk-config`): config file loader, type generation, the bin

Implements spec §3 and §7.1. Loading is **synchronous** so `quillet()` can be called at module top level: JSON files are read with `readFileSync`, and `quillet.config.{js,mjs,ts}` through `createRequire`, which Node 22.12+ resolves for ESM (and, on 22.18+ and 26, for `.ts` with native type stripping).

**Files:**
- Create: `src/node/config.ts`, `src/node/typegen.ts`, `src/node/bin.ts`, `src/node/cli.ts`
- Test: `test/node/config.test.ts`, `test/node/typegen.test.ts`, `test/node/bin.test.ts`

**Interfaces:**
- Consumes from Task 1: `QuilletConfig`, `AssetsConfig`, `DEFAULTS` (types.ts); `ConfigError`, `errorFromResponse` (errors.ts); `basicAuth` (auth.ts); `fakeFetch`, `jsonResponse`.
- Produces:
  ```ts
  // config.ts
  export const CONFIG_FILES = ['.quilletrc', '.quilletrc.json', 'quillet.config.js', 'quillet.config.mjs', 'quillet.config.ts'] as const
  export interface ConfigOverrides { apiUrl?: string; project?: string; env?: string; locale?: string; refs?: number; key?: Partial<QuilletConfig['key']>; cache?: Partial<QuilletConfig['cache']>; assets?: Partial<AssetsConfig>; retry?: Partial<QuilletConfig['retry']>; fetch?: typeof fetch }
  export interface LoadOptions { cwd?: string; env?: NodeJS.ProcessEnv; requireKey?: boolean }   // requireKey default true
  export function findConfigFile(cwd: string, env: NodeJS.ProcessEnv): string | null
  export function readConfigFile(path: string, env: NodeJS.ProcessEnv): ConfigOverrides
  export function fromEnv(env: NodeJS.ProcessEnv): ConfigOverrides
  export function loadConfig(overrides?: ConfigOverrides, options?: LoadOptions): QuilletConfig
  // typegen.ts
  export interface GenerateTypesOptions { out: string; draft?: boolean; cwd?: string; env?: NodeJS.ProcessEnv; fetch?: typeof fetch; config?: Pick<QuilletConfig, 'apiUrl' | 'project' | 'env'> }
  export function generateTypes(options: GenerateTypesOptions): Promise<{ changed: boolean; out: string }>
  export const ETAG_HEADER_PREFIX = '// quillet-types etag: '
  // bin.ts
  export async function main(argv: string[], io: { env: NodeJS.ProcessEnv; cwd: string; stdout: (line: string) => void; stderr: (line: string) => void; fetch?: typeof fetch }): Promise<number>
  ```

- [ ] **Step 1: Config — failing test**

`test/node/config.test.ts`:
```ts
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ConfigError } from '../../src/core/errors.js'
import { findConfigFile, fromEnv, loadConfig, readConfigFile } from '../../src/node/config.js'

const KEY = { QUILLET_KEY_ID: 'app_1', QUILLET_KEY_SECRET: 'sec' }
const FULL = { QUILLET_API_URL: 'https://cms.test', QUILLET_PROJECT: 'acme', QUILLET_ENV: 'main', ...KEY }

function dir(files: Record<string, string> = {}) {
  const root = mkdtempSync(join(tmpdir(), 'quillet-sdk-'))
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(join(root, name, '..'), { recursive: true })
    writeFileSync(join(root, name), content)
  }
  return root
}

describe('findConfigFile', () => {
  it('searches upward and stops at the first hit, in the documented order', () => {
    const root = dir({ '.quilletrc': '{}', 'a/b/quillet.config.js': 'export default {}' })
    expect(findConfigFile(join(root, 'a/b'), {})).toBe(join(root, 'a/b/quillet.config.js'))
    expect(findConfigFile(join(root, 'a'), {})).toBe(join(root, '.quilletrc'))
    const both = dir({ '.quilletrc': '{}', '.quilletrc.json': '{}' })
    expect(findConfigFile(both, {})).toBe(join(both, '.quilletrc'))
  })
  it('honours QUILLET_CONFIG and returns null when nothing is found', () => {
    const root = dir({ 'custom.json': '{}' })
    expect(findConfigFile(root, { QUILLET_CONFIG: join(root, 'custom.json') })).toBe(join(root, 'custom.json'))
    expect(findConfigFile(dir(), {})).toBeNull()
  })
})

describe('readConfigFile', () => {
  it('reads JSON and resolves ${VAR} from the environment', () => {
    const root = dir({ '.quilletrc': '{ "apiUrl": "${CMS}", "project": "acme", "assets": { "path": "/files" } }' })
    expect(readConfigFile(join(root, '.quilletrc'), { CMS: 'https://cms.test' })).toEqual({
      apiUrl: 'https://cms.test',
      project: 'acme',
      assets: { path: '/files' },
    })
  })
  it('imports a quillet.config.mjs default export', () => {
    const root = dir({ 'quillet.config.mjs': 'export default { project: "acme", refs: 1 }' })
    expect(readConfigFile(join(root, 'quillet.config.mjs'), {})).toEqual({ project: 'acme', refs: 1 })
  })
  it('names an unresolved variable and the file', () => {
    const root = dir({ '.quilletrc': '{ "apiUrl": "${NOPE}" }' })
    expect(() => readConfigFile(join(root, '.quilletrc'), {})).toThrow(/\$\{NOPE\} in .*\.quilletrc is not set/)
  })
  it('refuses a key in the file', () => {
    const root = dir({ '.quilletrc': '{ "key": { "id": "x", "secret": "y" } }' })
    expect(() => readConfigFile(join(root, '.quilletrc'), {})).toThrow(/QUILLET_KEY_ID and QUILLET_KEY_SECRET/)
  })
  it('refuses unknown keys and invalid JSON', () => {
    expect(() => readConfigFile(join(dir({ '.quilletrc': '{ "apiURL": "x" }' }), '.quilletrc'), {})).toThrow(/apiURL/)
    expect(() => readConfigFile(join(dir({ '.quilletrc': '{ nope' }), '.quilletrc'), {})).toThrow(ConfigError)
  })
})

describe('fromEnv', () => {
  it('maps every documented variable and ignores the rest', () => {
    expect(fromEnv({ ...FULL, QUILLET_LOCALE: 'de-DE', OTHER: 'x' })).toEqual({
      apiUrl: 'https://cms.test',
      project: 'acme',
      env: 'main',
      locale: 'de-DE',
      key: { id: 'app_1', secret: 'sec' },
    })
    expect(fromEnv({})).toEqual({})
  })
})

describe('loadConfig', () => {
  it('applies defaults and reads everything from the environment alone', () => {
    const config = loadConfig({}, { cwd: dir(), env: FULL })
    expect(config).toEqual({
      apiUrl: 'https://cms.test',
      project: 'acme',
      env: 'main',
      key: { id: 'app_1', secret: 'sec' },
      refs: 3,
      cache: { ttl: 0 },
      assets: { mode: 'proxy', path: '/media', proxyPublic: false, maxAge: 300 },
      retry: { attempts: 2 },
    })
  })

  it('layers code over env over file over defaults, and QUILLET_ENV beats the file', () => {
    const root = dir({
      '.quilletrc': '{ "apiUrl": "https://file.test", "project": "acme", "env": "dev", "locale": "en-US", "cache": { "ttl": 30 } }',
    })
    const config = loadConfig({ locale: 'fr-FR' }, { cwd: root, env: { ...KEY, QUILLET_ENV: 'main', QUILLET_API_URL: 'https://env.test' } })
    expect(config.apiUrl).toBe('https://env.test')
    expect(config.env).toBe('main')
    expect(config.locale).toBe('fr-FR')
    expect(config.cache.ttl).toBe(30)
    expect(config.assets.path).toBe('/media')
  })

  it('reports every missing required field in one error', () => {
    expect(() => loadConfig({}, { cwd: dir(), env: {} })).toThrow(
      /apiUrl \(QUILLET_API_URL\).*project \(QUILLET_PROJECT\).*env \(QUILLET_ENV\).*key\.id \(QUILLET_KEY_ID\).*key\.secret \(QUILLET_KEY_SECRET\)/s,
    )
  })

  it('can skip the key requirement for typegen', () => {
    const config = loadConfig({}, { cwd: dir(), env: { QUILLET_API_URL: 'https://cms.test', QUILLET_PROJECT: 'acme', QUILLET_ENV: 'main' }, requireKey: false })
    expect(config.key).toEqual({ id: '', secret: '' })
  })

  it('validates ranges and shapes', () => {
    const env = FULL
    expect(() => loadConfig({ refs: 6 }, { cwd: dir(), env })).toThrow(/refs/)
    expect(() => loadConfig({ assets: { mode: 'cdn' as never } }, { cwd: dir(), env })).toThrow(/assets\.mode/)
    expect(() => loadConfig({ assets: { path: 'media/' } }, { cwd: dir(), env })).toThrow(/assets\.path/)
    expect(() => loadConfig({ cache: { ttl: -1 } }, { cwd: dir(), env })).toThrow(/cache\.ttl/)
    expect(() => loadConfig({ apiUrl: 'cms.test' }, { cwd: dir(), env: { ...env, QUILLET_API_URL: undefined } })).toThrow(/apiUrl/)
    expect(loadConfig({ apiUrl: 'https://cms.test/' }, { cwd: dir(), env }).apiUrl).toBe('https://cms.test')
  })
})
```

- [ ] **Step 2: Run it** — `npx vitest run test/node/config.test.ts` — Expected: FAIL.

- [ ] **Step 3: Write `src/node/config.ts`**

```ts
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, dirname, join, resolve } from 'node:path'
import { ConfigError } from '../core/errors.js'
import { DEFAULTS, type AssetsConfig, type QuilletConfig } from '../core/types.js'

export const CONFIG_FILES = [
  '.quilletrc',
  '.quilletrc.json',
  'quillet.config.js',
  'quillet.config.mjs',
  'quillet.config.ts',
] as const

export interface ConfigOverrides {
  apiUrl?: string
  project?: string
  env?: string
  locale?: string
  refs?: number
  key?: Partial<QuilletConfig['key']>
  cache?: Partial<QuilletConfig['cache']>
  assets?: Partial<AssetsConfig>
  retry?: Partial<QuilletConfig['retry']>
  fetch?: typeof fetch
}

export interface LoadOptions {
  cwd?: string
  env?: NodeJS.ProcessEnv
  /** `false` for type generation, which uses the management key instead. */
  requireKey?: boolean
}

const FILE_KEYS = new Set(['apiUrl', 'project', 'env', 'locale', 'refs', 'cache', 'assets', 'retry'])
const ASSET_KEYS = new Set(['mode', 'path', 'proxyPublic', 'maxAge'])

/** `QUILLET_CONFIG`, else the first of `CONFIG_FILES` found walking up from `cwd`. */
export function findConfigFile(cwd: string, env: NodeJS.ProcessEnv): string | null {
  if (env.QUILLET_CONFIG) return resolve(cwd, env.QUILLET_CONFIG)
  let dir = resolve(cwd)
  for (;;) {
    for (const name of CONFIG_FILES) {
      const candidate = join(dir, name)
      if (existsSync(candidate)) return candidate
    }
    const parent = dirname(dir)
    if (parent === dir) return null
    dir = parent
  }
}

function substitute(value: unknown, env: NodeJS.ProcessEnv, file: string): unknown {
  if (typeof value === 'string') {
    return value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_, name: string) => {
      const found = env[name]
      if (found === undefined) throw new ConfigError(`\${${name}} in ${file} is not set`)
      return found
    })
  }
  if (Array.isArray(value)) return value.map((v) => substitute(v, env, file))
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, substitute(v, env, file)]),
    )
  }
  return value
}

/** Reads one config file: JSON, or a module's default export. Credentials in it are refused. */
export function readConfigFile(path: string, env: NodeJS.ProcessEnv): ConfigOverrides {
  const file = resolve(path)
  let raw: unknown
  if (basename(file).startsWith('.quilletrc')) {
    try {
      raw = JSON.parse(readFileSync(file, 'utf8'))
    } catch (cause) {
      throw new ConfigError(`${file} is not valid JSON: ${(cause as Error).message}`)
    }
  } else {
    try {
      const loaded: unknown = createRequire(file)(file)
      raw = (loaded as { default?: unknown }).default ?? loaded
    } catch (cause) {
      throw new ConfigError(`${file} could not be loaded: ${(cause as Error).message}`)
    }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ConfigError(`${file} must hold one object`)
  }
  const object = substitute(raw, env, file) as Record<string, unknown>
  if ('key' in object) {
    throw new ConfigError(
      `key.id and key.secret belong in QUILLET_KEY_ID and QUILLET_KEY_SECRET, not in ${basename(file)}`,
    )
  }
  const unknown = Object.keys(object).filter((k) => !FILE_KEYS.has(k))
  if (unknown.length) {
    throw new ConfigError(`${file} has unknown keys: ${unknown.join(', ')}`)
  }
  return object as ConfigOverrides
}

/** The documented environment variables, and nothing else. */
export function fromEnv(env: NodeJS.ProcessEnv): ConfigOverrides {
  const out: ConfigOverrides = {}
  if (env.QUILLET_API_URL) out.apiUrl = env.QUILLET_API_URL
  if (env.QUILLET_PROJECT) out.project = env.QUILLET_PROJECT
  if (env.QUILLET_ENV) out.env = env.QUILLET_ENV
  if (env.QUILLET_LOCALE) out.locale = env.QUILLET_LOCALE
  if (env.QUILLET_KEY_ID || env.QUILLET_KEY_SECRET) {
    out.key = {}
    if (env.QUILLET_KEY_ID) out.key.id = env.QUILLET_KEY_ID
    if (env.QUILLET_KEY_SECRET) out.key.secret = env.QUILLET_KEY_SECRET
  }
  return out
}

function merge(...layers: ConfigOverrides[]): ConfigOverrides {
  const out: ConfigOverrides = {}
  for (const layer of layers) {
    for (const [k, v] of Object.entries(layer) as [keyof ConfigOverrides, unknown][]) {
      if (v === undefined) continue
      if ((k === 'key' || k === 'cache' || k === 'assets' || k === 'retry') && v && typeof v === 'object') {
        ;(out as Record<string, unknown>)[k] = { ...((out[k] as object) ?? {}), ...(v as object) }
      } else {
        ;(out as Record<string, unknown>)[k] = v
      }
    }
  }
  return out
}

/** Code over environment over file over defaults (spec §3.1), validated, every problem reported at once. */
export function loadConfig(overrides: ConfigOverrides = {}, options: LoadOptions = {}): QuilletConfig {
  const env = options.env ?? process.env
  const cwd = options.cwd ?? process.cwd()
  const file = findConfigFile(cwd, env)
  const fromFile = file ? readConfigFile(file, env) : {}
  const merged = merge(
    { refs: DEFAULTS.refs, cache: DEFAULTS.cache, assets: DEFAULTS.assets, retry: DEFAULTS.retry },
    fromFile,
    fromEnv(env),
    overrides,
  )

  const problems: string[] = []
  const missing: string[] = []
  if (!merged.apiUrl) missing.push('apiUrl (QUILLET_API_URL or the config file)')
  if (!merged.project) missing.push('project (QUILLET_PROJECT or the config file)')
  if (!merged.env) missing.push('env (QUILLET_ENV)')
  if (options.requireKey !== false) {
    if (!merged.key?.id) missing.push('key.id (QUILLET_KEY_ID)')
    if (!merged.key?.secret) missing.push('key.secret (QUILLET_KEY_SECRET)')
  }
  if (missing.length) problems.push(`missing: ${missing.join(', ')}`)

  if (merged.apiUrl && !/^https?:\/\/[^/?#]+$/.test(merged.apiUrl.replace(/\/+$/, ''))) {
    problems.push(`apiUrl must be an origin like https://cms.example.com, got "${merged.apiUrl}"`)
  }
  const refs = merged.refs ?? DEFAULTS.refs
  if (!Number.isInteger(refs) || refs < 0 || refs > 5) problems.push(`refs must be an integer from 0 to 5, got ${refs}`)
  const cache = { ...DEFAULTS.cache, ...merged.cache }
  if (!(cache.ttl >= 0)) problems.push(`cache.ttl must be zero or more seconds, got ${cache.ttl}`)
  const assets: AssetsConfig = { ...DEFAULTS.assets, ...merged.assets }
  if (assets.mode !== 'proxy' && assets.mode !== 'signed') problems.push(`assets.mode must be proxy or signed, got "${assets.mode}"`)
  if (!/^\/[^?#]*[^/?#]$/.test(assets.path) && assets.path !== '/') problems.push(`assets.path must start with / and not end with one, got "${assets.path}"`)
  if (!Number.isInteger(assets.maxAge) || assets.maxAge < 0) problems.push(`assets.maxAge must be zero or more seconds, got ${assets.maxAge}`)
  for (const k of Object.keys(merged.assets ?? {})) if (!ASSET_KEYS.has(k)) problems.push(`assets.${k} is not an option`)
  const retry = { ...DEFAULTS.retry, ...merged.retry }
  if (!Number.isInteger(retry.attempts) || retry.attempts < 0) problems.push(`retry.attempts must be zero or more, got ${retry.attempts}`)

  if (problems.length) {
    throw new ConfigError(`Quillet configuration is not usable — ${problems.join('; ')}`, {
      file: file ?? null,
      problems,
    })
  }

  const config: QuilletConfig = {
    apiUrl: merged.apiUrl!.replace(/\/+$/, ''),
    project: merged.project!,
    env: merged.env!,
    key: { id: merged.key?.id ?? '', secret: merged.key?.secret ?? '' },
    refs,
    cache,
    assets,
    retry,
  }
  if (merged.locale) config.locale = merged.locale
  if (merged.fetch) config.fetch = merged.fetch
  return config
}
```

- [ ] **Step 4: Run it** — Expected: PASS. If the `quillet.config.mjs` case fails under the installed Node with an ERR_REQUIRE_ESM, the Node is older than 22.12; use `nvm use` (26). Commit: `feat(node): load configuration from file and environment`.

- [ ] **Step 5: Typegen — failing test**

`test/node/typegen.test.ts`:
```ts
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ConfigError, UnauthorizedError } from '../../src/core/errors.js'
import { ETAG_HEADER_PREFIX, generateTypes } from '../../src/node/typegen.js'
import { fakeFetch, jsonResponse } from '../helpers/fake-fetch.js'

const config = { apiUrl: 'https://cms.test', project: 'acme', env: 'main' }
const env = { QUILLET_MANAGEMENT_KEY: 'cli_1:s3' }
const DTS = 'export interface Hero { title: string }\n'

const out = () => join(mkdtempSync(join(tmpdir(), 'quillet-types-')), 'quillet.d.ts')

describe('generateTypes', () => {
  it('fetches the types route with the management key and writes the file with an etag header', async () => {
    const { fetch, calls } = fakeFetch(
      () => new Response(DTS, { headers: { 'content-type': 'text/plain; charset=utf-8', etag: 'W/"t1"' } }),
    )
    const file = out()
    const result = await generateTypes({ out: file, config, env, fetch })
    expect(result).toEqual({ changed: true, out: file })
    expect(calls[0].url).toBe('https://cms.test/api/v1/projects/acme/envs/main/types')
    expect(calls[0].headers.get('authorization')).toBe(`Basic ${Buffer.from('cli_1:s3').toString('base64')}`)
    expect(readFileSync(file, 'utf8')).toBe(`${ETAG_HEADER_PREFIX}W/"t1"\n${DTS}`)
  })

  it('sends the stored etag and leaves the file alone on 304', async () => {
    const file = out()
    writeFileSync(file, `${ETAG_HEADER_PREFIX}W/"t1"\n${DTS}`)
    const { fetch, calls } = fakeFetch(() => new Response(null, { status: 304 }))
    const result = await generateTypes({ out: file, config, env, fetch })
    expect(result.changed).toBe(false)
    expect(calls[0].headers.get('if-none-match')).toBe('W/"t1"')
    expect(readFileSync(file, 'utf8')).toBe(`${ETAG_HEADER_PREFIX}W/"t1"\n${DTS}`)
  })

  it('asks for drafts with draft=1', async () => {
    const { fetch, calls } = fakeFetch(() => new Response(DTS, { headers: { etag: 'W/"d"' } }))
    await generateTypes({ out: out(), config, env, fetch, draft: true })
    expect(calls[0].url).toBe('https://cms.test/api/v1/projects/acme/envs/main/types?draft=1')
  })

  it('explains a missing management key, and maps an API refusal', async () => {
    const noKey: unknown = await generateTypes({
      out: out(),
      config,
      env: {},
      fetch: fakeFetch(() => new Response('')).fetch,
    }).catch((e: unknown) => e)
    expect(noKey).toBeInstanceOf(ConfigError)
    expect((noKey as Error).message).toContain('QUILLET_MANAGEMENT_KEY')
    const { fetch } = fakeFetch(() => jsonResponse({ error: 'forbidden', message: 'No.' }, { status: 403 }))
    await expect(generateTypes({ out: out(), config, env, fetch })).rejects.toBeInstanceOf(UnauthorizedError)
  })
})
```

- [ ] **Step 6: Run it** — Expected: FAIL.

- [ ] **Step 7: Write `src/node/typegen.ts`**

```ts
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { basicAuth } from '../core/auth.js'
import { ConfigError, errorFromResponse } from '../core/errors.js'
import type { QuilletConfig } from '../core/types.js'
import { loadConfig } from './config.js'

export const ETAG_HEADER_PREFIX = '// quillet-types etag: '

export interface GenerateTypesOptions {
  /** Where to write the `.d.ts`. */
  out: string
  /** Type the drafts rather than the published versions. */
  draft?: boolean
  cwd?: string
  env?: NodeJS.ProcessEnv
  fetch?: typeof fetch
  /** Skip config loading and use these. */
  config?: Pick<QuilletConfig, 'apiUrl' | 'project' | 'env'>
}

function managementAuth(env: NodeJS.ProcessEnv): string {
  const raw = env.QUILLET_MANAGEMENT_KEY
  const at = raw?.indexOf(':') ?? -1
  if (!raw || at <= 0 || at === raw.length - 1) {
    throw new ConfigError(
      'Type generation needs QUILLET_MANAGEMENT_KEY set to "keyId:secret" of a cli key that holds content:read. It reads the management API, which a delivery key cannot.',
    )
  }
  return basicAuth(raw.slice(0, at), raw.slice(at + 1))
}

/** Spec §7.1: `GET …/types` with the management key, written only when it changed. */
export async function generateTypes(
  options: GenerateTypesOptions,
): Promise<{ changed: boolean; out: string }> {
  const env = options.env ?? process.env
  const fetchImpl = options.fetch ?? globalThis.fetch
  const config = options.config ?? loadConfig({}, { cwd: options.cwd, env, requireKey: false })
  const authorization = managementAuth(env)
  const out = resolve(options.cwd ?? process.cwd(), options.out)

  const url = new URL(
    `${config.apiUrl.replace(/\/+$/, '')}/api/v1/projects/${config.project}/envs/${config.env}/types`,
  )
  if (options.draft) url.searchParams.set('draft', '1')

  const headers: Record<string, string> = { authorization, accept: 'text/plain' }
  if (existsSync(out)) {
    const firstLine = readFileSync(out, 'utf8').split('\n', 1)[0] ?? ''
    if (firstLine.startsWith(ETAG_HEADER_PREFIX)) {
      headers['if-none-match'] = firstLine.slice(ETAG_HEADER_PREFIX.length).trim()
    }
  }

  const res = await fetchImpl(url, { headers })
  if (res.status === 304) return { changed: false, out }
  if (!res.ok) throw await errorFromResponse(res)
  const body = await res.text()
  const etag = res.headers.get('etag') ?? ''
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, `${ETAG_HEADER_PREFIX}${etag}\n${body}`)
  return { changed: true, out }
}
```

- [ ] **Step 8: Run it** — Expected: PASS. Commit: `feat(node): generate the environment's types with the management key`.

- [ ] **Step 9: The bin — failing test**

`test/node/bin.test.ts`:
```ts
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { main } from '../../src/node/bin.js'
import { fakeFetch } from '../helpers/fake-fetch.js'

const env = {
  QUILLET_API_URL: 'https://cms.test',
  QUILLET_PROJECT: 'acme',
  QUILLET_ENV: 'main',
  QUILLET_MANAGEMENT_KEY: 'cli_1:s3',
}

function io(fetch?: typeof fetch) {
  const out: string[] = []
  const err: string[] = []
  const cwd = mkdtempSync(join(tmpdir(), 'quillet-bin-'))
  return { io: { env, cwd, stdout: (l: string) => out.push(l), stderr: (l: string) => err.push(l), fetch }, out, err, cwd }
}

describe('quillet-sdk types', () => {
  it('writes the file and says so', async () => {
    const { fetch } = fakeFetch(() => new Response('export {}\n', { headers: { etag: 'W/"1"' } }))
    const t = io(fetch)
    expect(await main(['types', '--out', 'types/quillet.d.ts'], t.io)).toBe(0)
    expect(t.out).toEqual([`wrote ${join(t.cwd, 'types/quillet.d.ts')}`])
    expect(readFileSync(join(t.cwd, 'types/quillet.d.ts'), 'utf8')).toContain('export {}')
  })

  it('defaults to quillet.d.ts, passes --draft, and reports up to date', async () => {
    const { fetch, calls } = fakeFetch(() => new Response(null, { status: 304 }))
    const t = io(fetch)
    expect(await main(['types', '--draft'], t.io)).toBe(0)
    expect(calls[0].url).toContain('draft=1')
    expect(t.out).toEqual([`${join(t.cwd, 'quillet.d.ts')} is up to date`])
  })

  it('prints usage for an unknown command and errors to stderr with exit 1', async () => {
    const t = io()
    expect(await main(['nope'], t.io)).toBe(1)
    expect(t.err[0]).toContain('usage: quillet-sdk types')
    const u = io(fakeFetch(() => new Response('')).fetch)
    expect(await main(['types'], { ...u.io, env: {} })).toBe(1)
    expect(u.err[0]).toMatch(/QUILLET_MANAGEMENT_KEY|missing/)
  })
})
```

- [ ] **Step 10: Run it** — Expected: FAIL.

- [ ] **Step 11: Write `src/node/bin.ts`**

```ts
import { generateTypes } from './typegen.js'

const USAGE = 'usage: quillet-sdk types [--out <file>] [--draft]'

export interface BinIo {
  env: NodeJS.ProcessEnv
  cwd: string
  stdout: (line: string) => void
  stderr: (line: string) => void
  fetch?: typeof fetch
}

/** The command line, separated from `process` so it can be tested. Returns the exit code. */
export async function main(argv: string[], io: BinIo): Promise<number> {
  const [command, ...rest] = argv
  if (command !== 'types') {
    io.stderr(USAGE)
    return 1
  }
  let out = 'quillet.d.ts'
  let draft = false
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]
    if (arg === '--out' && rest[i + 1]) out = rest[++i]
    else if (arg === '--draft') draft = true
    else {
      io.stderr(USAGE)
      return 1
    }
  }
  try {
    const result = await generateTypes({ out, draft, cwd: io.cwd, env: io.env, fetch: io.fetch })
    io.stdout(result.changed ? `wrote ${result.out}` : `${result.out} is up to date`)
    return 0
  } catch (error) {
    io.stderr((error as Error).message)
    return 1
  }
}
```

`bin.ts` has no shebang and never runs on import, so the test can import `main`. The executable is a separate file, because a guard comparing `import.meta.url` with `process.argv[1]` fails through npm's bin symlink (Node resolves the real path for the module, argv keeps the link).

`src/node/cli.ts`:
```ts
#!/usr/bin/env node
import { main } from './bin.js'

main(process.argv.slice(2), {
  env: process.env,
  cwd: process.cwd(),
  stdout: (line) => console.log(line),
  stderr: (line) => console.error(line),
}).then((code) => process.exit(code))
```

- [ ] **Step 12: Run every test, lint, typecheck, and build, then prove the bin through a symlink** — the way npm installs it:

```bash
npx vitest run && npm run lint && npm run typecheck && npm run build
chmod +x dist/node/cli.js
mkdir -p /tmp/quillet-bin-check && ln -sf "$PWD/dist/node/cli.js" /tmp/quillet-bin-check/quillet-sdk
/tmp/quillet-bin-check/quillet-sdk; echo "exit $?"
```
Expected: tests pass; the last two lines are the usage sentence and `exit 1`. (`tsc` keeps the shebang; `chmod` is needed only for this local check, npm sets the bit on install.)

- [ ] **Step 13: Commit**

```bash
git add -A
git commit -m "feat(node): add the quillet-sdk types command

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

Lane D is done. Hand back for review.

---

### Task 6 (integration, on `feat/sdk`): entry points, `vars`, the Next.js entry, smoke, README, CI

Runs after lanes A to D are reviewed and merged into `feat/sdk` with `git merge --no-ff feat/sdk-<lane>`. Merge order does not matter; the lanes' file sets are disjoint. After merging, `npm install && npx vitest run && npm run lint && npm run typecheck` on `feat/sdk` must pass before this task starts.

**Files:**
- Create: `src/core/index.ts`, `src/node/index.ts`, `src/next/index.ts`, `test/smoke/delivery.smoke.test.ts`, `README.md`, `.github/workflows/ci.yml`, `.github/workflows/publish.yml`
- Modify: `src/core/client.ts` (add `vars` and `missing` to `GetOptions` and `WalkOptions`), `package.json` (`publishConfig`), `vitest.config.ts` (include the smoke folder)
- Test: `test/core/client-vars.test.ts`, `test/node/index.test.ts`, `test/next/index.test.ts`, `test/exports.test.ts`

**Interfaces:**
- Consumes: everything the lanes produced, by the names in their Interfaces blocks.
- Produces:
  ```ts
  // @quillet/sdk
  export { createClient, createAssetHandler, interpolate, applyVars, renderMarkdown, isAsset, isRef, walk, appendQuery, ResponseCache, DEFAULTS, KEY_PATTERN, PREFIX_PATTERN, ASSET_ID_PATTERN }
  export { QuilletError, NotFoundError, UnauthorizedError, RateLimitedError, NetworkError, ConfigError, MissingVariableError }
  export type { QuilletClient, GetOptions, ListOptions, WalkOptions, WalkEntry, ClientDependencies, AssetHandler, Vars, VarValue, Missing, InterpolateOptions, MarkdownOptions, QuilletConfig, AssetsConfig, Transport, Document, Asset, InlinedAsset, AssetVariants, ResolvedMeta, ResolvedDocument, Listing, ListingItem, Folder, FolderMeta, FolderNode, DocumentType }
  // @quillet/sdk/node
  export function quillet(overrides?: ConfigOverrides, options?: LoadOptions): QuilletClient
  export { loadConfig, findConfigFile, readConfigFile, fromEnv, CONFIG_FILES, generateTypes, ETAG_HEADER_PREFIX, nodeAssetListener }
  export type { ConfigOverrides, LoadOptions, GenerateTypesOptions }
  // @quillet/sdk/next
  export interface NextOptions extends LoadOptions { revalidate?: number | false }   // default 60
  export function quilletNext(overrides?: ConfigOverrides, options?: NextOptions): QuilletClient
  export function assetRoute(source: Transport): { GET: AssetHandler; HEAD: AssetHandler }
  export function tagsFor(url: URL, project: string, env: string): string[]
  export function withNextCache(fetchImpl: typeof fetch, project: string, env: string, revalidate?: number | false): typeof fetch
  ```

- [ ] **Step 1: `vars` on `get` and `walk` — failing test**

`test/core/client-vars.test.ts`:
```ts
import { describe, expect, it } from 'vitest'
import { createClient } from '../../src/core/client.js'
import { MissingVariableError } from '../../src/core/errors.js'
import { fakeFetch, jsonResponse } from '../helpers/fake-fetch.js'
import { testConfig } from '../helpers/config.js'
import document from '../fixtures/document.json' with { type: 'json' }
import listing from '../fixtures/listing.json' with { type: 'json' }

describe('get with vars', () => {
  it('interpolates the body and leaves the cached copy untouched', async () => {
    const { fetch } = fakeFetch(() => jsonResponse(document, { headers: { etag: 'W/"1"' } }))
    const q = createClient(testConfig({ fetch, cache: { ttl: 60 } }))
    const a = await q.get<{ title: string }>('landing/hero', { vars: { user: { name: 'Iegor' } } })
    expect(a.content.title).toBe('Hallo Iegor')
    const b = await q.get<{ title: string }>('landing/hero')
    expect(b.content.title).toBe('Hallo {{ user.name }}')
  })

  it('honours missing', async () => {
    const { fetch } = fakeFetch(() => jsonResponse(document))
    const q = createClient(testConfig({ fetch }))
    await expect(q.get('landing/hero', { vars: {}, missing: 'throw' })).rejects.toBeInstanceOf(MissingVariableError)
    const emptied = await q.get<{ title: string }>('landing/hero', { vars: {}, missing: 'empty' })
    expect(emptied.content.title).toBe('Hallo ')
  })
})

describe('walk with vars', () => {
  it('passes vars to every document', async () => {
    const { fetch } = fakeFetch((url) =>
      url.pathname.endsWith('/list') ? jsonResponse(listing) : jsonResponse(document),
    )
    const q = createClient(testConfig({ fetch }))
    for await (const { document: doc } of q.walk<{ title: string }>('docs/', { vars: { user: { name: 'X' } } })) {
      expect(doc.content.title).toBe('Hallo X')
    }
  })
})
```

- [ ] **Step 2: Run it** — Expected: FAIL (`vars` is not an option yet; TypeScript complains and the title is not replaced).

- [ ] **Step 3: Add `vars` to `src/core/client.ts`**

In `GetOptions` add:
```ts
  /** Values for `{{ variables }}` in the body (spec §6.1). */
  vars?: Vars
  /** What an unknown variable becomes; `keep` by default. */
  missing?: Missing
```
Import `applyVars, type Missing, type Vars` from `./interpolate.js`. In `get`, replace the return with:
```ts
    const converted: Document<T> = { ...doc, content: convertAssets(doc.content, config.assets) }
    return options.vars ? applyVars(converted, options.vars, { missing: options.missing }) : converted
```
In `WalkOptions` add `vars?: Vars` and `missing?: Missing`; in `walk`, destructure `const { refs, concurrency = 4, vars, missing, ...listOptions } = options` and pass `vars, missing` in the `get` call inside `start`.

- [ ] **Step 4: Run it** — Expected: PASS. Commit: `feat(core): interpolate variables on get and walk`.

- [ ] **Step 5: Entry points — failing test**

`test/exports.test.ts`:
```ts
import { describe, expect, it } from 'vitest'
import * as core from '../src/core/index.js'
import * as node from '../src/node/index.js'
import * as next from '../src/next/index.js'

describe('entry points', () => {
  it('core exports the documented names', () => {
    for (const name of [
      'createClient', 'createAssetHandler', 'interpolate', 'applyVars', 'renderMarkdown', 'isAsset', 'isRef', 'walk',
      'appendQuery', 'ResponseCache', 'DEFAULTS', 'KEY_PATTERN', 'PREFIX_PATTERN', 'ASSET_ID_PATTERN',
      'QuilletError', 'NotFoundError', 'UnauthorizedError', 'RateLimitedError', 'NetworkError', 'ConfigError', 'MissingVariableError',
    ]) expect(core, name).toHaveProperty(name)
  })
  it('node exports quillet and the loaders', () => {
    for (const name of ['quillet', 'loadConfig', 'findConfigFile', 'readConfigFile', 'fromEnv', 'CONFIG_FILES', 'generateTypes', 'ETAG_HEADER_PREFIX', 'nodeAssetListener'])
      expect(node, name).toHaveProperty(name)
  })
  it('next exports quilletNext and assetRoute', () => {
    for (const name of ['quilletNext', 'assetRoute', 'tagsFor', 'withNextCache']) expect(next, name).toHaveProperty(name)
  })
})
```

`test/node/index.test.ts`:
```ts
import { describe, expect, it } from 'vitest'
import { quillet } from '../../src/node/index.js'
import { fakeFetch, jsonResponse } from '../helpers/fake-fetch.js'
import document from '../fixtures/document.json' with { type: 'json' }

describe('quillet()', () => {
  it('builds a client from environment and overrides', async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse(document))
    const q = quillet(
      { fetch },
      { cwd: '/', env: { QUILLET_API_URL: 'https://cms.test', QUILLET_PROJECT: 'acme', QUILLET_ENV: 'main', QUILLET_KEY_ID: 'a', QUILLET_KEY_SECRET: 'b' } },
    )
    await q.get('landing/hero')
    expect(calls[0].url).toBe('https://cms.test/d/v1/acme/main/content/landing/hero?refs=3')
  })
})
```

`test/next/index.test.ts`:
```ts
import { describe, expect, it } from 'vitest'
import { assetRoute, quilletNext, tagsFor, withNextCache } from '../../src/next/index.js'
import { fakeFetch, jsonResponse } from '../helpers/fake-fetch.js'
import { testConfig } from '../helpers/config.js'
import document from '../fixtures/document.json' with { type: 'json' }

const env = { QUILLET_API_URL: 'https://cms.test', QUILLET_PROJECT: 'acme', QUILLET_ENV: 'main', QUILLET_KEY_ID: 'a', QUILLET_KEY_SECRET: 'b' }

describe('tagsFor', () => {
  it('tags content by key and listings by prefix', () => {
    expect(tagsFor(new URL('https://cms.test/d/v1/acme/main/content/docs/intro?locale=en'), 'acme', 'main')).toEqual([
      'quillet', 'quillet:acme/main', 'quillet:docs/intro',
    ])
    expect(tagsFor(new URL('https://cms.test/d/v1/acme/main/list?prefix=docs%2F'), 'acme', 'main')).toEqual([
      'quillet', 'quillet:acme/main', 'quillet:list:docs/',
    ])
    expect(tagsFor(new URL('https://cms.test/d/v1/acme/main/list'), 'acme', 'main')).toEqual([
      'quillet', 'quillet:acme/main', 'quillet:list:',
    ])
  })
})

describe('withNextCache', () => {
  it('adds next.tags and revalidate to every read and no-store to a pinned one', async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse(document))
    const wrapped = withNextCache(fetch, 'acme', 'main')
    await wrapped('https://cms.test/d/v1/acme/main/content/docs/intro')
    await wrapped('https://cms.test/d/v1/acme/main/content/docs/intro?at=2026-01-01T00:00:00.000Z')
    const first = calls[0].init as { next?: { tags: string[]; revalidate: number | false } }
    expect(first.next?.tags).toEqual(['quillet', 'quillet:acme/main', 'quillet:docs/intro'])
    expect(first.next?.revalidate).toBe(60)
    expect(calls[1].init.cache).toBe('no-store')
    expect((calls[1].init as { next?: unknown }).next).toBeUndefined()
    const forever = fakeFetch(() => jsonResponse(document))
    await withNextCache(forever.fetch, 'acme', 'main', false)('https://cms.test/d/v1/acme/main/list')
    expect((forever.calls[0].init as { next?: { revalidate: number | false } }).next?.revalidate).toBe(false)
  })
})

describe('quilletNext', () => {
  it('turns the in-memory store off and tags requests', async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse(document, { headers: { etag: 'W/"1"' } }))
    const q = quilletNext({ fetch, cache: { ttl: 600 } }, { cwd: '/', env, revalidate: 300 })
    await q.get('landing/hero')
    await q.get('landing/hero')
    expect(calls).toHaveLength(2)
    expect(calls[1].headers.get('if-none-match')).toBeNull()
    const init = calls[1].init as { next?: { tags: string[]; revalidate: number | false } }
    expect(init.next?.tags).toContain('quillet:landing/hero')
    expect(init.next?.revalidate).toBe(300)
  })
})

describe('assetRoute', () => {
  it('exports GET and HEAD handlers over the proxy', async () => {
    const { fetch } = fakeFetch(() => new Response('png', { headers: { 'content-type': 'image/png' } }))
    const { GET, HEAD } = assetRoute({ config: testConfig(), fetch })
    const res = await GET(new Request('https://site.test/media/prv7bbbbbbbbbbbbbbbbbbbbbb'))
    expect(res.status).toBe(200)
    expect(await res.text()).toBe('png')
    const head = await HEAD(new Request('https://site.test/media/prv7bbbbbbbbbbbbbbbbbbbbbb', { method: 'HEAD' }))
    expect(head.body).toBeNull()
  })
})
```

- [ ] **Step 6: Run them** — Expected: FAIL, modules not found.

- [ ] **Step 7: Write the three entry points**

`src/core/index.ts`:
```ts
export { createClient } from './client.js'
export { WALK_DEPTH } from './client.js'
export type { ClientDependencies, GetOptions, ListOptions, QuilletClient, WalkEntry, WalkOptions } from './client.js'
export { createAssetHandler } from './asset-handler.js'
export type { AssetHandler } from './asset-handler.js'
export { appendQuery, assetUrl, signedUrl, srcset, toAsset, convertAssets } from './assets.js'
export { ResponseCache } from './cache.js'
export type { CacheEntry } from './cache.js'
export { applyVars, interpolate } from './interpolate.js'
export type { InterpolateOptions, Missing, VarValue, Vars } from './interpolate.js'
export { renderMarkdown } from './markdown.js'
export type { MarkdownOptions } from './markdown.js'
export { ASSET_ID_PATTERN, isAsset, isRef, walk } from './body.js'
export { KEY_PATTERN, PREFIX_PATTERN } from './keys.js'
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
  Listing,
  ListingItem,
  QuilletConfig,
  ResolvedDocument,
  ResolvedMeta,
  Transport,
} from './types.js'
```

`src/node/index.ts`:
```ts
import { createClient, type QuilletClient } from '../core/client.js'
import { loadConfig, type ConfigOverrides, type LoadOptions } from './config.js'

/** A client from the config file and the environment (spec §3): `createClient(loadConfig(...))`. */
export function quillet(overrides: ConfigOverrides = {}, options: LoadOptions = {}): QuilletClient {
  return createClient(loadConfig(overrides, options))
}

export { CONFIG_FILES, findConfigFile, fromEnv, loadConfig, readConfigFile } from './config.js'
export type { ConfigOverrides, LoadOptions } from './config.js'
export { ETAG_HEADER_PREFIX, generateTypes } from './typegen.js'
export type { GenerateTypesOptions } from './typegen.js'
export { nodeAssetListener } from './listener.js'
```

`src/next/index.ts`:
```ts
import { createAssetHandler, type AssetHandler } from '../core/asset-handler.js'
import { createClient, type QuilletClient } from '../core/client.js'
import type { Transport } from '../core/types.js'
import { loadConfig, type ConfigOverrides, type LoadOptions } from '../node/config.js'

type NextInit = RequestInit & { next?: { tags?: string[]; revalidate?: number | false } }

export interface NextOptions extends LoadOptions {
  /**
   * Seconds Next keeps a read in its data cache before fetching again; `false`
   * keeps it until `revalidateTag`. Next 15 caches nothing unless told, so this
   * is what makes the data cache the cache. Default 60.
   */
  revalidate?: number | false
}

/** `quillet`, the project and environment, and the key or list prefix the URL names (spec §8). */
export function tagsFor(url: URL, project: string, env: string): string[] {
  const base = ['quillet', `quillet:${project}/${env}`]
  const marker = '/content/'
  const at = url.pathname.indexOf(marker)
  if (at !== -1) return [...base, `quillet:${decodeURIComponent(url.pathname.slice(at + marker.length))}`]
  if (url.pathname.endsWith('/list')) return [...base, `quillet:list:${url.searchParams.get('prefix') ?? ''}`]
  return base
}

/**
 * Wraps a fetch so Next's data cache stores every read for `revalidate`
 * seconds under its tags, and never stores a pinned `at=` read.
 */
export function withNextCache(
  fetchImpl: typeof fetch,
  project: string,
  env: string,
  revalidate: number | false = 60,
): typeof fetch {
  return ((input: RequestInfo | URL, init: NextInit = {}) => {
    const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const url = new URL(href)
    if (url.searchParams.has('at')) return fetchImpl(input, { ...init, cache: 'no-store' })
    return fetchImpl(input, {
      ...init,
      next: { ...init.next, tags: tagsFor(url, project, env), revalidate },
    })
  }) as typeof fetch
}

/**
 * A client for the App Router: config as `quillet()` loads it, Next's fetch
 * cache doing the caching (the in-memory store is off, so two layers never
 * disagree), every read tagged for `revalidateTag`.
 */
export function quilletNext(overrides: ConfigOverrides = {}, options: NextOptions = {}): QuilletClient {
  const { revalidate = 60, ...load } = options
  const config = loadConfig(overrides, load)
  const base = config.fetch ?? globalThis.fetch
  return createClient(
    { ...config, cache: { ttl: 0 }, fetch: withNextCache(base, config.project, config.env, revalidate) },
    { cache: null },
  )
}

/** `export const { GET, HEAD } = assetRoute(q)` in `app/<assets.path>/[id]/route.ts`. */
export function assetRoute(source: Transport): { GET: AssetHandler; HEAD: AssetHandler } {
  const handle = createAssetHandler(source)
  return { GET: handle, HEAD: handle }
}

export type { NextOptions as QuilletNextOptions }
```

- [ ] **Step 8: Run every test, lint, typecheck, build** — Expected: PASS. Then prove the packed package works for a consumer, types included: `tsc` must find `dist/api/schema.d.ts` behind `dist/core/types.d.ts`, and each entry point must import.

```bash
npm run build && npm pack --pack-destination /tmp >/dev/null
rm -rf /tmp/quillet-consumer && mkdir -p /tmp/quillet-consumer && cd /tmp/quillet-consumer
npm init -y >/dev/null && npm install --no-audit --no-fund /tmp/quillet-sdk-0.1.0.tgz typescript@^6 @types/node@^26 >/dev/null
cat > check.ts <<'TS'
import { createClient, type Document, type Listing } from '@quillet/sdk'
import { quillet } from '@quillet/sdk/node'
import { quilletNext, assetRoute } from '@quillet/sdk/next'
const q = createClient({ apiUrl: 'https://x', project: 'p', env: 'e', key: { id: 'a', secret: 'b' }, refs: 3, cache: { ttl: 0 }, assets: { mode: 'proxy', path: '/media', proxyPublic: false, maxAge: 300 }, retry: { attempts: 2 } })
const d: Promise<Document<{ title: string }>> = q.get<{ title: string }>('k')
const l: Promise<Listing> = q.list()
void [d, l, quillet, quilletNext, assetRoute]
TS
npx tsc --strict --module nodenext --moduleResolution nodenext --target es2023 --noEmit check.ts && echo "consumer typecheck ok"
node --input-type=module -e "const c = await import('@quillet/sdk'); const n = await import('@quillet/sdk/node'); const x = await import('@quillet/sdk/next'); console.log(Object.keys(c).length, Object.keys(n).length, Object.keys(x).length)"
cd -
```
Expected: `consumer typecheck ok`, then three non-zero counts. A `Cannot find module '../api/schema.js'` here means the wire types were not emitted; see Task 1 Step 2.

- [ ] **Step 9: Commit** — `feat: wire the core, node and next entry points`.

- [ ] **Step 10: Smoke suite**

Add `'test/**/*.smoke.test.ts'` to `include` in `vitest.config.ts` (the glob `test/**/*.test.ts` already matches it; the change is documentary and can be skipped if so — check with `npx vitest list`).

`test/smoke/delivery.smoke.test.ts`:
```ts
import { beforeAll, describe, expect, it } from 'vitest'
import {
  createAssetHandler,
  createClient,
  isAsset,
  walk,
  type Asset,
  type QuilletClient,
} from '../../src/core/index.js'
import { loadConfig } from '../../src/node/config.js'

const e = process.env
const enabled = Boolean(
  e.QUILLET_SMOKE_URL && e.QUILLET_SMOKE_PROJECT && e.QUILLET_SMOKE_ENV && e.QUILLET_SMOKE_KEY_ID && e.QUILLET_SMOKE_KEY_SECRET,
)
if (!enabled) console.log('smoke: QUILLET_SMOKE_URL, _PROJECT, _ENV, _KEY_ID and _KEY_SECRET are not all set; skipping')

describe.skipIf(!enabled)('delivery smoke', () => {
  // A skipped describe still runs this callback to collect its tests, so
  // nothing that needs the credentials may run here — only in beforeAll.
  let requests = 0
  let q: QuilletClient

  beforeAll(() => {
    const counting: typeof fetch = (input, init) => {
      requests++
      return globalThis.fetch(input, init)
    }
    const config = loadConfig(
      { fetch: counting },
      {
        env: {
          QUILLET_API_URL: e.QUILLET_SMOKE_URL,
          QUILLET_PROJECT: e.QUILLET_SMOKE_PROJECT,
          QUILLET_ENV: e.QUILLET_SMOKE_ENV,
          QUILLET_KEY_ID: e.QUILLET_SMOKE_KEY_ID,
          QUILLET_KEY_SECRET: e.QUILLET_SMOKE_KEY_SECRET,
        },
        cwd: '/',
      },
    )
    q = createClient(config)
  })

  it('lists, walks a few documents, and revalidates with a 304', async () => {
    const listing = await q.list()
    expect(Array.isArray(listing.items)).toBe(true)
    let seen = 0
    for await (const { item, document } of q.walk('', { concurrency: 2 })) {
      expect(document.key).toBe(item.key)
      if (++seen >= 3) break
    }
    if (listing.items[0]) {
      const before = requests
      await q.get(listing.items[0].key)
      await q.get(listing.items[0].key)
      expect(requests - before).toBe(2)
    }
  })

  it('proxies a public asset with a Range, when the environment has one', async () => {
    let asset: Asset | undefined
    for await (const { document } of q.walk('', { concurrency: 2 })) {
      walk(document.content, (value) => {
        if (!asset && isAsset(value) && value.visibility === 'public') asset = value as Asset
      })
      if (asset) break
    }
    if (!asset) return
    const handle = createAssetHandler(q)
    const res = await handle(new Request(`https://site.test/media/${asset.id}`, { headers: { range: 'bytes=0-9' } }))
    expect([200, 206]).toContain(res.status)
    expect(res.headers.get('cache-control')).toMatch(/^public/)
  })
})
```

Run: `npx vitest run test/smoke` — Expected: the skip line printed and 2 skipped. Then, against the CMS running locally (`npm run dev` in the CMS checkout, a delivery key minted in its dashboard), run once with the five variables set and expect 2 passed. Record the command you used in the commit message.

- [ ] **Step 11: Commit** — `test: add the delivery smoke suite`.

- [ ] **Step 12: README and CI**

`README.md`, in full:
````markdown
# @quillet/sdk

The read client for [Quillet](https://github.com/quilletcms/quillet-cms)'s delivery API. It fetches
published content, keeps private files behind your own server, renders `{{ variables }}` and
Markdown, and generates TypeScript types for your schemas. Node 22+ and Next.js 15+ (App Router).

```bash
npm install @quillet/sdk
```

## Configure

Non-secret settings live in `.quilletrc` (JSON, safe to commit) at your project root:

```json
{ "apiUrl": "https://cms.example.com", "project": "marketing-site", "assets": { "path": "/media" } }
```

The environment, key id and secret come **only** from environment variables:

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

## Read

```ts
import { quillet } from '@quillet/sdk/node'

const q = quillet()
const hero = await q.get<Hero>('landing/hero', { locale: 'de-DE', vars: { user_name: 'Iegor' } })
const nav = await q.list('docs/', { depth: 2 })
const tree = await q.tree('docs/')
for await (const { item, document } of q.walk('docs/')) {
  // build a page per document
}
```

`get` returns the API's resolved document: `content`, `_meta` (which locale answered, what fell
back, version, references and assets reached). `list` returns items without bodies. `walk` fetches
every document under a prefix, four at a time. Errors are `NotFoundError`, `UnauthorizedError`,
`RateLimitedError`, `NetworkError`, all `QuilletError` with `status`, `code` and `details`.

## Private files

Every asset in a document arrives as an `Asset` with `url` (what to render) and `originUrl` (what
the API answered). By default a private file's `url` points at your own site, `/media/<id>`, and
you mount the proxy there:

```ts
// Next.js: app/media/[id]/route.ts
import { assetRoute } from '@quillet/sdk/next'
import { q } from '@/lib/quillet'
export const { GET, HEAD } = assetRoute(q)

// Node: http.createServer(nodeAssetListener(q))
```

The proxy streams bytes from Quillet with your delivery key, so the reader never sees Quillet's
host or a token. The delivery key must hold the `assets:private` scope. `q.assets.signedUrl(asset)`
gives you the API's own signed URL when you want it, and `q.assets.srcset(asset)` builds a
`srcset` from the widths the image offers. Set `assets.mode` to `signed` to skip the proxy.

Who may see a private file is your decision: check the reader's session in the route before
calling the handler.

## Variables and Markdown

```ts
import { interpolate, renderMarkdown } from '@quillet/sdk'

interpolate('hello {{ user_name }}!', { user_name: 'Iegor' }) // hello Iegor!
await renderMarkdown(doc.content) // HTML, sanitised; { allowHtml: true } keeps raw HTML
```

`{{ name }}` and `{{ a.b }}`, nothing else. A missing variable is kept as written, or pass
`missing: 'empty'` or `'throw'`. `get` and `walk` take `vars` and apply them to the whole body.

## Types

```bash
QUILLET_MANAGEMENT_KEY=cli_…:… npx quillet-sdk types --out src/quillet.d.ts
```

Generates an interface per schema and a `Schemas` map from your environment, using a `cli` key
with `content:read`. Runs in `prebuild`; a second run answers a 304 and rewrites nothing. Then
`q.get<Schemas['hero']>('landing/hero')`.

## Next.js

```ts
// lib/quillet.ts
import { quilletNext } from '@quillet/sdk/next'
export const q = quilletNext()
```

Every read is tagged `quillet`, `quillet:<project>/<env>` and `quillet:<key>` (or
`quillet:list:<prefix>`), so `revalidateTag('quillet:docs/intro')` refreshes one page and
`revalidateTag('quillet')` everything. Next's data cache is the cache; the SDK's own is off. Next
caches nothing unless told, so every read is stored for `revalidate` seconds — 60 by default,
`quilletNext({}, { revalidate: false })` to keep it until a tag is revalidated.

## Development

```bash
nvm use && npm install
npm test            # unit; set QUILLET_SMOKE_URL/_PROJECT/_ENV/_KEY_ID/_KEY_SECRET to run the smoke suite too
npm run lint && npm run typecheck && npm run build
npm run api:sync -- ../quillet-cms/openapi.json   # refresh the wire types from the CMS
```
````

Add to `package.json`: `"publishConfig": { "access": "public" }`.

`.github/workflows/ci.yml`:
```yaml
name: ci
on:
  push:
    branches: [main]
  pull_request:
jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version-file: .nvmrc
          cache: npm
      - run: npm ci
      - run: npm run lint
      - run: npm run typecheck
      - run: npm test
      - run: npm run build
```

`.github/workflows/publish.yml`:
```yaml
name: publish
on:
  push:
    tags: ['v*']
permissions:
  contents: read
  id-token: write
jobs:
  publish:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version-file: .nvmrc
          registry-url: https://registry.npmjs.org
          cache: npm
      - run: npm ci
      - run: npm test
      - run: npm run build
      - run: npm publish --provenance --access public
        env:
          NODE_AUTH_TOKEN: ${{ secrets.NPM_TOKEN }}
```

- [ ] **Step 13: Final check and commit**

Run: `npx vitest run && npm run lint && npm run typecheck && npm run build` — Expected: PASS.

```bash
git add -A
git commit -m "docs: quickstart, and ci that lints, tests, builds and publishes on tag

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

Then open the pull request from `feat/sdk` to `main` in `quilletcms/quillet-js`.

---

### Task 7 (CMS, `quillet-cms` repository): the bytes route accepts a delivery key

Not part of this plan's execution. Spec §5.4 names it as the one prerequisite for the proxy to serve private files. It gets its own bounded design (`quillet-cms/docs/superpowers/specs/2026-09-18-quillet-asset-bytes-by-key-design.md`) and change in the CMS repository. Until it ships, every test above passes (they fake the upstream) and the proxy serves public files; a private file answers 404 through the proxy.

---

## Self-review

**Spec coverage.** §2 package shape: Task 1 (`exports`) and Task 6 (index files). §3 configuration: Task 5, with credentials refused in the file and `QUILLET_ENV` beating it. §4.1 methods and key validation: Task 2. §4.2 basic auth and redaction: Tasks 1 and 2. §4.3 cache and `at`: Task 2. §4.4 retry and errors: Tasks 1 and 2. §5.1 asset table: Task 2 (`toAsset`, six cells tested). §5.2 helpers: Task 2. §5.3 proxy: Task 3, including HEAD, Range, 304, 416, status hiding, one log per status. §5.4: Task 7 (out of repo). §6.1 interpolation and `applyVars`: Task 4; `vars` on `get`/`walk`: Task 6. §6.2 Markdown: Task 4. §6.3 body helpers: Task 1. §7.1 typegen and bin: Task 5. §7.2 walk and tree: Task 2. §8 Next: Task 6. §9 repo and tooling: Tasks 1 and 6. §10 testing: each task's tests; smoke in Task 6.

**Type consistency.** `Transport` is `{ config, fetch }` in Task 1 and what Task 3's handler and Task 6's `assetRoute` take; `QuilletClient` from Task 2 carries both fields. `ClientDependencies.cache: null` in Task 2 is what Task 6's `quilletNext` passes. `Vars` and `Missing` from Task 4 are the types Task 6 adds to `GetOptions`. `basicAuth` lives in `auth.ts` (Task 1) and is re-exported from `transport.ts` for the Task 2 test. `ETAG_HEADER_PREFIX` is exported from `typegen.ts` and used by its test and the bin.

**Known judgment calls for the implementer.** `createRequire` for `quillet.config.ts` relies on Node's native type stripping; the config test only covers `.mjs`, and `.ts` is documented as working on Node 22.18+ and 26.

**Review round 1 (2026-09-18), all applied:** wire types are generated as `.ts` so `tsc` publishes their declarations, proven by a packed-consumer typecheck in Task 6; the bin is a separate `cli.ts` executable because an `import.meta.url` guard fails through npm's symlink, proven through a symlink in Task 5; the proxy forwards `Content-Security-Policy`, which the CMS sets on SVGs; the smoke suite builds its client in `beforeAll` so a skipped run cannot throw at collection; `walk` lists at depth 10 by default because a listing answers one level; `quilletNext` sets `next.revalidate` (default 60) because Next 15 caches nothing unless told; `walk` consumes a bounded queue so yielded documents are released.
