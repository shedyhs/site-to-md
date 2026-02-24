import { describe, it, expect } from 'vitest'
import { convert } from '../src/converter.js'

describe('convert', () => {
  it('converts HTML article to markdown', () => {
    const html = `
      <html><head><title>Test Page</title></head>
      <body>
        <article>
          <h1>Hello World</h1>
          <p>This is a paragraph with <strong>bold</strong> text.</p>
          <p>Another paragraph to ensure Readability picks this up as an article.</p>
          <p>Third paragraph for good measure in content extraction.</p>
        </article>
      </body></html>
    `
    const result = convert(html, 'https://example.com')
    expect(result).not.toBeNull()
    expect(result!.title).toBe('Test Page')
    expect(result!.markdown).toContain('**bold**')
  })

  it('returns null for non-article content', () => {
    const html = '<html><head><title>Empty</title></head><body></body></html>'
    const result = convert(html, 'https://example.com')
    expect(result).toBeNull()
  })

  it('converts headings to ATX style', () => {
    const html = `
      <html><head><title>Headings</title></head>
      <body>
        <article>
          <h2>Subtitle</h2>
          <p>Content paragraph here for readability to pick up.</p>
          <p>More content to ensure readability processes this article.</p>
          <p>Even more content for good measure in the article body.</p>
        </article>
      </body></html>
    `
    const result = convert(html, 'https://example.com')
    expect(result).not.toBeNull()
    expect(result!.markdown).toContain('## Subtitle')
  })

  it('converts links to markdown format', () => {
    const html = `
      <html><head><title>Links</title></head>
      <body>
        <article>
          <p>Visit <a href="https://example.com/about">the about page</a> for more info.</p>
          <p>More content to ensure readability processes this article properly.</p>
          <p>Even more content for good measure in the article body text.</p>
        </article>
      </body></html>
    `
    const result = convert(html, 'https://example.com')
    expect(result).not.toBeNull()
    expect(result!.markdown).toContain('[the about page](https://example.com/about)')
  })

  it('converts code blocks to fenced style', () => {
    const html = `
      <html><head><title>Code</title></head>
      <body>
        <article>
          <h1>Code Example</h1>
          <p>Here is some example code for demonstration purposes and context.</p>
          <pre><code>const x = 1</code></pre>
          <p>More text after the code block to fill out the article content.</p>
        </article>
      </body></html>
    `
    const result = convert(html, 'https://example.com')
    expect(result).not.toBeNull()
    expect(result!.markdown).toContain('```')
    expect(result!.markdown).toContain('const x = 1')
  })

  it('returns articleHtml alongside markdown', () => {
    const html =
      '<html><body><article><h1>Title</h1><p>Content with enough text for Readability.</p></article></body></html>'
    const result = convert(html, 'https://example.com')
    expect(result).not.toBeNull()
    expect(result!.articleHtml).toContain('Title')
    expect(result!.articleHtml).toContain('Content')
  })
})
