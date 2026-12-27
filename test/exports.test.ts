import { describe, expect, it } from 'vitest'
import * as core from '../src/core/index.js'
import * as node from '../src/node/index.js'
import * as next from '../src/next/index.js'
import { testConfig } from './helpers/config.js'

describe('entry points', () => {
  it('core exports the documented names', () => {
    for (const name of [
      'createClient',
      'createAssetHandler',
      'interpolate',
      'applyVars',
      'renderMarkdown',
      'headingSlug',
      'headingSlugs',
      'isAsset',
      'isRef',
      'walk',
      'appendQuery',
      'ResponseCache',
      'DEFAULTS',
      'KEY_PATTERN',
      'PREFIX_PATTERN',
      'LAKE_NAME_PATTERN',
      'ASSET_ID_PATTERN',
      'QuilletError',
      'NotFoundError',
      'UnauthorizedError',
      'RateLimitedError',
      'NetworkError',
      'ConfigError',
      'MissingVariableError',
      'TimeoutError',
      'snapshotKey',
    ])
      expect(core, name).toHaveProperty(name)
  })
  it('the client answers every documented method, search among them', () => {
    const q = core.createClient(testConfig())
    for (const name of [
      'get',
      'list',
      'search',
      'walk',
      'tree',
      'lake',
      'invalidate',
      'status',
      'renderMarkdown',
      'assets',
    ])
      expect(q, name).toHaveProperty(name)
    for (const name of ['url', 'signedUrl', 'srcset', 'resolveMarkdownUrl'])
      expect(q.assets, name).toHaveProperty(name)
  })
  it('node exports quillet and the loaders', () => {
    for (const name of [
      'quillet',
      'loadConfig',
      'findConfigFile',
      'readConfigFile',
      'fromEnv',
      'CONFIG_FILES',
      'generateTypes',
      'loadSnapshot',
      'writeSnapshot',
      'ETAG_HEADER_PREFIX',
      'nodeAssetListener',
    ])
      expect(node, name).toHaveProperty(name)
  })
  it('next exports quilletNext and assetRoute', () => {
    for (const name of ['quilletNext', 'assetRoute', 'tagsFor', 'withNextCache'])
      expect(next, name).toHaveProperty(name)
  })
})
