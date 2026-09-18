import { QuilletError } from './errors.js'

const SEGMENT = '[a-z0-9][a-z0-9_-]*'

/** A document key: one or more segments joined by `/` (CMS design §4.1). */
export const KEY_PATTERN = new RegExp(`^${SEGMENT}(/${SEGMENT})*$`)
/** A folder prefix: empty, or segments each ending in `/`. */
export const PREFIX_PATTERN = new RegExp(`^(${SEGMENT}/)*$`)

export function assertKey(key: string): void {
  if (KEY_PATTERN.test(key)) return
  throw new QuilletError(
    `Not a document key: "${key}". A key is slash-separated segments of lower-case letters, digits, hyphens and underscores, like docs/guides/intro.`,
    { status: 0, code: 'invalid_key' },
  )
}

export function assertPrefix(prefix: string): void {
  if (PREFIX_PATTERN.test(prefix)) return
  throw new QuilletError(
    `Not a folder prefix: "${prefix}". A prefix is empty or ends in a slash, like docs/ or docs/guides/.`,
    { status: 0, code: 'invalid_prefix' },
  )
}
