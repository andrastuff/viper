import { Ollama } from 'ollama'
import { config } from '../../config'
import { withTimeout } from '../../utils/async-helpers.util'

// ============================================================
// Ollama Service — wrapper untuk embed & chat
// ============================================================

export type ChatRole = 'system' | 'user' | 'assistant'

export interface ChatMessage {
  role: ChatRole
  content: string
}

// Timeout configuration
const OLLAMA_TIMEOUT_MS = 25000; // 25 seconds

class OllamaService {
  private client: Ollama

  constructor() {
    this.client = new Ollama({ host: config.ollama.baseUrl })
  }

  // ----------------------------------------------------------
  // Generate embedding vector dari teks menggunakan Nomic
  // ----------------------------------------------------------
  async embed(text: string): Promise<number[]> {
    return withTimeout(
      this.client.embeddings({
        model: config.ollama.embedModel,
        prompt: text,
      }).then(response => response.embedding),
      OLLAMA_TIMEOUT_MS,
      'ollama.embed'
    );
  }

  // ----------------------------------------------------------
  // Embed banyak teks sekaligus (untuk indexing intent)
  // ----------------------------------------------------------
  async embedBatch(texts: string[]): Promise<number[][]> {
    // Process with concurrency limit to avoid overwhelming Ollama
    const embeddings = await Promise.all(texts.map((t) => this.embed(t)))
    return embeddings
  }

