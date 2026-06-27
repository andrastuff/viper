// src/services/naturalization.service.ts
import { openAiService } from './llm/openAi.service'
import { ollamaService } from './llm/ollama.service'
import { config, isOpenAiProvider } from '../config'
import type { Agent } from '../types/agent.types'
import type { PipelineInput } from '../types'
import type { ChatMessage } from './llm/openAi.service'
import type { ContextCache } from './cores/stages/types/context-cache'
import { emotionToneService } from './emotion-tone.service'
import { toNaturalizationDisplayResult } from '../utils/naturalization-display-result.util'

// ============================================================
// Naturalization Service — Mengubah API result menjadi natural language
// ============================================================

class NaturalizationService {
  
  /**
   * Naturalize API result to human readable text
   * @param apiResult - Result from API/tools/knowledge execution
   * @param originalQuery - Original user query
   * @param userName - User name
   * @param language - Response language
   * @param llmModel - Optional custom model
   * @returns Human readable response
   */
  async naturalize(
    agent: Agent,
    apiResult: unknown,
    input: PipelineInput,
    userName: string,
    language: string = 'Indonesia',
    contextCache?: ContextCache,
    onToken?: (token: string) => void,
  ): Promise<string> {
    const start = Date.now()

    // Pilih service berdasarkan config.default.provider
    const provider = config.default?.provider || 'ollama'

    const llmModel = isOpenAiProvider(provider) ? config.alibaba?.naturalModel : config.ollama?.llmModel

    // #7 Suara perlu variasi → temperature naturalisasi dinaikkan & DIPISAH dari
    // temperature logika (perception/planner/param tetap 0 di tempatnya masing-masing).
    // Hormati config bila sengaja di-set tinggi, tapi pastikan minimal 0.75.
    const NATURALIZATION_TEMPERATURE = 0.75
    const temperature = Math.max(config.default?.temperature ?? 0, NATURALIZATION_TEMPERATURE)

    const customPrompt = agent.customPrompt || agent.systemPrompt || config.default?.systemPrompt || "ROLE: Assistant JSON extractor: "
    const displayApiResult = toNaturalizationDisplayResult(apiResult)
    
    let result: string
    const messages = this.buildMessages(
      agent,
      displayApiResult,
      input,
      userName,
      language,
      customPrompt,
      contextCache
    )

    if (isOpenAiProvider(provider)) {
      result = await openAiService.chatMessage(
        messages,
        llmModel,
        {
          temperature,
          num_predict: config.default?.numPredict,
          onToken,
        }
      )
    } else {
      result = await ollamaService.chatMessage(
        messages,
        llmModel,
        {
          temperature,
          num_predict: config.default?.numPredict,
          onToken,
        }
      )
    }
    
    const duration = Date.now() - start
    console.log(`[Naturalization] ${provider} response time: ${duration}ms (${(duration/1000).toFixed(2)}s)`)

    return result
  }

  private buildMessages(
    agent: Agent,
    apiResult: unknown,
    input: PipelineInput,
    userName: string,
    language: string,
    customPrompt: string,
    contextCache?: ContextCache
  ): ChatMessage[] {
    const systemMessage = this.buildSystemMessage(customPrompt, language, contextCache, input)
    const userMessage = this.buildUserMessage(apiResult, input, userName, contextCache)
    const messages: ChatMessage[] = [{ role: 'system', content: systemMessage }]

    // Inject chat history agar LLM lihat precedent (gaya percakapan, konteks).
    // Trim ke 4 pesan terakhir supaya prompt tetap ringan.
    if (input.chat_history?.length) {
      const recent = input.chat_history.slice(-2);
      for (const m of recent) {
        messages.push({ role: m.role as 'user' | 'assistant', content: m.content });
      }
    }

    messages.push({ role: 'user', content: userMessage })

    return messages
  }

