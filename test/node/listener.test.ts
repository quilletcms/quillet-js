import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { connect } from 'node:net'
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
    expect(answer.toLowerCase()).toContain('cache-control: no-store')
    expect(calls).toHaveLength(0)
    const res = await globalThis.fetch(`${origin}/media/${ID}`)
    expect(res.status).toBe(200)
  })

  it('answers 400 when no request can be built from what arrived', async () => {
    const { fetch } = fakeFetch(() => new Response('bytes!'))
    const listener = nodeAssetListener({ config: testConfig(), fetch })
    // `http://localhost@` is a URL with an empty host, which no constructor accepts.
    const req = { method: 'GET', url: '@', headers: {} } as unknown as IncomingMessage
    const set: [string, unknown][] = []
    let ended = false
    const res = {
      statusCode: 0,
      headersSent: false,
      setHeader: (name: string, value: unknown) => {
        set.push([name, value])
        return res
      },
      end: () => {
        ended = true
        return res
      },
    } as unknown as ServerResponse
    expect(() => listener(req, res)).not.toThrow()
    expect(res.statusCode).toBe(400)
    expect(set).toContainEqual(['cache-control', 'no-store'])
    expect(ended).toBe(true)
  })
})
