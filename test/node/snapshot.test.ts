import { existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ConfigError, NetworkError } from '../../src/core/errors.js'
import { main, type BinIo } from '../../src/node/bin.js'
import { quillet } from '../../src/node/index.js'
import { loadSnapshot, writeSnapshot } from '../../src/node/snapshot.js'
import { quilletNext } from '../../src/next/index.js'
import { down, fakeFetch, jsonResponse } from '../helpers/fake-fetch.js'
import DOC from '../fixtures/document.json' with { type: 'json' }
import LAKE from '../fixtures/lake.json' with { type: 'json' }

const KEY_ENV = { QUILLET_ENV: 'prod', QUILLET_KEY_ID: 'app_test', QUILLET_KEY_SECRET: 's3cret' }
const RC = { apiUrl: 'https://cms.example.com', project: 'handbook' }
const fixture = (name: string) => fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url))
const answer = (url: URL) => jsonResponse(url.pathname.includes('/lake/') ? LAKE : DOC)

/** A fresh working directory holding `files`, and an `io` for `main` run in it. */
async function tmp(files: Record<string, string> = {}) {
  const cwd = mkdtempSync(join(tmpdir(), 'quillet-snapshot-'))
  for (const [name, text] of Object.entries(files)) writeFileSync(join(cwd, name), text)
  const out: string[] = []
  const err: string[] = []
  return {
    cwd,
    out,
    err,
    io: (over: Partial<BinIo> = {}): BinIo => ({
      env: {},
      cwd,
      stdout: (l) => out.push(l),
      stderr: (l) => err.push(l),
      ...over,
    }),
    read: (name: string) => readFile(join(cwd, name), 'utf8'),
    exists: (name: string) => existsSync(join(cwd, name)),
  }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('quillet-sdk snapshot', () => {
  it('writes one entry per lake and key and locale, keyed without the origin', async () => {
    const { fetch } = fakeFetch(answer)
    const t = await tmp({ '.quilletrc': JSON.stringify(RC) })
    const code = await main(
      [
        'snapshot',
        '--out',
        'snap.json',
        '--lake',
        'site',
        '--key',
        'guides/intro',
        '--locale',
        'en-US',
        '--locale',
        'uk-UA',
      ],
      t.io({ fetch, env: KEY_ENV }),
    )
    expect(code).toBe(0)
    const file = JSON.parse(await t.read('snap.json'))
    expect(file).toMatchObject({ format: 1, project: 'handbook', env: 'prod' })
    expect(Object.keys(file.entries).sort()).toEqual([
      '/content/guides/intro?locale=en-US&refs=3',
      '/content/guides/intro?locale=uk-UA&refs=3',
      '/lake/site?locale=en-US',
      '/lake/site?locale=uk-UA',
    ])
    expect(t.out).toEqual([`wrote ${join(t.cwd, 'snap.json')} (4 entries)`])
    expect(readdirSync(t.cwd).sort()).toEqual(['.quilletrc', 'snap.json'])
  })

  it('writes exactly the bytes of the shared fixture', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-26T00:00:00.000Z'))
    const { fetch } = fakeFetch(answer)
    const t = await tmp({ '.quilletrc': JSON.stringify(RC) })
    const code = await main(
      [
        'snapshot',
        '--out',
        'snap.json',
        '--lake',
        'site',
        '--key',
        'guides/intro',
        '--locale',
        'en-US',
        '--locale',
        'uk-UA',
      ],
      t.io({ fetch, env: KEY_ENV }),
    )
    expect(code).toBe(0)
    const written = await t.read('snap.json')
    expect(written).toBe(await readFile(fixture('snapshot.json'), 'utf8'))
    // The rules the bytes follow, spelled out where a diff would hide them.
    expect(written.endsWith('}\n')).toBe(true)
    expect(written.endsWith('\n\n')).toBe(false)
    expect(written.split('\n')[1]).toBe('  "format": 1,')
    expect(written).toContain('Готово')
    expect(Object.keys(JSON.parse(written))).toEqual([
      'format',
      'project',
      'env',
      'createdAt',
      'entries',
    ])
    expect(Object.keys(JSON.parse(written).entries)).toEqual([
      '/content/guides/intro?locale=en-US&refs=3',
      '/content/guides/intro?locale=uk-UA&refs=3',
      '/lake/site?locale=en-US',
      '/lake/site?locale=uk-UA',
    ])
  })

  it('stores each answer as it came, assets unconverted', async () => {
    const t = await tmp({ '.quilletrc': JSON.stringify(RC) })
    await writeSnapshot(
      { out: 'snap.json', lakes: [], keys: ['guides/intro'], locales: [] },
      { cwd: t.cwd, env: KEY_ENV, fetch: fakeFetch(answer).fetch },
    )
    const file = JSON.parse(await t.read('snap.json'))
    expect(file.entries).toEqual({ '/content/guides/intro?refs=3': DOC })
  })

  it('reads with the delivery key, the refs and the configured locale', async () => {
    const { fetch, calls } = fakeFetch(answer)
    const t = await tmp({ '.quilletrc': JSON.stringify({ ...RC, refs: 1, locale: 'de-DE' }) })
    const result = await writeSnapshot(
      { out: 'out/snap.json', lakes: ['site'], keys: ['guides/intro'], locales: [] },
      { cwd: t.cwd, env: KEY_ENV, fetch },
    )
    expect(result).toEqual({ entries: 2 })
    expect(calls.map((c) => c.url)).toEqual([
      'https://cms.example.com/d/v1/handbook/prod/lake/site?locale=de-DE',
      'https://cms.example.com/d/v1/handbook/prod/content/guides/intro?locale=de-DE&refs=1',
    ])
    expect(calls[0].headers.get('authorization')).toBe(
      `Basic ${Buffer.from('app_test:s3cret').toString('base64')}`,
    )
    expect(Object.keys(JSON.parse(await t.read('out/snap.json')).entries)).toEqual([
      '/content/guides/intro?locale=de-DE&refs=1',
      '/lake/site?locale=de-DE',
    ])
  })

  it('reads a repeated lake, key or locale once', async () => {
    const { fetch, calls } = fakeFetch(answer)
    const t = await tmp({ '.quilletrc': JSON.stringify(RC) })
    const code = await main(
      [
        'snapshot',
        '--out',
        'snap.json',
        '--lake',
        'site',
        '--lake',
        'site',
        '--key',
        'guides/intro',
        '--key',
        'guides/intro',
        '--locale',
        'en-US',
        '--locale',
        'en-US',
      ],
      t.io({ fetch, env: KEY_ENV }),
    )
    expect(code).toBe(0)
    expect(calls.map((c) => c.url)).toEqual([
      'https://cms.example.com/d/v1/handbook/prod/lake/site?locale=en-US',
      'https://cms.example.com/d/v1/handbook/prod/content/guides/intro?locale=en-US&refs=3',
    ])
    expect(t.out).toEqual([`wrote ${join(t.cwd, 'snap.json')} (2 entries)`])
  })

  it('writes nothing when one read fails', async () => {
    let n = 0
    const { fetch } = fakeFetch((url) =>
      ++n === 2
        ? jsonResponse({ error: 'boom', message: 'It broke' }, { status: 500 })
        : answer(url),
    )
    const t = await tmp({ '.quilletrc': JSON.stringify(RC) })
    const code = await main(
      ['snapshot', '--out', 'snap.json', '--lake', 'site', '--key', 'guides/intro'],
      t.io({ fetch, env: KEY_ENV }),
    )
    expect(code).toBe(1)
    expect(t.err).toEqual(['It broke'])
    expect(t.out).toEqual([])
    expect(readdirSync(t.cwd)).toEqual(['.quilletrc'])
  })

  it('leaves an earlier snapshot alone when a read fails', async () => {
    const t = await tmp({ '.quilletrc': JSON.stringify(RC), 'snap.json': 'earlier' })
    const code = await main(
      ['snapshot', '--out', 'snap.json', '--key', 'guides/intro'],
      t.io({ fetch: fakeFetch(down).fetch, env: KEY_ENV }),
    )
    expect(code).toBe(1)
    expect(t.err).toEqual(['Could not reach https://cms.example.com'])
    expect(await t.read('snap.json')).toBe('earlier')
  })

  it('needs a delivery key', async () => {
    const t = await tmp({ '.quilletrc': JSON.stringify(RC) })
    const code = await main(
      ['snapshot', '--out', 'snap.json', '--key', 'guides/intro'],
      t.io({ fetch: fakeFetch(answer).fetch, env: { QUILLET_ENV: 'prod' } }),
    )
    expect(code).toBe(1)
    expect(t.err[0]).toContain('key.id (QUILLET_KEY_ID)')
    expect(t.exists('snap.json')).toBe(false)
  })

  it('needs at least one lake or key, and refuses a bad name before any read', async () => {
    const { fetch, calls } = fakeFetch(answer)
    const t = await tmp({ '.quilletrc': JSON.stringify(RC) })
    const io = { cwd: t.cwd, env: KEY_ENV, fetch }
    await expect(
      writeSnapshot({ out: 'snap.json', lakes: [], keys: [], locales: ['en-US'] }, io),
    ).rejects.toThrow('A snapshot needs at least one lake or key.')
    await expect(
      writeSnapshot({ out: 'snap.json', lakes: ['Site'], keys: [], locales: [] }, io),
    ).rejects.toThrow('Not a data lake name')
    await expect(
      writeSnapshot({ out: 'snap.json', lakes: [], keys: ['/intro'], locales: [] }, io),
    ).rejects.toThrow('Not a document key')
    expect(calls).toHaveLength(0)
    expect(t.exists('snap.json')).toBe(false)
  })

  it('prints the usage for a missing --out, a flag without a value, or nothing to read', async () => {
    const t = await tmp({ '.quilletrc': JSON.stringify(RC) })
    for (const argv of [
      ['snapshot', '--key', 'guides/intro'],
      ['snapshot', '--out', 'snap.json', '--key'],
      ['snapshot', '--out', 'snap.json'],
      ['snapshot', '--out', 'snap.json', '--key', 'guides/intro', '--draft'],
    ]) {
      t.err.length = 0
      expect(await main(argv, t.io({ env: KEY_ENV }))).toBe(1)
      expect(t.err[0]).toContain('usage: quillet-sdk types')
      expect(t.err[0]).toContain('quillet-sdk snapshot --out <file>')
    }
    expect(t.exists('snap.json')).toBe(false)
  })
})

