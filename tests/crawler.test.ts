import { describe, it, expect, vi } from 'vitest'
import { extractLinks, crawl, type FetchSuccess } from '../src/crawler.js'

describe('extractLinks', () => {
  it('extracts same-origin links from HTML', () => {
    const html = `<html><body>
      <a href="/page1">Page 1</a>
      <a href="/page2">Page 2</a>
    </body></html>`
    const links = extractLinks(html, 'https://example.com/')
    expect(links).toContain('https://example.com/page1')
    expect(links).toContain('https://example.com/page2')
  })

  it('ignores cross-origin links', () => {
    const html = `<html><body>
      <a href="https://other.com/page">Other</a>
      <a href="/local">Local</a>
    </body></html>`
    const links = extractLinks(html, 'https://example.com/')
    expect(links).not.toContain('https://other.com/page')
    expect(links).toContain('https://example.com/local')
  })

  it('resolves relative URLs against base URL', () => {
    const html = `<html><body>
      <a href="about">About</a>
      <a href="../contact">Contact</a>
    </body></html>`
    const links = extractLinks(html, 'https://example.com/blog/post')
    expect(links).toContain('https://example.com/blog/about')
    expect(links).toContain('https://example.com/contact')
  })

  it('deduplicates links', () => {
    const html = `<html><body>
      <a href="/page">Page</a>
      <a href="/page">Page Again</a>
      <a href="https://example.com/page">Page Full URL</a>
    </body></html>`
    const links = extractLinks(html, 'https://example.com/')
    const pageLinks = links.filter((l) => l === 'https://example.com/page')
    expect(pageLinks).toHaveLength(1)
  })

  it('ignores fragment-only links (#section)', () => {
    const html = `<html><body>
      <a href="#section1">Section 1</a>
      <a href="#top">Top</a>
      <a href="/real">Real Link</a>
    </body></html>`
    const links = extractLinks(html, 'https://example.com/')
    expect(links).not.toContain('https://example.com/#section1')
    expect(links).not.toContain('https://example.com/#top')
    expect(links).toContain('https://example.com/real')
  })

  it('ignores non-http schemes (mailto:, javascript:, tel:)', () => {
    const html = `<html><body>
      <a href="mailto:user@example.com">Email</a>
      <a href="javascript:void(0)">JS</a>
      <a href="tel:+1234567890">Phone</a>
      <a href="/valid">Valid</a>
    </body></html>`
    const links = extractLinks(html, 'https://example.com/')
    expect(links).toHaveLength(1)
    expect(links[0]).toBe('https://example.com/valid')
  })

  it('handles pages with no links', () => {
    const html = `<html><body><p>No links here.</p></body></html>`
    const links = extractLinks(html, 'https://example.com/')
    expect(links).toHaveLength(0)
  })

  it('strips fragments from links when deduplicating', () => {
    const html = `<html><body>
      <a href="/page#section1">Section 1</a>
      <a href="/page#section2">Section 2</a>
    </body></html>`
    const links = extractLinks(html, 'https://example.com/')
    expect(links).toHaveLength(1)
    expect(links[0]).toBe('https://example.com/page')
  })
})

