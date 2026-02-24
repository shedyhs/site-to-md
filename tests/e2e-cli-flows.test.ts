import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { join } from 'node:path'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { mkdtemp, rm, readFile, mkdir, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { createHash } from 'node:crypto'

const exec = promisify(execFile)
const CLI_PATH = join(import.meta.dirname, '..', 'dist', 'index.js')

/**
 * Additional E2E tests covering user flows from the plan that are not
 * already covered in e2e.test.ts:
 * - URL normalization (auto-prepend https://)
 * - No-article content → warning message
 * - All URLs failing → exit 1
 * - Warning + success mixed → exit 0 with warning
 * - Output formatting: trailing newline, separator format
 * - Error/warning message format
 */

describe('E2E: CLI additional user flows', () => {
  let server: ReturnType<typeof createServer>
  let port: number

  beforeAll(async () => {
    server = createServer((req: IncomingMessage, res: ServerResponse) => {
      if (req.url === '/no-article') {
        // A page with no article content (like a login page)
        res.writeHead(200, { 'Content-Type': 'text/html' })
        res.end(`<!DOCTYPE html>
<html><head><title>Login</title></head>
<body>
<form action="/login" method="post">
  <input type="text" name="username">
  <input type="password" name="password">
  <button type="submit">Login</button>
</form>
</body></html>`)
        return
      }

      if (req.url === '/article-b') {
        res.writeHead(200, { 'Content-Type': 'text/html' })
        res.end(`<!DOCTYPE html>
<html><head><title>Second Article</title></head>
<body>
<article>
  <h1>Second Article</h1>
  <p>This is a different article with its own content. It has enough text for
  Mozilla Readability to confidently identify it as article content worth extracting.
  Multiple sentences ensure reliable detection of article content.</p>
  <p>A second paragraph provides additional content density. The Readability algorithm
  needs sufficient text to distinguish article content from boilerplate navigation
  and sidebar content that should be stripped away.</p>
  <p>This third paragraph adds more substance. We want to make sure the test is not
  flaky due to insufficient content length or density for the extraction algorithm.</p>
</article>
</body></html>`)
        return
      }

      // Default route: article content
      res.writeHead(200, { 'Content-Type': 'text/html' })
      res.end(`<!DOCTYPE html>
<html><head><title>Test Article</title></head>
<body>
<article>
  <h1>Test Article</h1>
  <p>This is the first paragraph of the test article. It contains enough text for
  Mozilla Readability to confidently identify this as article content worth extracting.
  We need several sentences to make this work reliably.</p>
  <p>Here is a second paragraph with more content. The Readability algorithm looks at
  the density of text versus HTML tags to determine what constitutes the main article
  content on a page. Short snippets may not be detected.</p>
  <p>A third paragraph ensures we have sufficient content density. This test article
  is intentionally verbose to avoid flaky tests caused by Readability returning null
  on content that is too short or sparse.</p>
</article>
</body></html>`)
    })
    await new Promise<void>((resolve) => server.listen(0, resolve))
    port = (server.address() as { port: number }).port
  })

  afterAll(() => server.close())

  // --- URL normalization ---

  it('auto-prepends https:// to URLs without a protocol', async () => {
    // Passing a bare hostname (no http:// or https://) should cause the CLI
    // to prepend https://. Since our test server is HTTP-only, the https
    // connection will fail, and the error message should reference the https URL.
    try {
      await exec('bun', ['run', CLI_PATH, `localhost:${port}`])
      expect.unreachable('should have failed since https is not available')
    } catch (err: unknown) {
      const e = err as { stderr: string; code: number }
      expect(e.stderr).toContain(`https://localhost:${port}`)
      expect(e.stderr).toContain('Error:')
    }
  })

  // --- No-article content ---

  it('prints warning to stderr when page has no extractable article', async () => {
    try {
      await exec('bun', ['run', CLI_PATH, `http://localhost:${port}/no-article`])
      expect.unreachable('should have exited with non-zero')
    } catch (err: unknown) {
      const e = err as { stderr: string; code: number }
      expect(e.stderr).toContain('Warning:')
      expect(e.stderr).toContain('could not extract article')
      expect(e.code).toBe(1)
    }
  })

  // --- All URLs failing ---

  it('exits 1 when all URLs fail', async () => {
    try {
      await exec('bun', ['run', CLI_PATH, 'http://localhost:1', 'http://localhost:2'])
      expect.unreachable('should have exited with non-zero')
    } catch (err: unknown) {
      const e = err as { stderr: string; code: number }
      // Both URLs should produce errors on stderr
      expect(e.stderr).toContain('http://localhost:1')
      expect(e.stderr).toContain('http://localhost:2')
      expect(e.code).toBe(1)
    }
  })

  // --- Warning + success mixed ---

  it('exits 0 when one URL has no article but another succeeds', async () => {
    const { stdout, stderr } = await exec('bun', [
      'run',
      CLI_PATH,
      `http://localhost:${port}/no-article`,
      `http://localhost:${port}`,
    ])
    // The article URL should produce output
    expect(stdout.toLowerCase()).toContain('test article')
    // The no-article URL should produce a warning
    expect(stderr).toContain('Warning:')
    expect(stderr).toContain('could not extract article')
  })

  // --- Output formatting ---

  it('single URL output ends with exactly one trailing newline', async () => {
    const { stdout } = await exec('bun', ['run', CLI_PATH, `http://localhost:${port}`])
    // Should end with \n but not \n\n
    expect(stdout).toMatch(/[^\n]\n$/)
  })

  it('separator between multiple URLs is exactly \\n---\\n\\n', async () => {
    const { stdout } = await exec('bun', [
      'run',
      CLI_PATH,
      `http://localhost:${port}`,
      `http://localhost:${port}/article-b`,
    ])
    // The separator should be \n---\n\n between the two articles
    expect(stdout).toContain('\n---\n\n')
    // Should contain content from both articles (check body text, not h1 titles)
    expect(stdout.toLowerCase()).toContain('first paragraph of the test article')
    expect(stdout.toLowerCase()).toContain('different article with its own content')
    // Only one separator for two articles
    const separatorCount = stdout.split('\n---\n\n').length - 1
    expect(separatorCount).toBe(1)
  })

  // --- Error message format ---

  it('error message format is "Error: <url>: <message>"', async () => {
    try {
      await exec('bun', ['run', CLI_PATH, 'http://localhost:1'])
      expect.unreachable('should have exited with non-zero')
    } catch (err: unknown) {
      const e = err as { stderr: string }
      // Should match format: Error: http://localhost:1: <some message>
      expect(e.stderr).toMatch(/Error: http:\/\/localhost:1: .+/)
    }
  })

  it('warning message format is "Warning: <url>: could not extract article"', async () => {
    try {
      await exec('bun', ['run', CLI_PATH, `http://localhost:${port}/no-article`])
      expect.unreachable('should have exited with non-zero')
    } catch (err: unknown) {
      const e = err as { stderr: string }
      expect(e.stderr).toMatch(
        new RegExp(`Warning: http://localhost:${port}/no-article: could not extract article`),
      )
    }
  })

  // --- Help text content ---

  it('help text contains usage line, options, and descriptions', async () => {
    const { stdout } = await exec('bun', ['run', CLI_PATH, '--help'])
    expect(stdout).toContain('Usage: site-to-md [options] <url...>')
    expect(stdout).toContain('--help')
    expect(stdout).toContain('--version')
    expect(stdout).toContain('-h')
    expect(stdout).toContain('-v')
    expect(stdout).toContain('--crawl')
    expect(stdout).toContain('--depth')
    expect(stdout).toContain('--output')
    expect(stdout).toContain('-o')
  })

  // --- No output on all failures ---

  it('produces no stdout when all URLs fail', async () => {
    try {
      await exec('bun', ['run', CLI_PATH, 'http://localhost:1'])
      expect.unreachable('should have exited with non-zero')
    } catch (err: unknown) {
      const e = err as { stdout: string; code: number }
      expect(e.stdout).toBe('')
      expect(e.code).toBe(1)
    }
  })
})

describe('E2E: Crawl flows', () => {
  let server: ReturnType<typeof createServer>
  let port: number

  const articleHtml = (title: string, bodyId: string, links: string[]) => {
    // Links go in <nav> so extractLinks finds them but Readability strips them from markdown
    const linkHtml = links.map((href) => `<a href="${href}">${href}</a>`).join('\n  ')
    return `<!DOCTYPE html>
<html><head><title>${title}</title></head>
<body>
<nav>${linkHtml}</nav>
<article>
  <h1>${title}</h1>
  <p>This is the first paragraph of ${bodyId}. It contains enough text for Mozilla
  Readability to confidently identify this as article content worth extracting.
  We need several sentences to make this work reliably across all test cases.</p>
  <p>Here is a second paragraph with more content. The Readability algorithm looks at
  the density of text versus HTML tags to determine what constitutes the main article
  content on a page. Short snippets may not be detected reliably.</p>
  <p>A third paragraph ensures we have sufficient content density. This article
  is intentionally verbose to avoid flaky tests caused by Readability returning null.</p>
</article>
</body></html>`
  }

  beforeAll(async () => {
    server = createServer((req: IncomingMessage, res: ServerResponse) => {
      const url = req.url ?? '/'
      res.writeHead(200, { 'Content-Type': 'text/html' })

      if (url === '/seed-a') {
        res.end(articleHtml('Seed A', 'seed-a', ['/child-a1', '/child-a2']))
      } else if (url === '/seed-b') {
        res.end(articleHtml('Seed B', 'seed-b', ['/child-b1']))
      } else if (url === '/child-a1') {
        res.end(articleHtml('Child A1', 'child-a1', []))
      } else if (url === '/child-a2') {
        res.end(articleHtml('Child A2', 'child-a2', []))
      } else if (url === '/child-b1') {
        res.end(articleHtml('Child B1', 'child-b1', []))
      } else if (url === '/seed-with-bad-link') {
        res.end(articleHtml('Seed With Bad Link', 'seed-with-bad-link', ['/child-a1']))
      } else if (url === '/order-seed') {
        // Seed links to two children; output order should be: seed, then children in link order
        res.end(articleHtml('Order Seed', 'order-seed', ['/order-child-1', '/order-child-2']))
      } else if (url === '/order-child-1') {
        res.end(articleHtml('Order Child One', 'order-child-1', []))
      } else if (url === '/order-child-2') {
        res.end(articleHtml('Order Child Two', 'order-child-2', []))
      } else if (url === '/self-link-seed') {
        // Page that links to itself
        res.end(articleHtml('Self Link Seed', 'self-link-seed', ['/self-link-seed', '/child-a1']))
      } else if (url === '/no-article-child') {
        // A linked page with no article content (like a login page)
        res.end(`<!DOCTYPE html>
<html><head><title>Login</title></head>
<body>
<form action="/login" method="post">
  <input type="text" name="username">
  <input type="password" name="password">
  <button type="submit">Login</button>
</form>
</body></html>`)
      } else if (url === '/seed-with-no-article-child') {
        res.end(
          articleHtml('Seed With No Article Child', 'seed-with-no-article-child', [
            '/no-article-child',
            '/child-a1',
          ]),
        )
      } else {
        res.end(articleHtml('Default', 'default', []))
      }
    })
    await new Promise<void>((resolve) => server.listen(0, resolve))
    port = (server.address() as { port: number }).port
  })

  afterAll(() => server.close())

  it('crawl discovers and converts linked pages', async () => {
    const { stdout } = await exec('bun', [
      'run',
      CLI_PATH,
      '--crawl',
      `http://localhost:${port}/seed-a`,
    ])
    expect(stdout).toContain('seed-a')
    expect(stdout).toContain('child-a1')
    expect(stdout).toContain('child-a2')
  })

  it('crawl with multiple seed URLs processes all seeds and their links', async () => {
    const { stdout } = await exec('bun', [
      'run',
      CLI_PATH,
      '--crawl',
      `http://localhost:${port}/seed-a`,
      `http://localhost:${port}/seed-b`,
    ])
    expect(stdout).toContain('seed-a')
    expect(stdout).toContain('seed-b')
    expect(stdout).toContain('child-a1')
    expect(stdout).toContain('child-a2')
    expect(stdout).toContain('child-b1')
  })

  it('crawl with mixed success (bad link) still exits 0 if any succeed', async () => {
    const { stdout, stderr } = await exec('bun', [
      'run',
      CLI_PATH,
      '--crawl',
      `http://localhost:${port}/seed-with-bad-link`,
      'http://localhost:1/bad',
    ])
    // seed-with-bad-link body text should appear in output
    expect(stdout).toContain('seed-with-bad-link')
    expect(stderr).toContain('Error:')
  })

  it('crawl output order: seed first, then discovered pages', async () => {
    const { stdout } = await exec('bun', [
      'run',
      CLI_PATH,
      '--crawl',
      `http://localhost:${port}/order-seed`,
    ])
    const seedPos = stdout.indexOf('order-seed')
    const child1Pos = stdout.indexOf('order-child-1')
    const child2Pos = stdout.indexOf('order-child-2')
    expect(seedPos).toBeGreaterThanOrEqual(0)
    expect(child1Pos).toBeGreaterThanOrEqual(0)
    expect(child2Pos).toBeGreaterThanOrEqual(0)
    expect(seedPos).toBeLessThan(child1Pos)
    expect(seedPos).toBeLessThan(child2Pos)
  })

  it('-d short flag works as alias for --depth', async () => {
    const { stdout } = await exec('bun', [
      'run',
      CLI_PATH,
      '--crawl',
      '-d',
      '0',
      `http://localhost:${port}/order-seed`,
    ])
    expect(stdout).toContain('order-seed')
    expect(stdout).not.toContain('order-child-1')
    expect(stdout).not.toContain('order-child-2')
  })

  it('--depth=N equals form works', async () => {
    const { stdout } = await exec('bun', [
      'run',
      CLI_PATH,
      '--crawl',
      '--depth=0',
      `http://localhost:${port}/order-seed`,
    ])
    expect(stdout).toContain('order-seed')
    expect(stdout).not.toContain('order-child-1')
  })

  it('self-linking page does not cause infinite loop or duplicate output', async () => {
    const { stdout } = await exec('bun', [
      'run',
      CLI_PATH,
      '--crawl',
      `http://localhost:${port}/self-link-seed`,
    ])
    // self-link-seed body text should appear exactly once
    const selfLinkCount = (stdout.match(/self-link-seed/g) ?? []).length
    expect(selfLinkCount).toBe(1)
    // child-a1 should still be discovered
    expect(stdout).toContain('child-a1')
  })

  it('crawl continues when a linked page has no article content', async () => {
    const { stdout, stderr } = await exec('bun', [
      'run',
      CLI_PATH,
      '--crawl',
      `http://localhost:${port}/seed-with-no-article-child`,
    ])
    // Seed and child-a1 should appear in output
    expect(stdout).toContain('seed-with-no-article-child')
    expect(stdout).toContain('child-a1')
    // no-article-child should produce a warning
    expect(stderr).toContain('Warning:')
    expect(stderr).toContain('could not extract article')
  })

  it('crawl separator format is \\n---\\n\\n between pages', async () => {
    const { stdout } = await exec('bun', [
      'run',
      CLI_PATH,
      '--crawl',
      `http://localhost:${port}/seed-a`,
    ])
    // Should have \n---\n\n separators between crawled pages
    expect(stdout).toContain('\n---\n\n')
    // seed-a links to child-a1 and child-a2, so 3 pages = 2 separators
    const separatorCount = stdout.split('\n---\n\n').length - 1
    expect(separatorCount).toBe(2)
  })

  it('--depth with negative value prints error and exits 1', async () => {
    try {
      await exec('bun', [
        'run',
        CLI_PATH,
        '--crawl',
        '--depth',
        '-1',
        `http://localhost:${port}/seed-a`,
      ])
      expect.unreachable('should have exited with non-zero')
    } catch (err: unknown) {
      const e = err as { stderr: string; code: number }
      expect(e.stderr).toContain('--depth requires a non-negative integer')
      expect(e.code).toBe(1)
    }
  })
})

describe('E2E: Crawl depth 2 and circular links', () => {
  let server: ReturnType<typeof createServer>
  let port: number

  const articleHtml = (title: string, bodyId: string, links: string[]) => {
    const linkHtml = links.map((href) => `<a href="${href}">${href}</a>`).join('\n  ')
    return `<!DOCTYPE html>
<html><head><title>${title}</title></head>
<body>
<nav>${linkHtml}</nav>
<article>
  <h1>${title}</h1>
  <p>This is the first paragraph of ${bodyId}. It contains enough text for Mozilla
  Readability to confidently identify this as article content worth extracting.
  We need several sentences to make this work reliably across all test cases.</p>
  <p>Here is a second paragraph with more content. The Readability algorithm looks at
  the density of text versus HTML tags to determine what constitutes the main article
  content on a page. Short snippets may not be detected reliably.</p>
  <p>A third paragraph ensures we have sufficient content density. This article
  is intentionally verbose to avoid flaky tests caused by Readability returning null.</p>
</article>
</body></html>`
  }

  beforeAll(async () => {
    server = createServer((req: IncomingMessage, res: ServerResponse) => {
      const url = req.url ?? '/'
      res.writeHead(200, { 'Content-Type': 'text/html' })

      if (url === '/depth2-root') {
        // Root links to level1-a and level1-b
        res.end(articleHtml('Depth2 Root', 'depth2-root', ['/depth2-level1-a', '/depth2-level1-b']))
      } else if (url === '/depth2-level1-a') {
        // Level 1 links to level2 pages
        res.end(articleHtml('Level1 A', 'depth2-level1-a', ['/depth2-level2-a']))
      } else if (url === '/depth2-level1-b') {
        res.end(articleHtml('Level1 B', 'depth2-level1-b', ['/depth2-level2-b']))
      } else if (url === '/depth2-level2-a') {
        // Level 2 links to level3 (should NOT be followed at depth 2)
        res.end(articleHtml('Level2 A', 'depth2-level2-a', ['/depth2-level3-nope']))
      } else if (url === '/depth2-level2-b') {
        res.end(articleHtml('Level2 B', 'depth2-level2-b', []))
      } else if (url === '/depth2-level3-nope') {
        res.end(articleHtml('Level3 Nope', 'depth2-level3-nope', []))
      } else if (url === '/circular-a') {
        // Circular: A → B
        res.end(articleHtml('Circular A', 'circular-a', ['/circular-b']))
      } else if (url === '/circular-b') {
        // Circular: B → A (back-link)
        res.end(articleHtml('Circular B', 'circular-b', ['/circular-a']))
      } else {
        res.end(articleHtml('Default', 'default', []))
      }
    })
    await new Promise<void>((resolve) => server.listen(0, resolve))
    port = (server.address() as { port: number }).port
  })

  afterAll(() => server.close())

  it('--depth 2 follows links two levels deep', async () => {
    const { stdout } = await exec('bun', [
      'run',
      CLI_PATH,
      '--crawl',
      '--depth',
      '2',
      `http://localhost:${port}/depth2-root`,
    ])
    // Root (depth 0) → level1 (depth 1) → level2 (depth 2) should all appear
    expect(stdout).toContain('depth2-root')
    expect(stdout).toContain('depth2-level1-a')
    expect(stdout).toContain('depth2-level1-b')
    expect(stdout).toContain('depth2-level2-a')
    expect(stdout).toContain('depth2-level2-b')
    // Level 3 should NOT appear (depth limit is 2)
    expect(stdout).not.toContain('depth2-level3-nope')
  })

  it('--depth 1 does not reach level 2 pages', async () => {
    const { stdout } = await exec('bun', [
      'run',
      CLI_PATH,
      '--crawl',
      '--depth',
      '1',
      `http://localhost:${port}/depth2-root`,
    ])
    expect(stdout).toContain('depth2-root')
    expect(stdout).toContain('depth2-level1-a')
    expect(stdout).toContain('depth2-level1-b')
    // Level 2 pages should NOT appear at depth 1
    expect(stdout).not.toContain('depth2-level2-a')
    expect(stdout).not.toContain('depth2-level2-b')
  })

  it('circular links do not cause infinite loop', async () => {
    const { stdout } = await exec('bun', [
      'run',
      CLI_PATH,
      '--crawl',
      '--depth',
      '2',
      `http://localhost:${port}/circular-a`,
    ])
    // Both pages should appear
    expect(stdout).toContain('circular-a')
    expect(stdout).toContain('circular-b')
    // Each should appear exactly once (no duplicate fetching)
    const countA = (stdout.match(/circular-a/g) ?? []).length
    const countB = (stdout.match(/circular-b/g) ?? []).length
    expect(countA).toBe(1)
    expect(countB).toBe(1)
  })
})

describe('E2E: --output flag', () => {
  let server: ReturnType<typeof createServer>
  let port: number
  let tmpDir: string

  const articleHtml = (title: string, bodyId: string) => `<!DOCTYPE html>
<html><head><title>${title}</title></head>
<body>
<article>
  <h1>${title}</h1>
  <p>This is the first paragraph of ${bodyId}. It contains enough text for Mozilla
  Readability to confidently identify this as article content worth extracting.
  We need several sentences to make this work reliably across all test cases.</p>
  <p>Here is a second paragraph with more content. The Readability algorithm looks at
  the density of text versus HTML tags to determine what constitutes the main article
  content on a page. Short snippets may not be detected reliably.</p>
  <p>A third paragraph ensures we have sufficient content density. This article
  is intentionally verbose to avoid flaky tests caused by Readability returning null.</p>
</article>
</body></html>`

  beforeAll(async () => {
    server = createServer((req: IncomingMessage, res: ServerResponse) => {
      const url = req.url ?? '/'
      res.writeHead(200, { 'Content-Type': 'text/html' })
      if (url === '/page-a') {
        res.end(articleHtml('Page A', 'page-a'))
      } else if (url === '/blog/post') {
        res.end(articleHtml('Blog Post', 'blog-post'))
      } else if (url === '/seed') {
        // seed links to page-a
        res.end(`<!DOCTYPE html>
<html><head><title>Seed</title></head>
<body>
<nav><a href="/page-a">/page-a</a></nav>
<article>
  <h1>Seed</h1>
  <p>This is the seed page. It contains enough text for Mozilla Readability to extract.
  We need several sentences to make this work reliably across all test cases.</p>
  <p>Second paragraph with more content. The Readability algorithm looks at text density
  to determine article content. Short snippets may not be detected reliably.</p>
  <p>Third paragraph ensures sufficient content density for reliable detection.</p>
</article>
</body></html>`)
      } else {
        res.end(articleHtml('Root', 'root'))
      }
    })
    await new Promise<void>((resolve) => server.listen(0, resolve))
    port = (server.address() as { port: number }).port
  })

  afterAll(() => server.close())

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), 'site-to-md-e2e-output-'))
  })

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true })
  })

  // 1. --output writes file to correct path
  it('writes file to correct path based on domain and URL path', async () => {
    const { stderr } = await exec('bun', [
      'run',
      CLI_PATH,
      '--output',
      tmpDir,
      `http://localhost:${port}/blog/post`,
    ])
    const expectedPath = join(tmpDir, `localhost_${port}`, 'blog', 'post.md')
    const content = await readFile(expectedPath, 'utf-8')
    expect(content).toContain('blog-post')
    expect(stderr).toContain(`Saved: ${expectedPath}`)
  })

  // 2. --output creates directory structure
  it('creates intermediate directory structure', async () => {
    await exec('bun', ['run', CLI_PATH, '--output', tmpDir, `http://localhost:${port}/blog/post`])
    const expectedPath = join(tmpDir, `localhost_${port}`, 'blog', 'post.md')
    // If readFile succeeds, directories were created
    const content = await readFile(expectedPath, 'utf-8')
    expect(content).toBeTruthy()
  })

  // 3. --output with --crawl saves multiple pages as separate files
  it('--output with --crawl saves each page as a separate file', async () => {
    await exec('bun', [
      'run',
      CLI_PATH,
      '--crawl',
      '--output',
      tmpDir,
      `http://localhost:${port}/seed`,
    ])
    const seedPath = join(tmpDir, `localhost_${port}`, 'seed.md')
    const pageAPath = join(tmpDir, `localhost_${port}`, 'page-a.md')
    const seedContent = await readFile(seedPath, 'utf-8')
    const pageAContent = await readFile(pageAPath, 'utf-8')
    expect(seedContent).toContain('seed page')
    expect(pageAContent).toContain('page-a')
  })

  // 4. --output stderr shows saved paths
  it('prints Saved: <path> to stderr for each file', async () => {
    const { stderr } = await exec('bun', [
      'run',
      CLI_PATH,
      '--output',
      tmpDir,
      `http://localhost:${port}/page-a`,
    ])
    expect(stderr).toContain('Saved:')
    expect(stderr).toContain(`localhost_${port}`)
    expect(stderr).toContain('page-a.md')
  })

  // 5. --output produces no stdout
  it('produces no stdout when writing to files', async () => {
    const { stdout } = await exec('bun', [
      'run',
      CLI_PATH,
      '--output',
      tmpDir,
      `http://localhost:${port}/page-a`,
    ])
    expect(stdout).toBe('')
  })

  // 6. --output exit code on success
  it('exits 0 when at least one file is written', async () => {
    const result = await exec('bun', [
      'run',
      CLI_PATH,
      '--output',
      tmpDir,
      `http://localhost:${port}/page-a`,
    ])
    // No throw = exit 0
    expect(result).toBeTruthy()
  })

  // 7. --output exit code on all failures
  it('exits 1 when no files are written (all URLs fail)', async () => {
    try {
      await exec('bun', ['run', CLI_PATH, '--output', tmpDir, 'http://localhost:1/bad'])
      expect.unreachable('should have exited with non-zero')
    } catch (err: unknown) {
      const e = err as { code: number }
      expect(e.code).toBe(1)
    }
  })

  // 8. --output with no value (flag is last argument) errors and exits 1
  it('errors and exits 1 when --output has no value', async () => {
    try {
      await exec('bun', ['run', CLI_PATH, `http://localhost:${port}/page-a`, '--output'])
      expect.unreachable('should have exited with non-zero')
    } catch (err: unknown) {
      const e = err as { stderr: string; code: number }
      expect(e.stderr).toContain('--output requires a directory path')
      expect(e.code).toBe(1)
    }
  })

  // 9. --output "" (empty string) errors and exits 1
  it('errors and exits 1 when --output is empty string', async () => {
    try {
      await exec('bun', ['run', CLI_PATH, '--output', '', `http://localhost:${port}/page-a`])
      expect.unreachable('should have exited with non-zero')
    } catch (err: unknown) {
      const e = err as { stderr: string; code: number }
      expect(e.stderr).toContain('--output requires a directory path')
      expect(e.code).toBe(1)
    }
  })

  // 10. --output=<dir> equals form works
  it('--output=<dir> equals form works correctly', async () => {
    const { stdout } = await exec('bun', [
      'run',
      CLI_PATH,
      `--output=${tmpDir}`,
      `http://localhost:${port}/page-a`,
    ])
    const expectedPath = join(tmpDir, `localhost_${port}`, 'page-a.md')
    const content = await readFile(expectedPath, 'utf-8')
    expect(content).toContain('page-a')
    expect(stdout).toBe('')
  })

  // 11. -o short flag works as alias for --output
  it('-o short flag writes file correctly', async () => {
    await exec('bun', ['run', CLI_PATH, '-o', tmpDir, `http://localhost:${port}/page-a`])
    const expectedPath = join(tmpDir, `localhost_${port}`, 'page-a.md')
    const content = await readFile(expectedPath, 'utf-8')
    expect(content).toContain('page-a')
  })

  // 12. Root URL maps to index.md
  it('root URL is saved as index.md', async () => {
    await exec('bun', ['run', CLI_PATH, '--output', tmpDir, `http://localhost:${port}/`])
    const expectedPath = join(tmpDir, `localhost_${port}`, 'index.md')
    const content = await readFile(expectedPath, 'utf-8')
    expect(content).toBeTruthy()
  })

  // 13. Write failure handling: simulate by making target path a directory
  it('handles write failure: reports error to stderr, continues, exits 1 when all fail', async () => {
    // Create a directory at the path where the file should be written
    const blockedPath = join(tmpDir, `localhost_${port}`, 'page-a.md')
    await mkdir(blockedPath, { recursive: true }) // directory blocks file creation

    try {
      await exec('bun', ['run', CLI_PATH, '--output', tmpDir, `http://localhost:${port}/page-a`])
      expect.unreachable('should have exited with non-zero')
    } catch (err: unknown) {
      const e = err as { stderr: string; code: number }
      expect(e.stderr).toContain('Error: could not write')
      expect(e.code).toBe(1)
    }
  })
})

