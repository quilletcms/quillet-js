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

function io(fetchImpl?: typeof fetch) {
  const out: string[] = []
  const err: string[] = []
  const cwd = mkdtempSync(join(tmpdir(), 'quillet-bin-'))
  return {
    io: {
      env,
      cwd,
      stdout: (l: string) => out.push(l),
      stderr: (l: string) => err.push(l),
      fetch: fetchImpl,
    },
    out,
    err,
    cwd,
  }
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
    expect(t.err[0]).toContain('quillet-sdk snapshot --out <file>')
    const u = io(fakeFetch(() => new Response('')).fetch)
    expect(await main(['types'], { ...u.io, env: {} })).toBe(1)
    expect(u.err[0]).toMatch(/QUILLET_MANAGEMENT_KEY|missing/)
  })
})
