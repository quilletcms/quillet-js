# SDK review fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the three SDK defects in the 2026-09-19 review: an unauthenticated `TRACE` crashing the plain Node asset listener, `_singletons/` refused as a listing prefix, and `walk()` silently stopping ten folders down.

**Architecture:** Three independent one-module fixes. `src/node/listener.ts` answers 405 for anything but GET/HEAD before it builds a Fetch `Request`, builds the request under a fixed origin, and turns a construction failure into a 400. `src/core/keys.ts` admits the reserved `_singletons/` prefix the CMS serves. `src/core/client.ts` lists a folder that sits exactly `WALK_DEPTH` down in turn, unless the caller named a depth.

**Tech Stack:** TypeScript (ESM, Node 22), vitest, Fetch `Request`/`Response`, Node `http`.

**Spec:** `/Users/iegorkozakov/orca/workspaces/quillet-cms/review-fixes/docs/reviews/2026-09-19-cms-sdk-cli-review.md` — findings 1, 11 and 12.

## Global Constraints

- Work in `/Users/iegorkozakov/projects/Quillet/quillet-js-review-fixes` on branch `feat/review-fixes`. Never `cd` to the main checkout.
- Run one test file while iterating: `npx vitest run test/<path>.test.ts`. Run `npm test`, `npm run typecheck` and `npm run lint` before the final commit. `npm run format` fixes prettier complaints.
- One commit per task, message in the repo's style (`fix(node): …`, imperative, lower case after the scope). End every commit message with `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`.
- Never `git stash`. Never touch `main`.
- Comments explain a decision, not what the code does; match the voice of the surrounding comments.

---

### Task 1: The listener survives any request (finding 1)

**Files:**
- Modify: `src/node/listener.ts`
- Test: `test/node/listener.test.ts`
- Modify: `README.md` (one sentence beside the `http.createServer(nodeAssetListener(q))` line)

**Interfaces:**
- Produces: `nodeAssetListener(source)` answers `405` with `Allow: GET, HEAD` to any other method, `400` when no `Request` can be built, and never throws into `http.createServer`.

- [ ] **Step 1: Write the failing tests**

In `test/node/listener.test.ts`, add `import { connect } from 'node:net'` and `import type { IncomingMessage, ServerResponse } from 'node:http'`. Add above `describe`:

```ts
/** One request written straight to the socket, so the method is whatever the line says. */
async function raw(origin: string, head: string): Promise<string> {
  const { port } = new URL(origin)
  return new Promise((resolve, reject) => {
    const socket = connect(Number(port), '127.0.0.1', () => socket.write(head))
    let text = ''
    socket.on('data', (chunk) => (text += chunk.toString()))
    socket.on('end', () => resolve(text))
    socket.on('error', reject)
  })
}
```

Add inside `describe('nodeAssetListener', …)`:

```ts
  it('answers 405 to a method the Request constructor refuses, and keeps serving', async () => {
    const { fetch, calls } = fakeFetch(() => new Response('bytes!'))
    const origin = await listen({ config: testConfig(), fetch })
    // Node's parser accepts TRACE; `new Request` throws on it. Before this fix that
    // throw was uncaught and ended the process.
    const answer = await raw(
      origin,
      `TRACE /media/${ID} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`,
    )
    expect(answer.startsWith('HTTP/1.1 405')).toBe(true)
    expect(answer.toLowerCase()).toContain('allow: get, head')
    expect(calls).toHaveLength(0)
    const res = await globalThis.fetch(`${origin}/media/${ID}`)
    expect(res.status).toBe(200)
  })

  it('answers 400 when no request can be built from what arrived', async () => {
    const { fetch } = fakeFetch(() => new Response('bytes!'))
    const listener = nodeAssetListener({ config: testConfig(), fetch })
    // `http://localhost@` is a URL with an empty host, which no constructor accepts.
    const req = { method: 'GET', url: '@', headers: {} } as unknown as IncomingMessage
    let ended = false
    const res = {
      statusCode: 0,
      headersSent: false,
      setHeader: () => res,
      end: () => {
        ended = true
        return res
      },
    } as unknown as ServerResponse
    expect(() => listener(req, res)).not.toThrow()
    expect(res.statusCode).toBe(400)
    expect(ended).toBe(true)
  })
