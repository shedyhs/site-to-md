import { JSDOM } from 'jsdom'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join, extname, basename, relative } from 'node:path'
import { createHash } from 'node:crypto'

export function extractImageUrls(html: string, baseUrl: string): string[] {
  const dom = new JSDOM(html, { url: baseUrl })
  const images = dom.window.document.querySelectorAll('img[src]')
  const urls = new Set<string>()

  for (const img of images) {
    const src = img.getAttribute('src')
    if (!src) continue
    if (src.startsWith('data:')) continue // Skip data URLs

    try {
      const resolved = new URL(src, baseUrl)
      if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') continue
      resolved.hash = '' // Strip fragment
      urls.add(resolved.toString())
    } catch {
      continue // Invalid URL, skip
    }
  }

  return [...urls]
}

export async function downloadImage(imageUrl: string, outputDir: string): Promise<string> {
  const parsed = new URL(imageUrl)

  // Match writer.ts pattern exactly
  const host = parsed.port ? `${parsed.hostname}_${parsed.port}` : parsed.hostname

  // Build filename from pathname
  let pathname = parsed.pathname || '/image'
  if (pathname === '/') pathname = '/image.jpg'

  const ext = extname(pathname) || '.jpg'
  const base = basename(pathname, ext) || 'image'

  // Handle query param collision with hash
  let filename: string
  if (parsed.search) {
    const hash = createHash('md5').update(parsed.search).digest('hex').slice(0, 8)
    filename = `${base}_${hash}${ext}`
  } else {
    filename = `${base}${ext}`
  }

  // Build path: outputDir/_images/host/[subdirs/]filename
  const pathParts = pathname.slice(1).split('/')
  pathParts.pop() // Remove original filename
  const subdir = pathParts.length > 0 ? pathParts.join('/') : ''

  const filePath = subdir
    ? join(outputDir, '_images', host, subdir, filename)
    : join(outputDir, '_images', host, filename)

  // Fetch with full URL (including query params for CDN auth)
  const response = await fetch(imageUrl, {
    signal: AbortSignal.timeout(30_000),
    headers: { 'User-Agent': 'site-to-md' },
  })

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`)
  }

  const buffer = Buffer.from(await response.arrayBuffer())
  await mkdir(dirname(filePath), { recursive: true })
  await writeFile(filePath, buffer)

  return filePath
}

export function replaceImageUrl(markdown: string, oldUrl: string, newPath: string): string {
  const escaped = oldUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const regex = new RegExp(`(!\\[[^\\]]*\\])\\(${escaped}\\)`, 'g')
  return markdown.replace(regex, `$1(${newPath})`)
}

export function getRelativePath(fromFile: string, toFile: string): string {
  return relative(dirname(fromFile), toFile).replace(/\\/g, '/')
}

export function imageUrlToFilePath(imageUrl: string, outputDir: string): string {
  const parsed = new URL(imageUrl)
  const host = parsed.port ? `${parsed.hostname}_${parsed.port}` : parsed.hostname

  let pathname = parsed.pathname || '/image'
  if (pathname === '/') pathname = '/image.jpg'

  const ext = extname(pathname) || '.jpg'
  const base = basename(pathname, ext) || 'image'

  let filename: string
  if (parsed.search) {
    const hash = createHash('md5').update(parsed.search).digest('hex').slice(0, 8)
    filename = `${base}_${hash}${ext}`
  } else {
    filename = `${base}${ext}`
  }

  const pathParts = pathname.slice(1).split('/')
  pathParts.pop()
  const subdir = pathParts.length > 0 ? pathParts.join('/') : ''

  return subdir
    ? join(outputDir, '_images', host, subdir, filename)
    : join(outputDir, '_images', host, filename)
}
