import { describe, expect, it } from 'vitest'
import { quillet } from '../../src/node/index.js'
import { fakeFetch, jsonResponse } from '../helpers/fake-fetch.js'
import document from '../fixtures/document.json' with { type: 'json' }

describe('quillet()', () => {
  it('builds a client from environment and overrides', async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse(document))
    const q = quillet(
      { fetch },
      {
        cwd: '/',
        env: {
          QUILLET_API_URL: 'https://cms.test',
          QUILLET_PROJECT: 'acme',
          QUILLET_ENV: 'main',
          QUILLET_KEY_ID: 'a',
          QUILLET_KEY_SECRET: 'b',
        },
      },
    )
    await q.get('landing/hero')
    expect(calls[0].url).toBe('https://cms.test/d/v1/acme/main/content/landing/hero?refs=3')
  })
})
