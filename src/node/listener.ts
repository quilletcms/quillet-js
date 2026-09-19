import type { IncomingMessage, ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream as NodeReadableStream } from 'node:stream/web'
import { createAssetHandler } from '../core/asset-handler.js'
import type { Transport } from '../core/types.js'

/** `createAssetHandler` as a plain `http` request listener, for `http.createServer` or Express. */
export function nodeAssetListener(
  source: Transport,
): (req: IncomingMessage, res: ServerResponse) => void {
  const handle = createAssetHandler(source)
  return (req, res) => {
    // Before anything is built from the request. Node's parser accepts methods the
    // Fetch `Request` constructor refuses (TRACE), and under a plain
    // `http.createServer` a throw here is an uncaught exception that ends the
    // process — one unauthenticated request. The handler would answer 405 to these
    // anyway; this answers it first.
    const method = req.method ?? 'GET'
    if (method !== 'GET' && method !== 'HEAD') {
      res.statusCode = 405
      res.setHeader('allow', 'GET, HEAD')
      // Every reply the handler builds itself is `no-store`; these two are replies
      // it would have built, so a cache must not keep them either.
      res.setHeader('cache-control', 'no-store')
      res.end()
      return
    }
    let request: Request
    try {
      const headers = new Headers()
      for (const [name, value] of Object.entries(req.headers)) {
        if (typeof value === 'string') headers.set(name, value)
        else if (Array.isArray(value)) headers.set(name, value.join(', '))
      }
      // A fixed origin: the handler reads only the path and the query, and `Host`
      // is whatever the client chose to send — including something no URL holds.
      request = new Request(`http://localhost${req.url ?? '/'}`, { method, headers })
    } catch {
      res.statusCode = 400
      res.setHeader('cache-control', 'no-store')
      res.end()
      return
    }
    handle(request)
      .then(async (response) => {
        res.statusCode = response.status
        response.headers.forEach((value, name) => res.setHeader(name, value))
        if (response.body === null) {
          res.end()
          return
        }
        await pipeline(Readable.fromWeb(response.body as NodeReadableStream), res)
      })
      .catch(() => {
        if (!res.headersSent) res.statusCode = 502
        res.end()
      })
  }
}