describe('loadSnapshot', () => {
  const config = { project: 'handbook', env: 'prod' }

  it('reads the fixture', () => {
    const snapshot = loadSnapshot(fixture('snapshot.json'), config)
    expect(snapshot).toMatchObject({ format: 1, createdAt: '2026-12-26T00:00:00.000Z' })
    expect(snapshot.entries['/content/guides/intro?locale=en-US&refs=3']).toEqual(DOC)
  })

  it('refuses a snapshot taken for another project', () => {
    expect(() => loadSnapshot(fixture('snapshot.json'), { project: 'other', env: 'prod' })).toThrow(
      'is for handbook/prod, not other/prod',
    )
  })

  it('refuses one taken for another environment, naming the file', () => {
    const file = fixture('snapshot.json')
    expect(() => loadSnapshot(file, { project: 'handbook', env: 'staging' })).toThrow(
      new ConfigError(`The snapshot at ${file} is for handbook/prod, not handbook/staging.`),
    )
  })

  it('refuses a missing file, one that is not JSON, another format, and missing entries', async () => {
    const base = { format: 1, project: 'handbook', env: 'prod', createdAt: 'x' }
    const t = await tmp({
      'text.json': 'not json',
      'v2.json': JSON.stringify({ ...base, format: 2, entries: {} }),
      'list.json': '[]',
      'bare.json': JSON.stringify(base),
      'array.json': JSON.stringify({ ...base, entries: [] }),
    })
    const at = (name: string) => join(t.cwd, name)
    const refused = (name: string) => () => loadSnapshot(name, config, t.cwd)
    expect(refused('none.json')).toThrow(
      new ConfigError(`The snapshot at ${at('none.json')} does not exist.`),
    )
    expect(refused('.')).toThrow(new ConfigError(`The snapshot at ${t.cwd} could not be read.`))
    expect(refused('text.json')).toThrow(
      new ConfigError(`The snapshot at ${at('text.json')} is not valid JSON.`),
    )
    expect(refused('v2.json')).toThrow(
      new ConfigError(`The snapshot at ${at('v2.json')} is not format 1.`),
    )
    expect(refused('list.json')).toThrow(
      new ConfigError(`The snapshot at ${at('list.json')} is not format 1.`),
    )
    for (const name of ['bare.json', 'array.json'])
      expect(refused(name)).toThrow(
        new ConfigError(`The snapshot at ${at(name)} has no entries object.`),
      )
    expect(refused('v2.json')).toThrow(ConfigError)
  })
})

