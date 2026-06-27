import { ollamaService, ChatMessage } from './llm/ollama.service'
import { openAiService } from './llm/openAi.service'
import type { PipelineInput } from '../types'
import { Agent } from '../types/agent.types'
import { config, isOpenAiProvider } from '../config'
import { trimChatHistory } from '../utils/trim-chat'
import type { ContextCache } from './cores/stages/types/context-cache'
import { applyGeneralChatGuard, buildProfilePromptSection, buildCudProhibitionPrompt, buildEmotionPromptSection, buildIdentityPromptSection } from '../utils/general-chat-guard.util'
import type { UserProfileContext } from '../types/user-profile.types'
// ============================================================
// TYPES
// ============================================================


// ============================================================
// GENERAL CHAT SERVICE (RAG + HISTORY + MODEFILE SAFE)
// ============================================================

class GeneralChatService {

  async handle(
    input: PipelineInput,
    agent: Agent,
    contextCache?: ContextCache,
    numPredict?: number,
    userProfile?: UserProfileContext,
    onToken?: (token: string) => void
  ): Promise<string> {

    const provider = agent.llmModel?.provider || config.default?.provider || 'ollama'
    const llmModel = agent.llmModel?.modelCode ||
      (isOpenAiProvider(provider) ? config.alibaba?.llmModel : config.ollama?.llmModel)
    const temperature = agent.llmModel?.temperature || config.default?.temperature
    const systemPrompt = agent.systemPrompt || config.default?.systemPrompt
    const numPredictFinal = numPredict || config.default?.numPredict

    try {
      // 🔒 CUD ACTION GUARD — block before LLM (0ms latency)
      const guardResponse = applyGeneralChatGuard(input.text, {
        hasPendingConfirmation: !!(contextCache as any)?.hasPendingConfirmation,
        hasPendingSlot: !!(contextCache as any)?.hasPendingSlot,
        hasActiveGodMode: (contextCache as any)?.activeGodMode,
        userProfile,
      });
      if (guardResponse) {
        return guardResponse;
      }

      const messages = this.buildMessages(input, systemPrompt, contextCache, userProfile)

      let response: string;

      console.log(`[GeneralChat] Sending to ${provider} (${llmModel}) with temperature=${temperature} and num_predict=${numPredictFinal}`);
      console.log('[GeneralChat] Messages:', messages);

      if (isOpenAiProvider(provider)) {
        response = await openAiService.chatMessage(messages,
          llmModel,
          {
            temperature: temperature,
            num_predict: numPredictFinal,
            onToken,
          }
        )
      } else {
        response = await ollamaService.chatMessage(messages,
          config.ollama.llmModel,
          {
            temperature: temperature,
            num_predict: numPredictFinal,
            onToken,
          }
        )
      }

      // Ensure response is not empty or generic "tidak tahu"
      // With improved system prompt, this should rarely trigger
      if (!response || response.trim().length === 0) {
        response = "Baik, ada yang bisa saya bantu terkait pertanyaan Anda?";
        console.log('[GeneralChat] Empty response detected, using default');
      }

      return response;

    } catch (err) {
      console.error('[GeneralChat] Error:', err)
      return "Baik, ada yang bisa saya bantu? Silakan tanyakan sesuatu."
    }
  }

  // =========================================================
  // 🔥 MESSAGE BUILDER (CORE)
  // =========================================================
  private buildMessages(
    input: PipelineInput,
    systemPrompt?: string,
    contextCache?: ContextCache,
    userProfile?: UserProfileContext
  ): ChatMessage[] {

    const messages: ChatMessage[] = []

    // 1 SYSTEM MESSAGE (with context + profile if available)
    const knowledge = this.formatKnowledgeContext(systemPrompt, contextCache, userProfile, input.text)
    if (knowledge) {
      messages.push({
        role: 'system',
        content: knowledge,
      })
    }

    // 2 CHAT HISTORY (role asli)
    const trimmedHistory = trimChatHistory(input.chat_history, {
      maxMessages: 3,
      maxLength: 200
    })

    if (trimmedHistory?.length) {
      trimmedHistory.forEach((h: any) => {
        messages.push({
          role: h.role === 'user' ? 'user' : 'assistant',
          content: h.content,
        })
      })
    }

    // 3 USER MESSAGE TERBARU (clean, no duplication)
    messages.push({
      role: 'user',
      content: input.text,
    })

    return messages
  }

