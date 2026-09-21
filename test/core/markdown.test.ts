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

describe('renderMarkdown resolveAssetUrl', () => {
  const id = 'a2b3c4d5e6f7g2h3i4j5k6l7m2'
  const ref = `/d/v1/acme-main/assets/${id}`
  const resolve = ({ id }: { id: string }) => `/media/${id}`

  it('rewrites an image', async () => {
    const html = await renderMarkdown(`![Hero](${ref})`, { resolveAssetUrl: resolve })
    expect(html).toContain(`<img src="/media/${id}" alt="Hero">`)
  })

  it('rewrites a link', async () => {
    const html = await renderMarkdown(`[The brochure](${ref})`, { resolveAssetUrl: resolve })
    expect(html).toContain(`<a href="/media/${id}">The brochure</a>`)
  })

  it('rewrites a definition, so every reference to it moves with it', async () => {
    const html = await renderMarkdown(`![Hero][hero] and [again][hero]\n\n[hero]: ${ref}\n`, {
      resolveAssetUrl: resolve,
    })
    expect(html).toContain(`<img src="/media/${id}" alt="Hero">`)
    expect(html).toContain(`<a href="/media/${id}">again</a>`)
  })

  it('keeps the query, which is the CMS’s rendition contract and not the resolver’s business', async () => {
    const html = await renderMarkdown(`![Hero](${ref}?w=640&f=webp)`, {
      resolveAssetUrl: resolve,
    })
    expect(html).toContain(`src="/media/${id}?w=640&#x26;f=webp"`)
  })

  it('hands the resolver the id and the path without the query', async () => {
    const seen: { id: string; path: string }[] = []
    await renderMarkdown(`![Hero](${ref}?w=640)`, {
      resolveAssetUrl: (r) => {
        seen.push(r)
        return `/media/${r.id}`
      },
    })
    expect(seen).toEqual([{ id, path: ref }])
  })

  it('leaves an absolute URL and any other path alone', async () => {
    const md = [
      `[Quillet](https://quillet.dev${ref})`,
      '![Local](/images/hero.png)',
      `![No id](/d/v1/acme-main/assets/not-an-id)`,
      `![Too deep](/d/v1/acme/main/assets/${id})`,
      `![Content](/d/v1/acme-main/content/${id})`,
    ].join('\n\n')
    const html = await renderMarkdown(md, { resolveAssetUrl: resolve })
    expect(html).not.toContain('/media/')
    expect(html).toContain(`href="https://quillet.dev${ref}"`)
    expect(html).toContain('src="/images/hero.png"')
  })

  it('survives the sanitizer whether the answer is a CMS URL or a site path', async () => {
    const absolute = await renderMarkdown(`![Hero](${ref})`, {
      resolveAssetUrl: (r) => `https://cms.test${r.path}`,
    })
    expect(absolute).toContain(`src="https://cms.test${ref}"`)
    const relative = await renderMarkdown(`![Hero](${ref})`, { resolveAssetUrl: resolve })
    expect(relative).toContain(`src="/media/${id}"`)
  })

  it('renders exactly as before when no resolver is given', async () => {
    const md = `![Hero](${ref}?w=640)\n\n## Heading\n\n[Quillet](https://quillet.dev)\n`
    expect(await renderMarkdown(md)).toBe(
      '<p><img src="/d/v1/acme-main/assets/a2b3c4d5e6f7g2h3i4j5k6l7m2?w=640" alt="Hero"></p>\n' +
        '<h2>Heading</h2>\n' +
        '<p><a href="https://quillet.dev">Quillet</a></p>',
    )
  })

  it('leaves the heading ids alone, which are still the CMS’s', async () => {
    const html = await renderMarkdown(`## Logo ![alt](${ref}) here\n\nBody.`, {
      headingIds: true,
      resolveAssetUrl: resolve,
    })
    expect(html).toContain('<h2 id="logo-here">')
    expect(html).toContain(`src="/media/${id}"`)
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

  /**
   * The id is taken from the heading's *Markdown*, which is the text the CMS
   * indexes — not from the HTML it renders to. The two differ here: a footnote
   * reference is nothing in Markdown and a `1` on the page, so reading the
   * page gave `heading1` and `heading` where the CMS had predicted `heading`
   * and `heading-1`, and every anchor into the second section was broken.
   */
  it('reads a footnote reference as the CMS does — as nothing', async () => {
    const html = await renderMarkdown(
      '## Heading[^1]\n\nBody.\n\n## Heading\n\nMore.\n\n[^1]: A note.\n',
      { headingIds: true },
    )
    expect(html).toContain('<h2 id="heading">')
    expect(html).toContain('<h2 id="heading-1">')
    expect(html).not.toContain('id="heading1"')
  })

  /**
   * And the same disagreement the other way: raw HTML is markup on the page
   * and its own characters in Markdown, so the CMS slugs the tags themselves.
   */
  it('reads raw HTML in a heading as the CMS does — as its own characters', async () => {
    const html = await renderMarkdown('## A <b>x</b> B\n\nBody.', { headingIds: true })
    expect(html).toContain('<h2 id="a-bxb-b">')
  })

  it('leaves image alt text out, as the CMS does', async () => {
    const html = await renderMarkdown('## Logo ![alt](x.png) here\n\nBody.', { headingIds: true })
    expect(html).toContain('<h2 id="logo-here">')
  })

  it.each(vector.pairs)('renders $text with the vector\u2019s own id', async ({ text, slug }) => {
    const html = await renderMarkdown(`## ${text}\n\nBody.`, { headingIds: true })
    expect(html).toContain(`<h2 id="${slug}">`)
  })
})
