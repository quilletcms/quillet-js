import { describe, expect, it } from 'vitest'
import { renderMarkdown } from '../../src/core/markdown.js'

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
