import { JSDOM } from 'jsdom'

export function extractLinks(html: string, baseUrl: string): string[] {
  const dom = new JSDOM(html, { url: baseUrl })
  const base = new URL(baseUrl)
  const seen = new Set<string>()
  const links: string[] = []

  for (const anchor of dom.window.document.querySelectorAll('a[href]')) {
    const href = anchor.getAttribute('href')
    if (!href) continue

    // Skip fragment-only links
    if (href.startsWith('#')) continue

    let resolved: URL
    try {
      resolved = new URL(href, baseUrl)
    } catch {
      continue
    }

    // Only http/https
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') continue

    // Same origin only
    if (resolved.origin !== base.origin) continue

    // Strip fragment for deduplication and comparison
    resolved.hash = ''
    const normalized = resolved.toString()

    if (!seen.has(normalized)) {
      seen.add(normalized)
      links.push(normalized)
    }
  }

  return links
}

export interface FetchSuccess {
  html: string
  url: string
}

export interface FetchError {
  error: string
  url: string
}

export type CrawlResult = FetchSuccess | FetchError

export async function* crawl(
  seedUrls: string[],
  options: {
    depth: number
    fetchPage: (url: string) => Promise<FetchSuccess>
  },
): AsyncGenerator<CrawlResult> {
  const visited = new Set<string>()

  // Initialize queue with seed URLs at depth 0
  let currentQueue: string[] = []
  for (const url of seedUrls) {
    const normalized = normalizeUrl(url)
    if (!visited.has(normalized)) {
      visited.add(normalized)
      currentQueue.push(url)
    }
  }

  for (let currentDepth = 0; currentQueue.length > 0; currentDepth++) {
    const nextQueue: string[] = []

    for (const url of currentQueue) {
      let result: FetchSuccess
      try {
        result = await options.fetchPage(url)
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        yield { error: message, url }
        continue
      }

      yield result

      // Extract links for next depth level if we haven't hit the limit
      if (currentDepth < options.depth) {
        for (const link of extractLinks(result.html, result.url)) {
          const normalized = normalizeUrl(link)
          if (!visited.has(normalized)) {
            visited.add(normalized)
            nextQueue.push(link)
          }
        }
      }
    }

    if (currentDepth >= options.depth) break
    currentQueue = nextQueue
  }
}

function normalizeUrl(url: string): string {
  try {
    const u = new URL(url)
    u.hash = ''
    return u.toString()
  } catch {
    return url
  }
}
