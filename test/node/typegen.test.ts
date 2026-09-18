import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ConfigError, QuilletError, UnauthorizedError } from '../../src/core/errors.js'
import { ETAG_HEADER_PREFIX, generateTypes } from '../../src/node/typegen.js'
import { fakeFetch, jsonResponse } from '../helpers/fake-fetch.js'

const config = { apiUrl: 'https://cms.test', project: 'acme', env: 'main' }
const env = { QUILLET_MANAGEMENT_KEY: 'cli_1:s3' }
const DTS = 'export interface Hero { title: string }\n'

const out = () => join(mkdtempSync(join(tmpdir(), 'quillet-types-')), 'quillet.d.ts')

describe('generateTypes', () => {
  it('fetches the types route with the management key and writes the file with an etag header', async () => {
    const { fetch, calls } = fakeFetch(
      () =>
        new Response(DTS, {
          headers: { 'content-type': 'text/plain; charset=utf-8', etag: 'W/"t1"' },
        }),
    )
    const file = out()
    const result = await generateTypes({ out: file, config, env, fetch })
    expect(result).toEqual({ changed: true, out: file })
    expect(calls[0].url).toBe('https://cms.test/api/v1/projects/acme/envs/main/types')
    expect(calls[0].headers.get('authorization')).toBe(
      `Basic ${Buffer.from('cli_1:s3').toString('base64')}`,
    )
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
    const { fetch } = fakeFetch(() =>
      jsonResponse({ error: 'forbidden', message: 'No.' }, { status: 403 }),
    )
    await expect(generateTypes({ out: out(), config, env, fetch })).rejects.toBeInstanceOf(
      UnauthorizedError,
    )
  })

  it('keeps the management secret out of the error it throws', async () => {
    const { fetch } = fakeFetch(() =>
      jsonResponse(
        {
          error: 'unprocessable',
          message: 'the key sekrit99 may not read this environment',
          sent: { authorization: 'Basic cli_1:sekrit99' },
        },
        { status: 422 },
      ),
    )
    const thrown: unknown = await generateTypes({
      out: out(),
      config,
      env: { QUILLET_MANAGEMENT_KEY: 'cli_1:sekrit99' },
      fetch,
    }).catch((e: unknown) => e)
    expect(thrown).toBeInstanceOf(QuilletError)
    expect((thrown as Error).message).toBe('the key [redacted] may not read this environment')
    expect(JSON.stringify((thrown as QuilletError).details)).not.toContain('sekrit99')
  })
})
