import { describe, expectTypeOf, it } from 'vitest'
import type {
  Document,
  Lake,
  LakeFieldMeta,
  ListingItem,
  QuilletConfig,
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

  it('types a nested lake’s fields as the caller does, and keys its field meta by full path', () => {
    interface Site {
      errors: { 'card-declined': string | null; expired: string | null }
      done: string | null
    }
    expectTypeOf<Lake<Site>['fields']['errors']['card-declined']>().toEqualTypeOf<string | null>()
    expectTypeOf<Lake<Site>['_meta']['fields']>().toEqualTypeOf<Record<string, LakeFieldMeta>>()
    expectTypeOf<
      Lake<Site>['_meta']['fields']['errors.card-declined']
    >().toEqualTypeOf<LakeFieldMeta>()
    expectTypeOf<Lake<{ done: string | null }>['_meta']['fields']>().toEqualTypeOf<
      Record<string, LakeFieldMeta>
    >()
    expectTypeOf<Lake['_meta']['fields']>().toEqualTypeOf<Record<string, LakeFieldMeta>>()
    expectTypeOf<Lake<Site>['_meta']['version']>().toEqualTypeOf<number>()
  })

  it('a configuration that compiled against 1.2.0 still compiles, and fallback takes stale alone', () => {
    const before = {
      apiUrl: 'https://cms.test',
      project: 'acme',
      env: 'main',
      key: { id: 'app_test', secret: 's3cret' },
      refs: 3,
      cache: { ttl: 0 },
      assets: { mode: 'proxy', path: '/media', proxyPublic: false, maxAge: 300 },
      retry: { attempts: 2 },
    } as const
    expectTypeOf(before).toExtend<QuilletConfig>()
    expectTypeOf({ ...before, fallback: { stale: true } }).toExtend<QuilletConfig>()
    expectTypeOf({ ...before, fallback: { backoff: 5 } }).toExtend<QuilletConfig>()
  })

  it('a lake has always published, and a field meta is one object with optional parts', () => {
    expectTypeOf<Lake['_meta']['publishedAt']>().toEqualTypeOf<string>()
    expectTypeOf<LakeFieldMeta['missing']>().toEqualTypeOf<true | undefined>()
    expectTypeOf<LakeFieldMeta['locale']>().toEqualTypeOf<string | undefined>()
    expectTypeOf<LakeFieldMeta['version']>().toEqualTypeOf<number | undefined>()
  })
})
