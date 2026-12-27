import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ConfigError } from '../../src/core/errors.js'
import { findConfigFile, fromEnv, loadConfig, readConfigFile } from '../../src/node/config.js'

const KEY = { QUILLET_KEY_ID: 'app_1', QUILLET_KEY_SECRET: 'sec' }
const FULL = {
  QUILLET_API_URL: 'https://cms.test',
  QUILLET_PROJECT: 'acme',
  QUILLET_ENV: 'main',
  ...KEY,
}

function dir(files: Record<string, string> = {}) {
  const root = mkdtempSync(join(tmpdir(), 'quillet-sdk-'))
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(join(root, name, '..'), { recursive: true })
    writeFileSync(join(root, name), content)
  }
  return root
}

describe('findConfigFile', () => {
  it('searches upward and stops at the first hit, in the documented order', () => {
    const root = dir({ '.quilletrc': '{}', 'a/b/quillet.config.js': 'export default {}' })
    expect(findConfigFile(join(root, 'a/b'), {})).toBe(join(root, 'a/b/quillet.config.js'))
    expect(findConfigFile(join(root, 'a'), {})).toBe(join(root, '.quilletrc'))
    const both = dir({ '.quilletrc': '{}', '.quilletrc.json': '{}' })
    expect(findConfigFile(both, {})).toBe(join(both, '.quilletrc'))
  })
  it('honours QUILLET_CONFIG and returns null when nothing is found', () => {
    const root = dir({ 'custom.json': '{}' })
    expect(findConfigFile(root, { QUILLET_CONFIG: join(root, 'custom.json') })).toBe(
      join(root, 'custom.json'),
    )
    expect(findConfigFile(dir(), {})).toBeNull()
  })
  it('says so when QUILLET_CONFIG points at nothing', () => {
    const root = dir()
    expect(() => findConfigFile(root, { QUILLET_CONFIG: join(root, 'missing.json') })).toThrow(
      /QUILLET_CONFIG points at .*missing\.json, which does not exist/,
    )
    expect(() => findConfigFile(root, { QUILLET_CONFIG: join(root, 'missing.json') })).toThrow(
      ConfigError,
    )
  })
})

describe('readConfigFile', () => {
  it('reads JSON and resolves ${VAR} from the environment', () => {
    const root = dir({
      '.quilletrc': '{ "apiUrl": "${CMS}", "project": "acme", "assets": { "path": "/files" } }',
    })
    expect(readConfigFile(join(root, '.quilletrc'), { CMS: 'https://cms.test' })).toEqual({
      apiUrl: 'https://cms.test',
      project: 'acme',
      assets: { path: '/files' },
    })
  })
  it('imports a quillet.config.mjs default export', () => {
    const root = dir({ 'quillet.config.mjs': 'export default { project: "acme", refs: 1 }' })
    expect(readConfigFile(join(root, 'quillet.config.mjs'), {})).toEqual({
      project: 'acme',
      refs: 1,
    })
  })
  it('names an unresolved variable and the file', () => {
    const root = dir({ '.quilletrc': '{ "apiUrl": "${NOPE}" }' })
    expect(() => readConfigFile(join(root, '.quilletrc'), {})).toThrow(
      /\$\{NOPE\} in .*\.quilletrc is not set/,
    )
  })
  it('refuses a credential variable as a ${VAR} source', () => {
    for (const name of ['QUILLET_KEY_SECRET', 'QUILLET_KEY_ID', 'QUILLET_MANAGEMENT_KEY']) {
      const root = dir({ '.quilletrc': `{ "apiUrl": "\${${name}}" }` })
      expect(() => readConfigFile(join(root, '.quilletrc'), { [name]: 'sec' })).toThrow(
        new RegExp(`\\$\\{${name}\\} in .*\\.quilletrc is refused.*may not be substituted`, 's'),
      )
    }
  })
  it('refuses a key in the file', () => {
    const root = dir({ '.quilletrc': '{ "key": { "id": "x", "secret": "y" } }' })
    expect(() => readConfigFile(join(root, '.quilletrc'), {})).toThrow(
      /QUILLET_KEY_ID and QUILLET_KEY_SECRET/,
    )
  })
  it("ignores the CLI's sync section", () => {
    const root = dir({
      '.quilletrc':
        '{ "project": "acme", "sync": { "contentDir": "content", "scope": [{ "prefix": "docs/" }] } }',
    })
    expect(readConfigFile(join(root, '.quilletrc'), {})).toEqual({ project: 'acme' })
    const withUnknown = dir({
      '.quilletrc':
        '{ "sync": { "contentDir": "content", "scope": [{ "prefix": "docs/" }] }, "nope": true }',
    })
    expect(() => readConfigFile(join(withUnknown, '.quilletrc'), {})).toThrow(/nope/)
    const withVar = dir({
      '.quilletrc':
        '{ "project": "acme", "sync": { "contentDir": "${CLI_ONLY_VAR}", "scope": [] } }',
    })
    expect(readConfigFile(join(withVar, '.quilletrc'), {})).toEqual({ project: 'acme' })
  })

  it('refuses unknown keys and invalid JSON', () => {
    expect(() =>
      readConfigFile(join(dir({ '.quilletrc': '{ "apiURL": "x" }' }), '.quilletrc'), {}),
    ).toThrow(/apiURL/)
    expect(() => readConfigFile(join(dir({ '.quilletrc': '{ nope' }), '.quilletrc'), {})).toThrow(
      ConfigError,
    )
  })
})