describe('E2E: --images flag', () => {
  let server: ReturnType<typeof createServer>
  let port: number
  let tmpDir: string

  beforeAll(async () => {
    server = createServer((req, res) => {
      if (req.url === '/page') {
        res.writeHead(200, { 'Content-Type': 'text/html' })
        res.end(`<!DOCTYPE html><html><head><title>Test</title></head>
          <body><article>
            <h1>Test Article</h1>
            <p>Content here. More content for Readability to detect this as an article.</p>
            <img src="http://localhost:${port}/photo.jpg" alt="Photo">
            <p>More text to ensure article detection works properly with enough content.</p>
          </article></body></html>`)
      } else if (req.url === '/page-with-missing-image') {
        res.writeHead(200, { 'Content-Type': 'text/html' })
        res.end(`<!DOCTYPE html><html><head><title>Test</title></head>
          <body><article>
            <h1>Test Article</h1>
            <p>Content here. More content for Readability to detect this as an article.</p>
            <img src="http://localhost:${port}/missing.jpg" alt="Missing">
            <p>More text to ensure article detection works properly with enough content.</p>
          </article></body></html>`)
      } else if (req.url === '/page-with-query-images') {
        res.writeHead(200, { 'Content-Type': 'text/html' })
        res.end(`<!DOCTYPE html><html><head><title>Test</title></head>
          <body><article>
            <h1>Test Article</h1>
            <p>Content here. More content for Readability to detect this as an article.</p>
            <img src="http://localhost:${port}/img.jpg?v=1" alt="V1">
            <img src="http://localhost:${port}/img.jpg?v=2" alt="V2">
            <p>More text to ensure article detection works properly with enough content.</p>
          </article></body></html>`)
      } else if (req.url === '/photo.jpg') {
        res.writeHead(200, { 'Content-Type': 'image/jpeg' })
        res.end(Buffer.from([0xff, 0xd8, 0xff, 0xe0])) // Minimal JPEG header
      } else if (req.url?.startsWith('/img.jpg?v=')) {
        res.writeHead(200, { 'Content-Type': 'image/jpeg' })
        // Return different content for different query params
        const version = req.url.split('v=')[1]
        res.end(Buffer.from([0xff, 0xd8, 0xff, parseInt(version, 10)]))
      } else {
        res.writeHead(404)
        res.end()
      }
    })
    await new Promise<void>((r) => server.listen(0, r))
    port = (server.address() as { port: number }).port
  })

  afterAll(() => server.close())

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), 'site-to-md-images-'))
  })

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true })
  })

  it('requires --output when using --images', async () => {
    try {
      await exec('bun', ['run', CLI_PATH, '--images', `http://localhost:${port}/page`])
      expect.unreachable('should have exited with error')
    } catch (err: unknown) {
      const e = err as { stderr: string }
      expect(e.stderr).toContain('--images requires --output')
    }
  })

  it('downloads images to _images directory with port in path', async () => {
    await exec('bun', ['run', CLI_PATH, '-o', tmpDir, '--images', `http://localhost:${port}/page`])
    const imgPath = join(tmpDir, '_images', `localhost_${port}`, 'photo.jpg')
    const fileStat = await stat(imgPath)
    expect(fileStat.isFile()).toBe(true)
  })

  it('replaces image URLs with relative paths in markdown', async () => {
    await exec('bun', ['run', CLI_PATH, '-o', tmpDir, '--images', `http://localhost:${port}/page`])
    const mdPath = join(tmpDir, `localhost_${port}`, 'page.md')
    const content = await readFile(mdPath, 'utf-8')
    expect(content).toContain('![Photo](../_images/')
    expect(content).not.toContain(`http://localhost:${port}/photo.jpg`)
  })

  it('continues processing when image download fails (404)', async () => {
    const { stderr } = await exec('bun', [
      'run',
      CLI_PATH,
      '-o',
      tmpDir,
      '--images',
      `http://localhost:${port}/page-with-missing-image`,
    ])

    // Verify warning was logged
    expect(stderr).toContain('Warning: Failed to download')
    expect(stderr).toContain('missing.jpg')

    // Verify markdown file was still written with original URL
    const mdPath = join(tmpDir, `localhost_${port}`, 'page-with-missing-image.md')
    const content = await readFile(mdPath, 'utf-8')
    expect(content).toContain(`http://localhost:${port}/missing.jpg`) // Original URL preserved
  })

  it('avoids filename collision when same path has different query params', async () => {
    await exec('bun', [
      'run',
      CLI_PATH,
      '-o',
      tmpDir,
      '--images',
      `http://localhost:${port}/page-with-query-images`,
    ])

    // Calculate expected hashes
    const hash1 = createHash('md5').update('?v=1').digest('hex').slice(0, 8)
    const hash2 = createHash('md5').update('?v=2').digest('hex').slice(0, 8)

    // Verify both files exist with different hashes
    const imgPath1 = join(tmpDir, '_images', `localhost_${port}`, `img_${hash1}.jpg`)
    const imgPath2 = join(tmpDir, '_images', `localhost_${port}`, `img_${hash2}.jpg`)

    const stat1 = await stat(imgPath1)
    const stat2 = await stat(imgPath2)

    expect(stat1.isFile()).toBe(true)
    expect(stat2.isFile()).toBe(true)

    // Verify they are different files (different hashes)
    expect(hash1).not.toBe(hash2)
  })
})

