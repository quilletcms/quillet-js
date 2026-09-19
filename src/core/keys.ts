import { QuilletError } from './errors.js'

// The CMS's own segment grammar (`apps/api/src/documents/key.util.ts`): dots allowed.
const SEGMENT = '[a-z0-9][a-z0-9._-]*'
/**
 * Delivery serves `_singletons/<name>`; `_index` is a folder's settings, not content.
 * `_schemas/` does parse as a prefix there and lists as empty — nothing can ever be
 * listed under it, so the SDK refuses it outright rather than spend the request.
 */
const SINGLETON = '_singletons/' + SEGMENT

/** A document key: one or more segments joined by `/` (CMS design §4.1). */
export const KEY_PATTERN = new RegExp(`^(?:${SINGLETON}|${SEGMENT}(/${SEGMENT})*)$`)
/** A folder prefix: empty, segments each ending in `/`, or the reserved `_singletons/` alone. */
export const PREFIX_PATTERN = new RegExp(`^(?:_singletons/|(${SEGMENT}/)*)$`)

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