```

- [ ] **Step 2: Run them to verify they fail**

Run: `npx vitest run test/node/listener.test.ts`
Expected: both new tests FAIL. The TRACE test fails with an uncaught `TypeError: 'TRACE' HTTP method is unsupported` or a closed socket; the second with `listener` throwing.

- [ ] **Step 3: Check the method first, build under a fixed origin, catch construction**

Replace the body of `nodeAssetListener` in `src/node/listener.ts` with:

```ts
export function nodeAssetListener(
  source: Transport,
): (req: IncomingMessage, res: ServerResponse) => void {
  const handle = createAssetHandler(source)
  return (req, res) => {
    // Before anything is built from the request. Node's parser accepts methods the
    // Fetch `Request` constructor refuses (TRACE), and under a plain
    // `http.createServer` a throw here is an uncaught exception that ends the
    // process — one unauthenticated request. The handler would answer 405 to these
    // anyway; this answers it first.
    const method = req.method ?? 'GET'
    if (method !== 'GET' && method !== 'HEAD') {
      res.statusCode = 405
      res.setHeader('allow', 'GET, HEAD')
      res.end()
      return
    }
    let request: Request
    try {
      const headers = new Headers()
      for (const [name, value] of Object.entries(req.headers)) {
        if (typeof value === 'string') headers.set(name, value)
        else if (Array.isArray(value)) headers.set(name, value.join(', '))
      }
      // A fixed origin: the handler reads only the path and the query, and `Host`
      // is whatever the client chose to send — including something no URL holds.
      request = new Request(`http://localhost${req.url ?? '/'}`, { method, headers })
    } catch {
      res.statusCode = 400
      res.end()
      return
    }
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

- [ ] **Step 4: Run the file to verify it passes**

Run: `npx vitest run test/node/listener.test.ts`
Expected: PASS, all tests.

- [ ] **Step 5: Note it in the README**

In `README.md`, directly after the code block that ends with `// Node: http.createServer(nodeAssetListener(q))`, the paragraph begins `The proxy streams bytes from Quillet…`. Append this sentence to the end of that paragraph:

```markdown
The listener answers `405` to anything but `GET` and `HEAD` and `400` to a request it cannot read, and never throws into your server.
```

- [ ] **Step 6: Commit**

```bash
git add src/node/listener.ts test/node/listener.test.ts README.md
git commit -m "fix(node): answer 405 and 400 instead of throwing into http.createServer

The listener built a Fetch Request before its promise chain began, so a
TRACE (which Node accepts and the Request constructor refuses) or an
unparseable Host was an uncaught exception that ended the process. The
method is checked first, the request is built under a fixed origin, and
a construction failure is a 400.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 2: `_singletons/` is a prefix delivery serves (finding 12)

**Files:**
- Modify: `src/core/keys.ts:11`
- Test: `test/core/keys.test.ts`, `test/core/client.test.ts`

**Interfaces:**
- Produces: `assertPrefix('_singletons/')` passes; `assertPrefix('_singletons/x/')` and `assertPrefix('_schemas/')` still refuse.

- [ ] **Step 1: Write the failing tests**

In `test/core/keys.test.ts`, replace the `describe('assertPrefix', …)` block with:

```ts
describe('assertPrefix', () => {
  it('accepts the empty prefix, slash-terminated folders, and the singletons folder', () => {
    // `_singletons/` is served and listed by delivery; `_schemas/` never reaches it.
    for (const p of ['', 'docs/', 'docs/guides/', '_singletons/'])
      expect(() => assertPrefix(p)).not.toThrow()
  })
  it('refuses a prefix without its trailing slash, or with bad segments', () => {
    for (const p of ['docs', '/docs/', 'Docs/', 'docs//', '_singletons', '_singletons/x/', '_schemas/']) {
      expect(() => assertPrefix(p)).toThrow(expect.objectContaining({ code: 'invalid_prefix' }))
    }
  })
})
```

In `test/core/client.test.ts`, inside `describe('list and tree', …)`, add after `'lists the whole environment with no prefix parameter'`:

```ts
  it('lists the singletons folder, which delivery serves', async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse({ ...listing, prefix: '_singletons/' }))
    const q = createClient(testConfig({ fetch }))
    await q.list('_singletons/')
    expect(new URL(calls[0].url).searchParams.get('prefix')).toBe('_singletons/')
  })
```

- [ ] **Step 2: Run them to verify they fail**

Run: `npx vitest run test/core/keys.test.ts test/core/client.test.ts`
Expected: the singletons cases FAIL with `invalid_prefix`.

- [ ] **Step 3: Admit the reserved folder**

In `src/core/keys.ts`, replace the `PREFIX_PATTERN` line and its comment with:

```ts
/** A folder prefix: empty, segments each ending in `/`, or the reserved `_singletons/` alone. */
export const PREFIX_PATTERN = new RegExp(`^(?:_singletons/|(${SEGMENT}/)*)$`)
```

- [ ] **Step 4: Run the files to verify they pass**

Run: `npx vitest run test/core/keys.test.ts test/core/client.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/core/keys.ts test/core/keys.test.ts test/core/client.test.ts
git commit -m "fix(core): accept _singletons/ as a listing prefix

Delivery serves and lists the reserved singletons folder and the CMS
accepts the prefix outright, but the SDK's grammar refused it before any
request, so list, tree and walk could not enumerate singleton content.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 3: `walk()` reaches every document (finding 11)

**Files:**
- Modify: `src/core/client.ts` (`walk`, plus a helper beside `parentOf`)
- Test: `test/core/client.test.ts`
- Modify: `README.md` (the sentence describing `walk`)

