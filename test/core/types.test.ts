import { describe, expectTypeOf, it } from 'vitest'
import type {
  Document,
  Lake,
  LakeFieldMeta,
  ListingItem,
  SearchHit,
  SearchResult,
} from '../../src/core/index.js'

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

  it('a lake answers its fields as the caller types them, with per-field meta', () => {
    expectTypeOf<Lake['fields']>().toEqualTypeOf<Record<string, unknown>>()
    expectTypeOf<Lake<{ done: string | null }>['fields']['done']>().toEqualTypeOf<string | null>()
    expectTypeOf<Lake['name']>().toEqualTypeOf<string>()
    expectTypeOf<Lake['locale']>().toEqualTypeOf<string>()
    expectTypeOf<Lake['_meta']['version']>().toEqualTypeOf<number>()
    expectTypeOf<Lake['_meta']['fields'][string]>().toEqualTypeOf<LakeFieldMeta>()
    expectTypeOf<LakeFieldMeta['key']>().toEqualTypeOf<string>()
  })

  it('keys a typed lake’s field meta by its field names, and an untyped one by any name', () => {
    type Typed = Lake<{ done: string | null; cardDeclined: string | null }>
    expectTypeOf<keyof Typed['_meta']['fields']>().toEqualTypeOf<'done' | 'cardDeclined'>()
    expectTypeOf<Typed['_meta']['fields']['done']>().toEqualTypeOf<LakeFieldMeta>()
    expectTypeOf<Typed['_meta']['version']>().toEqualTypeOf<number>()
    expectTypeOf<Lake['_meta']['fields']>().toEqualTypeOf<Record<string, LakeFieldMeta>>()
  })

  it('a lake has always published, and a field meta is one object with optional parts', () => {
    expectTypeOf<Lake['_meta']['publishedAt']>().toEqualTypeOf<string>()
    expectTypeOf<LakeFieldMeta['missing']>().toEqualTypeOf<true | undefined>()
    expectTypeOf<LakeFieldMeta['locale']>().toEqualTypeOf<string | undefined>()
    expectTypeOf<LakeFieldMeta['version']>().toEqualTypeOf<number | undefined>()
  })
})
