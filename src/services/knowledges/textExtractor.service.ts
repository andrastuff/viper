import axios from 'axios'
import * as cheerio from 'cheerio'
// @ts-ignore
import pdf from 'pdf-parse'
import mammoth from 'mammoth'
import { htmlCleanerService } from './htmlCleaner.service'
import { webCrawlerService, type CrawlOptions, type CrawlResult } from './webCrawler.service'

class TextExtractorService {

  // =========================================================
  // UNIVERSAL FILE DOWNLOADER (MinIO / S3 / CDN / Gateway)
  // =========================================================
  private async downloadFile(url: string): Promise<Buffer> {
    console.log('[Extractor] Downloading:', url)

    const res = await axios.get(url, {
      responseType: 'arraybuffer',
      timeout: 20000
    })

    return Buffer.from(res.data)
  }

  // =========================================================
  // TEXT (manual input)
  // =========================================================
  async fromText(content: string): Promise<string> {
    return this.cleanText(content)
  }

  // =========================================================
  // WEB SCRAPER
  // =========================================================
  async fromWeb(url: string): Promise<string> {
    console.log('[Extractor] Scraping web:', url)

    const res = await axios.get(url, {
      timeout: 15000,
      headers: { 'User-Agent': 'Mozilla/5.0' }
    })

    return htmlCleanerService.clean(res.data)
  }

  // =========================================================
  // WEB CRAWL (multi-page BFS)
  // =========================================================
  async fromWebCrawl(url: string, options?: CrawlOptions): Promise<CrawlResult> {
    return webCrawlerService.crawl(url, options)
  }

  // =========================================================
  // PDF EXTRACTOR (from URL)
  // =========================================================
  async fromPDF(url: string): Promise<string> {
    console.log('[Extractor] Extracting PDF:', url)
    const buffer = await this.downloadFile(url)
    return this.fromPDFBuffer(buffer)
  }

  // =========================================================
  // PDF EXTRACTOR (from Buffer — for preview/upload)
  // =========================================================
  async fromPDFBuffer(buffer: Buffer): Promise<string> {
    const pdfParse = typeof pdf === 'function'
      ? pdf
      : (pdf as any).default || pdf

    const data = await pdfParse(buffer)
    return this.cleanText(data.text)
  }

  // =========================================================
  // DOCX EXTRACTOR (from URL)
  // =========================================================
  async fromDocx(url: string): Promise<string> {
    console.log('[Extractor] Extracting DOCX:', url)
    const buffer = await this.downloadFile(url)
    return this.fromDocxBuffer(buffer)
  }

  // =========================================================
  // DOCX EXTRACTOR (from Buffer — for preview/upload)
  // =========================================================
  async fromDocxBuffer(buffer: Buffer): Promise<string> {
    const result = await mammoth.extractRawText({ buffer })
    return this.cleanText(result.value)
  }

  // =========================================================
  // TEXT NORMALIZER (IMPORTANT FOR RAG)
  // =========================================================
  private cleanText(text: string): string {
    return text
      .replace(/\r/g, '')
      .replace(/\t/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/\n+/g, '\n')
      .trim()
  }
}

export const textExtractorService = new TextExtractorService()