describe('fromEnv', () => {
  it('maps every documented variable and ignores the rest', () => {
    expect(fromEnv({ ...FULL, QUILLET_LOCALE: 'de-DE', OTHER: 'x' })).toEqual({
      apiUrl: 'https://cms.test',
      project: 'acme',
      env: 'main',
      locale: 'de-DE',
      key: { id: 'app_1', secret: 'sec' },
    })
    expect(fromEnv({})).toEqual({})
  })
})

describe('loadConfig', () => {
  it('applies defaults and reads everything from the environment alone', () => {
    const config = loadConfig({}, { cwd: dir(), env: FULL })
    expect(config).toEqual({
      apiUrl: 'https://cms.test',
      project: 'acme',
      env: 'main',
      key: { id: 'app_1', secret: 'sec' },
      refs: 3,
      cache: { ttl: 0 },
      assets: { mode: 'proxy', path: '/media', proxyPublic: false, maxAge: 300 },
      retry: { attempts: 2 },
      timeout: 10,
      fallback: { stale: false, backoff: 30 },
    })
  })

  it('reads timeout and fallback from the file', () => {
    const root = dir({
      '.quilletrc':
        '{ "apiUrl": "https://cms.test", "project": "acme", "env": "main", "fallback": { "stale": true, "backoff": 5 }, "timeout": 2 }',
    })
    const config = loadConfig({}, { cwd: root, env: KEY })
    expect(config.timeout).toBe(2)
    expect(config.fallback).toEqual({ stale: true, backoff: 5 })
    const withSnapshot = dir({
      '.quilletrc': '{ "fallback": { "snapshot": "quillet-snapshot.json" } }',
    })
    expect(loadConfig({}, { cwd: withSnapshot, env: FULL }).fallback).toEqual({
      stale: false,
      backoff: 30,
      snapshot: join(withSnapshot, 'quillet-snapshot.json'),
    })
  })

  it('resolves a snapshot path in the file against its directory, and leaves one in code alone', () => {
    const root = dir({ '.quilletrc': '{ "fallback": { "snapshot": "snaps/site.json" } }' })
    const child = join(root, 'apps', 'site')
    mkdirSync(child, { recursive: true })
    expect(loadConfig({}, { cwd: child, env: FULL }).fallback?.snapshot).toBe(
      join(root, 'snaps', 'site.json'),
    )
    const absolute = dir({ '.quilletrc': '{ "fallback": { "snapshot": "/srv/snap.json" } }' })
    expect(loadConfig({}, { cwd: absolute, env: FULL }).fallback?.snapshot).toBe('/srv/snap.json')
    expect(
      loadConfig({ fallback: { snapshot: 'snap.json' } }, { cwd: child, env: FULL }).fallback
        ?.snapshot,
    ).toBe('snap.json')
  })

  it('refuses an unknown fallback option', () => {
    const root = dir({ '.quilletrc': '{ "fallback": { "bogus": 1 } }' })
    expect(() => loadConfig({}, { cwd: root, env: FULL })).toThrow(ConfigError)
    expect(() => loadConfig({}, { cwd: root, env: FULL })).toThrow(
      /fallback\.bogus is not an option/,
    )
  })

  it('refuses a fallback that is not an object', () => {
    for (const value of ['true', '"stale"', '[]', '[true]', 'null', '5']) {
      const root = dir({ '.quilletrc': `{ "fallback": ${value} }` })
      expect(() => loadConfig({}, { cwd: root, env: FULL }), value).toThrow(ConfigError)
      expect(() => loadConfig({}, { cwd: root, env: FULL }), value).toThrow(
        /fallback must be an object/,
      )
    }
  })

  it('takes onFallback from code only', () => {
    const onFallback = () => {}
    expect(loadConfig({ onFallback }, { cwd: dir(), env: FULL }).onFallback).toBe(onFallback)
    const root = dir({ '.quilletrc': '{ "onFallback": "x" }' })
    expect(() => loadConfig({}, { cwd: root, env: FULL })).toThrow(/onFallback/)
  })

  it('layers code over env over file over defaults, and QUILLET_ENV beats the file', () => {
    const root = dir({
      '.quilletrc':
        '{ "apiUrl": "https://file.test", "project": "acme", "env": "dev", "locale": "en-US", "cache": { "ttl": 30 } }',
    })
    const config = loadConfig(
      { locale: 'fr-FR' },
      { cwd: root, env: { ...KEY, QUILLET_ENV: 'main', QUILLET_API_URL: 'https://env.test' } },
    )
    expect(config.apiUrl).toBe('https://env.test')
    expect(config.env).toBe('main')
    expect(config.locale).toBe('fr-FR')
    expect(config.cache.ttl).toBe(30)
    expect(config.assets.path).toBe('/media')
  })

  it('reports every missing required field in one error', () => {
    expect(() => loadConfig({}, { cwd: dir(), env: {} })).toThrow(
      /apiUrl \(QUILLET_API_URL\).*project \(QUILLET_PROJECT\).*env \(QUILLET_ENV\).*key\.id \(QUILLET_KEY_ID\).*key\.secret \(QUILLET_KEY_SECRET\)/s,
    )
  })

  it('can skip the key requirement for typegen', () => {
    const config = loadConfig(
      {},
      {
        cwd: dir(),
        env: { QUILLET_API_URL: 'https://cms.test', QUILLET_PROJECT: 'acme', QUILLET_ENV: 'main' },
        requireKey: false,
      },
    )
    expect(config.key).toEqual({ id: '', secret: '' })
  })

  it('validates ranges and shapes', () => {
    const env = FULL
    expect(() => loadConfig({ refs: 6 }, { cwd: dir(), env })).toThrow(/refs/)
    expect(() => loadConfig({ assets: { mode: 'cdn' as never } }, { cwd: dir(), env })).toThrow(
      /assets\.mode/,
    )
    expect(() => loadConfig({ assets: { path: 'media/' } }, { cwd: dir(), env })).toThrow(
      /assets\.path/,
    )
    expect(() => loadConfig({ cache: { ttl: -1 } }, { cwd: dir(), env })).toThrow(/cache\.ttl/)
    expect(() => loadConfig({ timeout: -1 }, { cwd: dir(), env })).toThrow(/timeout/)
    expect(() => loadConfig({ fallback: { backoff: -1 } }, { cwd: dir(), env })).toThrow(
      /fallback\.backoff/,
    )
    expect(() => loadConfig({ fallback: { stale: 'yes' as never } }, { cwd: dir(), env })).toThrow(
      /fallback\.stale/,
    )
    expect(() => loadConfig({ fallback: { snapshot: '' } }, { cwd: dir(), env })).toThrow(
      /fallback\.snapshot/,
    )
    expect(() => loadConfig({ onFallback: 'x' as never }, { cwd: dir(), env })).toThrow(
      /onFallback/,
    )
    expect(() =>
      loadConfig(
        { apiUrl: 'cms.test' },
        { cwd: dir(), env: { ...env, QUILLET_API_URL: undefined } },
      ),
    ).toThrow(/apiUrl/)
    expect(loadConfig({ apiUrl: 'https://cms.test/' }, { cwd: dir(), env }).apiUrl).toBe(
      'https://cms.test',
    )
  })

  it('refuses a project or env that is not a slug, naming the field', () => {
    const env = FULL
    expect(() => loadConfig({ project: 'Bad Slug' }, { cwd: dir(), env })).toThrow(/project/)
    expect(() => loadConfig({ project: '../..' }, { cwd: dir(), env })).toThrow(/project/)
    expect(() => loadConfig({ env: 'Main' }, { cwd: dir(), env })).toThrow(/env must be a slug/)
    expect(loadConfig({ project: 'a-1', env: 'main' }, { cwd: dir(), env }).project).toBe('a-1')
  })

  it('never prints the apiUrl it refuses, since a ${VAR} may have made it a secret', () => {
    let message = ''
    try {
      loadConfig({ apiUrl: 'sup3rs3cret' }, { cwd: dir(), env: FULL })
    } catch (error) {
      message = (error as Error).message
    }
    expect(message).toMatch(/apiUrl must be an origin like https:\/\/cms\.example\.com/)
    expect(message).not.toContain('sup3rs3cret')
  })
})
