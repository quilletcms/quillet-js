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
    await expect(q.get('landing/hero', { vars: {}, missing: 'throw' })).rejects.toBeInstanceOf(
      MissingVariableError,
    )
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
    for await (const { document: doc } of q.walk<{ title: string }>('docs/', {
      vars: { user: { name: 'X' } },
    })) {
      expect(doc.content.title).toBe('Hallo X')
    }
  })
})
