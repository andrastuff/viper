// ============================================================
// WEB CRAWLING SKILL
// ============================================================
// Scrape single page or crawl an entire domain.
// Dual use: pipeline query (cari tahu isi website) and
// knowledge ingestion (ambil konten untuk disimpan ke RAG).
// ============================================================

import type { ApiHandlerFn, InternalSkillMetadata, InternalSkillModule } from '../types/internal-skill.types'
import type { ToolParameterConfig } from '../database/models/Tools-parameter.model'
import { webCrawlerService } from '../services/knowledges/webCrawler.service'
import { appLogger } from '../utils/logger.util'
import { detectWebTarget } from '../utils/web-target.util'

// ============================================================
// SKILL METADATA
// ============================================================

export const webCrawlingSkill: InternalSkillMetadata = {
  name: 'Web Crawling',
  slug: 'web_crawling',
  description: 'Ambil konten dari satu halaman atau crawl seluruh halaman dalam sebuah domain website',
  handlerKey: 'handleWebCrawling',
  version: '1.0.0',
  tags: ['web', 'crawl', 'scrape', 'internet', 'website', 'domain', 'knowledge'],
  category: 'data_collection',
  isHidden: false,

  capabilities: {
    actionTypes: ['scrape', 'crawl', 'fetch', 'search', 'collect'],
    outputFormats: ['structured', 'text', 'summary'],
    triggers: [
      // Crawl / scrape intent
      'crawl', 'scrape', 'ambil konten', 'ambil isi',
      'cari tahu website', 'cari tahu di website', 'cari info di',
      'buka website', 'kunjungi website', 'buka url', 'buka link',
      'isi website', 'konten website', 'halaman website',
      'seluruh halaman', 'semua halaman', 'crawl domain',
      // Query intent using web as source
      'cari di internet', 'cek website', 'lihat website',
      'info dari website', 'ambil dari website', 'fetch website',
      // Knowledge ingestion
      'ingest website', 'simpan website ke knowledge',
      'tambahkan website', 'index website',
    ],
    context: ['web_research', 'knowledge_ingestion', 'data_collection'],
    priority: 7,
    requiresData: false,
    examplesPositive: [
      'crawl https://example.com',
      'ambil isi website example.com',
      'scrape halaman ini https://example.com/about',
      'crawl domain example.com',
      'cari info di website https://example.com',
      'telusuri lebih dalam',
      'telusuri lebih dalam lagi',
      'go even deeper',
      'crawl deeper'
    ],
    examplesNegative: [
      'apa kamu bisa web crawling',
      'apa itu web crawling',
      'bagaimana cara kerja web crawling viper',
      'web crawling tersedia tidak',
      'jelaskan fitur crawl website'
    ],
    // Contoh tanpa URL juga valid saat user sedang dalam sesi crawl aktif (refine konteks)
    // — quality layer membaca evidenceState.activeSkill untuk mendeteksi ini.
    whenToUse: [
      'User meminta mengambil, membaca, scrape, atau crawl konten dari URL/domain tertentu.',
      'User memberi URL atau domain sebagai sumber yang harus diakses.',
      'User meminta ingest/index website ke knowledge.'
    ],
    whenNotToUse: [
      'User hanya bertanya apakah Viper bisa web crawling.',
      'User bertanya definisi atau cara kerja web crawling.',
      'User tidak memberi URL/domain atau sumber web yang jelas.'
    ],
    requiredEvidence: ['web_target'],
    riskLevel: 'external',
    candidatePolicy: {
      minConfidence: 0.35,
      directExecutionPolicy: 'planner_only',
      disallowOnCapabilityQuestion: true,
      capabilityQuestionBehavior: 'prefer_knowledge'
    }
  },

  paramSchema: [
    {
      name: 'url',
      type: 'string',
      description: 'URL halaman/domain yang akan di-scrape/crawl. Skema http(s):// opsional (mis. "example.com" atau "https://example.com")',
      isRequired: true,
      label: 'URL',
      order: 1,
      config: {
        placeholder: 'example.com atau https://example.com',
        // Terima domain telanjang ATAU URL ber-skema (handler menormalkan ke https).
        pattern: '^(https?://)?([a-z0-9-]+\\.)+[a-z]{2,}.*$'
      } as ToolParameterConfig
    },
    {
      name: 'mode',
      type: 'select',
      description: 'Mode operasi: single = satu halaman saja, crawl = seluruh halaman dalam domain',
      isRequired: false,
      defaultValue: 'single',
      label: 'Mode',
      order: 2,
      config: {
        options: [
          { label: 'Single Page', value: 'single' },
          { label: 'Crawl Domain', value: 'crawl' },
        ]
      } as ToolParameterConfig
    },
    {
      name: 'maxPages',
      type: 'number',
      description: 'Maksimum halaman yang di-crawl (hanya untuk mode crawl, default: 20)',
      isRequired: false,
      defaultValue: 20,
      label: 'Max Pages',
      order: 3,
      config: {
        min: 1,
        max: 100
      } as ToolParameterConfig
    },
    {
      name: 'maxDepth',
      type: 'number',
      description: 'Kedalaman link maksimum dari seed URL (default: 2)',
      isRequired: false,
      defaultValue: 2,
      label: 'Max Depth',
      order: 4,
      config: {
        min: 1,
        max: 5
      } as ToolParameterConfig
    },
    {
      name: 'outputFormat',
      type: 'select',
      description: 'Format output: structured = tiap halaman terpisah, text = teks gabungan, summary = statistik saja',
      isRequired: false,
      defaultValue: 'structured',
      label: 'Output Format',
      order: 5,
      config: {
        options: [
          { label: 'Structured (tiap halaman)', value: 'structured' },
          { label: 'Text (gabungan)', value: 'text' },
          { label: 'Summary (statistik)', value: 'summary' },
        ]
      } as ToolParameterConfig
    },
    {
      name: 'language',
      type: 'select',
      description: 'Bahasa output',
      isRequired: false,
      defaultValue: 'id',
      label: 'Bahasa',
      order: 6,
      config: {
        options: [
          { label: 'Indonesia', value: 'id' },
          { label: 'English', value: 'en' },
        ]
      } as ToolParameterConfig
    },
  ]
}

