import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { urlToFilePath, writeMarkdown } from '../src/writer.js'

describe('urlToFilePath', () => {
  it('basic URL', () => {
    expect(urlToFilePath('https://example.com/blog/post', '/out')).toBe(
      '/out/example.com/blog/post.md',
    )
  })

  it('root URL with trailing slash', () => {
    expect(urlToFilePath('https://example.com/', '/out')).toBe('/out/example.com/index.md')
  })

  it('root URL without trailing slash', () => {
    expect(urlToFilePath('https://example.com', '/out')).toBe('/out/example.com/index.md')
  })

  it('trailing slash on path', () => {
    expect(urlToFilePath('https://example.com/blog/', '/out')).toBe(
      '/out/example.com/blog/index.md',
    )
  })

  it('deep path', () => {
    expect(urlToFilePath('https://example.com/a/b/c/d', '/out')).toBe('/out/example.com/a/b/c/d.md')
  })

  it('strips .html extension', () => {
    expect(urlToFilePath('https://example.com/page.html', '/out')).toBe('/out/example.com/page.md')
  })

  it('strips .htm extension', () => {
    expect(urlToFilePath('https://example.com/page.htm', '/out')).toBe('/out/example.com/page.md')
  })

  it('replaces colon with underscore for non-default port', () => {
    expect(urlToFilePath('https://example.com:8080/page', '/out')).toBe(
      '/out/example.com_8080/page.md',
    )
  })

  it('ignores query parameters', () => {
    expect(urlToFilePath('https://example.com/page?id=1', '/out')).toBe('/out/example.com/page.md')
  })

  it('ignores URL fragments', () => {
    expect(urlToFilePath('https://example.com/page#section', '/out')).toBe(
      '/out/example.com/page.md',
    )
  })
})

describe('writeMarkdown', () => {
  let tmpDir: string

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), 'writer-test-'))
  })

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true })
  })

  it('creates intermediate directories and writes file with trailing newline', async () => {
    const filePath = join(tmpDir, 'a', 'b', 'c.md')
    await writeMarkdown(filePath, '# Hello')
    const content = await readFile(filePath, 'utf-8')
    expect(content).toBe('# Hello\n')
  })

  it('overwrites existing file', async () => {
    const filePath = join(tmpDir, 'file.md')
    await writeMarkdown(filePath, 'original')
    await writeMarkdown(filePath, 'updated')
    const content = await readFile(filePath, 'utf-8')
    expect(content).toBe('updated\n')
  })

  it('writes empty string as just a newline', async () => {
    const filePath = join(tmpDir, 'empty.md')
    await writeMarkdown(filePath, '')
    const content = await readFile(filePath, 'utf-8')
    expect(content).toBe('\n')
  })

  it('throws on permission denied (read-only parent)', async () => {
    const { mkdir, chmod } = await import('node:fs/promises')
    // Create read-only directory
    const readOnlyDir = join(tmpDir, 'readonly')
    await mkdir(readOnlyDir, { mode: 0o444 })

    try {
      await writeMarkdown(join(readOnlyDir, 'subdir', 'file.md'), 'content')
      expect.unreachable('should have thrown')
    } catch (err: unknown) {
      expect((err as NodeJS.ErrnoException).code).toMatch(/EACCES|EPERM/)
    } finally {
      // Restore permissions for cleanup
      await chmod(readOnlyDir, 0o755)
    }
  })
})
