import { describe, expect, it } from 'vitest'
import {
  ConfigError,
  NetworkError,
  NotFoundError,
  QuilletError,
  RateLimitedError,
  UnauthorizedError,
  errorFromResponse,
  redact,
} from '../../src/core/errors.js'

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })

describe('errorFromResponse', () => {
  it('maps 404 to NotFoundError with the envelope', async () => {
    const err = await errorFromResponse(
      json(404, { error: 'not_found', message: 'No such document.' }),
    )
    expect(err).toBeInstanceOf(NotFoundError)
    expect(err.status).toBe(404)
    expect(err.code).toBe('not_found')
    expect(err.message).toBe('No such document.')
  })

  it('maps 401 and 403 to UnauthorizedError', async () => {
    expect(
      await errorFromResponse(json(401, { error: 'unauthorized', message: 'x' })),
    ).toBeInstanceOf(UnauthorizedError)
    expect(await errorFromResponse(json(403, { error: 'forbidden', message: 'x' }))).toBeInstanceOf(
      UnauthorizedError,
    )
  })

  it('maps 429 to RateLimitedError with retryAfter from the header', async () => {
    const err = await errorFromResponse(
      json(429, { error: 'rate_limited', message: 'Slow down.' }, { 'retry-after': '7' }),
    )
    expect(err).toBeInstanceOf(RateLimitedError)
    expect((err as RateLimitedError).retryAfter).toBe(7)
  })

  it('keeps extra envelope fields in details', async () => {
    const err = await errorFromResponse(
      json(422, {
        error: 'validation_failed',
        message: 'Bad.',
        fields: { locale: 'Unknown locale.' },
      }),
    )
    expect(err).toBeInstanceOf(QuilletError)
    expect(err.code).toBe('validation_failed')
    expect(err.details).toEqual({ fields: { locale: 'Unknown locale.' } })
  })

  it('falls back to http_<status> when the body is not an envelope', async () => {
    const err = await errorFromResponse(new Response('<html>', { status: 502 }))
    expect(err.code).toBe('http_502')
    expect(err.status).toBe(502)
  })

  it('redacts the secret wherever the API echoed it', async () => {
    const err = await errorFromResponse(
      json(401, { error: 'unauthorized', message: 'Key s3cret is wrong', echo: 's3cret' }),
      's3cret',
    )
    expect(err.message).toBe('Key [redacted] is wrong')
    expect(JSON.stringify(err.details)).not.toContain('s3cret')
  })
})

describe('redact', () => {
  it('replaces every occurrence and tolerates no secret', () => {
    expect(redact('a s b s', 's')).toBe('a [redacted] b [redacted]')
    expect(redact('a s b', undefined)).toBe('a s b')
    expect(redact('a s b', '')).toBe('a s b')
  })
})

describe('classes', () => {
  it('carry status and code and are instanceof QuilletError', () => {
    expect(new NetworkError('down', { cause: new Error('x') })).toMatchObject({
      status: 0,
      code: 'network',
    })
    expect(new ConfigError('bad')).toMatchObject({ status: 0, code: 'config' })
    expect(new ConfigError('bad')).toBeInstanceOf(QuilletError)
  })
})
