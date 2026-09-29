# Quillet JS SDK — release readiness Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make `@quillet/sdk@0.1.0` safe to publish for the first time: a build that always emits, wire types that match the CMS as it stands, a clean lockfile, and a changelog that describes a first release rather than changes against a version nobody installed.

**Architecture:** Three independent tasks. (1) The build drops `incremental` and clears `dist/` first, so it can never answer "up to date" over a missing or stale `dist/`. (2) `npm run api:sync` against the CMS's current `openapi.json` widens `publishedAt` to `string | null` and brings `SearchHit`, `SearchResult` and `ResolvedMeta.preview` into the generated schema, so the hand-written copies in `src/core/types.ts` become aliases of it; a type-level test pins the three facts a consumer relies on. (3) The README's `Unreleased` changelog becomes `0.1.0`, and its Node floor matches `engines`.

**Tech Stack:** TypeScript 6 (`tsc`, ESM, `nodenext`), Vitest 5 (`expectTypeOf`, checked by `npm run typecheck`, which includes `test/`), `openapi-typescript` via `npm run api:sync`, npm.

**Spec:** No design doc — this implements the pre-release review of 2026-09-29, whose findings are:
- **Build:** `tsconfig.build.json` sets `incremental: true`, and `tsconfig.build.tsbuildinfo` lands in the repo root, outside `dist/`. With `dist/` deleted, `npm run build` exits 0 and writes **0 files** (reproduced). A local `npm publish` after a clean would ship no code; a deleted source file's output would stay in `dist/` and ship.
- **Wire types:** `openapi.json` here is the CMS's of 2026-09-18. The CMS's `origin/main` copy (`/Users/iegorkozakov/projects/Quillet/quillet-cms/openapi.json`, last changed in `04b4ba1`) differs in the delivery schemas this SDK re-exports: `ResolvedMeta.publishedAt` and `DeliveryItem.publishedAt` are `string | null`, `ResolvedMeta.preview?: true` is present, and `SearchHit` / `SearchResult` exist with exactly the shape `src/core/types.ts` hand-wrote.
- **Lockfile:** the uncommitted `package-lock.json` diff only strips `libc` fields — an older npm (10.9, Node 22.17 shell) rewriting a file npm 11 (Node 26, `.nvmrc`) wrote.
- **Changelog:** `@quillet/sdk` is not on the registry (`npm view` answers 404), so a "**Breaking:**" entry and "where it used to" phrasing describe a change no one can have depended on.

## Global Constraints

- **Worktree/branch:** `/Users/iegorkozakov/orca/workspaces/quillet-js/nerite`, branch `IegorKozakov/nerite`, which equals `origin/main` (`97fa104`) at the time of writing. Run every command from this directory; never `cd` to the main checkout.
- **Node 26** (`.nvmrc`). Every `npm` command runs after `source ~/.nvm/nvm.sh && nvm use` — the shell's default Node 22.17 / npm 10.9 is what produced the lockfile churn in the first place.
- **Out of scope:** request timeouts, retrying network errors and 502/504, the Next adapter's Edge/file-tracing documentation, npm scope and publishing credentials. Those are a separate change.
- **No hand-maintained duplicate of a generated wire type** (the house rule `src/core/types.ts` already states). `SearchOptions` stays hand-written: it describes query parameters, not a schema.
- **Verification per task:** `npm run lint && npm run typecheck && npm test && npm run build`, all green.
- **Commits:** conventional prefix, imperative subject, one per task, ending with the trailer:
  ```
  Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
  ```
- **Comments** explain a decision, not what the code does, in the prose voice of the surrounding comments.

---

### Task 0: Restore the lockfile

**Files:**
- Modify: `package-lock.json` (discard the working-tree change)

- [ ] **Step 1: Discard the npm 10 rewrite**

```bash
git diff --stat package-lock.json   # expect: 30 deletions, libc lines only
git checkout -- package-lock.json
```

- [ ] **Step 2: Confirm Node 26 leaves it alone**

