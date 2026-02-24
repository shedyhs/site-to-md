#!/usr/bin/env node
import { createRequire } from 'node:module'
import { convert } from './converter.js'
import { crawl } from './crawler.js'
import { urlToFilePath, writeMarkdown } from './writer.js'
import { extractImageUrls, downloadImage, replaceImageUrl, getRelativePath } from './images.js'

const require = createRequire(import.meta.url)
const { version } = require('../package.json') as { version: string }

const USAGE = `Usage: site-to-md [options] <url...>

Convert web pages to markdown.

Options:
  -h, --help           Show this help message
  -v, --version        Show version number
  --crawl              Follow links on fetched pages (same-origin only)
  -d, --depth <n>      Max crawl depth (default: 1, requires --crawl)
  -o, --output <dir>   Save markdown files to directory (organized by domain/path)
  --images             Download images locally (requires --output)
`

async function fetchPage(url: string): Promise<{ html: string; url: string }> {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(30_000),
    headers: { 'User-Agent': 'site-to-md' },
  })
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`)
  }
  const html = await response.text()
  return { html, url: response.url }
}

async function main() {
  const args = process.argv.slice(2)

  if (args.includes('--help') || args.includes('-h')) {
    process.stdout.write(USAGE)
    process.exit(0)
  }

  if (args.includes('--version') || args.includes('-v')) {
    process.stdout.write(`${version}\n`)
    process.exit(0)
  }

  // Parse flags
  let doCrawl = false
  let depth = 1
  let outputDir: string | undefined
  let downloadImages = false
  const urls: string[] = []

  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (arg === '--crawl') {
      doCrawl = true
    } else if (arg === '--depth' || arg === '-d') {
      const raw = args[++i]
      if (raw === undefined || !/^\d+$/.test(raw)) {
        process.stderr.write(`Error: --depth requires a non-negative integer\n`)
        process.exit(1)
      }
      depth = parseInt(raw, 10)
    } else if (arg.startsWith('--depth=')) {
      const raw = arg.slice('--depth='.length)
      if (!/^\d+$/.test(raw)) {
        process.stderr.write(`Error: --depth requires a non-negative integer\n`)
        process.exit(1)
      }
      depth = parseInt(raw, 10)
    } else if (arg === '--output' || arg === '-o') {
      const raw = args[++i]
      if (raw === undefined || raw === '') {
        process.stderr.write(`Error: --output requires a directory path\n`)
        process.exit(1)
      }
      outputDir = raw
    } else if (arg.startsWith('--output=')) {
      const raw = arg.slice('--output='.length)
      if (raw === '') {
        process.stderr.write(`Error: --output requires a directory path\n`)
        process.exit(1)
      }
      outputDir = raw
    } else if (arg === '--images') {
      downloadImages = true
    } else {
      urls.push(arg)
    }
  }

  // Validate: --depth requires --crawl
  if (!doCrawl && args.some((a) => a === '--depth' || a === '-d' || a.startsWith('--depth='))) {
    process.stderr.write(`Error: --depth requires --crawl\n`)
    process.exit(1)
  }

  // Validate: --images requires --output
  if (downloadImages && !outputDir) {
    process.stderr.write('Error: --images requires --output\n')
    process.exit(1)
  }

  if (urls.length === 0) {
    process.stderr.write(USAGE)
    process.exit(1)
  }

  const normalizedUrls = urls.map((url) =>
    url.startsWith('http://') || url.startsWith('https://') ? url : `https://${url}`,
  )

  const downloadedImages = new Map<string, string>() // url → localFilePath

  let firstOutput = true
  let anySucceeded = false

  if (doCrawl) {
    for await (const result of crawl(normalizedUrls, { depth, fetchPage })) {
      if ('error' in result) {
        process.stderr.write(`Error: ${result.url}: ${result.error}\n`)
        continue
      }

      let converted = convert(result.html, result.url)
      if (converted === null) {
        process.stderr.write(`Warning: ${result.url}: could not extract article\n`)
        continue
      }

      if (downloadImages && converted) {
        let markdown = converted.markdown
        const imageUrls = extractImageUrls(converted.articleHtml, result.url)
        const mdFilePath = urlToFilePath(result.url, outputDir!)

        for (const imageUrl of imageUrls) {
          let localPath: string

          if (downloadedImages.has(imageUrl)) {
            localPath = downloadedImages.get(imageUrl)!
          } else {
            try {
              localPath = await downloadImage(imageUrl, outputDir!)
              downloadedImages.set(imageUrl, localPath)
            } catch (err) {
              const message = err instanceof Error ? err.message : String(err)
              process.stderr.write(`Warning: Failed to download ${imageUrl}: ${message}\n`)
              continue // Keep original URL in markdown
            }
          }

          const relativePath = getRelativePath(mdFilePath, localPath)
          markdown = replaceImageUrl(markdown, imageUrl, relativePath)
        }

        converted = { ...converted, markdown }
      }

      if (outputDir !== undefined) {
        const filePath = urlToFilePath(result.url, outputDir)
        try {
          await writeMarkdown(filePath, converted.markdown)
          process.stderr.write(`Saved: ${filePath}\n`)
          anySucceeded = true
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err)
          process.stderr.write(`Error: could not write ${filePath}: ${message}\n`)
        }
      } else {
        if (!firstOutput) process.stdout.write('\n---\n\n')
        process.stdout.write(converted.markdown)
        firstOutput = false
        anySucceeded = true
      }
    }
  } else {
    for (const url of normalizedUrls) {
      let html: string
      let finalUrl: string

      try {
        const result = await fetchPage(url)
        html = result.html
        finalUrl = result.url
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        process.stderr.write(`Error: ${url}: ${message}\n`)
        continue
      }

      let result = convert(html, finalUrl)
      if (result === null) {
        process.stderr.write(`Warning: ${url}: could not extract article\n`)
        continue
      }

      if (downloadImages && result) {
        let markdown = result.markdown
        const imageUrls = extractImageUrls(result.articleHtml, finalUrl)
        const mdFilePath = urlToFilePath(finalUrl, outputDir!)

        for (const imageUrl of imageUrls) {
          let localPath: string

          if (downloadedImages.has(imageUrl)) {
            localPath = downloadedImages.get(imageUrl)!
          } else {
            try {
              localPath = await downloadImage(imageUrl, outputDir!)
              downloadedImages.set(imageUrl, localPath)
            } catch (err) {
              const message = err instanceof Error ? err.message : String(err)
              process.stderr.write(`Warning: Failed to download ${imageUrl}: ${message}\n`)
              continue // Keep original URL in markdown
            }
          }

          const relativePath = getRelativePath(mdFilePath, localPath)
          markdown = replaceImageUrl(markdown, imageUrl, relativePath)
        }

        result = { ...result, markdown }
      }

      if (outputDir !== undefined) {
        const filePath = urlToFilePath(finalUrl, outputDir)
        try {
          await writeMarkdown(filePath, result.markdown)
          process.stderr.write(`Saved: ${filePath}\n`)
          anySucceeded = true
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err)
          process.stderr.write(`Error: could not write ${filePath}: ${message}\n`)
        }
      } else {
        if (!firstOutput) process.stdout.write('\n---\n\n')
        process.stdout.write(result.markdown)
        firstOutput = false
        anySucceeded = true
      }
    }
  }

  if (anySucceeded && outputDir === undefined) {
    process.stdout.write('\n')
  }

  process.exit(anySucceeded ? 0 : 1)
}

main()