// ============================================================
// HANDLER
// ============================================================

export const handleWebCrawling: ApiHandlerFn = async (params, context) => {
  // Sumber URL: param → attribute → ekstraksi domain dari teks query (mis. "cari tahu tentang sevaqu.com").
  const rawUrl: string = String(
    params?.url || context?.attributes?.url || detectWebTarget(context?.text || '') || ''
  ).trim()
  const mode: 'single' | 'crawl' = params?.mode === 'crawl' ? 'crawl' : 'single'
  const maxPages: number = Math.min(Number(params?.maxPages ?? 20), 100)
  const maxDepth: number = Math.min(Number(params?.maxDepth ?? 2), 5)
  const outputFormat: 'structured' | 'text' | 'summary' = params?.outputFormat ?? 'structured'
  const language: string = params?.language ?? context?.attributes?.language ?? 'id'

  // ── Validate & normalize URL ──────────────────────────────
  // Auto-prepend https:// kalau user tidak menulis skema (mis. "duluin.com").
  // Kalau https gagal, fallback ke http:// (lihat blok eksekusi di bawah).
  if (!rawUrl) {
    return {
      success: false,
      error: 'URL kosong',
      message: language === 'id'
        ? '❌ Saya butuh alamat website yang ingin ditelusuri.'
        : '❌ I need a website address to crawl.',
    }
  }
  const hadScheme = /^https?:\/\//i.test(rawUrl)
  const primaryUrl = hadScheme ? rawUrl : `https://${rawUrl}`

  appLogger.info('[WebCrawling] Received request', { url: primaryUrl, mode, maxPages, maxDepth, outputFormat })

  // Eksekusi satu URL (single/crawl) — dipakai dengan fallback skema.
  const runCrawl = async (targetUrl: string) => {
    if (mode === 'single') {
      const page = await webCrawlerService.scrapeSingle(targetUrl)
      return {
        domain: new URL(targetUrl).hostname,
        seedUrl: targetUrl,
        pages: [page],
        totalPages: 1,
        totalWords: page.wordCount,
        totalChars: page.content.length,
        truncated: false,
        errorCount: 0,
        crawledAt: new Date().toISOString(),
        combinedContent: `### ${page.title || targetUrl}\nURL: ${targetUrl}\n\n${page.content}`,
      }
    }
    return webCrawlerService.crawl(targetUrl, { maxPages, maxDepth })
  }

  let url = primaryUrl
  try {
    // ── Execute (https → fallback http jika skema auto-ditambahkan) ──
    let result
    try {
      result = await runCrawl(url)
    } catch (httpsErr) {
      if (!hadScheme) {
        url = `http://${rawUrl}`
        appLogger.warn('[WebCrawling] https failed, retrying http', { url })
        result = await runCrawl(url)
      } else {
        throw httpsErr
      }
    }

    appLogger.info('[WebCrawling] Completed', {
      mode,
      totalPages: result.totalPages,
      totalWords: result.totalWords,
      truncated: result.truncated,
    })

    // ── Shape output ──────────────────────────────────────────
    const data = buildOutput(result, outputFormat)
    const recommendation = buildRecommendation(result, mode, language)

    // P3: progresi pendalaman. Skill menentukan langkah refine berikutnya sendiri
    // (depth saat ini + apakah masih ada halaman). OfferGenerationStage menyuarakannya.
    const nextRefine = buildNextRefine({ url, mode, maxPages, maxDepth, truncated: result.truncated, language })
    if (!nextRefine) {
      recommendation.messageHints.push(
        language === 'id'
          ? 'Sudah menelusuri seluruh halaman yang terjangkau pada kedalaman ini.'
          : 'Already crawled all reachable pages at this depth.'
      )
    }

    return {
      success: true,
      data,
      recommendation,
      nextRefine,
    }

  } catch (err: any) {
    appLogger.error('[WebCrawling] Error', {
      url,
      error: err.message,
      stack: err.stack,
    })

    return {
      success: false,
      error: err.message,
      message: language === 'id'
        ? `❌ Gagal mengambil konten dari ${url}: ${err.message}`
        : `❌ Failed to fetch content from ${url}: ${err.message}`,
    }
  }
}

