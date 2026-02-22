import { describe, it, expect, afterEach, beforeAll, afterAll } from 'vitest'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { convert } from '../src/converter.js'

const exec = promisify(execFile)
const CLI_PATH = join(import.meta.dirname, '..', 'dist', 'index.js')
const E2E_OUTPUT = join(import.meta.dirname, '..', 'test-output-tmp')

/**
 * E2E tests verify the tool from the user's perspective:
 * - Running the CLI binary and checking stdout/stderr/exit codes
 * - Full conversion pipeline: realistic HTML → markdown output quality
 */

describe('E2E: Converter pipeline', () => {
  it('converts a realistic blog post HTML to clean markdown', () => {
    const html = `
      <!DOCTYPE html>
      <html lang="en">
      <head>
        <meta charset="utf-8">
        <title>Understanding Async/Await in JavaScript</title>
        <link rel="stylesheet" href="/styles.css">
      </head>
      <body>
        <nav><a href="/">Home</a><a href="/blog">Blog</a></nav>
        <article>
          <h1>Understanding Async/Await in JavaScript</h1>
          <p>Async/await is a modern way to handle asynchronous operations in JavaScript.
             It was introduced in ES2017 and has since become the preferred pattern.</p>
          <h2>Basic Usage</h2>
          <p>Here's a simple example of using async/await:</p>
          <pre><code>async function fetchData() {
  const response = await fetch('/api/data');
  const data = await response.json();
  return data;
}</code></pre>
          <h2>Error Handling</h2>
          <p>You can use <strong>try/catch</strong> blocks to handle errors:</p>
          <pre><code>try {
  const data = await fetchData();
  console.log(data);
} catch (error) {
  console.error('Failed:', error);
}</code></pre>
          <p>This makes error handling much more readable than chaining <code>.catch()</code> calls.</p>
          <h2>Key Benefits</h2>
          <ul>
            <li>Cleaner syntax compared to promise chains</li>
            <li>Easier debugging with standard try/catch</li>
            <li>Better stack traces</li>
          </ul>
          <p>For more details, visit <a href="https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Statements/async_function">MDN docs</a>.</p>
        </article>
        <footer><p>&copy; 2024 Example Blog</p></footer>
      </body>
      </html>
    `

    const result = convert(html, 'https://example.com/blog/async-await')
    expect(result).not.toBeNull()

    // Title extraction
    expect(result!.title).toBe('Understanding Async/Await in JavaScript')

    // Headings preserved as ATX style
    expect(result!.markdown).toContain('## Basic Usage')
    expect(result!.markdown).toContain('## Error Handling')
    expect(result!.markdown).toContain('## Key Benefits')

    // Code blocks preserved as fenced
    expect(result!.markdown).toContain('```')
    expect(result!.markdown).toContain('async function fetchData()')
    expect(result!.markdown).toContain('await fetch')

    // Inline code preserved
    expect(result!.markdown).toContain('`.catch()`')

    // Bold text preserved
    expect(result!.markdown).toContain('**try/catch**')

    // Links preserved
    expect(result!.markdown).toContain('[MDN docs]')
    expect(result!.markdown).toContain('https://developer.mozilla.org')

    // List items preserved
    expect(result!.markdown).toContain('Cleaner syntax')
    expect(result!.markdown).toContain('Easier debugging')

    // Nav/footer stripped by Readability (not in article content)
    expect(result!.markdown).not.toContain('© 2024')
  })

  it('converts a documentation page with tables (GFM)', () => {
    const html = `
      <html><head><title>API Reference</title></head>
      <body>
        <article>
          <h1>API Reference</h1>
          <p>The following endpoints are available in our REST API for managing resources.</p>
          <table>
            <thead>
              <tr><th>Method</th><th>Endpoint</th><th>Description</th></tr>
            </thead>
            <tbody>
              <tr><td>GET</td><td>/api/users</td><td>List all users</td></tr>
              <tr><td>POST</td><td>/api/users</td><td>Create a user</td></tr>
              <tr><td>DELETE</td><td>/api/users/:id</td><td>Delete a user</td></tr>
            </tbody>
          </table>
          <p>All endpoints require authentication via Bearer token in the Authorization header.</p>
        </article>
      </body>
      </html>
    `

    const result = convert(html, 'https://example.com/docs/api')
    expect(result).not.toBeNull()
    expect(result!.title).toBe('API Reference')

    // GFM tables should be rendered
    expect(result!.markdown).toContain('Method')
    expect(result!.markdown).toContain('GET')
    expect(result!.markdown).toContain('/api/users')
    expect(result!.markdown).toContain('|')
  })

  it('converts a page with strikethrough text (GFM)', () => {
    const html = `
      <html><head><title>Changelog</title></head>
      <body>
        <article>
          <h1>Changelog</h1>
          <p>Here are the recent changes to our product and platform updates.</p>
          <p><del>Removed feature X</del> — replaced with feature Y for better performance.</p>
          <p>We continue to improve our platform with regular updates and fixes.</p>
          <p>Stay tuned for more updates in the coming weeks and months ahead.</p>
        </article>
      </body>
      </html>
    `

    const result = convert(html, 'https://example.com/changelog')
    expect(result).not.toBeNull()
    expect(result!.markdown).toContain('~Removed feature X~')
  })

  it('returns null for a page with no article content (e.g. login page)', () => {
    const html = `
      <html><head><title>Login</title></head>
      <body>
        <form action="/login" method="post">
          <input type="text" name="username">
          <input type="password" name="password">
          <button type="submit">Login</button>
        </form>
      </body>
      </html>
    `

    const result = convert(html, 'https://example.com/login')
    expect(result).toBeNull()
  })

  it('handles HTML with images by converting to markdown image syntax', () => {
    const html = `
      <html><head><title>Gallery</title></head>
      <body>
        <article>
          <h1>Photo Gallery</h1>
          <p>Here are some photos from our recent event that we wanted to share.</p>
          <p><img src="https://example.com/photo1.jpg" alt="Sunset at the beach"></p>
          <p>The event was a great success with many attendees joining from around the world.</p>
          <p>We look forward to hosting more events like this in the near future.</p>
        </article>
      </body>
      </html>
    `

    const result = convert(html, 'https://example.com/gallery')
    expect(result).not.toBeNull()
    expect(result!.markdown).toContain('![Sunset at the beach]')
    expect(result!.markdown).toContain('https://example.com/photo1.jpg')
  })
})

