import { openAiService } from '../llm/openAi.service';
import { ollamaService } from '../llm/ollama.service';
import { config, isOpenAiProvider } from '../../config';
import { agentRepository } from '../../repositories/agent.repository';
import { skillsRegistry } from '../skills-registry.service';
import type { ActiveContextFrame } from '../../types/working-memory.type';
import { appLogger } from '../../utils/logger.util';
import { trimChatHistory } from '../../utils/trim-chat';
import type { ChatMessage } from '../../types'

export interface ContinuationLLMResult {
  isContinuation: boolean;
  confidence: number;
  reason: string;
}

const SCORE_CACHE = new Map<string, { result: ContinuationLLMResult; expiresAt: number }>();
const CACHE_TTL_MS = 5 * 60 * 1000;

const SYSTEM_PROMPT = `Kamu adalah classifier yang menentukan apakah sebuah query adalah lanjutan dari topik sebelumnya.
Jawab HANYA dengan JSON valid. Jangan tambah penjelasan di luar JSON.
Format: {"isContinuation": true/false, "confidence": 0.0-1.0, "reason": "<max 8 kata>"}`;

export class ContinuationLLMScorer {

  async score(input: {
    query: string;
    activeContext: ActiveContextFrame;
    chatHistory?: ChatMessage[];
    appName: string;
  }): Promise<ContinuationLLMResult> {
    const cacheKey = `${input.activeContext.topicKey}::${input.query}`;
    const cached = SCORE_CACHE.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      appLogger.debug('[ContinuationLLMScorer] Cache hit', { cacheKey });
      return cached.result;
    }

    try {
      const topicDescription = this.getTopicDescription(input.activeContext);

      const recentHistory = trimChatHistory(input.chatHistory ?? [], {
        maxMessages: 6,
        maxLength: 128,
        filterRole: 'user'
      });

      const agent = await agentRepository.findBySlug(input.appName);
      const provider = agent?.llmModel?.provider || config.default?.provider || 'ollama';
      const modelCode = agent?.llmModel?.modelCode || config.ollama?.llmModel;

      const userPrompt = this.buildUserPrompt(
        input.query,
        input.activeContext,
        topicDescription,
        recentHistory
      );

      const messages = [
        { role: 'system' as const, content: SYSTEM_PROMPT },
        { role: 'user' as const, content: userPrompt }
      ];

      const start = Date.now();
      let raw: string;
      if (isOpenAiProvider(provider)) {
        raw = await openAiService.chatMessage(messages, modelCode, { temperature: 0.1, num_predict: 80 });
      } else {
        raw = await ollamaService.chatMessage(messages, modelCode, { temperature: 0.1, num_predict: 80 });
      }

      appLogger.debug('[ContinuationLLMScorer] LLM response', {
        durationMs: Date.now() - start,
        raw: raw.slice(0, 200)
      });

      const result = this.parseResponse(raw);
      SCORE_CACHE.set(cacheKey, { result, expiresAt: Date.now() + CACHE_TTL_MS });
      return result;

    } catch (error) {
      appLogger.warn('[ContinuationLLMScorer] Score failed, fallback to non-continuation', {
        error: error instanceof Error ? error.message : error
      });
      return { isContinuation: false, confidence: 0.3, reason: 'scorer_error' };
    }
  }

  private getTopicDescription(context: ActiveContextFrame): string {
    if (context.resource.type === 'skill') {
      const skill = skillsRegistry.getSkillBySlug(context.resource.key);
      if (skill?.description) return skill.description;
    }
    return context.subject ?? context.resource.key;
  }

  private buildUserPrompt(
    query: string,
    context: ActiveContextFrame,
    topicDescription: string,
    recentHistory: ChatMessage[]
  ): string {
    const paramsText = Object.entries(context.params || {})
      .filter(([, v]) => v !== null && v !== undefined && v !== '')
      .slice(0, 3)
      .map(([k, v]) => `${k}=${v}`)
      .join(', ');

    const historyBlock = recentHistory.length > 0
      ? `\nRiwayat query user terakhir:\n${recentHistory.map(h => `- "${h}"`).join('\n')}`
      : '';

    return `Topik aktif:
- Jenis: ${context.resource.type} (${context.resource.key})
- Deskripsi: ${topicDescription}${paramsText ? `\n- Parameter: ${paramsText}` : ''}
${historyBlock}

Query baru: "${query}"

Apakah query baru ini adalah follow-up/lanjutan dari topik aktif di atas?

Panduan:
- "kalau X", "terus kalau X", "what about X" → hampir pasti lanjutan
- Kata tunjuk (ini, itu, tadi) merujuk topik aktif → lanjutan
- Refinement scope ("bagian X", "khusus Y") → lanjutan
- Query dengan intent berbeda sama sekali → bukan lanjutan
- Topik baru yang tidak ada kaitannya → bukan lanjutan

Berikan jawaban tegas. confidence 0.5 berarti tidak yakin.`;
  }

  private parseResponse(raw: string): ContinuationLLMResult {
    try {
      const jsonMatch = raw.match(/\{[^}]+\}/);
      if (!jsonMatch) throw new Error('No JSON in response');
      const parsed = JSON.parse(jsonMatch[0]);
      return {
        isContinuation: Boolean(parsed.isContinuation),
        confidence: Math.min(1, Math.max(0, Number(parsed.confidence) || 0.5)),
        reason: String(parsed.reason || 'llm_decision').slice(0, 60)
      };
    } catch {
      appLogger.warn('[ContinuationLLMScorer] Failed to parse LLM response', { raw: raw.slice(0, 200) });
      return { isContinuation: false, confidence: 0.3, reason: 'parse_error' };
    }
  }
}

export const continuationLLMScorer = new ContinuationLLMScorer();