```bash
source ~/.nvm/nvm.sh && nvm use && npm ci && git status --short
```
Expected: `npm ci` succeeds and `git status --short` prints nothing. No commit — nothing changed.

---

### Task 1: A build that always emits

**Files:**
- Modify: `tsconfig.build.json` (drop `incremental`)
- Modify: `package.json` (`clean` script; `build` runs it first)

**Interfaces:**
- Produces: `npm run clean` removes `dist/` and any leftover `tsconfig.build.tsbuildinfo`; `npm run build` = clean + `tsc -p tsconfig.build.json`. `prepare` (which calls `build`) and both workflows keep calling `npm run build` unchanged.

- [ ] **Step 1: Reproduce the failure (RED)**

```bash
source ~/.nvm/nvm.sh && nvm use
npm run build && rm -rf dist && npm run build && test -f dist/core/index.js && echo EMITTED || echo EMPTY
```
Expected: `EMPTY` — the second build finds the root `tsconfig.build.tsbuildinfo` and emits nothing.

- [ ] **Step 2: Drop `incremental` from `tsconfig.build.json`**

```json
{
  "extends": "./tsconfig.json",
  "compilerOptions": {
    "noEmit": false,
    "outDir": "dist",
    "rootDir": "src",
    "sourceMap": false
  },
  "include": ["src"]
}
```

- [ ] **Step 3: Clear `dist/` before every build, in `package.json` `scripts`**

```json
"clean": "node -e \"for (const p of ['dist', 'tsconfig.build.tsbuildinfo']) require('node:fs').rmSync(p, { recursive: true, force: true })\"",
"build": "npm run clean && tsc -p tsconfig.build.json",
```
`node -e` rather than `rm -rf` so the script runs on Windows too; it also removes the build-info file an earlier incremental build left behind in any existing checkout.

- [ ] **Step 4: The reproduction now passes (GREEN), and a stale file does not survive**

```bash
npm run build && rm -rf dist && npm run build && test -f dist/core/index.js && echo EMITTED || echo EMPTY
touch dist/core/stale.js && npm run build && test ! -e dist/core/stale.js && echo CLEAN || echo STALE
ls tsconfig.build.tsbuildinfo 2>/dev/null || echo "no build info"
```
Expected: `EMITTED`, `CLEAN`, `no build info`.

- [ ] **Step 5: The tarball is unchanged**

```bash
npm pack --dry-run 2>&1 | grep -E 'total files|tsbuildinfo'
```
Expected: `total files: 45` and no `tsbuildinfo` line.

- [ ] **Step 6: Full verification, then commit**

```bash
npm run lint && npm run typecheck && npm test && npm run build
git add tsconfig.build.json package.json
git commit -m "build: clear dist before every build, so a clean checkout always emits

An incremental build kept its build info outside dist/, so with dist/ deleted
tsc answered up to date and wrote nothing — a local publish after a clean
would have shipped no code.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 2: Wire types from the CMS as it stands

**Files:**
- Modify: `openapi.json`, `src/api/schema.ts` (regenerated by `npm run api:sync`)
- Modify: `src/core/types.ts:8-16` (`ResolvedMeta`), `src/core/types.ts:53-99` (`SearchHit`, `SearchResult`)
- Create: `test/core/types.test.ts`
- Modify: `README.md` (Changelog — folded into Task 3's rewrite; nothing here)

**Interfaces:**
- Consumes: `Schemas['SearchHit']`, `Schemas['SearchResult']`, `Schemas['ResolvedMeta']` from the regenerated `src/api/schema.ts`.
- Produces: the exported type names are unchanged — `ResolvedMeta`, `Document`, `ListingItem`, `SearchHit`, `SearchResult`, `SearchOptions` — only `publishedAt` widens to `string | null`.

- [ ] **Step 1: Confirm the CMS copy is `origin/main`'s**

```bash
git -C /Users/iegorkozakov/projects/Quillet/quillet-cms fetch -q origin
git -C /Users/iegorkozakov/projects/Quillet/quillet-cms diff --quiet origin/main -- openapi.json && echo CURRENT
```
Expected: `CURRENT`. If not, stop and say so rather than syncing a local, unmerged spec.

- [ ] **Step 2: Write the failing type test (RED)**

`test/core/types.test.ts`:

```ts
import { describe, expectTypeOf, it } from 'vitest'
import type { Document, ListingItem, SearchHit, SearchResult } from '../../src/core/index.js'

