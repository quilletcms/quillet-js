import { createClient, type QuilletClient } from '../core/client.js'
import { loadConfig, type ConfigOverrides, type LoadOptions } from './config.js'
import { configuredSnapshot } from './snapshot.js'

/**
 * A client from the config file and the environment: `createClient(loadConfig(...))`, with the
 * snapshot `fallback.snapshot` names loaded by `loadSnapshot`. A relative path written in a
 * config file is resolved against the directory of that file; one given in code, against
 * `options.cwd`, else the working directory. A snapshot that cannot be used is a `ConfigError`
 * here, not at the first outage.
 */
export function quillet(overrides: ConfigOverrides = {}, options: LoadOptions = {}): QuilletClient {
  const config = loadConfig(overrides, options)
  return createClient(config, { snapshot: configuredSnapshot(config, options.cwd) })
}

export { CONFIG_FILES, findConfigFile, fromEnv, loadConfig, readConfigFile } from './config.js'
export type { ConfigOverrides, LoadOptions } from './config.js'
export { loadSnapshot, writeSnapshot } from './snapshot.js'
export type { WriteSnapshotOptions } from './snapshot.js'
export { ETAG_HEADER_PREFIX, generateTypes } from './typegen.js'
export type { GenerateTypesOptions } from './typegen.js'
export { nodeAssetListener } from './listener.js'
