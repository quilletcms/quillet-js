# Quillet JS SDK — `preview` option Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Thread a `preview` token through `get`, `list`, `tree` and `walk` so a site can render a CMS draft: the request carries `preview=<token>`, a preview read is never cached in either direction (the SDK's own store nor Next's data cache), `walk` passes the token to every listing and every document read it makes, and `Document._meta.preview` is typed `true` once the CMS's regenerated wire types carry it. This is the SDK's whole share of the addendum's §1 — nothing in this repository mints a token, verifies one or renders a banner; that is the site's and the CMS's work.

**Architecture:** One option (`preview?: string`) added to `GetOptions` and `ListOptions` (and inherited by `WalkOptions`, which already extends `ListOptions`); `deliveryUrl`'s query gains it in `get` and `list`; `read`'s `cacheable` argument at both call sites becomes `at === undefined && options.preview === undefined`, so a preview read is never stored and never sent `if-none-match`; `walk`'s `listOptions` (the rest of `WalkOptions` after `refs`, `concurrency`, `depth`, `vars`, `missing` are pulled out) already carries `preview` because it is declared on `ListOptions`, so `listingsUnder` gets it for free — the one line that needs adding is threading `listOptions.preview` into the per-item `get()` call inside `walk`'s `start()`. The Next adapter (`withNextCache`) treats a `preview` query parameter exactly as it already treats `at`: `cache: 'no-store'`, no `next.tags`, nothing stored. `Document._meta.preview` is not hand-typed anywhere — it arrives through `ResolvedMeta`, re-exported in `src/core/types.ts` from the generated `src/api/schema.ts`, once `npm run api:sync` is run against the CMS's regenerated `openapi.json`.

**Tech Stack:** TypeScript (ESM, Node 22 target, developed under Node 26), Vitest, a hand-rolled `fakeFetch` fixture (`test/helpers/fake-fetch.ts`) — no MSW in this repository. `openapi-typescript` regenerates `src/api/schema.ts` from a copied `openapi.json`.

**Spec:**
- `docs/superpowers/specs/2026-09-20-draft-preview-design.md` §1 ("SDK") — the addendum this plan implements in full: `get`, `list`, `tree` and `walk` gain `preview?: string`; a set token means the request carries `preview=<token>`, the SDK's own cache is neither read nor written, and the Next adapter fetches `cache: 'no-store'` with no tags, as it does for `at`; `walk` passes it to every listing and read it makes; `Document._meta` gains `preview?: true`, typed from the regenerated wire types; the README gains a "Preview drafts" section naming the token's origin (the dashboard mints it, the site receives it) and the never-cached rule.
- `/Users/iegorkozakov/projects/Quillet/quillet-cms/docs/superpowers/specs/2026-09-20-quillet-draft-preview-design.md` §6 ("Delivery") — the wire contract this plan consumes: `GET /d/v1/:project/:env/content/:key?preview=<token>` and `GET …/list?preview=<token>`; an invalid, expired or mis-scoped token answers **401** `unauthorized` with the one sentence "The preview token is not valid for this request." (already mapped generically to `UnauthorizedError` by `src/core/errors.ts` — nothing new to write there); `content` answers `_meta.preview: true` and `_meta.publishedAt: null` for a document that has never published (so `ResolvedMeta.publishedAt` widens from `string` to `string | null` in the regenerated schema — a type change this plan does not need to react to, since nothing in `src/` reads that field); both routes bypass the delivery cache entirely and answer `Cache-Control: no-store`; `preview` together with `at` is refused **422** — the SDK does not validate this combination itself, the CMS does.

## Global Constraints