describe('crawl', () => {
  it('yields seed page results at depth 0', async () => {
    const fetchPage = vi.fn().mockResolvedValue({
      html: '<html><body><a href="/other">Other</a></body></html>',
      url: 'https://example.com/',
    })

    const results = []
    for await (const result of crawl(['https://example.com/'], { depth: 0, fetchPage })) {
      results.push(result)
    }

    expect(fetchPage).toHaveBeenCalledTimes(1)
    expect(results).toHaveLength(1)
    expect(results[0]).toMatchObject({ url: 'https://example.com/' })
  })

  it('follows links one level deep at depth 1', async () => {
    const fetchPage = vi.fn().mockImplementation((url: string): Promise<FetchSuccess> => {
      if (url === 'https://example.com/') {
        return Promise.resolve({
          html: '<html><body><a href="/page1">Page 1</a><a href="/page2">Page 2</a></body></html>',
          url: 'https://example.com/',
        })
      }
      return Promise.resolve({
        html: '<html><body><p>Content</p></body></html>',
        url,
      })
    })

    const results = []
    for await (const result of crawl(['https://example.com/'], { depth: 1, fetchPage })) {
      results.push(result)
    }

    expect(fetchPage).toHaveBeenCalledTimes(3)
    const urls = results.map((r) => r.url)
    expect(urls).toContain('https://example.com/')
    expect(urls).toContain('https://example.com/page1')
    expect(urls).toContain('https://example.com/page2')
  })

  it('does not revisit already-visited URLs', async () => {
    const fetchPage = vi.fn().mockImplementation((url: string): Promise<FetchSuccess> => {
      if (url === 'https://example.com/') {
        return Promise.resolve({
          html: '<html><body><a href="/page">Page</a></body></html>',
          url: 'https://example.com/',
        })
      }
      // /page links back to /
      return Promise.resolve({
        html: '<html><body><a href="/">Home</a></body></html>',
        url,
      })
    })

    const results = []
    for await (const result of crawl(['https://example.com/'], { depth: 2, fetchPage })) {
      results.push(result)
    }

    // Should only fetch / and /page, not revisit /
    expect(fetchPage).toHaveBeenCalledTimes(2)
    expect(results).toHaveLength(2)
  })

  it('respects depth limit', async () => {
    // Chain: / → /a → /b → /c
    const fetchPage = vi.fn().mockImplementation((url: string): Promise<FetchSuccess> => {
      const next: Record<string, string> = {
        'https://example.com/': '/a',
        'https://example.com/a': '/b',
        'https://example.com/b': '/c',
      }
      const link = next[url]
      return Promise.resolve({
        html: link
          ? `<html><body><a href="${link}">Next</a></body></html>`
          : '<html><body><p>End</p></body></html>',
        url,
      })
    })

    const results = []
    for await (const result of crawl(['https://example.com/'], { depth: 2, fetchPage })) {
      results.push(result)
    }

    // depth 2: / (depth 0) → /a (depth 1) → /b (depth 2), stops before /c
    const urls = results.map((r) => r.url)
    expect(urls).toContain('https://example.com/')
    expect(urls).toContain('https://example.com/a')
    expect(urls).toContain('https://example.com/b')
    expect(urls).not.toContain('https://example.com/c')
  })

  it('yields errors for failed fetches without stopping', async () => {
    const fetchPage = vi.fn().mockImplementation((url: string): Promise<FetchSuccess> => {
      if (url === 'https://example.com/') {
        return Promise.resolve({
          html: '<html><body><a href="/bad">Bad</a><a href="/good">Good</a></body></html>',
          url: 'https://example.com/',
        })
      }
      if (url === 'https://example.com/bad') {
        return Promise.reject(new Error('HTTP 404'))
      }
      return Promise.resolve({
        html: '<html><body><p>Good page</p></body></html>',
        url,
      })
    })

    const results = []
    for await (const result of crawl(['https://example.com/'], { depth: 1, fetchPage })) {
      results.push(result)
    }

    expect(results).toHaveLength(3)
    const errorResult = results.find((r) => 'error' in r)
    expect(errorResult).toMatchObject({ error: 'HTTP 404', url: 'https://example.com/bad' })
    const goodResult = results.find((r) => r.url === 'https://example.com/good')
    expect(goodResult).toBeDefined()
  })

  it('handles multiple seed URLs without revisiting shared links', async () => {
    const fetchPage = vi.fn().mockImplementation((url: string): Promise<FetchSuccess> => {
      // Both seeds link to the same page
      if (url === 'https://example.com/seed1' || url === 'https://example.com/seed2') {
        return Promise.resolve({
          html: '<html><body><a href="/shared">Shared</a></body></html>',
          url,
        })
      }
      return Promise.resolve({
        html: '<html><body><p>Shared page</p></body></html>',
        url,
      })
    })

    const results = []
    for await (const result of crawl(['https://example.com/seed1', 'https://example.com/seed2'], {
      depth: 1,
      fetchPage,
    })) {
      results.push(result)
    }

    // Should fetch seed1, seed2, and shared once (not twice)
    expect(fetchPage).toHaveBeenCalledTimes(3)
    const urls = results.map((r) => r.url)
    expect(urls).toContain('https://example.com/seed1')
    expect(urls).toContain('https://example.com/seed2')
    expect(urls.filter((u) => u === 'https://example.com/shared')).toHaveLength(1)
  })
})

describe('crawl normalizeUrl behavior', () => {
  it('deduplicates URLs differing only by fragment', async () => {
    const visited: string[] = []
    const mockFetch = vi.fn().mockImplementation(async (url: string) => {
      visited.push(url)
      if (url.includes('page')) {
        return {
          html: `<article>
            <a href="#section1">Section 1</a>
            <a href="#section2">Section 2</a>
            <a href="/page#section3">Self with fragment</a>
          </article>`,
          url,
        }
      }
      return { html: '<article>Empty</article>', url }
    })

    const results = []
    for await (const result of crawl(['https://site.com/page'], {
      depth: 1,
      fetchPage: mockFetch,
    })) {
      results.push(result)
    }

    // Should only fetch /page once despite multiple fragment links
    expect(mockFetch).toHaveBeenCalledTimes(1)
  })

  // VALIDATION-B ISSUE #3: Use truly malformed URLs that throw in URL constructor
  it('handles malformed URLs gracefully via catch block', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      html: `<article>
        <a href="http://[invalid">Unbalanced bracket</a>
        <a href="://missing-protocol">Missing protocol</a>
        <a href="/valid">Valid link</a>
      </article>`,
      url: 'https://site.com/',
    })

    const results = []
    // Should not throw even with malformed URLs in the page
    for await (const result of crawl(['https://site.com/'], { depth: 1, fetchPage: mockFetch })) {
      results.push(result)
    }

    // Should process without crashing
    expect(results.length).toBeGreaterThan(0)
    // Should have fetched the seed URL
    expect(mockFetch).toHaveBeenCalledWith('https://site.com/')
  })

  it('handles invalid seed URL gracefully', async () => {
    const mockFetch = vi.fn().mockRejectedValue(new Error('Invalid URL'))

    const results = []
    for await (const result of crawl(['not-a-valid-url'], { depth: 0, fetchPage: mockFetch })) {
      results.push(result)
    }

    // Should yield error result, not crash
    expect(results.length).toBe(1)
    expect(results[0].error).toBeDefined()
  })
})
