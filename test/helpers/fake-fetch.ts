/** A `fetch` that records what was asked and answers from a handler. */
export interface RecordedCall {
  url: string
  method: string
  headers: Headers
  init: RequestInit
}

export function fakeFetch(handler: (url: URL, init: RequestInit) => Response | Promise<Response>) {
  const calls: RecordedCall[] = []
  const fetchImpl = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const url = new URL(href)
    calls.push({
      url: url.href,
      method: (init.method ?? 'GET').toUpperCase(),
      headers: new Headers(init.headers),
      init,
    })
    return handler(url, init)
  }) as typeof fetch
  return { fetch: fetchImpl, calls }
}

export function jsonResponse(
  body: unknown,
  init: { status?: number; headers?: Record<string, string> } = {},
) {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: { 'content-type': 'application/json', ...init.headers },
  })
}

/** A queue of answers, consumed in order; the last one repeats. */
export function sequence(...responses: Array<() => Response>) {
  let i = 0
  return () => responses[Math.min(i++, responses.length - 1)]()
}

/** A handler standing in for a CMS that cannot be reached: it throws as `fetch` does. */
export function down(): never {
  throw new TypeError('fetch failed')
}
