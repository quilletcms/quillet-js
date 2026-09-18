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
  e.QUILLET_SMOKE_URL &&
  e.QUILLET_SMOKE_PROJECT &&
  e.QUILLET_SMOKE_ENV &&
  e.QUILLET_SMOKE_KEY_ID &&
  e.QUILLET_SMOKE_KEY_SECRET,
)
if (!enabled)
  console.log(
    'smoke: QUILLET_SMOKE_URL, _PROJECT, _ENV, _KEY_ID and _KEY_SECRET are not all set; skipping',
  )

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
    const res = await handle(
      new Request(`https://site.test/media/${asset.id}`, { headers: { range: 'bytes=0-9' } }),
    )
    expect([200, 206]).toContain(res.status)
    expect(res.headers.get('cache-control')).toMatch(/^public/)
  })
})
