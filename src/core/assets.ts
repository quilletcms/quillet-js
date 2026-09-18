import { isAsset } from './body.js'
import type { Asset, AssetsConfig, InlinedAsset } from './types.js'

/** Appends query parameters with `?` or `&` as the URL requires; undefined values are skipped. */
export function appendQuery(
  url: string,
  params: Record<string, string | number | undefined>,
): string {
  const pairs = Object.entries(params)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
  if (pairs.length === 0) return url
  return `${url}${url.includes('?') ? '&' : '?'}${pairs.join('&')}`
}

/** Where the site serves an asset when it proxies it. */
export function proxyPath(assets: AssetsConfig, id: string): string {
  return `${assets.path}/${id}`
}

/** Spec §5.1: decide what a page renders from what the API answered and the configured mode. */
export function toAsset(inlined: InlinedAsset, assets: AssetsConfig): Asset {
  const originUrl = inlined.url
  let url = originUrl
  if (assets.mode === 'proxy' && originUrl !== null) {
    if (inlined.visibility === 'private' || assets.proxyPublic) url = proxyPath(assets, inlined.id)
  }
  return { ...inlined, originUrl, url }
}

/** Every inlined asset in a body becomes an `Asset`; everything else is copied as it is. */
export function convertAssets<T>(content: T, assets: AssetsConfig): T {
  const convert = (value: unknown): unknown => {
    if (isAsset(value)) return 'originUrl' in value ? value : toAsset(value, assets)
    if (Array.isArray(value)) return value.map(convert)
    if (value && typeof value === 'object') {
      return Object.fromEntries(
        Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, convert(v)]),
      )
    }
    return value
  }
  return convert(content) as T
}

/** `asset.url` with `?w=` and `?f=` appended the right way; null stays null. */
export function assetUrl(asset: Asset, options: { w?: number; f?: string } = {}): string | null {
  return asset.url === null ? null : appendQuery(asset.url, { w: options.w, f: options.f })
}

/** The API's own URL: signed for a private file, in either mode (spec §5.2). */
export function signedUrl(asset: Asset): string | null {
  return asset.originUrl
}

/** A `srcset` from the widths the image offers, or the subset asked for. */
export function srcset(asset: Asset, options: { widths?: number[]; format?: string } = {}): string {
  const url = asset.url
  if (url === null) return ''
  const offered = asset.variants?.widths ?? []
  const wanted = options.widths
  const widths = wanted ? offered.filter((w) => wanted.includes(w)) : offered
  if (widths.length === 0) return url
  return widths.map((w) => `${appendQuery(url, { w, f: options.format })} ${w}w`).join(', ')
}
