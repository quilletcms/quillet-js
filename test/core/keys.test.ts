import { describe, expect, it } from 'vitest'
import { assertKey, assertLakeName, assertPrefix } from '../../src/core/keys.js'

describe('assertKey', () => {
  it('accepts slash-separated lower-case segments', () => {
    for (const key of [
      'intro',
      'docs/guides/intro',
      'a1/b_2/c-3',
      'docs/v1.2/intro',
      '_singletons/settings',
    ])
      expect(() => assertKey(key)).not.toThrow()
  })
  it('refuses anything else with code invalid_key', () => {
    for (const key of [
      '',
      'Docs/intro',
      'docs//intro',
      '/docs',
      'docs/',
      'docs/in tro',
      '-x',
      'docs/../x',
      '_singletons',
      '_schemas/hero',
      'docs/_index',
    ]) {
      expect(() => assertKey(key)).toThrow(expect.objectContaining({ code: 'invalid_key' }))
    }
  })
})

describe('assertPrefix', () => {
  it('accepts the empty prefix, slash-terminated folders, and the singletons folder', () => {
    // `_singletons/` is served and listed by delivery. `_schemas/` parses there too and
    // lists as empty; the SDK is the stricter of the two, since nothing lives under it.
    for (const p of ['', 'docs/', 'docs/guides/', '_singletons/'])
      expect(() => assertPrefix(p)).not.toThrow()
  })
  it('refuses a prefix without its trailing slash, or with bad segments', () => {
    for (const p of [
      'docs',
      '/docs/',
      'Docs/',
      'docs//',
      '_singletons',
      '_singletons/x/',
      '_schemas/',
    ]) {
      expect(() => assertPrefix(p)).toThrow(expect.objectContaining({ code: 'invalid_prefix' }))
    }
  })
})

describe('assertLakeName', () => {
  it('accepts one key segment, dots and underscores inside it', () => {
    for (const name of ['checkout-errors', 'checkout.v2', 'a_b', '0'])
      expect(() => assertLakeName(name)).not.toThrow()
  })
  it('refuses anything else with code invalid_lake_name', () => {
    for (const name of [
      '',
      'Checkout',
      'checkout/errors',
      '_lakes/checkout-errors',
      '_x',
      '.hidden',
      'a b',
    ])
      expect(() => assertLakeName(name)).toThrow(
        expect.objectContaining({ code: 'invalid_lake_name' }),
      )
  })
})
