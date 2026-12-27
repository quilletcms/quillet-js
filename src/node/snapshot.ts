import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { basicAuth } from '../core/auth.js'
import { ConfigError, errorFromResponse } from '../core/errors.js'
import { byCodeUnit, isObject, snapshotKey } from '../core/fallback.js'
import { assertKey, assertLakeName } from '../core/keys.js'
import { deliveryUrl, readJson, requestWithRetry } from '../core/transport.js'
import { DEFAULTS, type QuilletConfig, type Snapshot } from '../core/types.js'
import type { BinIo } from './bin.js'
import { loadConfig } from './config.js'

/**
 * Reads the snapshot file at `path` for a client of `config`'s project and
 * environment. A relative `path` is resolved against `cwd` (default
 * `process.cwd()`); an absolute one is used as it is. A `fallback.snapshot`
 * written in a config file reaches this already resolved against the
 * directory of that file (`loadConfig` does it), so only a path given in code
 * is taken from `cwd`.
 *
 * Refused with a `ConfigError`, each naming the resolved path: a file that does
 * not exist or cannot be read, one that is not JSON, one whose `format` is not
 * 1, one made for another project or environment, and one whose `entries` is
 * missing or not an object. A client never starts on a snapshot that would
 * answer another site's content.
 */
export function loadSnapshot(
  path: string,
  config: Pick<QuilletConfig, 'project' | 'env'>,
  cwd: string = process.cwd(),
): Snapshot {
  const file = resolve(cwd, path)
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch (cause) {
    throw new ConfigError(
      (cause as NodeJS.ErrnoException).code === 'ENOENT'
        ? `The snapshot at ${file} does not exist.`
        : `The snapshot at ${file} could not be read.`,
    )
  }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new ConfigError(`The snapshot at ${file} is not valid JSON.`)
  }
  if (!isObject(raw) || raw.format !== 1)
    throw new ConfigError(`The snapshot at ${file} is not format 1.`)
  if (raw.project !== config.project || raw.env !== config.env)
    throw new ConfigError(
      `The snapshot at ${file} is for ${raw.project}/${raw.env}, not ${config.project}/${config.env}.`,
    )
  if (!isObject(raw.entries))
    throw new ConfigError(`The snapshot at ${file} has no entries object.`)
  return raw as unknown as Snapshot
}

/** The snapshot `config.fallback.snapshot` names, loaded; null when it names none. */
export function configuredSnapshot(config: QuilletConfig, cwd?: string): Snapshot | null {
  const path = config.fallback?.snapshot
  return path ? loadSnapshot(path, config, cwd) : null
}

/**
 * The file's layout, which any other client writing a snapshot from the same
 * answers follows, so that the bytes match for ordinary content (a client in
 * another language may still write a very small or very large fractional
 * number differently): JSON with a two-space indent and one trailing
 * newline; the top-level keys in the order `format`, `project`, `env`,
 * `createdAt`, `entries`; `entries` sorted by key in code-unit order; every
 * entry the answer's JSON body as parsed, re-serialized as `JSON.stringify`
 * does (non-ASCII characters written as they are, not escaped).
 */
function serializeSnapshot(snapshot: Snapshot): string {
  const entries: Record<string, unknown> = {}
  for (const key of Object.keys(snapshot.entries).sort(byCodeUnit))
    entries[key] = snapshot.entries[key]
  const ordered: Snapshot = {
    format: snapshot.format,
    project: snapshot.project,
    env: snapshot.env,
    createdAt: snapshot.createdAt,
    entries,
  }
  return `${JSON.stringify(ordered, null, 2)}\n`
}

/** What `writeSnapshot` reads and where it writes: the flags of `quillet-sdk snapshot`. */
export interface WriteSnapshotOptions {
  /** Where to write the file, relative to `io.cwd`. */
  out: string
  /** Data lakes to read, by name. */
  lakes: string[]
  /** Document keys to read. */
  keys: string[]
  /** Locales to read each lake and key in; empty means the configured locale, or none. */
  locales: string[]
}

/**
 * What `quillet-sdk snapshot` does: reads each lake and each document key once
 * per locale (a name, key or locale given twice is read once), with the
 * delivery key and the configuration `loadConfig` finds from `io.cwd` (its
 * `refs`, `retry` and `timeout`), and writes the answers as
 * a `Snapshot` for `fallback.snapshot` to name. Each entry is filed under the
 * `snapshotKey` of the URL the client itself would request, so a client on any
 * origin finds it.
 *
 * All or nothing: the reads run one at a time, and the first that fails is
 * thrown before anything is written. The file is written to `<out>.<pid>.tmp`
 * beside it and renamed over `out`, so a reader never sees half a file.
 */
export async function writeSnapshot(
  options: WriteSnapshotOptions,
  io: Pick<BinIo, 'env' | 'cwd' | 'fetch'>,
): Promise<{ entries: number }> {
  if (!options.lakes.length && !options.keys.length)
    throw new ConfigError('A snapshot needs at least one lake or key.')
  options.lakes.forEach(assertLakeName)
  options.keys.forEach(assertKey)
  const config = loadConfig({}, { cwd: io.cwd, env: io.env })
  const fetchImpl = io.fetch ?? globalThis.fetch
  const authorization = basicAuth(config.key.id, config.key.secret)
  const locales = options.locales.length ? options.locales : [config.locale]

  // A Set, so a lake, key or locale named twice is still read once.
  const urls = new Set<string>()
  for (const locale of locales) {
    for (const name of options.lakes) urls.add(deliveryUrl(config, `/lake/${name}`, { locale }))
    for (const key of options.keys)
      urls.add(deliveryUrl(config, `/content/${key}`, { locale, refs: config.refs }))
  }

  const entries: Record<string, unknown> = {}
  for (const url of urls) {
    entries[snapshotKey(new URL(url))] = await requestWithRetry(
      fetchImpl,
      url,
      { method: 'GET', headers: { authorization, accept: 'application/json' } },
      { attempts: config.retry.attempts, timeout: config.timeout ?? DEFAULTS.timeout },
      async (res) => {
        if (!res.ok) throw await errorFromResponse(res, config.key.secret)
        return readJson<unknown>(res, url)
      },
    )
  }

  const text = serializeSnapshot({
    format: 1,
    project: config.project,
    env: config.env,
    createdAt: new Date().toISOString(),
    entries,
  })
  const out = resolve(io.cwd, options.out)
  const temporary = `${out}.${process.pid}.tmp`
  mkdirSync(dirname(out), { recursive: true })
  try {
    writeFileSync(temporary, text)
    renameSync(temporary, out)
  } catch (error) {
    rmSync(temporary, { force: true })
    throw error
  }
  return { entries: Object.keys(entries).length }
}