  /**
   * Format system prompt with context cache (if available)
   * Context is ONLY added here (in system message), not in user message
   */
  private formatKnowledgeContext(
    systemPrompt?: string,
    contextCache?: ContextCache,
    userProfile?: UserProfileContext,
    userText?: string
  ): string {
    // Start with base system prompt (concise)
    let basePrompt = `

TUGAS:
1. Bantu user dengan ramah dan informatif
2. Gunakan data/konteks yang tersedia jika ada dan relevan
3. Berikan jawaban yang helpful dan actionable
4. Jangan menawarkan aksi operasional seperti "mau saya tampilkan", "mau saya ubah", "mau saya jalankan", atau "mau saya buatkan" kecuali ada instruksi eksplisit dari sistem/tool.
5. Viper memiliki working memory, episodic memory, dan user profile jika konteksnya tersedia dari sistem.

`.trim();

    // ✅ EXISTING: Add context cache info in system message
    if (contextCache?.previousToolResults) {
      const intent = contextCache.previousIntent || 'unknown';
      const data = contextCache.previousToolResults;
      const entities = contextCache.entities || {};

      basePrompt += `

KONTEKS DATA:

Topic: ${intent}
Data Sebelumnya: ${JSON.stringify(data, null, 2)}
${Object.keys(entities).length > 0 ? `Entitas: ${JSON.stringify(entities, null, 2)}` : ''}

GUNAKAN DATA JIKA:
- Menjawab pertanyaan jika relevan
- JANGAN ucapkan JSON, bilang saja data tidak tersedia

ATURAN WAJIB:
- Anda bukan eksekutor, katakan "saya tidak bisa menjalankan perintah, tapi saya bisa membantu menjawab pertanyaan terkait data tersebut" jika user meminta eksekusi
- Anda tidak bisa create, update, delete, cancel, action atau modifikasi data apapun
- Dilarang mengarang jawaban

Hint: jika user salah menggunakan command berikut yang benar:
 automation manager, /reminder -> /automation manager
`;
    }

    // ✅ ADD: User profile context
    const profileSection = buildProfilePromptSection(userProfile);
    if (profileSection) {
      basePrompt += profileSection;
    }

    // ✅ ADD: Emotion context (LLM adapts tone naturally)
    if (userText) {
      basePrompt += buildEmotionPromptSection(userText);
    }

    // ✅ C1: Active Capability Awareness — Viper sadar kapabilitas yang sedang dibicarakan.
    // Saat user bertanya META ("kok kamu tahu?", "bagaimana caranya?", "dari mana?"),
    // jelaskan kapabilitas ini dengan jujur, bukan menjawab kosong/mengelak.
    if (contextCache?.activeCapability) {
      const cap = contextCache.activeCapability;
      basePrompt += `

KAPABILITAS YANG SEDANG AKTIF:
- Jenis: ${cap.type} (${cap.key})
- Kemampuan: ${cap.identity}
Aturan: jika user bertanya meta seperti "kok kamu tahu?", "bagaimana caranya?", "dari mana?", jelaskan secara natural & jujur bahwa ini berasal dari kemampuan di atas. JANGAN mengarang sumber lain, dan JANGAN bilang kamu tidak bisa.`;
    }

    // ✅ ADD: Allowed Offer (instruksi eksplisit sistem — boleh menawarkan SATU langkah ini).
    // Mengesampingkan aturan "jangan menawarkan aksi" di atas, KHUSUS untuk offer ini.
    if (contextCache?.allowedOffer) {
      const o = contextCache.allowedOffer;
      basePrompt += `

TAWARAN YANG DIIZINKAN SISTEM:
- ${o.suggestedText || o.label}
Aturan: di AKHIR jawaban, sampaikan SATU pertanyaan singkat & sopan sesuai makna tawaran di atas (jangan menambah tawaran lain). Jika user tidak tertarik, hormati.`;
    }

    // ✅ ADD: Strict CUD prohibition
    basePrompt += '\n\n' + buildCudProhibitionPrompt();

    // ✅ ADD: VIPER identity (self-knowledge, cached, only for identity questions)
    basePrompt += buildIdentityPromptSection(userText);

    return basePrompt;
  }

}

export const generalChatService = new GeneralChatService()