  private buildSystemMessage(
    customPrompt: string,
    language: string,
    contextCache?: ContextCache,
    input?: PipelineInput,
  ): string {
    const parts: string[] = [
      customPrompt,
      `Role: Naturalize execution JSON into a clear answer in ${language}.`,
      [
        'Rules:',
        '- Answer ONLY from the latest Data JSON; never invent data, numbers, dates, names, or URLs (include downloadUrl only if present).',
        '- Treat Data JSON as the single source of truth. The user query is only presentation context; never answer from chat history when Data JSON exists.',
        '- If Data JSON is a tool result (time, employee data, claim status, trading status, etc.), directly explain that result in natural language.',
        `- Translate API English terms into ${language}; hide raw errors and explain failures simply; if truncated, say not all data is shown.`,
        '- Keep structured sections (summary, items, insights, recommendations, etc.) as separate tidy blocks, not one paragraph; light markdown; no internal slugs/IDs; follow messageHints if present.',
        '- On error/empty/isEmpty: say so plainly; never claim success.',
      ].join('\n')
    ].filter(Boolean)

    if (contextCache?.workingMemory) {
      const { activeIntent, activeEntities, activeTool, continuationHints } = contextCache.workingMemory
      parts.push(`Context: ${this.compactJson({
        activeIntent: activeIntent || undefined,
        activeTool: activeTool || undefined,
        activeEntities,
        continuationHints
      }, 900)}`)

      // #5 Kontinuitas: terasa "ingat", bukan reset tiap turn.
      parts.push([
        'Continuity:',
        '- Bila relevan, kaitkan jawaban secara halus dengan apa yang baru dibahas (Context/riwayat di atas), mis. "tadi kamu sempat membahas…" atau lanjutkan benang yang sama.',
        '- Hanya jika benar-benar pas; jangan dipaksakan, jangan mengulang isi sebelumnya panjang-panjang.'
      ].join('\n'))
    }

    // Communication style dari user profile — naturalisasi ikut gaya user
    const profileContext = (input?.attributes as any)?.userProfileContext;
    if (profileContext?.preferences?.communication_style) {
      parts.push(
        `Gaya percakapan user: ${profileContext.preferences.communication_style}. ` +
        'ADAPTASI gaya ini — gunakan kosakata, nada, dan struktur kalimat yang sesuai.'
      );
    }

    if (contextCache?.previousToolResults) {
      parts.push(`Previous data for context only: ${this.compactJson(contextCache.previousToolResults, 1200)}`)
    }

    if (contextCache?.failedTasks?.length) {
      parts.push([
        'Partial Result (be honest):',
        `- Failed/skipped tasks: ${this.compactJson(contextCache.failedTasks, 600)}.`,
        '- State plainly which part succeeded AND which part failed/was skipped — do not claim full success.',
        '- For skipped tasks, briefly explain they were skipped because a prerequisite failed.',
        '- Explain the failure simply (no raw stack traces) and offer to retry the failed part.'
      ].join('\n'))
    }

    const calibratedTone = this.buildCalibratedTone(contextCache)
    if (calibratedTone) {
      parts.push(calibratedTone)
    }

    if (contextCache?.recoveryContext) {
      parts.push([
        'Recovery Guard:',
        `- Detected issue: ${contextCache.recoveryContext.detectedIssue || 'none'}.`,
        `- Reason: ${contextCache.recoveryContext.reason || 'none'}.`,
        '- If execution data does not prove success, do not say the action succeeded.',
        '- If recovery is unresolved, explain the specific missing/inconsistent part and ask one focused follow-up question.'
      ].join('\n'))
    }

    const emotionInstruction = emotionToneService.buildSystemInstruction(contextCache?.emotion)
    if (emotionInstruction) {
      parts.push(emotionInstruction)
    }

    return parts.join('\n\n').trim()
  }

  private buildCalibratedTone(contextCache?: ContextCache): string {
    const stance = contextCache?.honesty?.stance
    if (stance) {
      const toneByStance: Record<string, string> = {
        confident: 'Jawab tegas dan langsung; jangan menambah hedge yang tidak perlu.',
        hedged: 'Jawab hati-hati dengan hedge ringan seperti "berdasarkan data yang ada"; jangan terdengar mutlak.',
        clarify: 'Jika data belum cukup jelas, tanya satu klarifikasi singkat; jangan menebak.',
        admit_limit: 'Akui batasan secara jelas; jangan mengarang data atau kapabilitas.',
        verify: 'Jangan klaim aksi berhasil tanpa bukti; minta verifikasi/konfirmasi.'
      }
      return `Calibrated Tone: ${toneByStance[stance]}`
    }

    if (!contextCache?.confidenceTier) return ''
    const toneByTier: Record<string, string> = {
      high: 'Jawab tegas dan langsung.',
      medium: 'Jawab dengan hedge ringan; jangan terdengar mutlak.',
      low: 'Akui ketidakpastian dan tawarkan satu konfirmasi singkat.'
    }
    return `Calibrated Tone: ${toneByTier[contextCache.confidenceTier]}`
  }