describe('E2E: --images with URL variations', () => {
  let server: ReturnType<typeof createServer>
  let port: number
  let tmpDir: string

  beforeAll(async () => {
    server = createServer((req, res) => {
      if (req.url === '/page-with-relative-urls') {
        res.writeHead(200, { 'Content-Type': 'text/html' })
        res.end(`<!DOCTYPE html><html><head><title>Test</title></head>
          <body><article>
            <h1>Relative URLs Test</h1>
            <p>This article tests various relative image URL formats to ensure they are resolved correctly.</p>
            <img src="/images/absolute-path.jpg" alt="Absolute path">
            <img src="images/relative-path.jpg" alt="Relative path">
            <p>More text to ensure article detection works properly with enough content for Readability algorithm.</p>
          </article></body></html>`)
      } else if (req.url === '/page-with-protocol-relative') {
        res.writeHead(200, { 'Content-Type': 'text/html' })
        res.end(`<!DOCTYPE html><html><head><title>Test</title></head>
          <body><article>
            <h1>Protocol-Relative URLs Test</h1>
            <p>This article tests protocol-relative URLs (starting with //) to ensure they are handled correctly.</p>
            <img src="//localhost:${port}/cdn-image.jpg" alt="CDN Image">
            <p>More text to ensure article detection works properly with enough content for Readability algorithm.</p>
          </article></body></html>`)
      } else if (req.url === '/page-with-regular-links') {
        res.writeHead(200, { 'Content-Type': 'text/html' })
        res.end(`<!DOCTYPE html><html><head><title>Test</title></head>
          <body><article>
            <h1>Regular Links Test</h1>
            <p>This article has both images and regular links to ensure only images are replaced.</p>
            <img src="http://localhost:${port}/test-image.jpg" alt="Test Image">
            <p>Visit <a href="http://localhost:${port}/test-image.jpg">this link</a> for more info.</p>
            <p>More text to ensure article detection works properly with enough content for Readability algorithm.</p>
          </article></body></html>`)
      } else if (req.url === '/images/absolute-path.jpg') {
        res.writeHead(200, { 'Content-Type': 'image/jpeg' })
        res.end(Buffer.from([0xff, 0xd8, 0xff, 0xe1]))
      } else if (req.url === '/images/relative-path.jpg') {
        res.writeHead(200, { 'Content-Type': 'image/jpeg' })
        res.end(Buffer.from([0xff, 0xd8, 0xff, 0xe2]))
      } else if (req.url === '/cdn-image.jpg') {
        res.writeHead(200, { 'Content-Type': 'image/jpeg' })
        res.end(Buffer.from([0xff, 0xd8, 0xff, 0xe3]))
      } else if (req.url === '/test-image.jpg') {
        res.writeHead(200, { 'Content-Type': 'image/jpeg' })
        res.end(Buffer.from([0xff, 0xd8, 0xff, 0xe4]))
      } else {
        res.writeHead(404)
        res.end()
      }
    })
    await new Promise<void>((r) => server.listen(0, r))
    port = (server.address() as { port: number }).port
  })

  afterAll(() => server.close())

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), 'site-to-md-images-urls-'))
  })

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true })
  })

  it('resolves relative image URLs correctly', async () => {
    await exec('bun', [
      'run',
      CLI_PATH,
      '-o',
      tmpDir,
      '--images',
      `http://localhost:${port}/page-with-relative-urls`,
    ])

    // Both images should be downloaded
    const absolutePathImg = join(
      tmpDir,
      '_images',
      `localhost_${port}`,
      'images',
      'absolute-path.jpg',
    )
    const relativePathImg = join(
      tmpDir,
      '_images',
      `localhost_${port}`,
      'images',
      'relative-path.jpg',
    )

    const stat1 = await stat(absolutePathImg)
    const stat2 = await stat(relativePathImg)

    expect(stat1.isFile()).toBe(true)
    expect(stat2.isFile()).toBe(true)

    // Check markdown has relative paths
    const mdPath = join(tmpDir, `localhost_${port}`, 'page-with-relative-urls.md')
    const content = await readFile(mdPath, 'utf-8')
    expect(content).toContain('![Absolute path](../_images/')
    expect(content).toContain('![Relative path](../_images/')
    expect(content).not.toContain('http://')
  })

  it('handles protocol-relative URLs (//domain/path)', async () => {
    await exec('bun', [
      'run',
      CLI_PATH,
      '-o',
      tmpDir,
      '--images',
      `http://localhost:${port}/page-with-protocol-relative`,
    ])

    // Image should be downloaded
    const imgPath = join(tmpDir, '_images', `localhost_${port}`, 'cdn-image.jpg')
    const fileStat = await stat(imgPath)
    expect(fileStat.isFile()).toBe(true)

    // Check markdown has relative path
    const mdPath = join(tmpDir, `localhost_${port}`, 'page-with-protocol-relative.md')
    const content = await readFile(mdPath, 'utf-8')
    expect(content).toContain('![CDN Image](../_images/')
    expect(content).not.toContain('//localhost')
  })

  it('only replaces image syntax ![](url), not regular links [](url)', async () => {
    await exec('bun', [
      'run',
      CLI_PATH,
      '-o',
      tmpDir,
      '--images',
      `http://localhost:${port}/page-with-regular-links`,
    ])

    // Check markdown
    const mdPath = join(tmpDir, `localhost_${port}`, 'page-with-regular-links.md')
    const content = await readFile(mdPath, 'utf-8')

    // Image should be replaced
    expect(content).toContain('![Test Image](../_images/')

    // Regular link should NOT be replaced (should still have the original URL)
    expect(content).toContain(`[this link](http://localhost:${port}/test-image.jpg)`)
  })
})

