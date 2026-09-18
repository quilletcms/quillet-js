import { describe, expect, it } from 'vitest'
import { isAsset, isRef, walk } from '../../src/core/body.js'

export const publicAsset = {
  id: 'abcdefghijklmnopqrstuvwxyz',
  url: 'https://cms.test/d/v1/acme/assets/abcdefghijklmnopqrstuvwxyz',
  name: 'hero.png',
  mime: 'image/png',
  size: 1234,
  width: 1200,
  height: 800,
  alt: 'A hero',
  caption: null,
  decorative: false,
  visibility: 'public' as const,
  variants: { widths: [320, 640, 1200], formats: ['webp', 'avif', 'jpeg', 'png'] as const },
}

describe('isAsset', () => {
  it('recognises an inlined asset and nothing else', () => {
    expect(isAsset(publicAsset)).toBe(true)
    expect(isAsset({ ...publicAsset, url: null })).toBe(true)
    expect(isAsset({ id: 'short', url: null, mime: 'x', visibility: 'public' })).toBe(false)
    expect(isAsset({ $ref: 'docs/intro' })).toBe(false)
    expect(isAsset('abcdefghijklmnopqrstuvwxyz')).toBe(false)
    expect(isAsset(null)).toBe(false)
  })
})

describe('isRef', () => {
  it('recognises an unresolved reference only', () => {
    expect(isRef({ $ref: 'docs/intro' })).toBe(true)
    expect(isRef({ $ref: 'docs/intro', extra: 1 })).toBe(false)
    expect(isRef({ ref: 'x' })).toBe(false)
  })
})

describe('walk', () => {
  it('visits every value with its dotted path and does not enter an asset', () => {
    const seen: string[] = []
    walk({ title: 'T', blocks: [{ image: publicAsset, n: 1 }] }, (_value, path) => seen.push(path))
    expect(seen).toEqual(['', 'title', 'blocks', 'blocks.0', 'blocks.0.image', 'blocks.0.n'])
  })
})
