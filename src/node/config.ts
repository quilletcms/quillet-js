import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, dirname, join, resolve } from 'node:path'
import { ConfigError } from '../core/errors.js'
import { isObject } from '../core/fallback.js'
import { DEFAULTS, type AssetsConfig, type QuilletConfig } from '../core/types.js'

export const CONFIG_FILES = [
  '.quilletrc',
  '.quilletrc.json',
  'quillet.config.js',
  'quillet.config.mjs',
  'quillet.config.ts',
] as const

export interface ConfigOverrides {
  apiUrl?: string
  project?: string
  env?: string
  locale?: string
  refs?: number
  key?: Partial<QuilletConfig['key']>
  cache?: Partial<QuilletConfig['cache']>
  assets?: Partial<AssetsConfig>
  retry?: Partial<QuilletConfig['retry']>
  /** Seconds per attempt; see `QuilletConfig.timeout`. */
  timeout?: number
  /** See `QuilletConfig.fallback`. */
  fallback?: NonNullable<QuilletConfig['fallback']>
  /** Code only, like `fetch`: a config file cannot hold a function. */
  onFallback?: QuilletConfig['onFallback']
  fetch?: typeof fetch
}

export interface LoadOptions {
  cwd?: string
  env?: NodeJS.ProcessEnv
  /** `false` for type generation, which uses the management key instead. */
  requireKey?: boolean
}

const FILE_KEYS = new Set([
  'apiUrl',
  'project',
  'env',
  'locale',
  'refs',
  'cache',
  'assets',
  'retry',
  'timeout',
  'fallback',
])
/**
 * The Quillet CLI shares `.quilletrc` with the SDK and stores its own settings
 * under this key. The SDK accepts it, so the two tools can share one file, but
 * ignores its contents entirely — they are the CLI's business, not the SDK's.
 */
const CLI_KEYS = new Set(['sync'])
const ASSET_KEYS = new Set(['mode', 'path', 'proxyPublic', 'maxAge'])
const FALLBACK_KEYS = new Set(['stale', 'backoff', 'snapshot'])
/** The API's own slug shape, for `project` and `env`. */
const SLUG = /^[a-z0-9][a-z0-9-]*$/
/**
 * Variables the file may not read. A `${QUILLET_KEY_SECRET}` anywhere in the
 * file would copy a credential into a value that is printed in error messages,
 * logged, or sent as `apiUrl`; the SDK reads these from the environment itself.
 */
const CREDENTIAL_VARS = new Set(['QUILLET_KEY_SECRET', 'QUILLET_KEY_ID', 'QUILLET_MANAGEMENT_KEY'])

/** `QUILLET_CONFIG`, else the first of `CONFIG_FILES` found walking up from `cwd`. */
export function findConfigFile(cwd: string, env: NodeJS.ProcessEnv): string | null {
  if (env.QUILLET_CONFIG) {
    const named = resolve(cwd, env.QUILLET_CONFIG)
    // Said plainly here, or the file would be reported as "not valid JSON".
    if (!existsSync(named))
      throw new ConfigError(`QUILLET_CONFIG points at ${named}, which does not exist`)
    return named
  }
  let dir = resolve(cwd)
  for (;;) {
    for (const name of CONFIG_FILES) {
      const candidate = join(dir, name)
      if (existsSync(candidate)) return candidate
    }
    const parent = dirname(dir)
    if (parent === dir) return null
    dir = parent
  }
}

function substitute(value: unknown, env: NodeJS.ProcessEnv, file: string): unknown {
  if (typeof value === 'string') {
    return value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_, name: string) => {
      if (CREDENTIAL_VARS.has(name))
        throw new ConfigError(
          `\${${name}} in ${file} is refused — credentials are read from the environment directly and may not be substituted into the file`,
        )
      const found = env[name]
      if (found === undefined) throw new ConfigError(`\${${name}} in ${file} is not set`)
      return found
    })
  }
  if (Array.isArray(value)) return value.map((v) => substitute(v, env, file))
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [
        k,
        substitute(v, env, file),
      ]),
    )
  }
  return value
}