- **Repo/branch:** `~/projects/Quillet/quillet-js`. `git status` must be clean before branching. Branch `feat/preview`, cut from an up-to-date `main` (`git fetch origin && git checkout main && git pull && git checkout -b feat/preview`).
- **Node 26.** Every command in every step runs after `source ~/.nvm/nvm.sh && nvm use 26`.
- **TDD.** Each task's first step is a failing test (RED), the next makes it pass (GREEN) with the smallest change, and `npm test` is run before moving on. No implementation line is written before the test that requires it.
- **Consumes (CMS delivery contract, spec §6, already summarized above):** query parameter name `preview`; the never-cached rule; `_meta.preview: true`. Nothing about the token's format, minting or verification belongs in this repository — the SDK forwards a caller-supplied string and nothing more.
- **The CMS side is a hard dependency for Task 2's type regeneration only.** `quillet-cms`'s branch `feat/draft-preview` at the time this plan is written carries only the design doc (`docs/superpowers/specs/2026-09-20-quillet-draft-preview-design.md`); its delivery task (§6) has not landed and `openapi.json` does not yet answer `preview` on `ResolvedMeta` or accept the query parameter. Task 1 (the option types, `deliveryUrl`, `read`, `walk`) needs nothing from that file and proceeds regardless — `preview` is a plain `string` option the SDK forwards, not a generated type. Task 2 Step 1 checks whether the CMS's delivery task has landed and regenerated `../quillet-cms/openapi.json` before running `api:sync`; if it has not, **stop** and say so rather than inventing the field by hand.
- **No hand-maintained duplicate of a generated wire type.** `ResolvedMeta.preview` is never declared in `src/core/types.ts`; it is read off whatever `src/api/schema.ts` says after `npm run api:sync`.
- **Verification per task:** `npm test`, `npm run lint`, `npm run typecheck`, `npm run build` — all after `source ~/.nvm/nvm.sh && nvm use 26`, all from `~/projects/Quillet/quillet-js`.
- **Commits:** conventional prefix, imperative subject, one commit per task. Every commit message ends with the trailer:
  ```
  Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
  ```
- **Comments** explain a decision, not what the code does, and match the voice of the surrounding comments (this codebase writes prose comments, not terse ones).
- **Install check (Task 3):** a scratch directory under `/private/tmp/claude-501/-Users-iegorkozakov-orca-workspaces-quillet-docs-main/d97393bb-44d6-4aa8-8229-7d649b48322c/scratchpad/`, installing over **SSH, never HTTPS** — `npm install git+ssh://git@github.com/quilletcms/quillet-js.git#feat/preview`, not the bare `github:` shorthand, which does not guarantee the SSH transport this house uses for a private-style checkout.
- **PR and merge:** `gh pr create` once green; `gh pr merge --squash --delete-branch` once the PR's checks are green and the install check has passed — the user has standing authorization to merge once verified.

## File Structure

```
src/core/client.ts              GetOptions, ListOptions gain `preview`; get/list/walk thread it
src/next/index.ts                withNextCache treats `preview` like `at`
test/core/client.test.ts         preview never cached (get, list), threaded through walk, _meta.preview survives
test/next/index.test.ts          preview → no-store, no tags
openapi.json                     regenerated copy of quillet-cms's (Task 2)
src/api/schema.ts                regenerated by api:sync (Task 2) — not hand-edited
README.md                        "Preview drafts" section, Changelog bullet (Task 3)
```

---

### Task 1: `preview` on the client — option types, the query, the cache, `walk`

**Files:**
- Modify: `src/core/client.ts`
- Test: `test/core/client.test.ts`

**Interfaces:**
- Produces: `GetOptions.preview?: string`, `ListOptions.preview?: string` (and therefore `WalkOptions.preview?: string`, inherited).
- Behavior: `get(key, { preview })` and `list(prefix, { preview })` add `preview=<token>` to the request URL and are never read from or written to the response cache. `walk(prefix, { preview })` passes the token to every `list` call `listingsUnder` makes and to every `get` call it starts.

- [ ] **Step 1: RED — write the failing tests**

In `test/core/client.test.ts`, inside `describe('get', …)`, add a test alongside the existing `'never caches an at= read, in either direction'` test:

```ts
  it('never caches a preview read, in either direction, and sends the token', async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse(document, { headers: { etag: 'W/"1"' } }))
    const q = createClient(testConfig({ fetch, cache: { ttl: 60 } }))
    await q.get('landing/hero', { preview: 'qp_abc.def' })
    await q.get('landing/hero', { preview: 'qp_abc.def' })
    expect(calls).toHaveLength(2)
    expect(calls[0].url).toContain('preview=qp_abc.def')
    expect(calls[1].headers.get('if-none-match')).toBeNull()
  })
```

Inside `describe('list and tree', …)`, add:

```ts
  it('requests the list route with a preview token and never caches it', async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse(listing))
    const q = createClient(testConfig({ fetch, cache: { ttl: 60 } }))
    await q.list('docs/', { preview: 'qp_abc.def' })
    await q.list('docs/', { preview: 'qp_abc.def' })
    expect(calls).toHaveLength(2)
    expect(calls[0].url).toBe(
      'https://cms.test/d/v1/acme/main/list?prefix=docs%2F&preview=qp_abc.def',
    )
    expect(calls[1].headers.get('if-none-match')).toBeNull()
  })
```

