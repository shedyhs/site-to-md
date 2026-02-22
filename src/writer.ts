import { mkdir, writeFile } from 'node:fs/promises'
import { join, dirname } from 'node:path'

export function urlToFilePath(pageUrl: string, outputDir: string): string {
  const parsed = new URL(pageUrl)

  // Build host segment, replacing : with _ for non-default ports
  const host = parsed.port ? `${parsed.hostname}_${parsed.port}` : parsed.hostname

  // Clean pathname
  let pathname = parsed.pathname

  if (pathname === '/' || pathname === '') {
    pathname = 'index'
  } else if (pathname.endsWith('/')) {
    // Trailing slash: append index
    pathname = pathname + 'index'
    // Remove leading slash
    pathname = pathname.slice(1)
  } else {
    // Remove leading slash
    pathname = pathname.slice(1)
    // Strip .html or .htm extensions
    pathname = pathname.replace(/\.html?$/, '')
  }

  return join(outputDir, host, pathname + '.md')
}

export async function writeMarkdown(filePath: string, markdown: string): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true })
  await writeFile(filePath, markdown + '\n', 'utf-8')
}
