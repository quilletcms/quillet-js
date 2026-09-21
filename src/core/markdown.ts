import rehypeSanitize, { defaultSchema } from 'rehype-sanitize'
import rehypeStringify from 'rehype-stringify'
import remarkGfm from 'remark-gfm'
import remarkParse from 'remark-parse'
import remarkRehype from 'remark-rehype'
import { unified } from 'unified'

export interface MarkdownOptions {
  /** Keep raw HTML from the source. Off by default, so a variable's value cannot become markup. */
  allowHtml?: boolean
  /**
   * Put an `id` on every top-level `h2` and `h3`, so a search hit's `anchor`
   * has somewhere to land. Only headings at the document's top level get an
   * id — the same headings the CMS indexes as sections — so one quoted in a
   * blockquote or nested in a list item is left alone.
   *
   * **Off by default**, and that is deliberate: turning it on moves the HTML
   * of every page every existing consumer renders, and a default that rewrote
   * output on a patch release would be a breaking change wearing a feature's
   * clothes.
   */
  headingIds?: boolean
}

/**
 * The anchor a heading gets, shared with the CMS (delivery search spec §4.2).
 *
 * The CMS *predicts* this string when it indexes a page, and this package
 * *renders* it — so a search hit's `anchor` is a fragment the rendered page
 * actually has. The two implementations are held together by
 * `test/fixtures/heading-slugs.json`, which is committed byte-identical here
 * and in `quillet-cms/apps/api/test/fixtures/`, and asserted by a test in
 * each.
 *
 * The input is whitespace-collapsed plain text. Letters and digits of any
 * script are kept, so a French heading slugs to a French anchor rather than to
 * a transliteration nobody linked to.
 */
export function headingSlug(text: string): string {
  const slug = text
    .toLowerCase()
    .trim()
    // Everything but letters, digits, whitespace and hyphens is dropped rather
    // than replaced: `Quillet's` is one word, and hyphenating the apostrophe
    // would make it two.
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s/g, '-')
  // A heading that is only punctuation has no slug at all, and an empty
  // fragment is a link to the top of the page rather than to the section.
  return slug || 'section'
}

/**
 * One document's headings, in order, with repeats suffixed `-1`, `-2`, …
 *
 * Document order, because that is the only ordering the renderer and the
 * indexer can agree on without reading each other's minds.
 */
export function headingSlugs(texts: string[]): string[] {
  const seen = new Map<string, number>()
  return texts.map((text) => {
    const base = headingSlug(text)
    const count = seen.get(base) ?? 0
    seen.set(base, count + 1)
    return count === 0 ? base : `${base}-${count}`
  })
}

/** An hast element, in the shape the id pass walks. */
interface HastNode {
  type: string
  tagName?: string
  properties?: Record<string, unknown>
  value?: string
  children?: HastNode[]
}

/** The text of an hast subtree, whitespace-collapsed — what the slug is taken from. */
function textOf(node: HastNode): string {
  if (node.type === 'text') return node.value ?? ''
  return (node.children ?? []).map(textOf).join('')
}

/**
 * A rehype plugin that puts the shared slug on every top-level `h2` and `h3`.
 *
 * Registered *after* `rehype-sanitize` rather than before it, and that is the
 * whole point: the default schema lists `id` under `clobber`, so an id written
 * ahead of the sanitizer comes out as `user-content-promoting-an-environment`
 * — a fragment no CMS anchor and no site's table of contents points at. The
 * value is not a caller's string either: it is `headingSlug`'s output, which
 * is letters, digits and hyphens and nothing else, so nothing markup-shaped
 * can reach an attribute this way.
 *
 * Written here rather than taken from `rehype-slug`, because the algorithm is
 * not `rehype-slug`'s — it is the one the CMS indexes with, and a library's
 * opinion about GitHub's slugger would break every deep link.
 *
 * Only the tree's direct children are considered, not every `h2`/`h3`
 * anywhere in the document: `remark-rehype` maps the mdast root's children to
 * the hast root's children one-to-one, so this is exactly the CMS's
 * `isBoundary` rule (`quillet-cms/apps/api/src/search/extract/markdown.ts`),
 * which walks only `root.children`. A heading quoted in a blockquote or
 * nested in a list item is not a section boundary there either, so it gets no
 * id here and consumes no slot in the duplicate-suffix sequence — otherwise a
 * quoted `## Overview` ahead of a real one would steal `#overview` and leave
 * the CMS's predicted anchor pointing at the wrong heading.
 */
function headingIdPlugin() {
  return (tree: HastNode): void => {
    const headings = (tree.children ?? []).filter(
      (node) => node.tagName === 'h2' || node.tagName === 'h3',
    )
    const slugs = headingSlugs(headings.map((node) => textOf(node).replace(/\s+/gu, ' ').trim()))
    headings.forEach((node, index) => {
      node.properties = { ...(node.properties ?? {}), id: slugs[index] }
    })
  }
}

/**
 * Markdown to HTML through the pipeline the dashboard previews with (spec §6.2):
 * remark with GFM, then rehype with GitHub's sanitize schema unless `allowHtml`.
 */
export async function renderMarkdown(
  markdown: string,
  options: MarkdownOptions = {},
): Promise<string> {
  const base = unified().use(remarkParse).use(remarkGfm)
  const html = options.allowHtml
    ? base.use(remarkRehype, { allowDangerousHtml: true })
    : base.use(remarkRehype).use(rehypeSanitize, defaultSchema)
  const withIds = options.headingIds ? html.use(headingIdPlugin) : html
  const file = options.allowHtml
    ? await withIds.use(rehypeStringify, { allowDangerousHtml: true }).process(markdown)
    : await withIds.use(rehypeStringify).process(markdown)
  return String(file)
}
