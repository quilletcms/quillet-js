import { toString as mdastToString } from 'mdast-util-to-string'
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

/** An mdast node, in the shape the slug pass walks. */
interface MdastNode {
  type: string
  depth?: number
  children?: MdastNode[]
}

/** An hast element, in the shape the id pass walks. */
interface HastNode {
  type: string
  tagName?: string
  properties?: Record<string, unknown>
  children?: HastNode[]
}

/** The run's file, in the one shape the two passes use to speak to each other. */
interface RunFile {
  data: Record<string, unknown>
}

/** Where the Markdown pass leaves this run's slugs for the HTML pass to spend. */
const SLUGS = 'quilletHeadingSlugs'

/**
 * A heading that opens a section, which is the CMS's rule verbatim
 * (`isBoundary` in `quillet-cms/apps/api/src/search/extract/markdown.ts`).
 *
 * An `h1` is the page, and its anchor is the document; an `h4` and below is
 * not in a site's table of contents, so an anchor at one points at a place the
 * reader's page has no entry for.
 */
function isBoundary(node: MdastNode): boolean {
  return node.type === 'heading' && (node.depth === 2 || node.depth === 3)
}

/**
 * A remark plugin that computes this document's slugs from the **Markdown**.
 *
 * The text a slug is taken from is the mdast heading's, read exactly as the
 * CMS reads it when it indexes the page: `mdast-util-to-string` with image alt
 * text left out. Reading it off the rendered HTML instead — which is what this
 * file used to do — is a *second* definition of "the heading's text", and the
 * two disagree wherever the two trees do. A footnote reference is nothing in
 * Markdown and the digit `1` on the page, so `## Heading[^1]` followed by
 * `## Heading` slugged to `heading1`, `heading` here and `heading`,
 * `heading-1` there. Raw HTML goes the other way: `## A <b>x</b> B` is
 * `a-x-b` on the page and `a-bxb-b` in Markdown, because an mdast `html` node
 * carries its own characters. Either disagreement moves an id off the anchor
 * the CMS already indexed, silently, for exactly the headings nobody thinks to
 * try. There is one definition now, and it is the CMS's.
 *
 * Whitespace is collapsed first, because that is the shape §4.2 defines the
 * slug over and the shape the CMS's `collapse` hands `headingSlug`.
 *
 * Only the root's own children are considered, and that too is the CMS's rule:
 * a heading quoted in a blockquote or nested in a list item is no section
 * boundary there, so it takes no id here and consumes no slot in the
 * duplicate-suffix sequence — otherwise a quoted `## Overview` ahead of a real
 * one would steal `#overview` and leave the CMS's predicted anchor pointing at
 * the wrong heading.
 */
function headingSlugPlugin() {
  return (tree: MdastNode, file: RunFile): void => {
    const texts = (tree.children ?? [])
      .filter(isBoundary)
      .map((node) => mdastToString(node, { includeImageAlt: false }).replace(/\s+/gu, ' ').trim())
    file.data[SLUGS] = headingSlugs(texts)
  }
}

/**
 * A rehype plugin that spends those slugs on the top-level `h2`s and `h3`s.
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
 * The i-th top-level heading gets the i-th slug: `remark-rehype` maps the
 * mdast root's children to the hast root's children one-to-one, and the
 * sanitizer keeps an element where it found it, so the two lists are the same
 * headings in the same order. Position is all that is matched on — the text is
 * never re-read here, since re-reading it is the bug. If the counts ever
 * disagree the run has an assumption wrong, and the pass leaves the document
 * alone: a page with no ids loses its deep links, while a page with *shifted*
 * ids sends every reader who follows one to the wrong section.
 */
function headingIdPlugin() {
  return (tree: HastNode, file: RunFile): void => {
    const slugs = file.data[SLUGS] as string[] | undefined
    const headings = (tree.children ?? []).filter(
      (node) => node.tagName === 'h2' || node.tagName === 'h3',
    )
    if (!slugs || slugs.length !== headings.length) return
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
  const parsed = unified().use(remarkParse).use(remarkGfm)
  const base = options.headingIds ? parsed.use(headingSlugPlugin) : parsed
  const html = options.allowHtml
    ? base.use(remarkRehype, { allowDangerousHtml: true })
    : base.use(remarkRehype).use(rehypeSanitize, defaultSchema)
  const withIds = options.headingIds ? html.use(headingIdPlugin) : html
  const file = options.allowHtml
    ? await withIds.use(rehypeStringify, { allowDangerousHtml: true }).process(markdown)
    : await withIds.use(rehypeStringify).process(markdown)
  return String(file)
}
