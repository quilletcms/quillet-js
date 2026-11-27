import { isAsset } from './body.js'
import { MissingVariableError } from './errors.js'
import type { Document } from './types.js'

export type VarValue = string | number | boolean
export interface Vars {
  [name: string]: VarValue | Vars
}
/** What an unknown name becomes: left as written, removed, or an error. */
export type Missing = 'keep' | 'empty' | 'throw'

export interface InterpolateOptions {
  missing?: Missing
  /** For the error message only. */
  key?: string
  path?: string
}

/**
 * `\{{` (escaped, first alternative) or `{{ name.path }}` (second). Names are
 * letters, digits and underscores, dot-separated, and nothing else — spec §6.1.
 */
const PLACEHOLDER = /\\\{\{|\{\{\s*([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*)\s*\}\}/g

function lookup(vars: Vars, name: string): VarValue | undefined {
  let current: VarValue | Vars | undefined = vars
  for (const part of name.split('.')) {
    // `typeof null` is 'object', so null is ruled out on its own: a null step along
    // the path is a missing variable for the caller's policy, never a crash.
    if (current === null || current === undefined || typeof current !== 'object') return undefined
    current = current[part]
  }
  // A null leaf needs no extra test here — `typeof null === 'object'` already answers undefined.
  return current === undefined || typeof current === 'object' ? undefined : current
}

/** `hello {{ user_name }}!` with `{ user_name: 'Iegor' }` is `hello Iegor!`. */
export function interpolate(text: string, vars: Vars, options: InterpolateOptions = {}): string {
  const missing = options.missing ?? 'keep'
  return text.replace(PLACEHOLDER, (match: string, name: string | undefined) => {
    if (name === undefined) return '{{'
    const value = lookup(vars, name)
    if (value !== undefined) return String(value)
    if (missing === 'keep') return match
    if (missing === 'empty') return ''
    throw new MissingVariableError(name, { key: options.key, path: options.path })
  })
}

/**
 * Interpolation over any delivered value: every string at any depth, never the
 * fields of an inlined asset. `options.path` is where the value sits, so an error
 * names the path from there. Returns a new value.
 */
export function interpolateValue<T>(value: T, vars: Vars, options: InterpolateOptions = {}): T {
  const apply = (value: unknown, path: string): unknown => {
    if (typeof value === 'string') return interpolate(value, vars, { ...options, path })
    if (isAsset(value)) return value
    if (Array.isArray(value))
      return value.map((v, i) => apply(v, path ? `${path}.${i}` : String(i)))
    if (value && typeof value === 'object') {
      return Object.fromEntries(
        Object.entries(value as Record<string, unknown>).map(([k, v]) => [
          k,
          apply(v, path ? `${path}.${k}` : k),
        ]),
      )
    }
    return value
  }
  return apply(value, options.path ?? '') as T
}

/**
 * Interpolation over a whole delivered document: the body string of an `md` or
 * `text` document, every string at any depth of a `json` one. Never `_meta`,
 * never the fields of an inlined asset. Returns a new document.
 */
export function applyVars<T>(
  document: Document<T>,
  vars: Vars,
  options: { missing?: Missing } = {},
): Document<T> {
  return {
    ...document,
    content: interpolateValue(document.content, vars, {
      missing: options.missing,
      key: document.key,
    }),
  }
}
