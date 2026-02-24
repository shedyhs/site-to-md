import { Readability } from '@mozilla/readability'
import { JSDOM } from 'jsdom'
import TurndownService from 'turndown'
import { gfm } from 'turndown-plugin-gfm'

export interface ConvertResult {
  title: string
  markdown: string
  articleHtml: string
}

export function convert(html: string, url: string): ConvertResult | null {
  const dom = new JSDOM(html, { url })
  const reader = new Readability(dom.window.document)
  const article = reader.parse()

  if (!article || !article.content) {
    return null
  }

  const turndown = new TurndownService({
    headingStyle: 'atx',
    codeBlockStyle: 'fenced',
  })
  turndown.use(gfm)

  const markdown = turndown.turndown(article.content)

  return {
    title: article.title ?? '',
    markdown,
    articleHtml: article.content,
  }
}
