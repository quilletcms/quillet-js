import { DEFAULTS, type QuilletConfig } from '../../src/core/types.js'

export function testConfig(overrides: Partial<QuilletConfig> = {}): QuilletConfig {
  return {
    apiUrl: 'https://cms.test',
    project: 'acme',
    env: 'main',
    key: { id: 'app_test', secret: 's3cret' },
    refs: DEFAULTS.refs,
    cache: { ...DEFAULTS.cache },
    assets: { ...DEFAULTS.assets },
    retry: { ...DEFAULTS.retry },
    timeout: DEFAULTS.timeout,
    fallback: { ...DEFAULTS.fallback },
    ...overrides,
  }
}