Inside `describe('walk', …)`, add:

```ts
  it('threads a preview token to every listing and read it makes', async () => {
    const { fetch, calls } = fakeFetch((url) =>
      url.pathname.endsWith('/list') ? jsonResponse(listing) : jsonResponse(document),
    )
    const q = createClient(testConfig({ fetch, cache: { ttl: 60 } }))
    for await (const entry of q.walk('docs/', { preview: 'qp_abc.def' })) void entry
    const listCalls = calls.filter((c) => c.url.includes('/list'))
    const contentCalls = calls.filter((c) => c.url.includes('/content/'))
    expect(listCalls.length).toBeGreaterThan(0)
    expect(contentCalls.length).toBeGreaterThan(0)
    for (const call of [...listCalls, ...contentCalls]) {
      expect(call.url).toContain('preview=qp_abc.def')
    }
  })
```

Run `npm test` — all three fail: `GetOptions`/`ListOptions` do not carry `preview`, so this does not yet even type-check (it will surface as a build/typecheck failure or, since vitest transpiles without type-checking, as the request URL never containing `preview=`).

- [ ] **Step 2: GREEN — thread `preview` through `get`, `list` and `walk`**

In `src/core/client.ts`, add `preview` to `GetOptions`, right after `at`:

```ts
export interface GetOptions {
  locale?: string
  /** An instant to read as of. Never cached (spec §4.3). */
  at?: string | Date
  /** A preview token (quillet-cms delivery §6). Never cached, in either direction. */
  preview?: string
  /** How many levels of `{ $ref }` to inline, 0 to 5. */
  refs?: number
  /** Values for `{{ variables }}` in the body (spec §6.1). */
  vars?: Vars
  /** What an unknown variable becomes; `keep` by default. */
  missing?: Missing
}
```

And to `ListOptions`, right after `at` — `WalkOptions` inherits it with nothing further to write there:

```ts
export interface ListOptions {
  locale?: string
  at?: string | Date
  /** A preview token; drafts are included in the listing (delivery §6). Never cached. */
  preview?: string
  /**
   * Levels below the prefix, 1 to 10. A `walk` or a `tree` reads it as where to stop
   * rather than as how deep one listing reaches, and so does not follow a folder at
   * the boundary; `list` passes it straight through and defaults to the API's one level.
   */
  depth?: number
  /** Every tag an item must carry. */
  tags?: string[]
}
```

In `get()`, add `preview` to the query and to the cacheable condition:

```ts
  async function get<T>(key: string, options: GetOptions = {}): Promise<Document<T>> {
    assertKey(key)
    const at = iso(options.at)
    const url = deliveryUrl(config, `/content/${key}`, {
      locale: options.locale ?? config.locale,
      at,
      preview: options.preview,
      refs: options.refs ?? config.refs,
    })
    const doc = await read<Document<T>>(url, at === undefined && options.preview === undefined)
    const converted: Document<T> = { ...doc, content: convertAssets(doc.content, config.assets) }
    return options.vars
      ? applyVars(converted, options.vars, { missing: options.missing })
      : converted
  }
```

In `list()`, the same two changes:

```ts
  async function list(prefix = '', options: ListOptions = {}): Promise<Listing> {
    assertPrefix(prefix)
    const at = iso(options.at)
    const url = deliveryUrl(config, '/list', {
      prefix: prefix || undefined,
      locale: options.locale ?? config.locale,
      at,
      preview: options.preview,
      depth: options.depth,
      tags: options.tags?.join(','),
    })
    return read<Listing>(url, at === undefined && options.preview === undefined)
  }
```

In `walk()`, `listOptions` already carries `preview` (it is declared on `ListOptions`, which `WalkOptions` extends, and is not one of the names pulled out of `options` — `refs, concurrency, depth, vars, missing`), so `listingsUnder(prefix, { ...listOptions, depth: … }, …)` already forwards it to every `list` call. Thread it into the per-item read as well:

```ts
    const start = () => {
      if (next >= items.length) return
      const item = items[next++]
      const promise = get<T>(item.key, {
        locale: listOptions.locale,
        at: listOptions.at,
        preview: listOptions.preview,
        refs,
        vars,
        missing,
      })
```

- [ ] **Step 3: Verify**