/** Reads one config file: JSON, or a module's default export. Credentials in it are refused. */
export function readConfigFile(path: string, env: NodeJS.ProcessEnv): ConfigOverrides {
  const file = resolve(path)
  let raw: unknown
  if (basename(file).startsWith('.quilletrc')) {
    try {
      raw = JSON.parse(readFileSync(file, 'utf8'))
    } catch (cause) {
      throw new ConfigError(`${file} is not valid JSON: ${(cause as Error).message}`)
    }
  } else {
    try {
      const loaded: unknown = createRequire(file)(file)
      raw = (loaded as { default?: unknown }).default ?? loaded
    } catch (cause) {
      throw new ConfigError(`${file} could not be loaded: ${(cause as Error).message}`)
    }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ConfigError(`${file} must hold one object`)
  }
  // Dropped before substitution: a `${VAR}` the CLI's section relies on is the
  // CLI's to resolve, and must not fail a site that never reads it.
  const own = Object.fromEntries(
    Object.entries(raw as Record<string, unknown>).filter(([k]) => !CLI_KEYS.has(k)),
  )
  const object = substitute(own, env, file) as Record<string, unknown>
  if ('key' in object) {
    throw new ConfigError(
      `key.id and key.secret belong in QUILLET_KEY_ID and QUILLET_KEY_SECRET, not in ${basename(file)}`,
    )
  }
  const unknown = Object.keys(object).filter((k) => !FILE_KEYS.has(k) && !CLI_KEYS.has(k))
  if (unknown.length) {
    throw new ConfigError(`${file} has unknown keys: ${unknown.join(', ')}`)
  }
  return object as ConfigOverrides
}

/** The documented environment variables, and nothing else. */
export function fromEnv(env: NodeJS.ProcessEnv): ConfigOverrides {
  const out: ConfigOverrides = {}
  if (env.QUILLET_API_URL) out.apiUrl = env.QUILLET_API_URL
  if (env.QUILLET_PROJECT) out.project = env.QUILLET_PROJECT
  if (env.QUILLET_ENV) out.env = env.QUILLET_ENV
  if (env.QUILLET_LOCALE) out.locale = env.QUILLET_LOCALE
  if (env.QUILLET_KEY_ID || env.QUILLET_KEY_SECRET) {
    out.key = {}
    if (env.QUILLET_KEY_ID) out.key.id = env.QUILLET_KEY_ID
    if (env.QUILLET_KEY_SECRET) out.key.secret = env.QUILLET_KEY_SECRET
  }
  return out
}

function merge(...layers: ConfigOverrides[]): ConfigOverrides {
  const out: ConfigOverrides = {}
  for (const layer of layers) {
    for (const [k, v] of Object.entries(layer) as [keyof ConfigOverrides, unknown][]) {
      if (v === undefined) continue
      if (
        (k === 'key' || k === 'cache' || k === 'assets' || k === 'retry' || k === 'fallback') &&
        v &&
        typeof v === 'object'
      ) {
        ;(out as Record<string, unknown>)[k] = { ...((out[k] as object) ?? {}), ...(v as object) }
      } else {
        ;(out as Record<string, unknown>)[k] = v
      }
    }
  }
  return out
}

