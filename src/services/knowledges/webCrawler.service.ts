// ============================================================
// WEB CRAWLER SERVICE
// ============================================================
// BFS domain crawler — reusable by skill and textExtractor
// ============================================================

import axios from 'axios'
import * as cheerio from 'cheerio'
import { htmlCleanerService } from './htmlCleaner.service'
import { appLogger } from '../../utils/logger.util'

// ============================================================
// Types
// ============================================================

export interface CrawlOptions {
  maxPages?: number    // default 20
  maxDepth?: number    // default 2
  delayMs?: number     // ms between requests, default 400
  timeoutMs?: number   // per-request timeout, default 12000
  sameDomainOnly?: boolean  // default true
}

export interface CrawledPage {
  url: string
  title: string
  content: string
  wordCount: number
  depth: number
  statusCode: number
}

export interface CrawlResult {
  domain: string
  seedUrl: string
  pages: CrawledPage[]
  totalPages: number
  totalWords: number
  totalChars: number
  truncated: boolean
  errorCount: number
  crawledAt: string
  /** All pages concatenated with section headers — ready for ingestion */
  combinedContent: string
}

// ============================================================
// Helpers
// ============================================================

const SKIP_EXTENSIONS = /\.(pdf|docx?|xlsx?|pptx?|zip|gz|tar|rar|mp4|mp3|jpg|jpeg|png|gif|svg|ico|woff2?|ttf|eot|css|js|json|xml)(\?.*)?$/i

function extractDomain(url: string): string {
  try {
    return new URL(url).hostname
  } catch {
    return ''
  }
}

function normalizeUrl(base: string, href: string): string | null {
  try {
    const resolved = new URL(href, base)
    // Strip fragment and trailing slash for dedup
    resolved.hash = ''
    return resolved.href.replace(/\/$/, '')
  } catch {
    return null
  }
}

function extractLinks($: cheerio.CheerioAPI, baseUrl: string): string[] {
  const links: string[] = []
  $('a[href]').each((_, el) => {
    const href = $(el).attr('href') ?? ''
    if (!href || href.startsWith('mailto:') || href.startsWith('tel:') || href.startsWith('javascript:')) return
    const resolved = normalizeUrl(baseUrl, href)
    if (resolved) links.push(resolved)
  })
  return links
}

function extractTitle($: cheerio.CheerioAPI): string {
  return (
    $('meta[property="og:title"]').attr('content') ||
    $('title').text() ||
    ''
  ).trim()
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

// ============================================================
// Core crawler
// ============================================================

class WebCrawlerService {

  async crawl(seedUrl: string, options: CrawlOptions = {}): Promise<CrawlResult> {
    const {
      maxPages = 20,
      maxDepth = 2,
      delayMs = 400,
      timeoutMs = 12000,
      sameDomainOnly = true,
    } = options

    const domain = extractDomain(seedUrl)
    const visited = new Set<string>()
    const queue: Array<{ url: string; depth: number }> = [{ url: seedUrl.replace(/\/$/, ''), depth: 0 }]
    const pages: CrawledPage[] = []
    let errorCount = 0
    let truncated = false

    appLogger.info(`[WebCrawler] Starting crawl: ${seedUrl}`, { maxPages, maxDepth, domain })

    while (queue.length > 0 && pages.length < maxPages) {
      const item = queue.shift()!

      if (visited.has(item.url)) continue
      if (SKIP_EXTENSIONS.test(item.url)) continue

      visited.add(item.url)

      try {
        const res = await axios.get(item.url, {
          timeout: timeoutMs,
          headers: { 'User-Agent': 'Mozilla/5.0 (compatible; VIPER-Crawler/1.0)' },
          maxRedirects: 5,
        })

        const contentType = (res.headers['content-type'] as string) ?? ''
        if (!contentType.includes('text/html')) {
          appLogger.debug(`[WebCrawler] Skipping non-HTML: ${item.url}`)
          continue
        }

        const $ = cheerio.load(res.data)
        const title = extractTitle($)
        const content = htmlCleanerService.clean(res.data)
        const wordCount = content.split(/\s+/).filter(Boolean).length

        pages.push({
          url: item.url,
          title,
          content,
          wordCount,
          depth: item.depth,
          statusCode: res.status,
        })

        appLogger.debug(`[WebCrawler] Crawled [${pages.length}/${maxPages}] depth=${item.depth}: ${item.url} (${wordCount}w)`)

        // Enqueue linked pages up to maxDepth
        if (item.depth < maxDepth) {
          const links = extractLinks($, item.url)
          for (const link of links) {
            if (visited.has(link)) continue
            if (SKIP_EXTENSIONS.test(link)) continue
            if (sameDomainOnly && extractDomain(link) !== domain) continue
            queue.push({ url: link, depth: item.depth + 1 })
          }
        }

        // Polite delay
        if (queue.length > 0) await sleep(delayMs)

      } catch (err: any) {
        errorCount++
        appLogger.warn(`[WebCrawler] Failed to crawl ${item.url}: ${err.message}`)
      }
    }

    if (queue.length > 0 && pages.length >= maxPages) {
      truncated = true
    }

    const totalWords = pages.reduce((sum, p) => sum + p.wordCount, 0)
    const combinedContent = pages
      .map(p => `### ${p.title || p.url}\nURL: ${p.url}\n\n${p.content}`)
      .join('\n\n---\n\n')

    appLogger.info(`[WebCrawler] Completed: ${pages.length} pages, ${totalWords} words, ${errorCount} errors, truncated=${truncated}`)

    return {
      domain,
      seedUrl,
      pages,
      totalPages: pages.length,
      totalWords,
      totalChars: combinedContent.length,
      truncated,
      errorCount,
      crawledAt: new Date().toISOString(),
      combinedContent,
    }
  }

  /** Single page — thin wrapper over cheerio (no BFS) */
  async scrapeSingle(url: string, timeoutMs = 12000): Promise<CrawledPage> {
    const res = await axios.get(url, {
      timeout: timeoutMs,
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; VIPER-Crawler/1.0)' },
      maxRedirects: 5,
    })

    const $ = cheerio.load(res.data)
    const title = extractTitle($)
    const content = htmlCleanerService.clean(res.data)

    return {
      url,
      title,
      content,
      wordCount: content.split(/\s+/).filter(Boolean).length,
      depth: 0,
      statusCode: res.status,
    }
  }
}

export const webCrawlerService = new WebCrawlerService()
