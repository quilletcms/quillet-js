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
    const headers = new Headers()
    for (const [name, value] of Object.entries(req.headers)) {
      if (typeof value === 'string') headers.set(name, value)
      else if (Array.isArray(value)) headers.set(name, value.join(', '))
    }
    const request = new Request(`http://${req.headers.host ?? 'localhost'}${req.url ?? '/'}`, {
      method: req.method ?? 'GET',
      headers,
    })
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
