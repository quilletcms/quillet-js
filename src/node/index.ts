import { createClient, type QuilletClient } from '../core/client.js'
import { loadConfig, type ConfigOverrides, type LoadOptions } from './config.js'

/** A client from the config file and the environment (spec §3): `createClient(loadConfig(...))`. */
export function quillet(overrides: ConfigOverrides = {}, options: LoadOptions = {}): QuilletClient {
  return createClient(loadConfig(overrides, options))
}

export { CONFIG_FILES, findConfigFile, fromEnv, loadConfig, readConfigFile } from './config.js'
export type { ConfigOverrides, LoadOptions } from './config.js'
export { ETAG_HEADER_PREFIX, generateTypes } from './typegen.js'
export type { GenerateTypesOptions } from './typegen.js'
export { nodeAssetListener } from './listener.js'
