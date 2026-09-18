import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { basicAuth } from '../core/auth.js'
import { ConfigError, errorFromResponse } from '../core/errors.js'
import type { QuilletConfig } from '../core/types.js'
import { loadConfig } from './config.js'

export const ETAG_HEADER_PREFIX = '// quillet-types etag: '

export interface GenerateTypesOptions {
  /** Where to write the `.d.ts`. */
  out: string
  /** Type the drafts rather than the published versions. */
  draft?: boolean
  cwd?: string
  env?: NodeJS.ProcessEnv
  fetch?: typeof fetch
  /** Skip config loading and use these. */
  config?: Pick<QuilletConfig, 'apiUrl' | 'project' | 'env'>
}

/** The header, and the secret alongside it so an error can be scrubbed of it. */
function managementAuth(env: NodeJS.ProcessEnv): { authorization: string; secret: string } {
  const raw = env.QUILLET_MANAGEMENT_KEY
  const at = raw?.indexOf(':') ?? -1
  if (!raw || at <= 0 || at === raw.length - 1) {
    throw new ConfigError(
      'Type generation needs QUILLET_MANAGEMENT_KEY set to "keyId:secret" of a cli key that holds content:read. It reads the management API, which a delivery key cannot.',
    )
  }
  const secret = raw.slice(at + 1)
  return { authorization: basicAuth(raw.slice(0, at), secret), secret }
}

/** Spec §7.1: `GET …/types` with the management key, written only when it changed. */
export async function generateTypes(
  options: GenerateTypesOptions,
): Promise<{ changed: boolean; out: string }> {
  const env = options.env ?? process.env
  const fetchImpl = options.fetch ?? globalThis.fetch
  const config = options.config ?? loadConfig({}, { cwd: options.cwd, env, requireKey: false })
  const { authorization, secret } = managementAuth(env)
  const out = resolve(options.cwd ?? process.cwd(), options.out)

  const url = new URL(
    `${config.apiUrl.replace(/\/+$/, '')}/api/v1/projects/${config.project}/envs/${config.env}/types`,
  )
  if (options.draft) url.searchParams.set('draft', '1')

  const headers: Record<string, string> = { authorization, accept: 'text/plain' }
  if (existsSync(out)) {
    const firstLine = readFileSync(out, 'utf8').split('\n', 1)[0] ?? ''
    const etag = firstLine.startsWith(ETAG_HEADER_PREFIX)
      ? firstLine.slice(ETAG_HEADER_PREFIX.length).trim()
      : ''
    if (etag) headers['if-none-match'] = etag
  }

  const res = await fetchImpl(url, { headers })
  if (res.status === 304) return { changed: false, out }
  if (!res.ok) throw await errorFromResponse(res, secret)
  const body = await res.text()
  const etag = res.headers.get('etag') ?? ''
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, `${ETAG_HEADER_PREFIX}${etag}\n${body}`)
  return { changed: true, out }
}
