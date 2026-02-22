import { describe, it, expect, afterEach } from 'vitest'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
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
    // The CLI should display usage information
    expect(stdout).toBeTruthy()
  })

  it('runs the CLI binary without errors', async () => {
    // The current stub just prints a message — verify it runs
    const { stdout } = await exec('bun', ['run', CLI_PATH])
    expect(stdout).toContain('site-to-md')
  })
})