  // ----------------------------------------------------------
  // Naturalisasi JSON result dari API jadi kalimat manusia
  // ----------------------------------------------------------
  async naturalize(
    apiResult: unknown,
    originalQuery: string,
    userName: string,
    language = 'Indonesia',
    llmModel = config.ollama.llmModel,
    options: { temperature?: number; num_predict?: number; onToken?: (token: string) => void } = {}
  ): Promise<string> {
    
   // ⏱️ start timer
    const start = Date.now()

    const recall = this.extractMemoryRecall(apiResult)
    const isMultiResult = !recall && this.isMultiResult(apiResult)
    let prompt: string
    const firstName = userName.split(' ')[0]
    const userContext = firstName 
    ? `Nama pengguna: "${firstName}"` 
    : '';
    
    if (recall) {
      const itemsText = (recall.items || [])
        .map((it: any, i: number) => {
          const summary = it?.summary || it?.topic || it?.topicLabel || it?.intent || '(tanpa ringkasan)'
          const activityTime = it?.updated_at || it?.created_at
          const timeText = activityTime ? ` (${activityTime})` : ''
          return `${i + 1}. ${summary}${timeText}`
        })
        .join('\n')
      prompt = `
Kamu adalah asisten yang merangkum riwayat percakapan dari data JSON.
${userContext}
Pengguna Bertanya: "${originalQuery}"

Daftar item memory (${recall.items?.length || 0} item):
${itemsText || '(kosong)'}

Tugas: Jawab dalam bahasa ${language}.
ATURAN KETAT:
- Tampilkan SEMUA item di atas sebagai daftar bernomor, satu baris per item.
- Jangan menyebut pertanyaan "${originalQuery}" sebagai isi riwayat kecuali memang ada di daftar item.
- Jangan memilih satu sorotan saja; rangkum semua item yang tersedia.
- Setiap baris harus ringkas dari summary item; ubah istilah Inggris ke bahasa ${language}.
- Jika daftar kosong, katakan tidak ada riwayat yang cocok.
`.trim()
    } else if (isMultiResult) {
      // Multi-result: ada beberapa tool/knowledge yang dijalankan
      const resultsObj = apiResult as Record<string, unknown>
      
      const resultsList = Object.entries(resultsObj)
        .map(([tool, result]) => {
          // Handle nested error
          if (result && typeof result === 'object' && 'error' in result) {
            return `- ${tool}: ERROR - ${(result as any).error}`
          }
          return `- ${tool}: ${JSON.stringify(result)}`
        })
        .join('\n\n')
      
      prompt = `
Kamu adalah asisten yang mengubah data JSON menjadi kalimat.
${userContext}
Pengguna Bertanya: "${originalQuery}"

Hasil JSON beberapa Tools/Knowledge:
${resultsList}

Tugas: Gunakan data JSON diatas sebagai referensi untuk menjawab dengan natural dalam bahasa ${language}.
Langsung jawab dengan kalimat yang ramah dan informatif.
`.trim()
      
    } else if (this.isMemoryRecallResult(apiResult)) {
      // Memory recall: WAJIB melistkan SEMUA item, jangan kolaps ke satu sorotan.
      const recall = this.extractMemoryRecall(apiResult)
      const itemsText = (recall?.items || [])
        .map((it: any, i: number) => `${i + 1}. ${it?.summary || it?.topicLabel || it?.intent || '(tanpa ringkasan)'}`)
        .join('\n')
      prompt = `
Kamu adalah asisten yang merangkum riwayat percakapan dari data JSON.
${userContext}
Pengguna Bertanya: "${originalQuery}"

Daftar item memory (${recall?.items?.length || 0} item):
${itemsText || '(kosong)'}

Tugas: Jawab dalam bahasa ${language}.
ATURAN KETAT:
- Tampilkan SEMUA item di atas sebagai daftar bernomor (1 baris per item) — JANGAN hanya satu, JANGAN memilih satu sorotan saja.
- Setiap baris ringkas dari "summary" item; ubah istilah Inggris ke bahasa ${language}.
- Awali dengan satu kalimat pembuka singkat, lalu daftarnya. Jangan mengarang item yang tidak ada.
- Jika daftar kosong, katakan tidak ada riwayat yang cocok.
`.trim()
    } else {
      // Single result: hanya satu API/tool yang dijalankan
      prompt = `
Kamu adalah asisten yang mengubah data JSON menjadi kalimat.
${userContext}
Pengguna Bertanya: "${originalQuery}"

Data JSON:
${JSON.stringify(apiResult, null, 2)}

Tugas: Gunakan data JSON sebagai referensi untuk menjawab dengan natural dalam bahasa ${language}.
Jika data api berisi bahasa inggris, ubah ke bahasa ${language}.
Langsung jawab dengan kalimat yang ramah dan informatif.
Tawarkan bantuan lain jika perlu.
`.trim()
    }

    console.log(`[Ollama prompt]:`, prompt)

    const chatOptions = {
      temperature: options.temperature ?? 0.4,   // rendah agar konsisten
      num_predict: options.num_predict ?? 256,    // batasi output agar cepat
    }

    // Token streaming (opt-in via onToken). Dibatasi oleh timeout naturalization stage di luar.
    if (options.onToken) {
      try {
        const stream = await this.client.chat({
          model: llmModel,
          messages: [{ role: 'user', content: prompt }],
          stream: true,
          options: chatOptions,
        } as any)
        let full = ''
        for await (const part of stream as any) {
          const delta: string | undefined = part?.message?.content
          if (delta) {
            full += delta
            try { options.onToken(delta) } catch { /* emit non-blocking */ }
          }
        }
        console.log(`[Planner] ${llmModel} (stream) response time: ${Date.now() - start} ms`)
        return full
      } catch (error) {
        console.warn('[Ollama] streaming failed, fallback to non-stream:', error instanceof Error ? error.message : error)
      }
    }

    const response = await withTimeout(
      this.client.chat({
        model: llmModel,
        messages: [{ role: 'user', content: prompt }],
        options: chatOptions,
      }),
      OLLAMA_TIMEOUT_MS,
      'ollama.naturalize'
    );

    const duration = Date.now() - start
    console.log(`[Planner] ${llmModel} with options ${JSON.stringify(options)} response time: ${duration} ms (${(duration/1000).toFixed(2)} s)`)

    return response.message.content
  }

  /** Deteksi hasil memory_recall (langsung atau dibungkus { memory_recall: {...} }). */
  private extractMemoryRecall(result: unknown): { items?: any[] } | null {
    if (!result || typeof result !== 'object') return null
    const isRecall = (v: any) => v && typeof v === 'object' &&
      (v.kind === 'memory_recall' || v.source === 'episodic_memory') && Array.isArray(v.items)
    if (isRecall(result)) return result as any
    for (const value of Object.values(result as Record<string, unknown>)) {
      if (isRecall(value)) return value as any
    }
    return null
  }