describe('E2E: fetchPage error handling', () => {
  let errorServer: ReturnType<typeof createServer>
  let errorPort: number

  beforeAll(async () => {
    errorServer = createServer((req, res) => {
      if (req.url === '/404') {
        res.writeHead(404)
        res.end()
      } else if (req.url === '/500') {
        res.writeHead(500)
        res.end()
      }
    })
    await new Promise<void>((resolve) => errorServer.listen(0, resolve))
    errorPort = (errorServer.address() as { port: number }).port
  })

  afterAll(() => errorServer.close())

  it('reports HTTP 404 error to stderr', async () => {
    try {
      await exec('bun', ['run', CLI_PATH, `http://localhost:${errorPort}/404`])
      expect.unreachable('should have exited')
    } catch (err: unknown) {
      const e = err as { stderr: string; code: number }
      expect(e.stderr).toContain('HTTP 404')
      expect(e.code).toBe(1)
    }
  })

  it('reports HTTP 500 error to stderr', async () => {
    try {
      await exec('bun', ['run', CLI_PATH, `http://localhost:${errorPort}/500`])
      expect.unreachable('should have exited')
    } catch (err: unknown) {
      const e = err as { stderr: string; code: number }
      expect(e.stderr).toContain('HTTP 500')
      expect(e.code).toBe(1)
    }
  })

  it('reports connection refused error', async () => {
    try {
      await exec('bun', ['run', CLI_PATH, 'http://localhost:59999/page'])
      expect.unreachable('should have exited')
    } catch (err: unknown) {
      const e = err as { stderr: string; code: number }
      expect(e.stderr).toMatch(/error|failed|refused/i)
      expect(e.code).toBe(1)
    }
  })
})