describe('a client with fallback.snapshot', () => {
  /** A snapshot written against one origin, in a directory a client is then pointed at. */
  async function written() {
    const t = await tmp({ '.quilletrc': JSON.stringify(RC) })
    const code = await main(
      ['snapshot', '--out', 'snap.json', '--lake', 'site', '--key', 'guides/intro'],
      t.io({ fetch: fakeFetch(answer).fetch, env: KEY_ENV }),
    )
    expect(code).toBe(0)
    return t
  }
  const elsewhere = { ...KEY_ENV, QUILLET_API_URL: 'http://quillet.internal:8080' }

  it('reads back through a client on another origin', async () => {
    const t = await written()
    const { fetch, calls } = fakeFetch(down)
    const q = quillet(
      { fetch, fallback: { snapshot: 'snap.json' } },
      { cwd: t.cwd, env: elsewhere },
    )
    const doc = await q.get('guides/intro')
    expect(calls[0].url).toBe(
      'http://quillet.internal:8080/d/v1/handbook/prod/content/guides/intro?refs=3',
    )
    expect(doc.key).toBe(DOC.key)
    expect(doc.content).toMatchObject({ title: DOC.content.title })
    expect((await q.lake('site')).fields).toMatchObject({ done: LAKE.fields.done })
    expect(q.status().degraded).toBe(true)
  })

  it('reads back through quilletNext on another origin too', async () => {
    const t = await written()
    const q = quilletNext(
      { fetch: fakeFetch(down).fetch, fallback: { snapshot: 'snap.json' } },
      { cwd: t.cwd, env: elsewhere },
    )
    expect((await q.get('guides/intro')).key).toBe(DOC.key)
  })

  it('takes a relative path in .quilletrc from the directory of that file', async () => {
    const t = await written()
    writeFileSync(
      join(t.cwd, '.quilletrc'),
      JSON.stringify({ ...RC, fallback: { snapshot: 'snap.json' } }),
    )
    const child = join(t.cwd, 'apps', 'site')
    mkdirSync(child, { recursive: true })
    const q = quillet({ fetch: fakeFetch(down).fetch }, { cwd: child, env: elsewhere })
    expect((await q.get('guides/intro')).key).toBe(DOC.key)
    const next = quilletNext({ fetch: fakeFetch(down).fetch }, { cwd: child, env: elsewhere })
    expect((await next.get('guides/intro')).key).toBe(DOC.key)
  })

  it('takes a relative path given in code from the working directory', async () => {
    const t = await written()
    const child = join(t.cwd, 'apps', 'site')
    mkdirSync(child, { recursive: true })
    renameSync(join(t.cwd, 'snap.json'), join(child, 'snap.json'))
    const q = quillet(
      { fetch: fakeFetch(down).fetch, fallback: { snapshot: 'snap.json' } },
      { cwd: child, env: elsewhere },
    )
    expect((await q.get('guides/intro')).key).toBe(DOC.key)
  })

  it('answers a read in a locale from the entry for that locale', async () => {
    const t = await tmp({ '.quilletrc': JSON.stringify(RC) })
    const code = await main(
      ['snapshot', '--out', 'snap.json', '--key', 'guides/intro', '--locale', 'uk-UA'],
      t.io({ fetch: fakeFetch(answer).fetch, env: KEY_ENV }),
    )
    expect(code).toBe(0)
    expect(Object.keys(JSON.parse(await t.read('snap.json')).entries)).toEqual([
      '/content/guides/intro?locale=uk-UA&refs=3',
    ])
    const { fetch, calls } = fakeFetch(down)
    const q = quillet(
      { fetch, fallback: { snapshot: 'snap.json' } },
      { cwd: t.cwd, env: elsewhere },
    )
    expect((await q.get('guides/intro', { locale: 'uk-UA' })).key).toBe(DOC.key)
    expect(calls[0].url).toBe(
      'http://quillet.internal:8080/d/v1/handbook/prod/content/guides/intro?locale=uk-UA&refs=3',
    )
  })

  it('refuses at start a snapshot of another project, and throws on an outage without one', async () => {
    const t = await written()
    const other = { ...elsewhere, QUILLET_PROJECT: 'other' }
    const make = () =>
      quillet(
        { fetch: fakeFetch(down).fetch, fallback: { snapshot: 'snap.json' } },
        { cwd: t.cwd, env: other },
      )
    expect(make).toThrow('is for handbook/prod, not other/prod')
    expect(() =>
      quilletNext({ fallback: { snapshot: 'snap.json' } }, { cwd: t.cwd, env: other }),
    ).toThrow(ConfigError)
    const q = quillet({ fetch: fakeFetch(down).fetch }, { cwd: t.cwd, env: elsewhere })
    await expect(q.get('guides/intro')).rejects.toBeInstanceOf(NetworkError)
  })
})