describe('E2E: CLI binary', () => {
  afterEach(async () => {
    await rm(E2E_OUTPUT, { recursive: true, force: true })
  })

  it('shows help text with --help flag', async () => {
    const { stdout } = await exec('bun', ['run', CLI_PATH, '--help'])
    expect(stdout).toContain('Usage: site-to-md')
  })

  it('shows usage on stderr when run with no arguments', async () => {
    try {
      await exec('bun', ['run', CLI_PATH])
      expect.unreachable('should have exited with non-zero')
    } catch (err: unknown) {
      const e = err as { stderr: string; code: number }
      expect(e.stderr).toContain('Usage: site-to-md')
      expect(e.code).toBe(1)
    }
  })
})

describe('E2E: CLI fetch', () => {
  let server: ReturnType<typeof createServer>
  let port: number

  beforeAll(async () => {
    server = createServer((req, res) => {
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

  it('--depth without --crawl prints error and exits 1', async () => {
    try {
      await exec('bun', ['run', CLI_PATH, '--depth', '2', `http://localhost:${port}`])
      expect.unreachable('should have exited with non-zero')
    } catch (err: unknown) {
      const e = err as { stderr: string; code: number }
      expect(e.stderr).toContain('--depth requires --crawl')
      expect(e.code).toBe(1)
    }
  })

  it('--depth with non-integer value prints error and exits 1', async () => {
    try {
      await exec('bun', ['run', CLI_PATH, '--crawl', '--depth', 'abc', `http://localhost:${port}`])
      expect.unreachable('should have exited with non-zero')
    } catch (err: unknown) {
      const e = err as { stderr: string; code: number }
      expect(e.stderr).toContain('--depth requires a non-negative integer')
      expect(e.code).toBe(1)
    }
  })

  it('single URL → outputs markdown', async () => {
    const { stdout } = await exec('bun', ['run', CLI_PATH, `http://localhost:${port}`])
    expect(stdout.toLowerCase()).toContain('test article')
  })

  it('multiple URLs → outputs separated by ---', async () => {
    const { stdout } = await exec('bun', [
      'run',
      CLI_PATH,
      `http://localhost:${port}`,
      `http://localhost:${port}`,
    ])
    expect(stdout).toContain('---')
    expect(stdout.split('---').length).toBe(2)
    expect(stdout.trimEnd()).not.toMatch(/---\s*$/)
  })

  it('invalid URL → prints error to stderr, exits 1', async () => {
    try {
      await exec('bun', ['run', CLI_PATH, 'http://localhost:1'])
      expect.unreachable('should have exited with non-zero')
    } catch (err: unknown) {
      const e = err as { stderr: string; code: number }
      expect(e.stderr).toContain('Error:')
      expect(e.code).toBe(1)
    }
  })

  it('--version → prints version number', async () => {
    const { stdout } = await exec('bun', ['run', CLI_PATH, '--version'])
    expect(stdout).toContain('0.1.0')
  })

  it('mixed success/failure → exit 0 if at least one succeeds', async () => {
    const { stdout, stderr } = await exec('bun', [
      'run',
      CLI_PATH,
      'http://localhost:1',
      `http://localhost:${port}`,
    ])
    expect(stdout.toLowerCase()).toContain('test article')
    expect(stderr).toContain('Error:')
  })

  it('short flags -h and -v work', async () => {
    const { stdout: helpOut } = await exec('bun', ['run', CLI_PATH, '-h'])
    expect(helpOut).toContain('Usage: site-to-md')

    const { stdout: versionOut } = await exec('bun', ['run', CLI_PATH, '-v'])
    expect(versionOut).toContain('0.1.0')
  })
})

describe('E2E: CLI crawl', () => {
  let server: ReturnType<typeof createServer>
  let port: number

  // Page content helpers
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
  <p>A third paragraph ensures we have sufficient content density. This article body
  is intentionally verbose to avoid flaky tests caused by Readability returning null.</p>
</article>
</body></html>`
  }

  beforeAll(async () => {
    server = createServer((req, res) => {
      const url = req.url ?? '/'
      res.writeHead(200, { 'Content-Type': 'text/html' })

      if (url === '/seed') {
        // Seed page links to /linked-a and /linked-b, and a cross-origin link
        res.end(
          articleHtml('Seed Page', 'seed-page', [
            '/linked-a',
            '/linked-b',
            'https://cross-origin.example.com/page',
          ]),
        )
      } else if (url === '/linked-a') {
        res.end(articleHtml('Linked Page A', 'linked-page-a', []))
      } else if (url === '/linked-b') {
        res.end(articleHtml('Linked Page B', 'linked-page-b', ['/linked-a']))
      } else if (url === '/dedup-seed') {
        // Seed page with the same link appearing twice
        res.end(articleHtml('Dedup Seed', 'dedup-seed', ['/linked-a', '/linked-a', '/linked-a']))
      } else if (url === '/depth0-seed') {
        res.end(articleHtml('Depth Zero Seed', 'depth-zero-seed', ['/linked-a', '/linked-b']))
      } else {
        res.end(articleHtml('Default Page', 'default-page', []))
      }
    })
    await new Promise<void>((resolve) => server.listen(0, resolve))
    port = (server.address() as { port: number }).port
  })

  afterAll(() => server.close())

  it('--crawl fetches seed and same-origin linked pages', async () => {
    const { stdout } = await exec('bun', [
      'run',
      CLI_PATH,
      '--crawl',
      `http://localhost:${port}/seed`,
    ])
    expect(stdout).toContain('seed-page')
    expect(stdout).toContain('linked-page-a')
    expect(stdout).toContain('linked-page-b')
  })

  it('--crawl skips cross-origin links', async () => {
    const { stdout } = await exec('bun', [
      'run',
      CLI_PATH,
      '--crawl',
      `http://localhost:${port}/seed`,
    ])
    expect(stdout).not.toContain('cross-origin.example.com')
  })

  it('output contains --- separators between crawled pages', async () => {
    const { stdout } = await exec('bun', [
      'run',
      CLI_PATH,
      '--crawl',
      `http://localhost:${port}/seed`,
    ])
    expect(stdout).toContain('---')
  })

  it('--crawl --depth 0 only fetches the seed URL', async () => {
    const { stdout } = await exec('bun', [
      'run',
      CLI_PATH,
      '--crawl',
      '--depth',
      '0',
      `http://localhost:${port}/depth0-seed`,
    ])
    expect(stdout).toContain('depth-zero-seed')
    expect(stdout).not.toContain('linked-page-a')
    expect(stdout).not.toContain('linked-page-b')
  })

  it('--crawl deduplicates pages when same link appears multiple times', async () => {
    const { stdout } = await exec('bun', [
      'run',
      CLI_PATH,
      '--crawl',
      `http://localhost:${port}/dedup-seed`,
    ])
    // linked-page-a body text should appear only once despite being linked 3 times
    const linkedACount = (stdout.match(/linked-page-a/g) ?? []).length
    expect(linkedACount).toBe(1)
  })

  it('help text includes --crawl and --depth options', async () => {
    const { stdout } = await exec('bun', ['run', CLI_PATH, '--help'])
    expect(stdout).toContain('--crawl')
    expect(stdout).toContain('--depth')
  })
})
