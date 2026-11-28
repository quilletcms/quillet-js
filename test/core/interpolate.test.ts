import { describe, expect, it } from 'vitest'
import { MissingVariableError } from '../../src/core/errors.js'
import { applyVars, interpolate, interpolateValue, type Vars } from '../../src/core/interpolate.js'
import type { Document } from '../../src/core/types.js'
import fixture from '../fixtures/document.json' with { type: 'json' }

describe('interpolate', () => {
  it('replaces placeholders, with or without inner whitespace', () => {
    expect(interpolate('hello {{user_name}}!', { user_name: 'Iegor' })).toBe('hello Iegor!')
    expect(interpolate('hello {{  user_name }}!', { user_name: 'Iegor' })).toBe('hello Iegor!')
  })
  it('walks dotted paths and stringifies numbers and booleans', () => {
    expect(
      interpolate('{{ user.name }} is {{ user.age }}, {{ ok }}', {
        user: { name: 'A', age: 3 },
        ok: true,
      }),
    ).toBe('A is 3, true')
  })
  it('treats an object value or an unknown name as missing', () => {
    expect(interpolate('{{ user }}', { user: { name: 'A' } })).toBe('{{ user }}')
    expect(interpolate('a {{ nope }} b', {})).toBe('a {{ nope }} b')
    expect(interpolate('a {{ nope }} b', {}, { missing: 'empty' })).toBe('a  b')
    expect(() =>
      interpolate('a {{ nope }} b', {}, { missing: 'throw', key: 'k', path: 'p' }),
    ).toThrow(MissingVariableError)
    try {
      interpolate('{{ nope }}', {}, { missing: 'throw', key: 'landing/hero', path: 'title' })
    } catch (e) {
      expect(e).toMatchObject({
        variable: 'nope',
        key: 'landing/hero',
        path: 'title',
        code: 'missing_variable',
      })
      expect((e as Error).message).toBe('Variable {{ nope }} is not set (landing/hero at title)')
    }
  })
  it('treats a null value on the path as missing instead of crashing', () => {
    const vars = { user: null } as unknown as Vars
    expect(interpolate('{{ user.name }}', vars)).toBe('{{ user.name }}')
    expect(interpolate('{{ user }}', vars)).toBe('{{ user }}')
    expect(() => interpolate('{{ user.name }}', vars, { missing: 'throw' })).toThrow(
      MissingVariableError,
    )
  })
  it('keeps an escaped brace pair literal and leaves malformed placeholders alone', () => {
    expect(interpolate('use \\{{ name }} literally', { name: 'x' })).toBe(
      'use {{ name }} literally',
    )
    expect(interpolate('{{ 1bad }} {{ a-b }} {{ }}', { a: 'x' })).toBe('{{ 1bad }} {{ a-b }} {{ }}')
  })
})

describe('applyVars', () => {
  const doc = fixture as unknown as Document<Record<string, unknown>>

  it('rewrites every string in a json body, including inside blocks, and leaves assets and _meta alone', () => {
    const out = applyVars(doc, { user: { name: 'Iegor' }, user_name: 'Iegor' })
    expect(out.content.title).toBe('Hallo Iegor')
    expect((out.content.blocks as Array<{ body: string }>)[0].body).toBe('Hi Iegor!')
    expect(out.content.image).toEqual(doc.content.image)
    expect(out.content.cta).toEqual({ $ref: 'components/cta' })
    expect(out._meta).toBe(doc._meta)
    expect(doc.content.title).toBe('Hallo {{ user.name }}')
  })

  it('rewrites the body string of md and text documents', () => {
    const md: Document<string> = { ...doc, type: 'md', content: '# Hi {{ name }}' }
    expect(applyVars(md, { name: 'there' }).content).toBe('# Hi there')
  })

  it('names the document and path when told to throw', () => {
    expect(() => applyVars(doc, {}, { missing: 'throw' })).toThrow(
      expect.objectContaining({ key: 'landing/hero', path: 'title', variable: 'user.name' }),
    )
  })

  it('interpolateValue walks any value and reports paths from where it starts', () => {
    expect(interpolateValue({ a: ['x {{ n }}'], b: null }, { n: 1 })).toEqual({
      a: ['x 1'],
      b: null,
    })
    expect(() => interpolateValue({ a: ['{{ m }}'] }, {}, { missing: 'throw', key: 'k' })).toThrow(
      expect.objectContaining({ variable: 'm', key: 'k', path: 'a.0' }),
    )
  })
})
