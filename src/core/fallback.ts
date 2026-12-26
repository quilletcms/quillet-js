import { NetworkError, QuilletError } from './errors.js'

/** `/d/v1/<project>/<env>`, the first one in a path, and what follows it. */
const DELIVERY_ROOT = /\/d\/v1\/[^/]+\/[^/]+(.*)$/

/** Code-unit order, never locale order: the same in every language and on every machine. */
const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

/**
 * The key a read is filed under in a `Snapshot`: the same for the same request
 * whatever the origin, so a snapshot made against one CMS address serves a
 * client configured with another.
 *
 * The rule, exactly:
 *
 * 1. Path. Take the URL's path as it is serialized in the URL, percent-encoded
 *    and never decoded. Find the first occurrence of `/d/v1/` followed by two
 *    non-empty segments (the project and the environment) and keep only what
 *    follows the second of them; if there is no such occurrence, keep the whole
 *    path. A delivery path never needs encoding: keys, prefixes, lake names,
 *    project and environment are lowercase letters, digits, `.`, `_`, `-` and
 *    `/` only. So `/d/v1/acme/main/content/guides/intro` gives
 *    `/content/guides/intro`.
 * 2. Query. Take the query string without its `?` and split it on `&`,
 *    dropping empty pieces. A piece's name is the text before its first `=`
 *    (the whole piece when it has none), its value the text after (empty when
 *    there is none). Name and value are compared in their encoded form, as
 *    the URL holds them, by UTF-16 code unit — which for that ASCII text is the
 *    same as byte order. Sort the pieces by name, then by value, and join them
 *    with `&`, each piece unchanged.
 * 3. Key. The path, then — when at least one piece is left — `?` and the
 *    sorted pieces. There is no `?` when there is none.
 *
 * The encoded form is what this client's URLs carry: each query value is set
 * with `URLSearchParams`, which writes `application/x-www-form-urlencoded` —
 * a space as `+`, every UTF-8 byte other than ASCII letters, digits and
 * `*-._` as `%XX` with upper-case hex (`/` as `%2F`, `,` as `%2C`, `~` as
 * `%7E`, `*` left as it is). Another client must encode its values the same
 * way to read the same keys. `/lake/web?locale=uk-UA` and
 * `/content/guides/intro?refs=3` are two such keys.
 */
export function snapshotKey(url: URL): string {
  const path = DELIVERY_ROOT.exec(url.pathname)?.[1] ?? url.pathname
  const pieces = url.search
    .replace(/^\?/, '')
    .split('&')
    .filter((piece) => piece !== '')
    .map((piece) => {
      const at = piece.indexOf('=')
      return at === -1
        ? { piece, name: piece, value: '' }
        : { piece, name: piece.slice(0, at), value: piece.slice(at + 1) }
    })
    .sort((a, b) => byCodeUnit(a.name, b.name) || byCodeUnit(a.value, b.value))
  return pieces.length ? `${path}?${pieces.map((p) => p.piece).join('&')}` : path
}

/**
 * Whether a failed read means Quillet is down rather than that it answered no:
 * a NetworkError (a TimeoutError among them) or a status of 500 or above, once
 * the retries are spent. A 4xx is an answer.
 */
export function isOutage(error: unknown): error is QuilletError {
  return error instanceof NetworkError || (error instanceof QuilletError && error.status >= 500)
}