```bash
source ~/.nvm/nvm.sh && nvm use 26
npm test
npm run lint
npm run typecheck
```

All new tests pass; nothing else regresses.

- [ ] **Step 4: Commit**

```bash
git add src/core/client.ts test/core/client.test.ts
git commit -m "$(cat <<'EOF'
feat(core): thread a preview token through get, list and walk

A preview read carries preview=<token> on the wire, is never cached in
either direction, and walk passes the token to every listing and read
it makes — the SDK's whole share of the draft-preview delivery contract.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
)"
```

---

### Task 2: The Next adapter and the regenerated wire types

**Files:**
- Modify: `src/next/index.ts`
- Test: `test/next/index.test.ts`, `test/core/client.test.ts`
- Regenerate (not hand-edited): `openapi.json`, `src/api/schema.ts`

**Interfaces:**
- Behavior: `withNextCache`'s wrapped fetch treats a request whose URL carries a `preview` query parameter exactly as it treats one carrying `at` — `cache: 'no-store'`, no `next.tags`, nothing merged from a caller-supplied `next`.
- Consumes: `components['schemas']['ResolvedMeta']` from the regenerated `src/api/schema.ts`, once it carries `preview?: true` — re-exported unchanged as `ResolvedMeta` in `src/core/types.ts`.

- [ ] **Step 1: Confirm the CMS side is ready, then regenerate**

```bash
source ~/.nvm/nvm.sh && nvm use 26
cd ~/projects/Quillet/quillet-cms && git fetch origin && git log --oneline -1 -- openapi.json
grep -n '"preview"' openapi.json | grep -i "ResolvedMeta" -A2 -B2 || true
cd ~/projects/Quillet/quillet-js
```

If `quillet-cms`'s `openapi.json` (on whichever branch/commit carries the merged delivery task — `feat/draft-preview` once its §6 work has landed, or `main` after that branch merges) does not yet describe `preview` on `ResolvedMeta` and the `preview` query parameter on `content`/`list`, **stop here** and report that Task 2 is blocked on the CMS's delivery task landing — do not hand-write the field into `src/core/types.ts` as a stand-in. Once it is there:

```bash
npm run api:sync -- ../quillet-cms/openapi.json
git diff --stat   # openapi.json and src/api/schema.ts changed
grep -n "preview" src/api/schema.ts | grep -A3 -B3 "ResolvedMeta:" | head -20
```

Expected: `ResolvedMeta` gains `preview?: true;` (or equivalent optional literal-`true` field). If it is absent, **stop** — the regeneration ran against the wrong file or the CMS's contract does not yet match spec §6.

- [ ] **Step 2: RED — the Next adapter test**

In `test/next/index.test.ts`, inside `describe('withNextCache', …)`, add:

```ts
  it('fetches a preview read no-store, with no tags — the same branch as at=', async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse(document))
    const wrapped = withNextCache(fetch, 'acme', 'main')
    await wrapped('https://cms.test/d/v1/acme/main/content/docs/intro?preview=qp_abc.def')
    expect(calls[0].init.cache).toBe('no-store')
    expect((calls[0].init as { next?: unknown }).next).toBeUndefined()
  })
```

In `test/core/client.test.ts`, inside `describe('get', …)`, add a test proving the regenerated type is actually consumable end to end:

```ts
  it('carries _meta.preview through untouched, once the wire type has it', async () => {
    const previewDoc = { ...document, _meta: { ...document._meta, preview: true } }
    const { fetch } = fakeFetch(() => jsonResponse(previewDoc))
    const q = createClient(testConfig({ fetch }))
    const doc = await q.get('landing/hero', { preview: 'qp_abc.def' })
    expect(doc._meta.preview).toBe(true)
  })
```

Run `npm test` — the Next-adapter test fails (no branch for `preview` yet); the `_meta.preview` test passes at runtime already (`get` merely spreads `...doc`) but `npm run typecheck` fails on it until Step 1's regeneration has landed, because `doc._meta.preview` is not a property of the pre-regeneration `ResolvedMeta`.

- [ ] **Step 3: GREEN — the Next adapter**

In `src/next/index.ts`, widen the no-store branch:

```ts
    if (!isRead(url, routes) || url.searchParams.has('at') || url.searchParams.has('preview')) {
      return fetchImpl(input, { ...rest, cache: 'no-store' })
    }
```

- [ ] **Step 4: Verify**

```bash
source ~/.nvm/nvm.sh && nvm use 26
npm test
npm run lint
npm run typecheck
npm run build
```

