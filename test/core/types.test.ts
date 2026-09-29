import { describe, expectTypeOf, it } from 'vitest'
import type { Document, ListingItem, SearchHit, SearchResult } from '../../src/core/index.js'

// Checked by `npm run typecheck`, which includes test/: these pin what a site's
// code is allowed to assume about the wire, not what a request answers.
describe('wire types', () => {
  it('a draft read in preview has never published, so publishedAt may be null', () => {
    expectTypeOf<Document['_meta']['publishedAt']>().toEqualTypeOf<string | null>()
    expectTypeOf<ListingItem['publishedAt']>().toEqualTypeOf<string | null>()
  })

  it('a preview read says so', () => {
    expectTypeOf<Document['_meta']['preview']>().toEqualTypeOf<true | undefined>()
  })

  it('search answers the shape the delivery API documents', () => {
    expectTypeOf<SearchResult['hits']>().toEqualTypeOf<SearchHit[]>()
    expectTypeOf<SearchHit['anchor']>().toEqualTypeOf<string | null>()
    expectTypeOf<SearchHit['fallbackLocale']>().toEqualTypeOf<string | undefined>()
  })
})
