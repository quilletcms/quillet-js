import { describe, expect, it } from 'vitest'
import {
  appendQuery,
  assetUrl,
  convertAssets,
  signedUrl,
  srcset,
  toAsset,
} from '../../src/core/assets.js'
import { DEFAULTS, type AssetsConfig, type InlinedAsset } from '../../src/core/types.js'
import fixture from '../fixtures/document.json' with { type: 'json' }

const content = fixture.content as unknown as {
  image: InlinedAsset
  brochure: InlinedAsset
  secret: InlinedAsset
}
const proxy: AssetsConfig = { ...DEFAULTS.assets }
const signed: AssetsConfig = { ...DEFAULTS.assets, mode: 'signed' }

describe('toAsset', () => {
  it('leaves a public file on Quillet in proxy mode unless proxyPublic', () => {
    expect(toAsset(content.image, proxy).url).toBe(content.image.url)
    expect(toAsset(content.image, { ...proxy, proxyPublic: true }).url).toBe(
      `/media/${content.image.id}`,
    )
    expect(toAsset(content.image, signed).url).toBe(content.image.url)
  })
  it('routes a readable private file through the proxy, and keeps the signed url as originUrl', () => {
    const a = toAsset(content.brochure, proxy)
    expect(a.url).toBe(`/media/${content.brochure.id}`)
    expect(a.originUrl).toBe(content.brochure.url)
    expect(toAsset(content.brochure, signed).url).toBe(content.brochure.url)
  })
  it('keeps null null in both modes', () => {
    expect(toAsset(content.secret, proxy)).toMatchObject({ url: null, originUrl: null })
    expect(toAsset(content.secret, signed)).toMatchObject({ url: null, originUrl: null })
  })
  it('honours a custom path', () => {
    expect(toAsset(content.brochure, { ...proxy, path: '/files' }).url).toBe(
      `/files/${content.brochure.id}`,
    )
  })
})

describe('convertAssets', () => {
  it('converts every asset at any depth, leaves everything else, and is idempotent', () => {
    const once = convertAssets(fixture.content, proxy) as typeof fixture.content & {
      brochure: { originUrl: string }
    }
    expect(once.brochure.originUrl).toBe(content.brochure.url)
    expect(once.cta).toEqual({ $ref: 'components/cta' })
    expect(once.blocks[0].body).toBe('Hi {{ user_name }}!')
    expect(convertAssets(once, proxy)).toEqual(once)
  })
})

describe('appendQuery, assetUrl, signedUrl', () => {
  it('appends with ? or & as the url requires', () => {
    expect(appendQuery('https://x/a', { w: 320 })).toBe('https://x/a?w=320')
    expect(appendQuery('https://x/a?exp=1&sig=s', { w: 320, f: 'webp' })).toBe(
      'https://x/a?exp=1&sig=s&w=320&f=webp',
    )
    expect(appendQuery('https://x/a', {})).toBe('https://x/a')
  })
  it('assetUrl appends w and f to the rendered url; signedUrl answers originUrl', () => {
    const a = toAsset(content.brochure, proxy)
    expect(assetUrl(a, { w: 640 })).toBe(`/media/${a.id}?w=640`)
    expect(signedUrl(a)).toBe(content.brochure.url)
    expect(assetUrl(toAsset(content.secret, proxy))).toBeNull()
  })
})

describe('srcset', () => {
  it('lists every offered width, or the subset asked for, with an optional format', () => {
    const a = toAsset(content.image, proxy)
    expect(srcset(a)).toBe(`${a.url}?w=320 320w, ${a.url}?w=640 640w, ${a.url}?w=1200 1200w`)
    expect(srcset(a, { widths: [640, 9999], format: 'webp' })).toBe(`${a.url}?w=640&f=webp 640w`)
  })
  it('returns the plain url once for a non-image and empty for a null url', () => {
    expect(srcset(toAsset(content.brochure, signed))).toBe(content.brochure.url)
    expect(srcset(toAsset(content.secret, proxy))).toBe('')
  })
})