  private isMemoryRecallResult(result: unknown): boolean {
    return this.extractMemoryRecall(result) !== null
  }

  private isMultiResult(result: unknown): boolean {
    if (!result || typeof result !== 'object') return false
    
    // Check if it looks like { toolSlug: result, toolSlug2: result }
    // Multi-result biasanya punya keys yang semuanya string & values yang bervariasi
    const obj = result as Record<string, unknown>
    const keys = Object.keys(obj)
    
    if (keys.length === 0) return false
    
    // Jika hanya 1 key, anggap single result
    if (keys.length === 1) return false
    
    // Deteksi: jika ada key seperti 'error', 'message', 'data' → mungkin single result terstruktur
    const singleResultKeys = ['error', 'message', 'data', 'status', 'code', 'result']
    if (keys.every(k => singleResultKeys.includes(k))) return false
    
    // Deteksi: jika keys terlihat seperti intent slugs (underscore, lowercase)
    const looksLikeSlugs = keys.every(k => /^[a-z_]+$/.test(k))
    if (looksLikeSlugs) return true
    
    // Default: jika lebih dari 3 keys, anggap multi
    return keys.length > 3
  }

  // ----------------------------------------------------------
  // Extract parameter dari user input berdasarkan prompt
  // ----------------------------------------------------------
  async extractParam(
    userInput: string,
    paramDescription: string,
    paramType: string,
    defaultValue: any,
  ): Promise<unknown> {
    const prompt = `
  Tugas: Ambil nilai untuk "${paramDescription}" dari input pengguna di bawah ini.
  Input dari Pengguna: "${userInput}"
  Tipe Target: ${paramType}

  Aturan Ketat:
  1. Kembalikan HANYA nilai aslinya saja.
  2. Jika informasi "${paramDescription}" TIDAK ADA dalam input pengguna, jawab dengan kata "null".
  3. Jangan berikan penjelasan apapun, tanda baca atau karakter tambahan.
  4. JANGAN menebak atau menggunakan nilai default jika tidak disebutkan secara eksplisit.

  Nilai:`.trim()

  // console.log(`[Ollama] Extracting param "${paramDescription}" with prompt:`, prompt)

    const response = await withTimeout(
      this.client.chat({
        model: config.ollama.naturalModel,
        messages: [{ role: 'user', content: prompt }],
        options: {
          temperature: 0,
          num_predict: 30
        },
      }),
      OLLAMA_TIMEOUT_MS,
      'ollama.extractParam'
    );

    let raw = response.message.content.trim();
    
    // Membersihkan karakter yang sering ikut muncul
    raw = raw.replace(/['"]+/g, '').trim();

    // Jika ingin menghapus titik di akhir kalimat saja (bukan di tengah)
    if (raw.endsWith('.')) {
      raw = raw.slice(0, -1);
    }

    // console.log(`[Ollama] Raw output for ${paramDescription}: "${raw}"`);

    // Validasi hasil
    if (raw.toLowerCase() === 'null' || raw === '') {
      // Gunakan defaultValue jika tersedia (bukan undefined/null)
      if (defaultValue !== undefined && defaultValue !== null) {
        console.log(`[Ollama] Using defaultValue for "${paramDescription}":`, defaultValue);
        // return defaultValue;
      }
      return null;
    }

    return raw;
  }

  // ===========================================================
  // Generic chat helper (dipakai banyak service)
  // ===========================================================
  async chat(
    provider: string,
    llmModel: string,
    prompt: string,
    options: { temperature?: number; num_predict?: number } = {}
  ): Promise<string> {
    console.log(`[Ollama] Chatting with prompt:`, prompt)
    // ⏱️ start timer
    const start = Date.now()
    
    const response = await withTimeout(
      this.client.chat({
        model: llmModel,
        messages: [{ role: 'user', content: prompt }],
        options: {
          temperature: options.temperature ?? 0.4,
          num_predict: options.num_predict ?? 128,
        },
      }),
      OLLAMA_TIMEOUT_MS,
      'ollama.chat'
    );

    const duration = Date.now() - start
    console.log(`[Chat Ollama] ${llmModel} with options ${JSON.stringify(options)} response time: ${duration} ms (${(duration/1000).toFixed(2)} s)`)

    return response.message.content.trim()
  }

  // ===========================================================
  // NEW: MESSAGE-BASED CHAT (FOR RAG / AGENT / MODFILE)
  // ===========================================================
  async chatMessage(
    messages: ChatMessage[],
    llmModel: string = config.ollama.llmModel,
    options: { temperature?: number; num_predict?: number; onToken?: (token: string) => void } = {}
  ): Promise<string> {

    // ⏱️ start timer
    const start = Date.now()

    console.log(`[Ollama] chatMessage with model ${llmModel} and messages:`, messages)

    const chatOptions = {
      temperature: options.temperature ?? 0.8,
      presence_penalty: 1.5,
      top_k: 20,
      top_p: 0.95,
      num_predict: options.num_predict ?? 512,
    }

    // Token streaming (opt-in via onToken), fallback non-stream bila gagal.
    if (options.onToken) {
      try {
        const stream = await this.client.chat({
          model: llmModel, messages, options: chatOptions, stream: true, think: false,
        } as any)
        let full = ''
        for await (const part of stream as any) {
          const delta: string | undefined = part?.message?.content
          if (delta) { full += delta; try { options.onToken(delta) } catch { /* non-blocking */ } }
        }
        console.log(`[Ollama] chatMessage (stream) response time: ${Date.now() - start} ms`)
        return full.trim()
      } catch (error) {
        console.warn('[Ollama] chatMessage streaming failed, fallback non-stream:', error instanceof Error ? error.message : error)
      }
    }

    const response = await withTimeout(
      this.client.chat({
        model: llmModel,
        messages,
        options: chatOptions,
        stream: false,
        think: false,
      }),
      OLLAMA_TIMEOUT_MS,
      'ollama.chatMessage'
    );

    const duration = Date.now() - start
    console.log(`[Planner] ${llmModel} with options ${JSON.stringify(options)} response time: ${duration} ms (${(duration/1000).toFixed(2)} s)`)

    return response.message.content.trim()
  }

  // ===========================================================
  // STRICT JSON GENERATOR (FOR PLANNER / EXTRACTOR / CLASSIFIER)
  // ===========================================================
  async generateJson(prompt: string, options: { temperature?: number; num_predict?: number } = {}): Promise<string> {
    console.log(`[Ollama model generateJson]:`, config.ollama.llmModel)
    const response = await withTimeout(
      this.client.chat({
        model: config.ollama.llmModel,
        messages: [
          {
            role: 'system',
            content: 'Return valid JSON only. Do not include markdown, explanation, or text outside the JSON object.'
          },
          { role: 'user', content: prompt },
        ],
        format: 'json',
        options: {
          temperature: options.temperature ?? 0,
          num_predict: options.num_predict ?? 64,
        },
        stream: false,
        think: false,
      } as any),
      OLLAMA_TIMEOUT_MS,
      'ollama.generateJson'
    ) as any

    const text = response.message.content.trim()

    return this.repairJson(text)
  }

  // ===========================================================
  // AUTO JSON REPAIR (very important for local LLM)
  // ===========================================================
  private repairJson(text: string): string {
    try {
      JSON.parse(text)
      return text
    } catch {}

    // remove markdown fences
    text = text.replace(/```json/g, '').replace(/```/g, '').trim()

    // extract first json block
    const match = text.match(/\{[\s\S]*\}/)
    if (match) {
      return match[0]
    }

    return "{}"
  }

  // ----------------------------------------------------------
  // Health check — pastikan Ollama bisa diakses
  // ----------------------------------------------------------
  async isHealthy(): Promise<boolean> {
    try {
      await this.client.list()
      return true
    } catch {
      return false
    }
  }
}

export const ollamaService = new OllamaService()
