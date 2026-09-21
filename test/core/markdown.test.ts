import { describe, expect, it } from 'vitest'
import { headingSlug, headingSlugs, renderMarkdown } from '../../src/core/markdown.js'
import vector from '../fixtures/heading-slugs.json' with { type: 'json' }

describe('renderMarkdown', () => {
  it('renders CommonMark and GFM', async () => {
    const html = await renderMarkdown(
      '# Hi\n\nHello **you**\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n- [x] done\n',
    )
    expect(html).toContain('<h1>Hi</h1>')
    expect(html).toContain('<p>Hello <strong>you</strong></p>')
    expect(html).toContain('<table>')
    expect(html).toContain('<td>1</td>')
    expect(html).toContain('type="checkbox"')
  })

  it('strips raw html by default, so an interpolated value cannot inject markup', async () => {
    const html = await renderMarkdown(
      'before <script>alert(1)</script> <b onclick="x()">bold</b> after',
    )
    expect(html).not.toContain('<script')
    expect(html).not.toContain('onclick')
    expect(html).toContain('before')
    expect(html).toContain('after')
  })

  it('keeps raw html when allowed', async () => {
    const html = await renderMarkdown('a <b>bold</b> b', { allowHtml: true })
    expect(html).toContain('<b>bold</b>')
  })

  it('renders links and code', async () => {
    const html = await renderMarkdown('[Quillet](https://quillet.dev) and `code`')
    expect(html).toContain('<a href="https://quillet.dev">Quillet</a>')
    expect(html).toContain('<code>code</code>')
  })
})

/**
 * The same file `quillet-cms/apps/api/test/fixtures/heading-slugs.json` holds,
 * byte for byte.
 *
 * The CMS predicts the anchor it indexes and this package renders the `id` the
 * anchor points at. They have to produce the same string for the same heading
 * or every deep link in every search answer is broken — silently, and for
 * exactly the headings whose text has punctuation in it.
 */
describe('headingSlug', () => {
  it.each(vector.pairs)('slugs $text', ({ text, slug }) => {
    expect(headingSlug(text)).toBe(slug)
  })

  it('never answers an empty string', () => {
    expect(headingSlug('—')).toBe('section')
    expect(headingSlug('')).toBe('section')
  })
})

describe('headingSlugs', () => {
  it('suffixes duplicates in document order', () => {
    expect(headingSlugs(vector.duplicates.texts)).toEqual(vector.duplicates.slugs)
  })
})

describe('renderMarkdown headingIds', () => {
  const md =
    '# Title\n\n## Promoting an Environment\n\nBody.\n\n### CI/CD\n\nMore.\n\n## Promoting an Environment\n\nAgain.'

  it('emits no ids by default, so no existing consumer’s HTML moves', async () => {
    const html = await renderMarkdown(md)
    expect(html).not.toContain('id=')
  })

  it('puts the shared slug on h2 and h3 when asked, with duplicates suffixed', async () => {
    const html = await renderMarkdown(md, { headingIds: true })
    expect(html).toContain('<h2 id="promoting-an-environment">')
    expect(html).toContain('<h3 id="cicd">')
    expect(html).toContain('<h2 id="promoting-an-environment-1">')
    // The page's own heading is the page, and its anchor is the document.
    expect(html).toContain('<h1>Title</h1>')
  })

  it('still sanitises with ids on', async () => {
    const html = await renderMarkdown('## Hi\n\n<script>alert(1)</script>', { headingIds: true })
    expect(html).not.toContain('<script>')
  })

  it('ids only the top-level heading, not one quoted ahead of it, mirroring the CMS boundary rule', async () => {
    const html = await renderMarkdown('> ## Overview\n\n## Overview\n\nBody.', { headingIds: true })
    // The quoted heading consumes no slug: the real one is plain `#overview`, not `#overview-1`.
    expect(html).toContain('<h2 id="overview">Overview</h2>')
    expect(html).not.toContain('id="overview-1"')
  })

  it('leaves a heading nested in a list item without an id', async () => {
    const html = await renderMarkdown('- ## Overview\n\nBody.', { headingIds: true })
    expect(html).not.toContain('id=')
  })
})
