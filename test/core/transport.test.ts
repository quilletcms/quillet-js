import { describe, expect, it } from 'vitest'
import { NetworkError, TimeoutError } from '../../src/core/errors.js'
import { basicAuth, deliveryUrl, requestWithRetry, retryDelay } from '../../src/core/transport.js'
import { fakeFetch, jsonResponse, sequence } from '../helpers/fake-fetch.js'
import { testConfig } from '../helpers/config.js'

describe('basicAuth', () => {
  it('encodes id:secret', () => {
    expect(basicAuth('app_x', 's3')).toBe(`Basic ${Buffer.from('app_x:s3').toString('base64')}`)
  })
})

describe('deliveryUrl', () => {
  it('builds the delivery route and drops undefined or empty query values', () => {
    const url = deliveryUrl(testConfig({ apiUrl: 'https://cms.test/' }), '/content/docs/intro', {
      locale: 'de-DE',
      at: undefined,
      refs: 0,
      tags: '',
    })
    expect(url).toBe('https://cms.test/d/v1/acme/main/content/docs/intro?locale=de-DE&refs=0')
  })
})

describe('retryDelay', () => {
  it('honours Retry-After up to the cap and backs off exponentially otherwise', () => {
    expect(
      retryDelay(new Response(null, { status: 429, headers: { 'retry-after': '2' } }), 0),
    ).toBe(2000)
    expect(
      retryDelay(new Response(null, { status: 429, headers: { 'retry-after': '60' } }), 0),
    ).toBe(5000)
    expect(retryDelay(new Response(null, { status: 503 }), 0)).toBe(250)
    expect(retryDelay(new Response(null, { status: 503 }), 1)).toBe(500)
    expect(retryDelay(new Response(null, { status: 503 }), 5)).toBe(5000)
  })
})

describe('requestWithRetry', () => {
  const noSleep = async () => {}

  it('retries 429 and 503 on GET up to the attempt count', async () => {
    const { fetch, calls } = fakeFetch(
      sequence(
        () => jsonResponse({}, { status: 503 }),
        () => jsonResponse({}, { status: 429 }),
        () => jsonResponse({ ok: true }),
      ),
    )
    const res = await requestWithRetry(
      fetch,
      'https://cms.test/x',
      { method: 'GET' },
      { attempts: 2, sleep: noSleep },
    )
    expect(res.status).toBe(200)
    expect(calls).toHaveLength(3)
  })

  it('gives up after the attempts and returns the last answer', async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse({}, { status: 503 }))
    const res = await requestWithRetry(
      fetch,
      'https://cms.test/x',
      {},
      { attempts: 2, sleep: noSleep },
    )
    expect(res.status).toBe(503)
    expect(calls).toHaveLength(3)
  })

  it('does not retry other statuses or non-GET methods', async () => {
    const a = fakeFetch(() => jsonResponse({}, { status: 500 }))
    await requestWithRetry(a.fetch, 'https://cms.test/x', {}, { attempts: 2, sleep: noSleep })
    expect(a.calls).toHaveLength(1)
    const b = fakeFetch(() => jsonResponse({}, { status: 503 }))
    await requestWithRetry(
      b.fetch,
      'https://cms.test/x',
      { method: 'POST' },
      { attempts: 2, sleep: noSleep },
    )
    expect(b.calls).toHaveLength(1)
  })

  it('wraps a thrown fetch in NetworkError without the URL query', async () => {
    const { fetch } = fakeFetch(() => {
      throw new TypeError('fetch failed')
    })
    const err: unknown = await requestWithRetry(
      fetch,
      'https://cms.test/x?secret=1',
      {},
      {
        attempts: 0,
        sleep: noSleep,
      },
    ).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(NetworkError)
    expect((err as Error).message).toBe('Could not reach https://cms.test')
  })

  it('gives up on an attempt after the timeout with a TimeoutError', async () => {
    const { fetch } = fakeFetch(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(init.signal!.reason))
        }),
    )
    const err: unknown = await requestWithRetry(
      fetch,
      'https://cms.test/x?secret=1',
      {},
      { attempts: 2, sleep: noSleep, timeout: 0.05 },
    ).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(TimeoutError)
    expect(err).toBeInstanceOf(NetworkError)
    expect((err as TimeoutError).code).toBe('timeout')
    expect((err as Error).message).toBe('https://cms.test did not answer within 0.05 s')
  })

  it('enforces the deadline itself, against a fetch that ignores its signal', async () => {
    const { fetch } = fakeFetch(() => new Promise<Response>(() => {}))
    const err: unknown = await requestWithRetry(
      fetch,
      'https://cms.test/x',
      {},
      { attempts: 0, sleep: noSleep, timeout: 0.05 },
    ).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(TimeoutError)
  })

  it('takes any finite timeout, rounding the delay up to a whole millisecond', async () => {
    const answers = fakeFetch(() => jsonResponse({ ok: true }))
    for (const timeout of [2.01, 1.005, 16.1, 4294968, 1e12]) {
      const res = await requestWithRetry(
        answers.fetch,
        'https://cms.test/x',
        {},
        { attempts: 0, sleep: noSleep, timeout },
      )
      expect(res.status).toBe(200)
    }
    const hangs = fakeFetch(() => new Promise<Response>(() => {}))
    const err: unknown = await requestWithRetry(
      hangs.fetch,
      'https://cms.test/x',
      {},
      { attempts: 0, sleep: noSleep, timeout: 0.0001 },
    ).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(TimeoutError)
  })

  it('bounds the reading of the body with the same deadline', async () => {
    const { fetch } = fakeFetch(() => jsonResponse({ ok: true }))
    const err: unknown = await requestWithRetry(
      fetch,
      'https://cms.test/x',
      {},
      { attempts: 0, sleep: noSleep, timeout: 0.05 },
      () => new Promise<never>(() => {}),
    ).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(TimeoutError)
  })

  it('can keep the signal away from fetch and still time out', async () => {
    const { fetch, calls } = fakeFetch(() => new Promise<Response>(() => {}))
    const err: unknown = await requestWithRetry(
      fetch,
      'https://cms.test/x',
      {},
      { attempts: 0, sleep: noSleep, timeout: 0.05, signal: false },
    ).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(TimeoutError)
    expect(calls[0].init.signal).toBeUndefined()
  })
})