// ============================================================
// HELPERS
// ============================================================

function buildOutput(
  result: Awaited<ReturnType<typeof webCrawlerService.crawl>>,
  format: 'structured' | 'text' | 'summary'
) {
  const base = {
    domain: result.domain,
    seedUrl: result.seedUrl,
    totalPages: result.totalPages,
    totalWords: result.totalWords,
    totalChars: result.totalChars,
    truncated: result.truncated,
    errorCount: result.errorCount,
    crawledAt: result.crawledAt,
  }

  if (format === 'summary') {
    return {
      ...base,
      pages: result.pages.map(p => ({
        url: p.url,
        title: p.title,
        wordCount: p.wordCount,
        depth: p.depth,
      })),
    }
  }

  if (format === 'text') {
    return {
      ...base,
      combinedContent: result.combinedContent,
    }
  }

  // structured (default)
  return {
    ...base,
    pages: result.pages,
    combinedContent: result.combinedContent,
  }
}

interface NextRefine {
  label: string
  suggestedText: string
  reason: string
  paramsPatch: Record<string, unknown>
}

/**
 * Tentukan langkah pendalaman berikutnya. Single → tawarkan crawl. Crawl → perdalam
 * depth/maxPages sampai batas. Saat sudah habis (depth max & tidak truncated) →
 * undefined, sehingga tidak ada offer (Viper bilang "sudah crawl semua halaman").
 */