describe('E2E: CLI validation edge cases', () => {
  let server: ReturnType<typeof createServer>
  let port: number
  let tmpDir: string

  beforeAll(async () => {
    server = createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html' })
      res.end(`<!DOCTYPE html><html><head><title>Test</title></head>
        <body><article>
          <h1>Test Article</h1>
          <p>Content here. More content for Readability to detect this as an article.</p>
          <p>More text to ensure article detection works properly with enough content.</p>
        </article></body></html>`)
    })
    await new Promise<void>((resolve) => server.listen(0, resolve))
    port = (server.address() as { port: number }).port
  })

  afterAll(() => server.close())

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), 'site-to-md-validation-'))
  })

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true })
  })

  it('fails gracefully when --output path is an existing file', async () => {
    // Create a file where we want a directory
    const blockingFile = join(tmpDir, 'blocking-file')
    const { writeFile } = await import('node:fs/promises')
    await writeFile(blockingFile, 'I am a file')

    try {
      await exec('bun', ['run', CLI_PATH, `http://localhost:${port}/`, '--output', blockingFile])
      expect.unreachable('should have exited')
    } catch (err: unknown) {
      const e = err as { stderr: string; code: number }
      // Should report error about path being a file, not a directory
      expect(e.stderr).toMatch(/error|ENOTDIR|not a directory/i)
      expect(e.code).toBe(1)
    }
  })
})