/** Code over environment over file over defaults (spec §3.1), validated, every problem reported at once. */
export function loadConfig(
  overrides: ConfigOverrides = {},
  options: LoadOptions = {},
): QuilletConfig {
  const env = options.env ?? process.env
  const cwd = options.cwd ?? process.cwd()
  const file = findConfigFile(cwd, env)
  const fromFile = file ? readConfigFile(file, env) : {}
  const problems: string[] = []
  // A `true`, a string or a list would otherwise read as no setting at all, silently.
  if ('fallback' in fromFile && !isObject(fromFile.fallback)) {
    problems.push('fallback must be an object of stale, backoff and snapshot')
    delete fromFile.fallback
  }
  // The file is found by walking up from `cwd`, so a path written in it is the
  // file's own: relative to its directory, whatever directory the process starts in.
  const snapshot = fromFile.fallback?.snapshot
  if (file && typeof snapshot === 'string' && snapshot)
    fromFile.fallback = { ...fromFile.fallback, snapshot: resolve(dirname(file), snapshot) }
  const merged = merge(
    {
      refs: DEFAULTS.refs,
      cache: DEFAULTS.cache,
      assets: DEFAULTS.assets,
      retry: DEFAULTS.retry,
      timeout: DEFAULTS.timeout,
      fallback: DEFAULTS.fallback,
    },
    fromFile,
    fromEnv(env),
    overrides,
  )

  const missing: string[] = []
  if (!merged.apiUrl) missing.push('apiUrl (QUILLET_API_URL)')
  if (!merged.project) missing.push('project (QUILLET_PROJECT)')
  if (!merged.env) missing.push('env (QUILLET_ENV)')
  if (options.requireKey !== false) {
    if (!merged.key?.id) missing.push('key.id (QUILLET_KEY_ID)')
    if (!merged.key?.secret) missing.push('key.secret (QUILLET_KEY_SECRET)')
  }
  if (missing.length) {
    problems.push(
      `missing: ${missing.join(', ')} — set those variables, or put apiUrl, project and env in the config file`,
    )
  }

  // The value is never printed: a mistyped `${…}` could have made it a secret.
  const where = file ? `check ${file}` : 'check QUILLET_API_URL or the quillet() call'
  if (merged.apiUrl && !/^https?:\/\/[^/?#]+$/.test(merged.apiUrl.replace(/\/+$/, ''))) {
    problems.push(`apiUrl must be an origin like https://cms.example.com — ${where}`)
  }
  if (merged.project && !SLUG.test(merged.project))
    problems.push(
      `project must be a slug of lowercase letters, digits and dashes, got "${merged.project}"`,
    )
  if (merged.env && !SLUG.test(merged.env))
    problems.push(`env must be a slug of lowercase letters, digits and dashes, got "${merged.env}"`)
  const refs = merged.refs ?? DEFAULTS.refs
  if (!Number.isInteger(refs) || refs < 0 || refs > 5)
    problems.push(`refs must be an integer from 0 to 5, got ${refs}`)
  const cache = { ...DEFAULTS.cache, ...merged.cache }
  if (!(cache.ttl >= 0)) problems.push(`cache.ttl must be zero or more seconds, got ${cache.ttl}`)
  const assets: AssetsConfig = { ...DEFAULTS.assets, ...merged.assets }
  if (assets.mode !== 'proxy' && assets.mode !== 'signed')
    problems.push(`assets.mode must be proxy or signed, got "${assets.mode}"`)
  if (!/^\/[^?#]*[^/?#]$/.test(assets.path) && assets.path !== '/')
    problems.push(`assets.path must start with / and not end with one, got "${assets.path}"`)
  if (!Number.isInteger(assets.maxAge) || assets.maxAge < 0)
    problems.push(`assets.maxAge must be zero or more seconds, got ${assets.maxAge}`)
  for (const k of Object.keys(merged.assets ?? {}))
    if (!ASSET_KEYS.has(k)) problems.push(`assets.${k} is not an option`)
  const retry = { ...DEFAULTS.retry, ...merged.retry }
  if (!Number.isInteger(retry.attempts) || retry.attempts < 0)
    problems.push(`retry.attempts must be zero or more, got ${retry.attempts}`)
  const timeout = merged.timeout ?? DEFAULTS.timeout
  if (typeof timeout !== 'number' || !Number.isFinite(timeout) || timeout < 0)
    problems.push(`timeout must be zero or more seconds, got ${timeout}`)
  const fallback = { ...DEFAULTS.fallback, ...merged.fallback }
  if (typeof fallback.stale !== 'boolean')
    problems.push(`fallback.stale must be true or false, got ${fallback.stale}`)
  if (
    typeof fallback.backoff !== 'number' ||
    !Number.isFinite(fallback.backoff) ||
    fallback.backoff < 0
  )
    problems.push(`fallback.backoff must be zero or more seconds, got ${fallback.backoff}`)
  if (
    fallback.snapshot !== undefined &&
    (typeof fallback.snapshot !== 'string' || !fallback.snapshot)
  )
    problems.push('fallback.snapshot must be the path of a snapshot file')
  for (const k of Object.keys(merged.fallback ?? {}))
    if (!FALLBACK_KEYS.has(k)) problems.push(`fallback.${k} is not an option`)
  if (merged.onFallback !== undefined && typeof merged.onFallback !== 'function')
    problems.push('onFallback must be a function')

  if (problems.length) {
    throw new ConfigError(`Quillet configuration is not usable — ${problems.join('; ')}`, {
      file: file ?? null,
      problems,
    })
  }

  const config: QuilletConfig = {
    apiUrl: merged.apiUrl!.replace(/\/+$/, ''),
    project: merged.project!,
    env: merged.env!,
    key: { id: merged.key?.id ?? '', secret: merged.key?.secret ?? '' },
    refs,
    cache,
    assets,
    retry,
    timeout,
    fallback,
  }
  if (merged.locale) config.locale = merged.locale
  if (merged.onFallback) config.onFallback = merged.onFallback
  if (merged.fetch) config.fetch = merged.fetch
  return config
}