All pass, including the `_meta.preview` typecheck, which only succeeds now that `src/api/schema.ts` carries the field.

- [ ] **Step 5: Commit**

```bash
git add openapi.json src/api/schema.ts src/next/index.ts test/next/index.test.ts test/core/client.test.ts
git commit -m "$(cat <<'EOF'
feat(next): treat a preview read like a pinned one — no-store, no tags

Regenerate the wire types from the CMS's draft-preview delivery
contract, so Document._meta.preview is typed rather than assumed, and
extend withNextCache's no-store branch to a preview query parameter
exactly as it already covers at=.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
)"
```

---

### Task 3: README, changelog, install check, PR and merge

**Files:**
- Modify: `README.md`

**Interfaces:** none — documentation and release verification only.

- [ ] **Step 1: README — "Preview drafts"**

Insert a new section in `README.md` right after `## Read` and before `## Private files`:

```markdown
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
```

- [ ] **Step 2: README — Changelog**

Add a bullet under `### Unreleased`, above the existing `**Breaking:**` bullet if this list is meant to read newest-first, otherwise appended below the last existing bullet — match whatever order is already there:

```markdown
- `get`, `list`, `tree` and `walk` gain a `preview` token (quillet-cms delivery spec §6): the
  request carries `preview=<token>`, the read is never cached in either direction, and the Next
  adapter answers it `no-store` with no tags, exactly as a pinned `at=` read. `Document._meta`
  gains `preview?: true`.
```

- [ ] **Step 3: Full verification**

```bash
source ~/.nvm/nvm.sh && nvm use 26
npm test
npm run lint
npm run typecheck
npm run build
```

- [ ] **Step 4: Install check over SSH, in the scratchpad**

```bash
source ~/.nvm/nvm.sh && nvm use 26
git push -u origin feat/preview
mkdir -p /private/tmp/claude-501/-Users-iegorkozakov-orca-workspaces-quillet-docs-main/d97393bb-44d6-4aa8-8229-7d649b48322c/scratchpad/preview-install-check
cd /private/tmp/claude-501/-Users-iegorkozakov-orca-workspaces-quillet-docs-main/d97393bb-44d6-4aa8-8229-7d649b48322c/scratchpad/preview-install-check
npm init -y
npm install git+ssh://git@github.com/quilletcms/quillet-js.git#feat/preview
cat > verify.mjs <<'EOF'
import { quillet } from '@quillet/sdk/node'
import { quilletNext, withNextCache } from '@quillet/sdk/next'

console.log('quillet:', typeof quillet)
console.log('quilletNext:', typeof quilletNext)
console.log('withNextCache:', typeof withNextCache)
EOF
node verify.mjs
```

`git push` first, because `npm install git+ssh://…#feat/preview` fetches the branch as it stands on the remote — a local-only commit is invisible to it. Expected output: `quillet: function`, `quilletNext: function`, `withNextCache: function`, and no error — proving the git dependency's `prepare` script (`npm run build`) ran cleanly on install and the package's three entry points resolve. The install must go over SSH (`git+ssh://git@github.com/…`), never the bare `github:` shorthand or an `https://` URL.

- [ ] **Step 5: PR and merge**

```bash
gh pr create --title "feat: preview drafts through get, list, tree and walk" --body "$(cat <<'EOF'
## Summary
- `get`, `list`, `tree` and `walk` take a `preview` token (quillet-cms delivery spec §6): the
  request carries `preview=<token>`, the read is never cached in either direction, and `walk`
  threads the token to every listing and document read it makes.
- The Next adapter (`withNextCache`) answers a preview read `no-store` with no `next` tags,
  exactly as it already does for a pinned `at=` read.
- Wire types regenerated from the CMS's draft-preview delivery contract, so
  `Document._meta.preview` is typed rather than assumed.
- README gains a "Preview drafts" section and a changelog bullet.

## Test plan
- [x] `npm test`
- [x] `npm run lint`
- [x] `npm run typecheck`
- [x] `npm run build`
- [x] Install check over SSH in a scratch directory: `npm install git+ssh://git@github.com/quilletcms/quillet-js.git#feat/preview`, then a smoke import of `@quillet/sdk/node` and `@quillet/sdk/next`

🤖 Generated with [Claude Code](https://claude.com/claude-code)
EOF
)"
```

Once the PR's checks are green:

```bash
gh pr merge --squash --delete-branch
```