describe('E2E: --images with --crawl (deduplication)', () => {
  let server: ReturnType<typeof createServer>
  let port: number
  let tmpDir: string
  let imageRequestCount: { [key: string]: number }

  const articleHtml = (title: string, bodyId: string, links: string[], imageUrl: string) => {
    const linkHtml = links.map((href) => `<a href="${href}">${href}</a>`).join('\n  ')
    return `<!DOCTYPE html>
<html><head><title>${title}</title></head>
<body>
<nav>${linkHtml}</nav>
<article>
  <h1>${title}</h1>
  <p>This is the first paragraph of ${bodyId}. It contains enough text for Mozilla
  Readability to confidently identify this as article content worth extracting.
  We need several sentences to make this work reliably across all test cases.</p>
  <img src="${imageUrl}" alt="Shared Image">
  <p>Here is a second paragraph with more content. The Readability algorithm looks at
  the density of text versus HTML tags to determine what constitutes the main article
  content on a page. Short snippets may not be detected reliably.</p>
  <p>A third paragraph ensures we have sufficient content density. This article
  is intentionally verbose to avoid flaky tests caused by Readability returning null.</p>
</article>
</body></html>`
  }

  beforeAll(async () => {
    imageRequestCount = {}

    server = createServer((req, res) => {
      const url = req.url ?? '/'

      if (url === '/shared-image.jpg') {
        // Track how many times this image is requested
        imageRequestCount[url] = (imageRequestCount[url] || 0) + 1
        res.writeHead(200, { 'Content-Type': 'image/jpeg' })
        res.end(Buffer.from([0xff, 0xd8, 0xff, 0xe5]))
      } else if (url === '/page-a') {
        res.writeHead(200, { 'Content-Type': 'text/html' })
        res.end(
          articleHtml('Page A', 'page-a', ['/page-b'], `http://localhost:${port}/shared-image.jpg`),
        )
      } else if (url === '/page-b') {
        res.writeHead(200, { 'Content-Type': 'text/html' })
        res.end(
          articleHtml('Page B', 'page-b', ['/page-c'], `http://localhost:${port}/shared-image.jpg`),
        )
      } else if (url === '/page-c') {
        res.writeHead(200, { 'Content-Type': 'text/html' })
        res.end(articleHtml('Page C', 'page-c', [], `http://localhost:${port}/shared-image.jpg`))
      } else if (url === '/cross-origin-seed') {
        res.writeHead(200, { 'Content-Type': 'text/html' })
        res.end(
          articleHtml(
            'Cross Origin',
            'cross-origin-seed',
            [],
            'https://example.com/external-image.jpg',
          ),
        )
      } else {
        res.writeHead(404)
        res.end()
      }
    })
    await new Promise<void>((r) => server.listen(0, r))
    port = (server.address() as { port: number }).port
  })

  afterAll(() => server.close())

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), 'site-to-md-images-crawl-'))
    imageRequestCount = {} // Reset counter
  })

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true })
  })

  it('deduplicates images across multiple crawled pages', async () => {
    await exec('bun', [
      'run',
      CLI_PATH,
      '--crawl',
      '--depth',
      '2',
      '-o',
      tmpDir,
      '--images',
      `http://localhost:${port}/page-a`,
    ])

    // Verify image was downloaded only once despite appearing on 3 pages
    expect(imageRequestCount['/shared-image.jpg']).toBe(1)

    // Verify the image file exists
    const imgPath = join(tmpDir, '_images', `localhost_${port}`, 'shared-image.jpg')
    const fileStat = await stat(imgPath)
    expect(fileStat.isFile()).toBe(true)

    // Verify all 3 markdown files reference the same image
    const pageA = await readFile(join(tmpDir, `localhost_${port}`, 'page-a.md'), 'utf-8')
    const pageB = await readFile(join(tmpDir, `localhost_${port}`, 'page-b.md'), 'utf-8')
    const pageC = await readFile(join(tmpDir, `localhost_${port}`, 'page-c.md'), 'utf-8')

    expect(pageA).toContain('![Shared Image](../_images/')
    expect(pageB).toContain('![Shared Image](../_images/')
    expect(pageC).toContain('![Shared Image](../_images/')
  })

  it('handles cross-origin images (external CDN)', async () => {
    // This test will fail to download because example.com is external
    // but should handle it gracefully
    const { stderr } = await exec('bun', [
      'run',
      CLI_PATH,
      '-o',
      tmpDir,
      '--images',
      `http://localhost:${port}/cross-origin-seed`,
    ])

    // Should log a warning about failed download
    expect(stderr).toContain('Warning: Failed to download')
    expect(stderr).toContain('https://example.com/external-image.jpg')

    // Markdown should still be written with original URL
    const mdPath = join(tmpDir, `localhost_${port}`, 'cross-origin-seed.md')
    const content = await readFile(mdPath, 'utf-8')
    expect(content).toContain('https://example.com/external-image.jpg')
  })

  it('preserves directory structure for nested image paths', async () => {
    await exec('bun', [
      'run',
      CLI_PATH,
      '--crawl',
      '-o',
      tmpDir,
      '--images',
      `http://localhost:${port}/page-a`,
    ])

    // The image path structure should be maintained
    const imgPath = join(tmpDir, '_images', `localhost_${port}`, 'shared-image.jpg')
    const fileStat = await stat(imgPath)
    expect(fileStat.isFile()).toBe(true)
  })
})
