export interface CacheEntry {
  body: unknown
  etag: string | null
  storedAt: number
}

/**
 * The client's in-memory store (spec §4.3): one entry per request URL, least
 * recently used evicted past the bound. The bound is a constant of the client,
 * not configuration, so a walk over a large environment stays bounded.
 */
export class ResponseCache {
  private readonly entries = new Map<string, CacheEntry>()

  constructor(
    private readonly max = 1000,
    private readonly now: () => number = Date.now,
  ) {}

  get(url: string): CacheEntry | undefined {
    const entry = this.entries.get(url)
    if (!entry) return undefined
    // Re-insert so iteration order is least recent first.
    this.entries.delete(url)
    this.entries.set(url, entry)
    return entry
  }

  set(url: string, body: unknown, etag: string | null): CacheEntry {
    const entry: CacheEntry = { body, etag, storedAt: this.now() }
    this.entries.delete(url)
    this.entries.set(url, entry)
    if (this.entries.size > this.max) {
      const oldest = this.entries.keys().next().value
      if (oldest !== undefined) this.entries.delete(oldest)
    }
    return entry
  }

  isFresh(entry: CacheEntry, ttlSeconds: number): boolean {
    return ttlSeconds > 0 && this.now() - entry.storedAt < ttlSeconds * 1000
  }

  delete(url: string): void {
    this.entries.delete(url)
  }

  deleteWhere(predicate: (url: string) => boolean): void {
    for (const url of [...this.entries.keys()]) if (predicate(url)) this.entries.delete(url)
  }

  clear(): void {
    this.entries.clear()
  }

  get size(): number {
    return this.entries.size
  }
}