// Checked by `npm run typecheck`, which includes test/: these pin what a site's
// code is allowed to assume about the wire, not what a request answers.
describe('wire types', () => {
  it('a draft read in preview has never published, so publishedAt may be null', () => {
    expectTypeOf<Document['_meta']['publishedAt']>().toEqualTypeOf<string | null>()
    expectTypeOf<ListingItem['publishedAt']>().toEqualTypeOf<string | null>()
  })

  it('a preview read says so', () => {
    expectTypeOf<Document['_meta']['preview']>().toEqualTypeOf<true | undefined>()
  })

  it('search answers the shape the delivery API documents', () => {
    expectTypeOf<SearchResult['hits']>().toEqualTypeOf<SearchHit[]>()
    expectTypeOf<SearchHit['anchor']>().toEqualTypeOf<string | null>()
    expectTypeOf<SearchHit['fallbackLocale']>().toEqualTypeOf<string | undefined>()
  })
})
```

- [ ] **Step 3: Run it to see it fail**

```bash
npm run typecheck
```
Expected: FAIL in `test/core/types.test.ts` on both `publishedAt` lines (`string` is not `string | null`). The preview and search lines already pass — they pin the hand-written types the next steps replace.

- [ ] **Step 4: Sync the wire types (GREEN)**

```bash
npm run api:sync -- /Users/iegorkozakov/projects/Quillet/quillet-cms/openapi.json
npm run typecheck
```
Expected: typecheck passes. If anything in `src/` or `test/` now fails because it read `publishedAt` as a plain `string`, fix that call site to handle `null` — the review found none.

- [ ] **Step 5: Replace the hand-written copies with the generated types**

In `src/core/types.ts`, replace the `ResolvedMeta` block (the doc comment and the intersection) with:

```ts
export type ResolvedMeta = Schemas['ResolvedMeta']
```

Replace the search block — the doc comment beginning "Search's three shapes, hand-written ahead of the wire", `SearchOptions`, `SearchHit` and `SearchResult` — with:

```ts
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
```

The per-field notes the hand-written interfaces carried move to the type's own doc comment, since a generated type cannot hold them.

- [ ] **Step 6: Full verification, then commit**

```bash
npm run lint && npm run typecheck && npm test && npm run build
git add openapi.json src/api/schema.ts src/core/types.ts test/core/types.test.ts
git commit -m "fix(types): sync the wire types, so publishedAt may be null

A draft read in preview has never published, and the CMS now says so. Search
and ResolvedMeta.preview have landed in the schema too, so the hand-written
copies become the generated types.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 3: Changelog for a first release

**Files:**
- Modify: `README.md:5` (Node floor), `README.md:272-293` (Changelog)

- [ ] **Step 1: Match the Node floor to `engines` (`>=22.12`)**

In the intro paragraph, `Node 22+ and Next.js 15+ (App Router).` becomes `Node 22.12+ and Next.js 15+ (App Router).`

- [ ] **Step 2: Replace everything from `## Changelog` to the end of the file**

```markdown
## Changelog

### 0.1.0

The first release.

- `quillet()` (`@quillet/sdk/node`) and `quilletNext()` (`@quillet/sdk/next`) build a client from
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
```

- [ ] **Step 3: Full verification, then commit**

```bash
npm run lint && npm run typecheck && npm test && npm run build
git add README.md
git commit -m "docs: describe 0.1.0 as the first release

Nothing has been published, so no entry can be breaking and none can be
relative to an earlier version.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Finish

- [ ] `git status --short` is empty and `git log --oneline origin/main..HEAD` shows three commits (plus this plan's, if committed).
- [ ] `npm pack --dry-run` lists 45 files, `dist/core/types.d.ts` among them.
- [ ] Offer a PR; do not push without being asked.