**Interfaces:**
- Consumes: `list(prefix, options)` returning `Listing` with `folders: { path: string }[]` and `items: ListingItem[]`.
- Produces: `walk(prefix, options)` without `options.depth` yields items at any depth; with `options.depth` it lists once at that depth, as before.

- [ ] **Step 1: Write the failing test**

In `test/core/client.test.ts`, inside `describe('walk', …)`, add after `'asks the listing for every level below the prefix unless told a depth'`:

```ts
  it('lists a folder ten levels down in turn, which one listing cannot see past', async () => {
    const deep = 'docs/a/b/c/d/e/f/g/h/i/j/'
    const { fetch, calls } = fakeFetch((url) => {
      if (!url.pathname.endsWith('/list')) {
        return jsonResponse(docFor(decodeURIComponent(url.pathname.split('/content/')[1])))
      }
      // The CMS reports a folder at the depth limit and drops the items under it.
      return jsonResponse(
        url.searchParams.get('prefix') === deep
          ? { ...listing, prefix: deep, folders: [], items: [{ ...listing.items[0], key: `${deep}k` }] }
          : {
              ...listing,
              folders: [{ title: null, description: null, order: null, path: deep }],
              items: [],
            },
      )
    })
    const q = createClient(testConfig({ fetch }))
    const listed = () =>
      calls
        .filter((c) => c.url.includes('/list'))
        .map((c) => new URL(c.url).searchParams.get('prefix'))

    const keys: string[] = []
    for await (const { item, document } of q.walk('docs/')) {
      expect(document.key).toBe(item.key)
      keys.push(item.key)
    }
    expect(keys).toEqual([`${deep}k`])
    expect(listed()).toEqual(['docs/', deep])

    // Told a depth, it lists once and stops there.
    const before = calls.length
    for await (const entry of q.walk('docs/', { depth: 10 })) void entry
    expect(listed()).toHaveLength(3)
    expect(calls.length - before).toBe(1)
  })
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run test/core/client.test.ts`
Expected: FAIL — `keys` is empty and only one listing was made.

- [ ] **Step 3: Follow boundary folders when no depth was named**

In `src/core/client.ts`, add beside `parentOf`:

```ts
/** How many folders below `prefix` a slash-terminated `path` sits. */
const depthBelow = (path: string, prefix: string): number =>
  path.slice(prefix.length).split('/').length - 1
```

Inside `createClient`, add before `walk`:

```ts
  /**
   * Every item under `prefix`. One listing reaches `WALK_DEPTH` folders down and no
   * further — the CMS drops what lies below and reports the folder — so a folder
   * sitting exactly that far down is listed in turn. A caller who named a depth gets
   * that depth and no more, which is what `bounded` says.
   */
  async function itemsUnder(
    prefix: string,
    options: ListOptions & { depth: number },
    bounded: boolean,
  ): Promise<ListingItem[]> {
    const listing = await list(prefix, options)
    const items = [...listing.items]
    if (bounded) return items
    for (const folder of listing.folders) {
      if (depthBelow(folder.path, prefix) === WALK_DEPTH) {
        items.push(...(await itemsUnder(folder.path, options, false)))
      }
    }
    return items
  }
```

In `walk`, replace the first two statements:

```ts
    const { refs, concurrency = 4, depth = WALK_DEPTH, vars, missing, ...listOptions } = options
    const listing = await list(prefix, { ...listOptions, depth })
    const items = listing.items
```

with:

```ts
    const { refs, concurrency = 4, depth, vars, missing, ...listOptions } = options
    const items = await itemsUnder(
      prefix,
      { ...listOptions, depth: depth ?? WALK_DEPTH },
      depth !== undefined,
    )
```

Add `ListingItem` to the type import from `./types.js` if it is not already imported there.

- [ ] **Step 4: Run the file to verify it passes**

Run: `npx vitest run test/core/client.test.ts`
Expected: PASS, including `'survives a caller mutating a listing it was given'` and the concurrency tests.

- [ ] **Step 5: Correct the README**

In `README.md`, the sentence `\`walk\` fetches every document under a prefix, four at a time.` becomes:

```markdown
`walk` fetches every document under a prefix at any depth, four at a time; give it a `depth` to stop sooner.
```

- [ ] **Step 6: Commit**

```bash
git add src/core/client.ts test/core/client.test.ts README.md
git commit -m "fix(core): walk lists a folder at the depth limit in turn

One listing reaches ten folders down and the CMS allows sixteen, so a
walk with no depth named silently omitted anything deeper. A folder
reported at the limit is now listed in turn; an explicit depth still
stops where it says.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

---

### Task 4: Whole suite, typecheck, lint

- [ ] **Step 1: Run everything**

```bash
npm test
npm run typecheck
npm run lint
```

Expected: all pass. `npm run format` then re-run lint if prettier complains. If anything fails, fix it in the task it belongs to with a further commit named for what it fixes.

- [ ] **Step 2: Write the report**

Write `/private/tmp/claude-501/review-fixes-sdk-report.md` with: the commit list (`git log --oneline main..HEAD`), the test/typecheck/lint output tails, and anything you deviated from in this plan and why.
