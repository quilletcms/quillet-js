/** The scheme the OpenAPI document names for a key: HTTP basic, `keyId:secret`. */
export function basicAuth(id: string, secret: string): string {
  return `Basic ${btoa(`${id}:${secret}`)}`
}
