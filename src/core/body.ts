import type { InlinedAsset } from './types.js'

/** An asset id: 26 lower-case base32 characters (the CMS's `ASSET_ID_PATTERN`). */
export const ASSET_ID_PATTERN = /^[a-z2-7]{26}$/

/** True for the object delivery writes where a `{ "$asset": … }` pointer stood. */
export function isAsset(value: unknown): value is InlinedAsset {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const v = value as Record<string, unknown>
  return (
    typeof v.id === 'string' &&
    ASSET_ID_PATTERN.test(v.id) &&
    'url' in v &&
    typeof v.mime === 'string' &&
    (v.visibility === 'public' || v.visibility === 'private')
  )
}

/** True for a `{ "$ref": "<key>" }` delivery left as written (`refs=0`, or past the budget). */
export function isRef(value: unknown): value is { $ref: string } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const keys = Object.keys(value)
  return (
    keys.length === 1 && keys[0] === '$ref' && typeof (value as { $ref: unknown }).$ref === 'string'
  )
}

/**
 * Depth-first over a body. The visitor sees every value — the root, each
 * object, each array, each primitive — with its dotted path (`''` for the
 * root, `blocks.0.title` inside). It is called for an asset but never for the
 * asset's fields, so a URL is never mistaken for content.
 */
export function walk(content: unknown, visitor: (value: unknown, path: string) => void): void {
  const visit = (value: unknown, path: string) => {
    visitor(value, path)
    if (isAsset(value)) return
    if (Array.isArray(value)) {
      value.forEach((item, i) => visit(item, path ? `${path}.${i}` : String(i)))
    } else if (value && typeof value === 'object') {
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        visit(v, path ? `${path}.${k}` : k)
      }
    }
  }
  visit(content, '')
}