function buildNextRefine(opts: {
  url: string
  mode: 'single' | 'crawl'
  maxPages: number
  maxDepth: number
  truncated: boolean
  language: string
}): NextRefine | undefined {
  const id = opts.language === 'id'

  // url SELALU disertakan di paramsPatch agar offer self-contained — saat user menerima
  // ("ya"), url tidak hilang walau tidak tersimpan di activeEntities.
  if (opts.mode === 'single') {
    return {
      label: id ? 'Telusuri lebih dalam' : 'Crawl deeper',
      suggestedText: id
        ? 'Saya baru memeriksa 1 halaman utama. Mau saya telusuri lebih dalam seluruh halaman situsnya?'
        : 'I only checked the main page. Want me to crawl the whole site deeper?',
      reason: id ? 'Baru memeriksa 1 halaman utama.' : 'Only the main page was checked.',
      paramsPatch: { url: opts.url, mode: 'crawl', maxDepth: 2, maxPages: 20 },
    }
  }

  const canGoDeeper = opts.truncated || opts.maxDepth < 5
  if (!canGoDeeper) return undefined

  return {
    label: id ? 'Telusuri lebih dalam lagi' : 'Go even deeper',
    suggestedText: id
      ? 'Mau saya perdalam lagi pencariannya?'
      : 'Want me to go even deeper?',
    reason: id ? 'Masih ada halaman yang belum ditelusuri.' : 'There are still unvisited pages.',
    paramsPatch: {
      url: opts.url,
      mode: 'crawl',
      maxDepth: Math.min(opts.maxDepth + 1, 5),
      maxPages: Math.min(opts.maxPages + 20, 100),
    },
  }
}

function buildRecommendation(
  result: Awaited<ReturnType<typeof webCrawlerService.crawl>>,
  mode: string,
  language: string
) {
  const id = language === 'id'

  const messageHints: string[] = [
    id
      ? `Berhasil mengambil ${result.totalPages} halaman dari domain ${result.domain} dengan total ${result.totalWords.toLocaleString('id')} kata.`
      : `Successfully fetched ${result.totalPages} page(s) from ${result.domain} with ${result.totalWords.toLocaleString()} words.`,
  ]

  if (result.truncated) {
    messageHints.push(
      id
        ? `Crawl dihentikan karena batas halaman tercapai. Masih ada halaman yang belum dikunjungi.`
        : `Crawl stopped at page limit. There are more pages not yet visited.`
    )
  }

  if (result.errorCount > 0) {
    messageHints.push(
      id
        ? `${result.errorCount} halaman gagal diakses (timeout / 4xx / 5xx).`
        : `${result.errorCount} page(s) could not be accessed.`
    )
  }

  const nextActions: string[] = [
    id
      ? 'Gunakan data.combinedContent untuk ingest ke knowledge base.'
      : 'Use data.combinedContent to ingest into the knowledge base.',
    id
      ? 'Tampilkan ringkasan konten setiap halaman kepada user.'
      : 'Display a content summary for each crawled page to the user.',
    id
      ? mode === 'crawl'
        ? 'Jika user ingin lebih banyak halaman, tawarkan untuk menaikkan maxPages.'
        : 'Jika user ingin crawl seluruh domain, gunakan mode: crawl.'
      : mode === 'crawl'
        ? 'If user wants more pages, offer to increase maxPages.'
        : 'If user wants the full domain crawl, use mode: crawl.',
  ]

  return { messageHints, nextActions }
}

// ============================================================
// DEFAULT EXPORT (for auto-discovery)
// ============================================================

export default {
  metadata: webCrawlingSkill,
  handler: handleWebCrawling,
} as InternalSkillModule
