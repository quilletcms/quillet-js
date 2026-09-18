import { describe, expect, it } from 'vitest'
import { ResponseCache } from '../../src/core/cache.js'

describe('ResponseCache', () => {
  it('stores body and etag and reports freshness against a ttl', () => {
    let now = 1_000_000
    const cache = new ResponseCache(10, () => now)
    const entry = cache.set('u', { a: 1 }, 'W/"x"')
    expect(cache.get('u')).toEqual({ body: { a: 1 }, etag: 'W/"x"', storedAt: 1_000_000 })
    expect(cache.isFresh(entry, 0)).toBe(false)
    expect(cache.isFresh(entry, 60)).toBe(true)
    now += 61_000
    expect(cache.isFresh(entry, 60)).toBe(false)
  })

  it('evicts the least recently used entry past the bound', () => {
    const cache = new ResponseCache(2)
    cache.set('a', 1, null)
    cache.set('b', 2, null)
    cache.get('a') // a is now the most recent
    cache.set('c', 3, null)
    expect(cache.get('b')).toBeUndefined()
    expect(cache.get('a')?.body).toBe(1)
    expect(cache.size).toBe(2)
  })

  it('deletes by url, by predicate, and wholesale', () => {
    const cache = new ResponseCache()
    cache.set('x?1', 1, null)
    cache.set('x?2', 2, null)
    cache.set('y', 3, null)
    cache.delete('y')
    expect(cache.size).toBe(2)
    cache.deleteWhere((url) => url.startsWith('x?'))
    expect(cache.size).toBe(0)
    cache.set('z', 1, null)
    cache.clear()
    expect(cache.size).toBe(0)
  })
})
