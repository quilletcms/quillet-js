import { createServer, type Server } from 'node:http'
import { afterEach, describe, expect, it } from 'vitest'
import { nodeAssetListener } from '../../src/node/listener.js'
import type { Transport } from '../../src/core/types.js'
import { fakeFetch } from '../helpers/fake-fetch.js'
import { testConfig } from '../helpers/config.js'

const ID = 'pub7aaaaaaaaaaaaaaaaaaaaaa'
let server: Server | undefined

afterEach(
  () => new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve())),
)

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
          headers: {
            'content-type': 'text/plain',
            etag: '"e"',
            'cache-control': 'private, max-age=1',
          },
        }),
    )
    const origin = await listen({ config: testConfig(), fetch })
    const res = await globalThis.fetch(`${origin}/media/${ID}?w=320`, {
      headers: { range: 'bytes=0-5' },
    })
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