  private buildUserMessage(
    apiResult: unknown,
    input: PipelineInput,
    userName: string,
    contextCache?: ContextCache
  ): string {
    const firstName = userName.split(' ')[0]
    const firstNameContext = firstName ? `Nama pengguna: "${firstName}"` : ''
    // Panduan penyajian dari skill (jika ada) — generik, tidak per-skill.
    const messageHints = this.extractMessageHints(apiResult)
    const hintsBlock = messageHints.length
      ? `\nmessageHints:\n${messageHints.map(h => `- ${h}`).join('\n')}`
      : ''

    // Hanya konteks + data. Aturan penyajian sepenuhnya di system message (tanpa duplikasi).
    return `
${firstNameContext}
Permintaan user saat ini: "${input.text}"
${contextCache?.originalQuery ? `\nOriginal context query: "${contextCache.originalQuery}"` : ''}
${hintsBlock}

Latest Data JSON (single source of truth):
${this.formatApiResult(apiResult)}`.trim()
  }

  /**
   * Ekstrak messageHints dari hasil skill secara generik — cek top-level
   * `recommendation.messageHints`, lalu satu level di dalam (multi-result / wrapped).
   */
  private extractMessageHints(apiResult: unknown): string[] {
    const fromObj = (o: any): string[] => {
      const hints = o?.recommendation?.messageHints
      return Array.isArray(hints)
        ? hints.filter((h: unknown): h is string => typeof h === 'string' && h.trim() !== '')
        : []
    }
    if (!apiResult || typeof apiResult !== 'object') return []

    const top = fromObj(apiResult)
    if (top.length) return top

    for (const value of Object.values(apiResult as Record<string, unknown>)) {
      if (value && typeof value === 'object') {
        const nested = fromObj(value)
        if (nested.length) return nested
      }
    }
    return []
  }

  private formatApiResult(apiResult: unknown): string {
    const displayResult = toNaturalizationDisplayResult(apiResult)

    if (!this.isMultiResult(displayResult)) {
      return JSON.stringify(displayResult, null, 2)
    }

    const resultsObj = displayResult as Record<string, unknown>

    return Object.entries(resultsObj)
      .map(([tool, result]) => {
        if (result && typeof result === 'object' && 'error' in result) {
          return `- ${tool}: ERROR - ${(result as any).error}`
        }

        return `- ${tool}: ${JSON.stringify(result, null, 2)}`
      })
      .join('\n\n')
  }

  private isMultiResult(result: unknown): boolean {
    if (!result || typeof result !== 'object') return false

    const obj = result as Record<string, unknown>
    const keys = Object.keys(obj)

    if (keys.length === 0) return false
    if (keys.length === 1) return false

    const singleResultKeys = ['error', 'message', 'data', 'status', 'code', 'result']
    if (keys.every(k => singleResultKeys.includes(k))) return false

    const looksLikeSlugs = keys.every(k => /^[a-z_]+$/.test(k))
    if (looksLikeSlugs) return true

    return keys.length > 3
  }

  private tryNaturalizeUserProfileRecall(
    _apiResult: unknown,
    _input: PipelineInput,
    _contextCache?: ContextCache
  ): string | null {
    // Delegasikan ke naturalization LLM umum (digerakkan facts + messageHints dari skill)
    // agar jawaban natural, bervariasi, dan tidak menampilkan key mentah ("Name").
    return null;
  }

  private tryNaturalizeGreeting(
    _apiResult: unknown,
    _input: PipelineInput,
    _contextCache?: ContextCache
  ): string | null {
    // All greeting kinds go through LLM naturalization for natural, non-hardcoded responses.
    return null;
  }

  private compactJson(value: unknown, maxLength: number): string {
    const json = JSON.stringify(value)
    if (!json || json.length <= maxLength) return json || ''
    return `${json.slice(0, Math.max(0, maxLength - 20))}... [truncated]`
  }

}

export const naturalizationService = new NaturalizationService()
